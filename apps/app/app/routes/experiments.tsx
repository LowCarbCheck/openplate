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
import { Check, Copy, Trash2 } from 'lucide-react';

import { RouteErrorBoundary } from '#app/components/route-error-boundary';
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
  const [experiments, bodyCheckins] = await Promise.all([
    listLocalSelfExperiments(),
    listLocalBodyCheckins(),
  ]);
  return { today, experiments, bodyCheckins };
}
clientLoader.hydrate = true as const;

export function HydrateFallback(): ReactElement {
  const { t } = useTranslation();
  return (
    <output className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground" aria-live="polite">
      {t('experiments.loading')}
    </output>
  );
}

export default function ExperimentsRoute({ loaderData }: Route.ComponentProps): ReactElement {
  const { t } = useTranslation();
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
    const scheduledDays = Object.entries(experiment.schedule).toSorted(([left], [right]) =>
      left.localeCompare(right),
    );
    return (
      <Card key={experiment.id} data-slot="experiment-card">
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="text-base">{experiment.title}</CardTitle>
            <CardDescription>
              {t(MODE_LABEL_KEYS[experiment.mode])} · {experiment.startDayKey} ({experiment.durationDays}d)
            </CardDescription>
          </div>
          <div className="flex items-center gap-1">
            {experiment.status === 'active' && (
              <Button type="button" variant="outline" size="sm" onClick={() => void handleComplete(experiment)}>
                <Check className="h-4 w-4" aria-hidden="true" />
                {t('experiments.markComplete')}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t('experiments.delete')}
              onClick={() => void handleDelete(experiment.id)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border border-border bg-muted/40 p-3 text-sm">
            <span className="tabular-nums">{tally.shareCardLine}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyTally(experiment.id, tally.shareCardLine)}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {copiedId === experiment.id ? t('experiments.copied') : t('experiments.copyResult')}
            </Button>
          </div>

          <ul className="divide-y divide-border">
            {scheduledDays.map(([dayKey, assignment]) => {
              const adherence = experiment.adherence[dayKey];
              return (
                <li key={dayKey} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs tabular-nums">{dayKey}</span>
                    <span
                      className={cn(
                        'border px-2 py-0.5 text-xs font-medium',
                        assignment === 'test'
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-muted text-muted-foreground',
                      )}
                    >
                      {assignment === 'test' ? t('experiments.testDay') : t('experiments.controlDay')}
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={adherence === 'followed' ? 'default' : 'outline'}
                      onClick={() => void handleSetAdherence(experiment, dayKey, 'followed')}
                    >
                      {t('experiments.followed')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={adherence === 'skipped' ? 'default' : 'outline'}
                      onClick={() => void handleSetAdherence(experiment, dayKey, 'skipped')}
                    >
                      {t('experiments.skipped')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    );
  }

  return (
    <div data-slot="experiments-page" className="mx-auto max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('experiments.newHeading')}</CardTitle>
          <CardDescription>{t('experiments.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void handleCreate(event)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="experiment-subject">{t('experiments.subjectLabel')}</Label>
              <Input
                id="experiment-subject"
                value={title}
                maxLength={120}
                placeholder={t('experiments.subjectPlaceholder')}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('experiments.modeLabel')}</legend>
              <div className="flex flex-wrap gap-2">
                {EXPERIMENT_MODES.map((candidate) => (
                  <button
                    key={candidate}
                    type="button"
                    aria-pressed={mode === candidate}
                    onClick={() => setMode(candidate)}
                    className={cn(
                      'min-h-10 border px-3 py-1.5 text-sm font-medium transition-colors',
                      mode === candidate
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-muted',
                    )}
                  >
                    {t(MODE_LABEL_KEYS[candidate])}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('experiments.durationLabel')}</legend>
              <div className="flex flex-wrap gap-2">
                {DURATION_OPTIONS.map((days) => (
                  <button
                    key={days}
                    type="button"
                    aria-pressed={durationDays === days}
                    onClick={() => setDurationDays(days)}
                    className={cn(
                      'min-h-10 border px-3 py-1.5 text-sm font-medium tabular-nums transition-colors',
                      durationDays === days
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-muted',
                    )}
                  >
                    {days}d
                  </button>
                ))}
              </div>
            </fieldset>

            <Button type="submit" disabled={title.trim() === ''}>
              {t('experiments.start')}
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {t('experiments.activeHeading')}
        </h2>
        {activeExperiments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('experiments.empty')}</p>
        ) : (
          activeExperiments.map(renderExperimentCard)
        )}
      </div>

      {completedExperiments.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {t('experiments.completedHeading')}
          </h2>
          {completedExperiments.map(renderExperimentCard)}
        </div>
      )}
    </div>
  );
}
