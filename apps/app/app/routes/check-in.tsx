/**
 * Daily gut, urine, and personal symptom check-in (`/check-in`, M7 Spec 02).
 *
 * Designed for a 4-tap default mobile flow with zero cumulative layout shift:
 *   1. Bristol scale (1 to 7)
 *   2. Stool ease (effortless, normal, straining, painful, none)
 *   3. Urine color (clear, pale, yellow, amber, dark)
 *   4. Gut comfort (1 to 5)
 *
 * One explicit tap expands neutral urine smell, GI tags, personal symptom
 * chips, and a short note. All records stay on-device in TinyBase and travel
 * inside the owner's encrypted sync blob.
 */
import { useState, type ReactElement } from 'react';
import { useRevalidator } from 'react-router';
import type { Route } from './+types/check-in';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { ChoiceChip } from '#app/components/choice-chip';
import { EmptyPanel } from '#app/components/empty-panel';
import { Figures } from '#app/components/figures';
import { Link } from '#app/components/link';
import { PageColumn } from '#app/components/page-frame';
import { PageIntro } from '#app/components/page-intro';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { Badge } from '#app/components/ui/badge';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#app/components/ui/card';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import {
  BODY_SYMPTOMS,
  BRISTOL_SCALES,
  GI_TAGS,
  GUT_COMFORT_SCALES,
  STOOL_EASES,
  URINE_COLORS,
  URINE_SMELLS,
  deleteLocalBodyCheckin,
  getLocalProfileGoals,
  listLocalBodyCheckinsInRange,
  putLocalBodyCheckin,
  resolveLocalTimezone,
  type BodySymptom,
  type BristolScale,
  type GiTag,
  type GutComfortScale,
  type LocalBodyCheckin,
  type StoolEase,
  type UrineColor,
  type UrineSmell,
} from '#app/lib/local-store';
import { formatDayLabel } from '#app/lib/format-day-label';
import { randomUuid } from '#app/lib/uuid';
import { shiftDate, todayInTimezone } from '#app/lib/user-days';
import { cn } from '#app/lib/utils';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.checkIn') }];

export const handle = {
  title: 'Daily check-in',
  titleKey: 'checkIn.title',
  backTo: '/diary',
};

/** What each answer looks like, so the question can be answered by eye. The word stays beside it. */
const URINE_SWATCH_CLASS = {
  clear: 'bg-background',
  pale: 'bg-yellow-100',
  yellow: 'bg-yellow-300',
  amber: 'bg-orange-400',
  dark: 'bg-orange-800',
} as const satisfies Record<UrineColor, string>;

const BRISTOL_LABEL_KEYS = {
  1: 'checkIn.bristolScale.1',
  2: 'checkIn.bristolScale.2',
  3: 'checkIn.bristolScale.3',
  4: 'checkIn.bristolScale.4',
  5: 'checkIn.bristolScale.5',
  6: 'checkIn.bristolScale.6',
  7: 'checkIn.bristolScale.7',
} as const satisfies Record<BristolScale, string>;

const EASE_LABEL_KEYS = {
  effortless: 'checkIn.ease.effortless',
  normal: 'checkIn.ease.normal',
  straining: 'checkIn.ease.straining',
  painful: 'checkIn.ease.painful',
  none: 'checkIn.ease.none',
} as const satisfies Record<StoolEase, string>;

const URINE_COLOR_LABEL_KEYS = {
  clear: 'checkIn.urineColor.clear',
  pale: 'checkIn.urineColor.pale',
  yellow: 'checkIn.urineColor.yellow',
  amber: 'checkIn.urineColor.amber',
  dark: 'checkIn.urineColor.dark',
} as const satisfies Record<UrineColor, string>;

const URINE_SMELL_LABEL_KEYS = {
  normal: 'checkIn.urineSmell.normal',
  strong: 'checkIn.urineSmell.strong',
  unusual: 'checkIn.urineSmell.unusual',
} as const satisfies Record<UrineSmell, string>;

