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
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';

import { Link } from '#app/components/link';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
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
import { randomUuid } from '#app/lib/uuid';
import { shiftDate, todayInTimezone } from '#app/lib/user-days';
import { cn } from '#app/lib/utils';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: metaTitle(metaLanguage(matches), 'meta.checkIn') },
];

export const handle = {
  title: 'Daily check-in',
  titleKey: 'checkIn.title',
  backTo: '/diary',
};

const CHIP_BASE =
  'min-h-11 border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const CHIP_ACTIVE = 'border-primary bg-primary text-primary-foreground';
const CHIP_IDLE = 'border-border bg-background text-foreground hover:bg-muted';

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
    <output className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground" aria-live="polite">
      {t('checkIn.loading')}
    </output>
  );
}

function toggleInList<T>(items: readonly T[], value: T): T[] {
  return items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
}

export default function CheckInRoute({ loaderData }: Route.ComponentProps): ReactElement {
  const { t } = useTranslation();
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
    <div data-slot="check-in-page" className="mx-auto max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('checkIn.title')}</CardTitle>
          <CardDescription>{t('checkIn.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('checkIn.bristolLabel')}</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {BRISTOL_SCALES.map((scale) => {
                const active = bristolScale === scale;
                return (
                  <button
                    key={scale}
                    type="button"
                    aria-pressed={active}
                    data-slot={`bristol-${scale}`}
                    onClick={() => setBristolScale(active ? null : scale)}
                    className={cn(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE)}
                  >
                    {t(BRISTOL_LABEL_KEYS[scale])}
                  </button>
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
                  <button
                    key={ease}
                    type="button"
                    aria-pressed={active}
                    data-slot={`ease-${ease}`}
                    onClick={() => setStoolEase(active ? null : ease)}
                    className={cn(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE)}
                  >
                    {t(EASE_LABEL_KEYS[ease])}
                  </button>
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
                  <button
                    key={color}
                    type="button"
                    aria-pressed={active}
                    data-slot={`urine-color-${color}`}
                    onClick={() => setUrineColor(active ? null : color)}
                    className={cn(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE)}
                  >
                    {t(URINE_COLOR_LABEL_KEYS[color])}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('checkIn.gutComfortLabel')}</legend>
            <div className="grid grid-cols-5 gap-2">
              {GUT_COMFORT_SCALES.map((level) => {
                const active = gutComfort === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={active}
                    data-slot={`gut-comfort-${level}`}
                    onClick={() => setGutComfort(active ? null : level)}
                    className={cn(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE)}
                  >
                    {t(GUT_COMFORT_LABEL_KEYS[level])}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              data-slot="toggle-more-details"
              aria-expanded={isExpanded}
              onClick={() => setIsExpanded((prev) => !prev)}
              className="w-full justify-between sm:w-auto"
            >
              <span>{isExpanded ? t('checkIn.lessDetails') : t('checkIn.moreDetails')}</span>
              {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </Button>

            {isExpanded && (
              <div data-slot="expanded-checkin-fields" className="mt-4 space-y-5">
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{t('checkIn.urineSmellLabel')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {URINE_SMELLS.map((smell) => {
                      const active = urineSmell === smell;
                      return (
                        <button
                          key={smell}
                          type="button"
                          aria-pressed={active}
                          data-slot={`urine-smell-${smell}`}
                          onClick={() => setUrineSmell(active ? null : smell)}
                          className={cn(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE)}
                        >
                          {t(URINE_SMELL_LABEL_KEYS[smell])}
                        </button>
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
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={active}
                          data-slot={`gi-tag-${tag}`}
                          onClick={() => setGiTags((prev) => toggleInList(prev, tag))}
                          className={cn(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE)}
                        >
                          {t(GI_TAG_LABEL_KEYS[tag])}
                        </button>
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
                        <button
                          key={symptom}
                          type="button"
                          aria-pressed={active}
                          data-slot={`symptom-${symptom}`}
                          onClick={() => setSymptoms((prev) => toggleInList(prev, symptom))}
                          className={cn(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE)}
                        >
                          {t(SYMPTOM_LABEL_KEYS[symptom])}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="space-y-1.5">
                  <Label htmlFor="checkin-note">{t('checkIn.noteLabel')}</Label>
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

          <div className="space-y-2">
            <Button
              type="button"
              data-slot="save-checkin"
              disabled={isSaving}
              onClick={() => void handleSave()}
              className="h-11 w-full sm:w-auto"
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
          <CardTitle>{t('checkIn.recentHeading')}</CardTitle>
        </CardHeader>
        <CardContent>
          {recentCheckins.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('checkIn.recentEmpty')}</p>
          ) : (
            <ul data-slot="recent-checkins" className="divide-y divide-border">
              {[...recentCheckins].toReversed().map((entry) => {
                const parts: string[] = [];
                if (entry.bristolScale !== null) parts.push(t(BRISTOL_LABEL_KEYS[entry.bristolScale]));
                if (entry.stoolEase !== null) parts.push(t(EASE_LABEL_KEYS[entry.stoolEase]));
                if (entry.urineColor !== null) parts.push(t(URINE_COLOR_LABEL_KEYS[entry.urineColor]));
                if (entry.urineSmell !== null) parts.push(t(URINE_SMELL_LABEL_KEYS[entry.urineSmell]));
                if (entry.gutComfort !== null) parts.push(`${t('checkIn.gutComfortLabel')}: ${entry.gutComfort}/5`);
                for (const tag of entry.giTags) parts.push(t(GI_TAG_LABEL_KEYS[tag]));
                for (const symptom of entry.symptoms) parts.push(t(SYMPTOM_LABEL_KEYS[symptom]));
                return (
                  <li key={entry.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-medium text-muted-foreground tabular-nums">{entry.dayKey}</p>
                      <p className="text-sm text-foreground">{parts.join(', ')}</p>
                      {entry.note !== null && <p className="text-xs text-muted-foreground">{entry.note}</p>}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t('checkIn.delete')}
                      onClick={() => void handleDelete(entry.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button asChild variant="outline">
          <Link to="/trends">{t('checkIn.toPatterns')}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/experiments">{t('checkIn.toExperiments')}</Link>
        </Button>
      </div>
    </div>
  );
}
