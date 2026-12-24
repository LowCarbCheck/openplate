/**
 * The four practice-level figures above the history list: how many fasts are
 * finished, the longest one, the day streak and the hours in the last seven
 * days. Every number comes from `selectFastingStats`; this file only lays them
 * out.
 *
 * THE STREAK IS THE ONLY CONDITIONAL FIGURE. Zero completed fasts and zero
 * hours are facts about a new device and read as an empty row waiting to fill.
 * A "0 day streak" is different: it is the app telling somebody they are on
 * nothing, which is exactly the grading DESIGN.md section 10.1 forbids. It
 * appears at 1 and disappears again rather than counting down to zero.
 *
 * NOTHING AMBER. There is no threshold here that a person can be under, so
 * there is no state for a warning colour to describe.
 *
 * TWO SHAPES. A block of two columns, or four from `sm`, where the card is as
 * wide as the page. In the side column, from 1200 px of window, a list: the
 * label at the left, its figure at the right, a hairline between two rows. The
 * German labels take three lines over a figure in a cell of 140 px, and one
 * line in a row of 300.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { SECTION_EYEBROW_CLASS } from '#app/components/typography';
import { Card, CardContent } from '#app/components/ui/card';
import { cn } from '#app/lib/utils';
import { formatFastDuration } from '#app/models/fasting';
import type { FastingStats } from '#app/models/fasting-stats';

export interface FastingStatsRowProps {
  /** The derived figures. The caller owns the clock they were derived against. */
  stats: FastingStats;
  /** The card's place on the page. */
  className?: string;
}

/** One figure and its label: the label is the section label recipe, the figure the stat figure. */
function StatFigure({ figure, label }: { figure: string; label: string }): ReactElement {
  return (
    // `justify-end` on a stretched grid cell: a label that wraps to two lines
    // in German used to push its own figure down while its neighbour's stayed
    // up, so the four values never shared a line. Pinning the value to the
    // bottom of the cell lines them all up whatever the label does.
    <div className="flex h-full flex-col justify-end gap-0.5 min-[75rem]:flex-row min-[75rem]:items-baseline min-[75rem]:justify-between min-[75rem]:gap-4 min-[75rem]:py-3">
      <dt
        className={cn(
          SECTION_EYEBROW_CLASS,
          'min-[75rem]:font-body min-[75rem]:text-sm min-[75rem]:font-normal min-[75rem]:normal-case min-[75rem]:tracking-normal',
        )}
      >
        {label}
      </dt>
      <dd className="text-xl font-semibold font-mono tabular-nums md:whitespace-nowrap md:text-2xl min-[75rem]:text-lg">
        {figure}
      </dd>
    </div>
  );
}

/**
 * The row. Renders `null` for nothing, there is always at least the completed
 * count, so an empty state here is the history card's job rather than this
 * one's.
 */
export function FastingStatsRow({ stats, className }: FastingStatsRowProps): ReactElement {
  const { t, i18n } = useTranslation();
  const hours = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(stats.hoursLast7Days);

  return (
    <Card data-slot="fasting-stats" className={className}>
      <CardContent className="p-5 sm:p-6 min-[75rem]:px-(--card-pad) min-[75rem]:py-2">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:max-lg:grid-cols-2 lg:max-[75rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)] min-[75rem]:grid-cols-1 min-[75rem]:gap-0 min-[75rem]:divide-y min-[75rem]:divide-border">
          <StatFigure figure={String(stats.completedCount)} label={t('fasting.stats.completed')} />
          {/* Nothing finished yet is "0 h", the unit every later answer has, and not the "0 min" of a fast just begun. */}
          <StatFigure
            figure={
              stats.longestMs === 0 ?
                t('fasting.duration.hoursOnly', { hours: 0 })
              : formatFastDuration(stats.longestMs, t)
            }
            label={t('fasting.stats.longest')}
          />
          {stats.currentStreakDays >= 1 && (
            <StatFigure figure={String(stats.currentStreakDays)} label={t('fasting.stats.streak')} />
          )}
          <StatFigure figure={hours} label={t('fasting.stats.week')} />
        </dl>
      </CardContent>
    </Card>
  );
}