const GUT_COMFORT_LABEL_KEYS = {
  1: 'checkIn.gutComfort.1',
  2: 'checkIn.gutComfort.2',
  3: 'checkIn.gutComfort.3',
  4: 'checkIn.gutComfort.4',
  5: 'checkIn.gutComfort.5',
} as const satisfies Record<GutComfortScale, string>;

const GI_TAG_LABEL_KEYS = {
  bloated: 'checkIn.giTags.bloated',
  cramps: 'checkIn.giTags.cramps',
  urgent: 'checkIn.giTags.urgent',
  reflux: 'checkIn.giTags.reflux',
} as const satisfies Record<GiTag, string>;

const SYMPTOM_LABEL_KEYS = {
  joint_stiffness: 'checkIn.symptoms.joint_stiffness',
  skin_flare: 'checkIn.symptoms.skin_flare',
  brain_fog: 'checkIn.symptoms.brain_fog',
  headache: 'checkIn.symptoms.headache',
  fatigue: 'checkIn.symptoms.fatigue',
  low_energy: 'checkIn.symptoms.low_energy',
  poor_sleep: 'checkIn.symptoms.poor_sleep',
} as const satisfies Record<BodySymptom, string>;

export async function loader() {
  return {};
}

export async function clientLoader() {
  const profile = await getLocalProfileGoals();
  const timezone = resolveLocalTimezone(profile);
  const today = todayInTimezone(timezone);
  const recentCheckins = await listLocalBodyCheckinsInRange({
    fromDate: shiftDate(today, -13),
    toDate: today,
  });
  return { today, recentCheckins };
}
clientLoader.hydrate = true as const;

export function HydrateFallback(): ReactElement {
  const { t } = useTranslation();
  return (
    <output
      className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground md:mx-0 md:py-0 md:text-left"
      aria-live="polite"
    >
      {t('checkIn.loading')}
    </output>
  );
}

/** The day's comfort as five steps and a figure: the steps are decoration, the figure is the fact. */
function GutComfortReading({ level }: { level: GutComfortScale }): ReactElement {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground min-[75rem]:col-start-5 min-[75rem]:row-start-1 min-[75rem]:h-5">
      <span className="min-[75rem]:sr-only">{t('checkIn.gutComfortLabel')}</span>
      <span aria-hidden="true" className="flex gap-0.5">
        {GUT_COMFORT_SCALES.map((step) => (
          <span key={step} className={cn('h-3 w-1.5', step <= level ? 'bg-primary' : 'bg-muted-foreground/25')} />
        ))}
      </span>
      <span className="font-medium tabular-nums text-foreground">{level}/5</span>
    </span>
  );
}

/** What was answered about one thing, or nothing at all when it was skipped. */
function CheckinFact({
  label,
  answers,
  className,
}: {
  label: string;
  answers: string[];
  className: string;
}): ReactElement | null {
  if (answers.length === 0) return null;
  return (
    <div className={cn('contents min-[75rem]:row-start-1 min-[75rem]:block', className)}>
      <dt className="text-muted-foreground min-[75rem]:sr-only">{label}</dt>
      <dd>
        <Figures text={answers.join(', ')} />
      </dd>
    </div>
  );
}

/**
 * The columns of the history where the frame has the room: day, stool, urine,
 * tags and note, comfort, delete. A day is then one line, and two days compare
 * by eye. Every part names its own column, because a skipped answer draws
 * nothing and would pull the next one into its place.
 */
const HISTORY_COLUMNS_CLASS =
  'min-[75rem]:grid min-[75rem]:grid-cols-[6.5rem_12rem_10.5rem_minmax(0,1fr)_7rem_2rem] min-[75rem]:gap-x-6';

/** Two questions side by side where the card is wide enough for both. */
const QUESTION_GRID_CLASS =
  'min-[75rem]:grid min-[75rem]:grid-cols-2 min-[75rem]:items-start min-[75rem]:gap-x-8 min-[75rem]:gap-y-8 min-[75rem]:space-y-0';

function toggleInList<T>(items: readonly T[], value: T): T[] {
  return items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
}

