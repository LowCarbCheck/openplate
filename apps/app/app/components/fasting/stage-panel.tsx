/**
 * "What is happening in my body right now", the three renderings of
 * `models/fasting-stages`: the three lines under the elapsed figure on the
 * active card, the collapsed list of all six stages under it, and the same
 * list open, as the card in the desktop's side column.
 *
 * ALL ARE PROP-DRIVEN. No clock, no store, no hook beyond `useTranslation`,
 * so `tests/unit/fasting-route.test.ts` can render each one under
 * `renderToStaticMarkup` and read the copy back.
 *
 * THE HEDGE IS NOT DECORATION. It appears under the stage name AND again at
 * the top of the list, because the hours are population averages and someone
 * eating low carb moves through the early stages sooner, sometimes by hours.
 * Saying it once, far from the figure it qualifies, is how a screen ends up
 * implying a measurement it never took (DESIGN.md section 10.1).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { formatClockTime } from '#app/lib/format-clock-time';
import { cn } from '#app/lib/utils';
import {
  FASTING_STAGES,
  HEDGE_KEY,
  isFreshStage,
  nextStageAfter,
  stageAt,
  stageEnteredAtMs,
} from '#app/models/fasting-stages';
import { BrandIcon } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';
import { LIST_INSET_CLASS } from '#app/components/list-row';
import { Card, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';

export interface StageLinesProps {
  /** ms fasted so far, the one input that picks the stage. */
  elapsedMs: number;
  /** The instant the fast counts from, used to date the stage boundary. */
  startAtMs: number;
  /** The profile time zone the clock label is written in. */
  timezone: string;
  /** The active language, for the clock format. */
  language: string;
}

/**
 * The stage block on the active card: a name line, the hedge, and what comes
 * next.
 *
 * The name line becomes "Entered rising ketones at 12:04" for the first hour
 * of a stage and then settles back to the bare name. `fed` is never fresh (see
 * `isFreshStage`), so the flourish cannot fire on the opening hour of every
 * single fast and thereby mean nothing.
 */
export function StageLines({ elapsedMs, startAtMs, timezone, language }: StageLinesProps): ReactElement {
  const { t } = useTranslation();
  const stage = stageAt(elapsedMs);
  const next = nextStageAfter(stage);
  const name = t(stage.nameKey);

  return (
    <div className="space-y-1">
      <p className="text-sm font-medium md:text-lg md:font-semibold md:leading-snug">
        {isFreshStage(elapsedMs, stage) ?
          t('fasting.stages.entered', {
            name,
            time: formatClockTime(stageEnteredAtMs(startAtMs, stage), { timezone, language }),
          })
        : name}
      </p>
      {/* From 1200 px the ladder stands beside this card and opens with the same sentence. */}
      <p className="text-xs text-muted-foreground md:text-sm min-[75rem]:hidden">{t(HEDGE_KEY)}</p>
      {/* Nothing after `extended`: `nextStageAfter` returns null there, so the
          card never promises a stage that does not exist. */}
      {next !== null && (
        <p className="text-xs text-muted-foreground md:text-sm">
          <Figures text={t('fasting.stages.next', { name: t(next.nameKey), hours: next.startsAtHours })} />
        </p>
      )}
    </div>
  );
}

export interface StageListProps {
  /** ms fasted so far; the stage containing it is the one marked current. */
  elapsedMs: number;
  className?: string;
}

/**
 * The whole ladder, as a `<details>` that is CLOSED by default.
 *
 * Closed because the six sentences are reference material, not the screen's
 * job: the person came to see a clock. A native disclosure rather than React
 * state so it works before hydration and carries its own keyboard and
 * assistive-technology behaviour.
 */
export function StageList({ elapsedMs, className }: StageListProps): ReactElement {
  const { t } = useTranslation();
  const current = stageAt(elapsedMs);

  return (
    <details
      className={cn('group border border-border/60 bg-card px-4 py-3 md:border-border md:px-(--card-pad)', className)}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center text-sm font-medium md:justify-between">
        {t('fasting.stages.listTitle')}
        <BrandIcon
          name="chevron-down"
          className="size-4 text-muted-foreground transition-transform group-open:rotate-180 max-md:hidden"
        />
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">{t(HEDGE_KEY)}</p>
      <ul className="mt-3 space-y-3">
        {FASTING_STAGES.map((stage) => (
          <li
            key={stage.id}
            // `aria-current` is how the list says "you are here" without
            // relying on the colour alone, which is the whole point of marking
            // it at all.
            aria-current={stage.id === current.id ? 'true' : undefined}
            className="space-y-0.5"
          >
            <p className="text-xs text-muted-foreground">
              <Figures text={t('fasting.stages.fromHours', { hours: stage.startsAtHours })} />
            </p>
            <p className={cn('text-sm font-medium', stage.id === current.id && 'text-primary')}>{t(stage.nameKey)}</p>
            <p className="text-xs text-muted-foreground">{t(stage.sentenceKey)}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}

export interface StageLadderCardProps {
  /** ms fasted so far, or null while no fast runs, which marks no stage. */
  elapsedMs: number | null;
  className?: string;
}

/**
 * The same six stages, open, one row each: the hour it starts at, the name and
 * the sentence. For a column that has the room (from 1200 px of window), where
 * a closed disclosure would be a line of text over an empty half of the page.
 */
export function StageLadderCard({ elapsedMs, className }: StageLadderCardProps): ReactElement {
  const { t } = useTranslation();
  const currentId = elapsedMs === null ? null : stageAt(elapsedMs).id;

  return (
    <Card data-slot="fasting-stage-ladder" className={className}>
      <CardHeader className="pb-4">
        <CardTitle>{t('fasting.stages.listTitle')}</CardTitle>
        <CardDescription>{t(HEDGE_KEY)}</CardDescription>
      </CardHeader>
      <ol className={LIST_INSET_CLASS}>
        {FASTING_STAGES.map((stage) => {
          const isCurrent = stage.id === currentId;
          return (
            <li
              key={stage.id}
              aria-current={isCurrent ? 'true' : undefined}
              className={cn('space-y-0.5 px-(--card-pad) py-3', isCurrent && 'bg-primary/5')}
            >
              <div className="flex items-baseline justify-between gap-3">
                <p className={cn('text-sm font-medium', isCurrent && 'font-semibold text-primary')}>
                  {t(stage.nameKey)}
                </p>
                <p className="shrink-0 text-xs text-muted-foreground">
                  <Figures text={t('fasting.stages.fromHours', { hours: stage.startsAtHours })} />
                </p>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{t(stage.sentenceKey)}</p>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
