/**
 * The Overview tab (M239/06): the chosen range's summary strip, then the
 * streak, weekly recap and weight cards, in that order. It had three doors
 * into the other tabs under the summary; the tab strip one card above names the
 * same three pages, so they went (2026-12-23).
 *
 * Moved out of `trends.tsx` so the route module stays a dispatcher between tabs
 * rather than growing a fourth screen's worth of JSX inline, the same split `GoalTabContent`/`MealsTabContent` already use for
 * their own tabs.
 */
import type { ReactElement } from 'react';
import type { WeightChartPoint } from '#app/components/weight/weight-trend-chart';
import type { RangeSummary } from '#app/lib/range-summary';
import type { WeeklyRecap } from '#app/lib/trend-recap';
import type { WeeklyWeightChange } from '#app/lib/trend-weight';
import type { EatingWindow } from '#app/lib/trend-eating-window';
import type { LocalActivityMark } from '#app/lib/local-store';
import type { WeightUnit } from '#app/lib/weight-units';
import { ActivityStreakCard } from '#app/components/gamification/activity-streak-card';
import { PageSplit } from '#app/components/page-frame';
import { WIDE_CLASS } from '#app/components/trends/insights-grid';
import { RangeSummaryCard } from '#app/components/trends/range-summary-card';
import { WeeklyRecapCard } from '#app/components/trends/weekly-recap-card';
import { WeightProgressCard } from '#app/components/trends/weight-progress-card';

/**
 * @param summary - the chosen range's aggregated figures (`computeRangeSummary`).
 * @param range - the active day range, named in the summary's title.
 * @param marks - every local activity mark, for the streak card.
 * @param today - the caller's current local date.
 * @param gamificationHidden - whether the streak/awards surfaces are switched off.
 * @param recap - this week vs. last week (`computeWeeklyRecap`), the weekly recap card's input.
 * @param weight - this week's raw weight change, or null.
 * @param eatingWindow - this week's median eating window, or null.
 * @param goals - the ceiling/floor the recap card's optional lines gate on.
 * @param weightWindow - the 13-week weigh-in series for the weight card's chart.
 * @param targetWeightKg - the user's target weight, or null.
 * @param todayWeightKg - today's weigh-in, or null.
 * @param weightUnit - the reader's display unit.
 */
export function OverviewTabContent({
  summary,
  range,
  marks,
  today,
  gamificationHidden,
  recap,
  weight,
  eatingWindow,
  goals,
  weightWindow,
  targetWeightKg,
  todayWeightKg,
  weightUnit,
}: {
  summary: RangeSummary;
  range: number;
  marks: readonly LocalActivityMark[];
  today: string;
  gamificationHidden: boolean;
  recap: { current: WeeklyRecap; previous: WeeklyRecap };
  weight: WeeklyWeightChange | null;
  eatingWindow: EatingWindow | null;
  goals: { netCarbsCeiling: number | null; proteinFloor: number | null };
  weightWindow: WeightChartPoint[];
  targetWeightKg: number | null;
  todayWeightKg: number | null;
  weightUnit: WeightUnit;
}): ReactElement {
  return (
    <>
      {/* This week stands in the main column, and the range with the streak beside it. A phone reads the range first. */}
      <div className={WIDE_CLASS}>
        <PageSplit
          className="min-[75rem]:items-stretch"
          aside={
            <>
              <RangeSummaryCard summary={summary} range={range} className="min-[75rem]:flex-1" />
              {/* The ACTIVITY streak (M235/06), the same number `/dashboard` shows,
                  derived from the same marks by the same function. The card is also
                  the only door to `/awards`, and both go together when the person
                  has switched these surfaces off. */}
              <ActivityStreakCard marks={marks} today={today} hidden={gamificationHidden} />
            </>
          }
          main={
            <WeeklyRecapCard
              current={recap.current}
              previous={recap.previous}
              weight={weight}
              eatingWindow={eatingWindow}
              goals={goals}
            />
          }
        />
      </div>

      {/* The body story is its own chapter: the chart moved here from
          `/settings/profile`, which keeps the entry form and the weigh-in
          list. */}
      <div className={WIDE_CLASS}>
        <WeightProgressCard
          points={weightWindow}
          targetWeightKg={targetWeightKg}
          today={today}
          todayWeightKg={todayWeightKg}
          weightUnit={weightUnit}
        />
      </div>
    </>
  );
}