export default function CheckInRoute({ loaderData }: Route.ComponentProps): ReactElement {
  const { t, i18n } = useTranslation();
  const revalidator = useRevalidator();
  const { today, recentCheckins } = loaderData;

  const [bristolScale, setBristolScale] = useState<BristolScale | null>(null);
  const [stoolEase, setStoolEase] = useState<StoolEase | null>(null);
  const [urineColor, setUrineColor] = useState<UrineColor | null>(null);
  const [gutComfort, setGutComfort] = useState<GutComfortScale | null>(null);

  const [isExpanded, setIsExpanded] = useState(false);
  const [urineSmell, setUrineSmell] = useState<UrineSmell | null>(null);
  const [giTags, setGiTags] = useState<GiTag[]>([]);
  const [symptoms, setSymptoms] = useState<BodySymptom[]>([]);
  const [note, setNote] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');

  const hasSelection =
    bristolScale !== null ||
    stoolEase !== null ||
    urineColor !== null ||
    gutComfort !== null ||
    urineSmell !== null ||
    giTags.length > 0 ||
    symptoms.length > 0 ||
    note.trim() !== '';

  async function handleSave(): Promise<void> {
    if (!hasSelection) {
      setStatusMessage(t('checkIn.nothingSelected'));
      return;
    }
    setIsSaving(true);
    try {
      const now = Date.now();
      const entry: LocalBodyCheckin = {
        id: randomUuid(),
        dayKey: today,
        recordedAt: now,
        bristolScale,
        stoolEase,
        giTags,
        urineColor,
        urineSmell,
        gutComfort,
        symptoms,
        note: note.trim() === '' ? null : note.trim(),
        createdAt: now,
        updatedAt: now,
      };
      await putLocalBodyCheckin(entry);
      setBristolScale(null);
      setStoolEase(null);
      setUrineColor(null);
      setGutComfort(null);
      setUrineSmell(null);
      setGiTags([]);
      setSymptoms([]);
      setNote('');
      setStatusMessage(t('checkIn.saved'));
      await revalidator.revalidate();
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    await deleteLocalBodyCheckin(id);
    setStatusMessage(t('checkIn.deleted'));
    await revalidator.revalidate();
  }

  return (
    <PageColumn width="full" data-slot="check-in-page" className="space-y-6 md:space-y-8">
      <PageIntro icon="check-in">
        <p>{t('checkIn.subtitle')}</p>
      </PageIntro>

      <Card>
        <CardContent className="space-y-6 pt-6">
          <div className={cn('space-y-6', QUESTION_GRID_CLASS)}>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('checkIn.bristolLabel')}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:flex md:flex-wrap">
                {BRISTOL_SCALES.map((scale) => {
                  const active = bristolScale === scale;
                  return (
                    <ChoiceChip
                      key={scale}
                      isPressed={active}
                      data-slot={`bristol-${scale}`}
                      onClick={() => setBristolScale(active ? null : scale)}
                      className="last:col-span-2"
                    >
                      <Figures text={t(BRISTOL_LABEL_KEYS[scale])} />
                    </ChoiceChip>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('checkIn.easeLabel')}</legend>
              <div className="flex flex-wrap gap-2">
                {STOOL_EASES.map((ease) => {
                  const active = stoolEase === ease;
                  return (
                    <ChoiceChip
                      key={ease}
                      isPressed={active}
                      data-slot={`ease-${ease}`}
                      onClick={() => setStoolEase(active ? null : ease)}
                    >
                      {t(EASE_LABEL_KEYS[ease])}
                    </ChoiceChip>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('checkIn.urineColorLabel')}</legend>
              <div className="flex flex-wrap gap-2">
                {URINE_COLORS.map((color) => {
                  const active = urineColor === color;
                  return (
                    <ChoiceChip
                      key={color}
                      isPressed={active}
                      data-slot={`urine-color-${color}`}
                      onClick={() => setUrineColor(active ? null : color)}
                      className="gap-2"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-3 shrink-0 rounded-full border border-foreground/30',
                          URINE_SWATCH_CLASS[color],
                        )}
                      />
                      {t(URINE_COLOR_LABEL_KEYS[color])}
                    </ChoiceChip>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('checkIn.gutComfortLabel')}</legend>
              <div className="grid grid-cols-5 gap-2 md:max-w-90">
                {GUT_COMFORT_SCALES.map((level) => {
                  const active = gutComfort === level;
                  return (
                    <ChoiceChip
                      key={level}
                      isPressed={active}
                      data-slot={`gut-comfort-${level}`}
                      onClick={() => setGutComfort(active ? null : level)}
                      className="justify-center tabular-nums"
                    >
                      {t(GUT_COMFORT_LABEL_KEYS[level])}
                    </ChoiceChip>
                  );
                })}
              </div>
              <div aria-hidden="true" className="flex justify-between gap-4 text-xs text-muted-foreground md:max-w-90">
                <span>{t('checkIn.gutComfortLow')}</span>
                <span className="text-right">{t('checkIn.gutComfortHigh')}</span>
              </div>
            </fieldset>
          </div>

          <div className="border-t border-border pt-4 md:pt-6">
            <Button
              type="button"
              variant="outline"
              data-slot="toggle-more-details"
              aria-expanded={isExpanded}
              onClick={() => setIsExpanded((prev) => !prev)}
              // The words wrap: in four languages they are wider than the button on a phone. The narrower sides
              // there keep the English ones on one line.
              className="h-auto min-h-11 w-full justify-between py-2.5 text-left whitespace-normal max-md:gap-1 max-md:has-[>svg]:px-2 sm:w-auto md:h-auto md:min-h-9 md:py-1.5"
            >
              <span>{isExpanded ? t('checkIn.lessDetails') : t('checkIn.moreDetails')}</span>
              <BrandIcon name={isExpanded ? 'chevron-up' : 'chevron-down'} />
            </Button>

            {isExpanded && (
              <div data-slot="expanded-checkin-fields" className={cn('mt-4 space-y-5 md:mt-6', QUESTION_GRID_CLASS)}>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{t('checkIn.urineSmellLabel')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {URINE_SMELLS.map((smell) => {
                      const active = urineSmell === smell;
                      return (
                        <ChoiceChip
                          key={smell}
                          isPressed={active}
                          data-slot={`urine-smell-${smell}`}
                          onClick={() => setUrineSmell(active ? null : smell)}
                        >
                          {t(URINE_SMELL_LABEL_KEYS[smell])}
                        </ChoiceChip>
                      );
                    })}
                  </div>
                </fieldset>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{t('checkIn.giTagsLabel')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {GI_TAGS.map((tag) => {
                      const active = giTags.includes(tag);
                      return (
                        <ChoiceChip
                          key={tag}
                          isPressed={active}
                          data-slot={`gi-tag-${tag}`}
                          onClick={() => setGiTags((prev) => toggleInList(prev, tag))}
                        >
                          {t(GI_TAG_LABEL_KEYS[tag])}
                        </ChoiceChip>
                      );
                    })}
                  </div>
                </fieldset>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{t('checkIn.symptomsLabel')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {BODY_SYMPTOMS.map((symptom) => {
                      const active = symptoms.includes(symptom);
                      return (
                        <ChoiceChip
                          key={symptom}
                          isPressed={active}
                          data-slot={`symptom-${symptom}`}
                          onClick={() => setSymptoms((prev) => toggleInList(prev, symptom))}
                        >
                          {t(SYMPTOM_LABEL_KEYS[symptom])}
                        </ChoiceChip>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="space-y-1.5 md:space-y-2">
                  <Label htmlFor="checkin-note" className="md:leading-5">{t('checkIn.noteLabel')}</Label>
                  <Input
                    id="checkin-note"
                    value={note}
                    maxLength={280}
                    placeholder={t('checkIn.notePlaceholder')}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2 md:flex md:items-center md:gap-4 md:space-y-0">
            <Button
              type="button"
              data-slot="save-checkin"
              disabled={isSaving}
              onClick={() => void handleSave()}
              className="w-full sm:w-auto md:h-10 md:px-6"
            >
              {isSaving ? t('checkIn.saving') : t('checkIn.save')}
            </Button>
            {/* Fixed-height status line so saving or validation messages never cause layout shift. */}
            <output
              data-slot="checkin-status"
              aria-live="polite"
              className="block min-h-6 text-sm text-muted-foreground"
            >
              {statusMessage}
            </output>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BrandIcon name="history" className="size-5 text-muted-foreground" />
            {t('checkIn.recentHeading')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {recentCheckins.length === 0 ?
            <EmptyPanel icon="check-in">
              <Figures text={t('checkIn.recentEmpty')} />
            </EmptyPanel>
          : <>
              <div
                aria-hidden="true"
                className={cn(
                  'hidden border-b border-border pb-2 text-xs font-medium text-muted-foreground',
                  HISTORY_COLUMNS_CLASS,
                )}
              >
                <span>{t('entry.edit.date')}</span>
                <span>{t('checkIn.recentStool')}</span>
                <span>{t('checkIn.recentUrine')}</span>
                <span>{t('summary.symptomsColumn')}</span>
                <span>{t('checkIn.gutComfortLabel')}</span>
              </div>
              <ul data-slot="recent-checkins" className="divide-y divide-border">
                {[...recentCheckins].toReversed().map((entry) => {
                  const stool = [
                    entry.bristolScale === null ? null : t(BRISTOL_LABEL_KEYS[entry.bristolScale]),
                    entry.stoolEase === null ? null : t(EASE_LABEL_KEYS[entry.stoolEase]),
                  ].filter((answer) => answer !== null);
                  const urine = [
                    entry.urineColor === null ? null : t(URINE_COLOR_LABEL_KEYS[entry.urineColor]),
                    entry.urineSmell === null ? null : t(URINE_SMELL_LABEL_KEYS[entry.urineSmell]),
                  ].filter((answer) => answer !== null);
                  const tags = [
                    ...entry.giTags.map((tag) => t(GI_TAG_LABEL_KEYS[tag])),
                    ...entry.symptoms.map((symptom) => t(SYMPTOM_LABEL_KEYS[symptom])),
                  ];
                  return (
                    <li
                      key={entry.id}
                      className={cn(
                        'flex items-start gap-3 py-3 first:pt-0 last:pb-0 min-[75rem]:first:pt-3',
                        HISTORY_COLUMNS_CLASS,
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-2 min-[75rem]:contents min-[75rem]:space-y-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 min-[75rem]:contents">
                          <p className="text-sm font-semibold tabular-nums min-[75rem]:col-start-1 min-[75rem]:row-start-1">
                            {formatDayLabel(entry.dayKey, i18n.language)}
                          </p>
                          {entry.gutComfort !== null && <GutComfortReading level={entry.gutComfort} />}
                        </div>
                        {/* Each answer beside the thing it is about: an ease and a
                          smell can both be "Normal", and two bare chips with the
                          same word on them say nothing. */}
                        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm min-[75rem]:contents">
                          <CheckinFact
                            label={t('checkIn.recentStool')}
                            answers={stool}
                            className="min-[75rem]:col-start-2"
                          />
                          <CheckinFact
                            label={t('checkIn.recentUrine')}
                            answers={urine}
                            className="min-[75rem]:col-start-3"
                          />
                        </dl>
                        {(tags.length > 0 || entry.note !== null) && (
                          <div className="space-y-2 min-[75rem]:col-start-4 min-[75rem]:row-start-1">
                            {tags.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 min-[75rem]:-my-px">
                                {tags.map((tag) => (
                                  <Badge key={tag} variant="secondary">
                                    {tag}
                                  </Badge>
                                ))}
                              </div>
                            )}
                            {entry.note !== null && (
                              <p className="text-sm leading-relaxed text-muted-foreground min-[75rem]:leading-5">
                                {entry.note}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="-mr-2 -mt-2 text-muted-foreground md:-mt-1.5 md:-mr-1.5 min-[75rem]:col-start-6 min-[75rem]:row-start-1 min-[75rem]:-mb-1.5"
                        aria-label={t('checkIn.delete')}
                        onClick={() => void handleDelete(entry.id)}
                      >
                        <BrandIcon name="trash" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </>
          }
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-3 md:gap-2">
        <Button asChild variant="outline">
          <Link to="/trends">{t('checkIn.toPatterns')}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/experiments">{t('checkIn.toExperiments')}</Link>
        </Button>
      </div>
    </PageColumn>
  );
}
