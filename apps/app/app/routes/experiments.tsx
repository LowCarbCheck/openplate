/**
 * Generic N=1 Self-Experiments (`/experiments`, M7 Spec 06).
 *
 * Lets a person test any food or habit they choose using a coin-flip schedule,
 * a leave-out window, or a retest window, mark daily adherence, and inspect
 * raw descriptive outcome counts from their own check-ins. Deliberately ships
 * ZERO named disease, intolerance, or medication templates.
 */
import { useState, type FormEvent, type ReactElement } from 'react';
import { useRevalidator, useSearchParams } from 'react-router';
import type { Route } from './+types/experiments';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { ChoiceChip } from '#app/components/choice-chip';
import { EmptyPanel } from '#app/components/empty-panel';
import { Figures } from '#app/components/figures';
import { PageColumn, PageSplit } from '#app/components/page-frame';
import { PageIntro } from '#app/components/page-intro';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { SectionEyebrow } from '#app/components/typography';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import {
  EXPERIMENT_MODES,
  deleteLocalSelfExperiment,
  getLocalProfileGoals,
  listLocalBodyCheckins,
  listLocalSelfExperiments,
  putLocalSelfExperiment,
  resolveLocalTimezone,
  type ExperimentDayAdherence,
  type ExperimentMode,
  type LocalSelfExperiment,
} from '#app/lib/local-store';
import { formatDayLabel } from '#app/lib/format-day-label';
import { buildExperimentSchedule, summarizeSelfExperiment } from '#app/lib/self-experiments';
import { randomUuid } from '#app/lib/uuid';
import { todayInTimezone } from '#app/lib/user-days';
import { cn } from '#app/lib/utils';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: metaTitle(metaLanguage(matches), 'meta.experiments') },
];

export const handle = {
  title: 'Self-experiments',
  titleKey: 'experiments.title',
  backTo: '/trends',
};

const DURATION_OPTIONS = [6, 8, 10, 14] as const;

const MODE_LABEL_KEYS = {
  coin_flip: 'experiments.modes.coin_flip',
  leave_out: 'experiments.modes.leave_out',
  retest: 'experiments.modes.retest',
} as const satisfies Record<ExperimentMode, string>;

export async function loader() {
  return {};
}

export async function clientLoader() {
  const profile = await getLocalProfileGoals();
  const timezone = resolveLocalTimezone(profile);
  const today = todayInTimezone(timezone);
  const [experiments, bodyCheckins] = await Promise.all([listLocalSelfExperiments(), listLocalBodyCheckins()]);
  return { today, experiments, bodyCheckins };
}
clientLoader.hydrate = true as const;

export function HydrateFallback(): ReactElement {
  const { t } = useTranslation();
  return (
    <output
      className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground md:mx-0 md:py-0 md:text-left"
      aria-live="polite"
    >
      {t('experiments.loading')}
    </output>
  );
}

export default function ExperimentsRoute({ loaderData }: Route.ComponentProps): ReactElement {
  const { t, i18n } = useTranslation();
  const revalidator = useRevalidator();
  const [searchParams] = useSearchParams();
  const { today, experiments, bodyCheckins } = loaderData;

  const [title, setTitle] = useState(() => searchParams.get('subject') ?? '');
  const [mode, setMode] = useState<ExperimentMode>('coin_flip');
  const [durationDays, setDurationDays] = useState<number>(8);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeExperiments = experiments.filter((item) => item.status === 'active');
  const completedExperiments = experiments.filter((item) => item.status === 'completed');

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = title.trim();
    if (trimmed === '') return;
    const now = Date.now();
    const seed = now % 2_147_483_647;
    const schedule = buildExperimentSchedule({
      startDayKey: today,
      durationDays,
      mode,
      seed,
    });
    const experiment: LocalSelfExperiment = {
      id: randomUuid(),
      title: trimmed,
      mode,
      targetSignal: searchParams.get('signal'),
      startDayKey: today,
      durationDays,
      seed,
      schedule,
      adherence: {},
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    await putLocalSelfExperiment(experiment);
    setTitle('');
    await revalidator.revalidate();
  }

  async function handleSetAdherence(
    experiment: LocalSelfExperiment,
    dayKey: string,
    next: ExperimentDayAdherence,
  ): Promise<void> {
    await putLocalSelfExperiment({
      ...experiment,
      adherence: { ...experiment.adherence, [dayKey]: next },
      updatedAt: Date.now(),
    });
    await revalidator.revalidate();
  }

  async function handleComplete(experiment: LocalSelfExperiment): Promise<void> {
    await putLocalSelfExperiment({
      ...experiment,
      status: 'completed',
      updatedAt: Date.now(),
    });
    await revalidator.revalidate();
  }

  async function handleDelete(id: string): Promise<void> {
    await deleteLocalSelfExperiment(id);
    await revalidator.revalidate();
  }

  async function handleCopyTally(experimentId: string, text: string): Promise<void> {
    await navigator.clipboard.writeText(text);
    setCopiedId(experimentId);
  }

  function renderExperimentCard(experiment: LocalSelfExperiment): ReactElement {
    const tally = summarizeSelfExperiment({ experiment, bodyCheckins });
    const scheduledDays = Object.entries(experiment.schedule).toSorted(([left], [right]) => left.localeCompare(right));
    return (
      <Card key={experiment.id} data-slot="experiment-card">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div className="min-w-0 space-y-1">
            <CardTitle>{experiment.title}</CardTitle>
            <CardDescription>
              <Figures text={t(MODE_LABEL_KEYS[experiment.mode])} />
              {' · '}
              <span className="whitespace-nowrap tabular-nums">
                {formatDayLabel(experiment.startDayKey, i18n.language)}
              </span>
              {' · '}
              <Figures text={t('experiments.durationDays', { count: experiment.durationDays })} />
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-2 -mt-2 shrink-0 text-muted-foreground"
            aria-label={t('experiments.delete')}
            onClick={() => void handleDelete(experiment.id)}
          >
            <BrandIcon name="trash" />
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-muted/50 p-3 text-sm leading-relaxed md:p-4">
            <span>
              <Figures text={tally.shareCardLine} />
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyTally(experiment.id, tally.shareCardLine)}
            >
              <BrandIcon name="copy" />
              {copiedId === experiment.id ? t('experiments.copied') : t('experiments.copyResult')}
            </Button>
          </div>

          <ul className="divide-y divide-border">
            {scheduledDays.map(([dayKey, assignment]) => {
              const adherence = experiment.adherence[dayKey];
              return (
                <li key={dayKey} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm md:py-3">
                  <div className="flex items-center gap-2">
                    <span className="w-24 shrink-0 text-[13px] tabular-nums md:text-sm">
                      {formatDayLabel(dayKey, i18n.language)}
                    </span>
                    <span
                      className={cn(
                        'border px-2 py-0.5 text-xs font-medium',
                        assignment === 'test' ?
                          'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-muted text-muted-foreground',
                      )}
                    >
                      {assignment === 'test' ? t('experiments.testDay') : t('experiments.controlDay')}
                    </span>
                  </div>
                  <div className="flex gap-1.5 md:gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={adherence === 'followed' ? 'picked' : 'outline'}
                      onClick={() => void handleSetAdherence(experiment, dayKey, 'followed')}
                    >
                      {t('experiments.followed')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={adherence === 'skipped' ? 'picked' : 'outline'}
                      onClick={() => void handleSetAdherence(experiment, dayKey, 'skipped')}
                    >
                      {t('experiments.skipped')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {experiment.status === 'active' && (
            <Button type="button" variant="outline" onClick={() => void handleComplete(experiment)}>
              <BrandIcon name="check" />
              {t('experiments.markComplete')}
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <PageColumn width="full" data-slot="experiments-page" className="space-y-6 md:space-y-8">
      {/* With no test yet, the empty panel says this from `md`. */}
      <PageIntro icon="experiments" className={cn(experiments.length === 0 && 'md:hidden')}>
        <p>{t('experiments.subtitle')}</p>
      </PageIntro>

      <PageSplit
        aside={
          <Card>
            {/* The side column's cards have less padding; the titles of the row still stand on one line. */}
            <CardHeader className="min-[75rem]:pt-6">
              <CardTitle>{t('experiments.newHeading')}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={(event) => void handleCreate(event)} className="space-y-5 md:space-y-6">
                <div className="space-y-1.5">
                  <Label htmlFor="experiment-subject">{t('experiments.subjectLabel')}</Label>
                  <Input
                    id="experiment-subject"
                    value={title}
                    maxLength={120}
                    placeholder={t('experiments.subjectPlaceholder')}
                    required
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </div>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{t('experiments.modeLabel')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {EXPERIMENT_MODES.map((candidate) => (
                      <ChoiceChip key={candidate} isPressed={mode === candidate} onClick={() => setMode(candidate)}>
                        <Figures text={t(MODE_LABEL_KEYS[candidate])} />
                      </ChoiceChip>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{t('experiments.durationLabel')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {DURATION_OPTIONS.map((days) => (
                      <ChoiceChip key={days} isPressed={durationDays === days} onClick={() => setDurationDays(days)}>
                        <Figures text={t('experiments.durationDays', { count: days })} />
                      </ChoiceChip>
                    ))}
                  </div>
                </fieldset>

                <Button type="submit" className="w-full sm:w-auto">
                  {t('experiments.start')}
                </Button>
              </form>
            </CardContent>
          </Card>
        }
        main={
          <>
            {experiments.length === 0 && (
              <EmptyPanel variant="page" icon="experiments" title={t('experiments.empty')} className="max-md:hidden">
                {t('experiments.subtitle')}
              </EmptyPanel>
            )}
            <div className={cn('space-y-3', experiments.length === 0 && 'md:hidden')}>
              {/* From `md` it names one of two lists. With one list it only pushes the card under the one beside it. */}
              <SectionEyebrow as="h2" className={cn(completedExperiments.length === 0 && 'md:sr-only')}>
                {t('experiments.activeHeading')}
              </SectionEyebrow>
              {activeExperiments.length === 0 ?
                <EmptyPanel icon="experiments" className="border bg-card">
                  {t('experiments.empty')}
                </EmptyPanel>
              : <div className="space-y-3 md:space-y-4">{activeExperiments.map(renderExperimentCard)}</div>}
            </div>

            {completedExperiments.length > 0 && (
              <div className="space-y-4 md:space-y-3">
                <SectionEyebrow as="h2">{t('experiments.completedHeading')}</SectionEyebrow>
                <div className="space-y-4">{completedExperiments.map(renderExperimentCard)}</div>
              </div>
            )}
          </>
        }
      />
    </PageColumn>
  );
}
