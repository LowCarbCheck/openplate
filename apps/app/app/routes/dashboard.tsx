/**
 * Overview, the app home (M134).
 *
 * Three PERMANENT modules: one brand hero answering "where does today stand,
 * and how do I add to it", then a 7-day habit tile and a weight tile, each of
 * which links once to the screen that owns the detail. `/diary` remains today's
 * DETAIL; `/trends` remains the history. This route owns no data of its own ,
 * every figure below is derived from an existing aggregate.
 *
 * Plus exactly ONE conditional strip: `FastStrip` (M132), present only while a
 * fast is scheduled or running. The page's budget is one phone screen with no
 * scroll and the three permanent modules already spend it (~320 px hero + 16 px
 * gap + ~155 px glance row ≈ the ~491 px content area of a 375x667 phone), so
 * the strip's ~57 px plus its 16 px gap means the page scrolls by ~73 px WHILE
 * A FAST EXISTS and not otherwise. That cost is accepted on two grounds: the
 * common case is untouched, and the strip sits ABOVE the glance row so what
 * falls below the fold is the bottom of the weight tile rather than the fast ,
 * an active fast is the only time-sensitive fact on the screen, and the thing
 * that has to be scrolled to should be the thing that is not moving.
 *
 * That arithmetic used to be the standing argument against a FOURTH module and
 * against putting the adherence grid here: a third glance tile would orphan a
 * 2+1 row and cost a full ~120 px, which is a different order of expense from a
 * strip. The owner OVERRULED that on 2026-09-10. The 13-week grid from
 * `/trends` now also renders here, near the top, as `StreakGridCard`, and the
 * page scrolls. The argument above is kept as the record of what the cost was,
 * not as a rule: the grid is the record of showing up, and the owner's call is
 * that it is worth a scroll on the screen people open first. The two grids are
 * fed from ONE selection (`#app/lib/adherence-grid-days`) so they can never
 * disagree about a day.
 *
 * The glance row is one column on a phone and two from `sm`, which costs the
 * page another tile's height below 640 px. See that row's own comment for what
 * half a 360 px screen did to the week tile's weekday labels.
 *
 * ON A DESKTOP IT IS ONE BOARD (2026-12-24). From 1200 px of window the page
 * has the two columns of the diary (`PageSplit`), in the same place, 32 px
 * apart: today and the doors at the left, the record at the right. Both rows
 * of the board end on one line. See `BOARD_CLASS`.
 */
import type { ReactElement } from 'react';
import type { Route } from './+types/dashboard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandIcon, type BrandIconName } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';
import { IconTile } from '#app/components/icon-tile';
import { Link } from '#app/components/link';
import { CONFIG } from '#app/config';
import {
  computeDailyTotals,
  computeDailyTotalsInRange,
  getLocalBodyMetrics,
  getLocalProfileGoals,
  listLocalActivityMarks,
  listLocalFoodLogs,
  listLocalWeightEntries,
  resolveLocalTimezone,
} from '#app/lib/local-store';
import type { ReproductiveStatus } from '#app/lib/local-store';
import { shiftDate, todayInTimezone } from '#app/lib/user-days';
import { selectRepeatYesterday } from '#app/lib/copy-day';
import type { RepeatYesterdayOffer } from '#app/lib/copy-day';
import { computeDayGaps, dayVerdict } from '#app/lib/macro-gaps';
import { effectiveEatingStyle, lensForStyle } from '#app/lib/eating-style';
import type { EatingStyleLens } from '#app/lib/eating-style';
import {
  computeReferenceProteinFloor,
  selectLatestWeighInKg,
  selectMissingReferenceDate,
} from '#app/models/body-metrics';
import { resolveAdherenceGoals } from '#app/lib/adherence-goals';
import { readNutrientReferenceBasis } from '#app/lib/nutrient-reference-basis-client';
import type { MissingReferenceDate } from '#app/lib/macro-gaps';
import { formatDayLabel } from '#app/lib/format-day-label';
import { fromKg, roundWeightForDisplay, formatKgForDisplay } from '#app/lib/weight-units';
import type { WeightUnit } from '#app/lib/weight-units';
import { readStoredWeightUnit } from '#app/lib/weight-unit-preference';
import { FOCUS_RING_CLASS, FOCUS_RING_INSET_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';
import { EMPTY_DAY_SUMMARY } from '#app/models/food-log-summary';
import type { DaySummary } from '#app/models/food-log-summary';
import { buildDayRidge } from '#app/models/day-ridge';
import type { DayRidge as DayRidgeModel } from '#app/models/day-ridge';
import { computeWeightGlance } from '#app/models/dashboard';
import type { WeightGlance } from '#app/models/dashboard';
import { GRID_WEEKS, selectAdherenceGridDays } from '#app/lib/adherence-grid-days';
import { buildAdherenceGrid } from '#app/models/adherence-grid';
import type { AdherenceGoals, AdherenceGrid as AdherenceGridModel } from '#app/models/adherence-grid';
import { deriveActivityStreak, isGamificationHidden } from '#app/lib/gamification/surfaces';
import { dismissInsightsHint, isInsightsHintDismissed } from '#app/lib/insights-hint';
import { WhatsNewCard } from '#app/components/whats-new-card';
import { IntakeComposer } from '#app/components/intake/intake-composer';
import { ADD_DESCRIBE_PATH } from '#app/lib/intake-hrefs';
import { RepeatYesterdayRow } from '#app/components/repeat-yesterday-door';
import { FastStrip } from '#app/components/fast-strip';
import { PageColumn } from '#app/components/page-frame';
import { PlateGlyph } from '#app/components/plate-glyph';
import { PulseTileSlot } from '#app/components/pulse-tile';
import { StreakGridCard } from '#app/components/dashboard/streak-grid-card';
import { AwardNote } from '#app/components/gamification/award-note';
import { ReproductiveStatusPromptBanner } from '#app/components/reproductive-status-prompt-banner';
import { DayRidge } from '#app/components/day-ridge';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { SectionEyebrow } from '#app/components/typography';
import { DayBudgetRows } from '#app/components/day-budget-rows';
import { DayBudgetLead } from '#app/components/day-budget-lead';
import { buildDayBudgetRows } from '#app/lib/day-budget-rows';
import { buildHeroLead } from '#app/lib/day-hero-lead';
import { effectiveMainGoal } from '#app/lib/main-goal';
import type { MainGoalId } from '#app/lib/main-goal';
import { DayVerdictChip } from '#app/components/day-summary-details';
import { MIN_TREND_DAYS } from '#app/components/trends/sparse-trend-notice';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#app/components/ui/card';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

// Title via the pure `meta-title` seam, with the language read off the ROOT
// loader through `matches`, never the i18next singleton (see `meta-title.ts`).
export const meta: Route.MetaFunction = ({ matches }) => [
  { title: metaTitle(metaLanguage(matches), 'meta.dashboard') },
];

export const handle = {
  // `title` stays as the untranslated fallback for any consumer that reads the
  // handle outside a React tree (where `t` isn't available).
  title: 'Overview',
  titleKey: 'dashboard.title',
};

/** The strip's width, and the window the week tile and the weight delta share. */
const WEEK_DAYS = 7;

/** The one link style this page uses to hand the user on to the screen that owns the detail. */
const HANDOFF_LINK_CLASS =
  'inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline md:min-h-0';

/**
 * The board. Below `sm` every part is a line of its own, in document order.
 * From `sm` it is two equal columns, and from 1200 px it is the diary's two
 * columns, so the seam between them is on the same x on both screens. Between
 * `md` and `lg` the week is the wider of its row: half the frame there gave its
 * seven weekday names 159 px, and they stood 3 px apart and beside their bars.
 *
 * There the rows are the streak, the week, the award note, the running fast,
 * and the doors with the weight. Today stands beside the first two, and the
 * week's row takes the height they lack. The rows below 1200 px have a gap; here
 * each part carries its own distance, so a row with no note in it is nothing.
 */
const BOARD_CLASS =
  'grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-8 md:max-lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] min-[75rem]:grid-cols-[minmax(0,1fr)_21.25rem] min-[75rem]:grid-rows-[auto_1fr] min-[75rem]:gap-y-0';

/**
 * The award note and the running fast: a whole line under today, never above
 * it. Both are read after the first paint, so what they push is the doors and
 * not the day's figures.
 */
const BOARD_NOTE_CLASS = 'sm:col-span-2 lg:max-[75rem]:-order-1 min-[75rem]:mt-8';

/** A card of the record column, with the padding every side column has. */
const BOARD_SIDE_CLASS = 'min-[75rem]:col-start-2 min-[75rem]:[--card-pad:1.25rem]';

/**
 * A door to another screen: the pantry (M233/02), the check-in and the label
 * check.
 *
 * A quiet row, NOT a second `surface-brand` card and not a filled button: this
 * page already has exactly one hero (DESIGN.md §2). The door is the screen's
 * own icon on a neutral tile, a headline and one line, which is enough to say
 * what it is for without competing with the control it sits under.
 *
 * On a phone each door has an edge of its own. From `md` they are rows of one
 * card with a hairline between them, and the card draws the edge.
 */
function ScreenDoor({
  to,
  icon,
  title,
  line,
  className,
}: {
  to: string;
  icon: BrandIconName;
  title: string;
  line: string;
  className?: string;
}): ReactElement {
  return (
    <Link
      to={to}
      className={cn(
        'flex w-full items-start gap-3 border border-border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-primary/5',
        'md:flex-1 md:items-center md:border-0 md:px-(--card-pad) md:[&:not(:first-child)]:border-t',
        FOCUS_RING_INSET_CLASS,
        className,
      )}
    >
      <IconTile name={icon} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{line}</span>
      </span>
      <BrandIcon name="arrow-right" className="size-4 shrink-0 self-center text-muted-foreground" />
    </Link>
  );
}

/** Card padding for the two glance tiles: 16 px on a phone, and the card's own from `sm`. */
const GLANCE_HEADER_CLASS = 'p-4 pb-2 sm:p-(--card-pad) sm:pb-3';
const GLANCE_CONTENT_CLASS = 'p-4 pt-0 sm:p-(--card-pad) sm:pt-0';

////////////////////////////////////////////////////////////////////////////////
// Server loader, none needed (this route's data is entirely on-device)
////////////////////////////////////////////////////////////////////////////////

/**
 * The two facts the protein reference needs from this server: the core server
 * to ask for the instance's basis, and this server's own basis
 * (M263/04). The client loader asks for them once per tab at most, through
 * `readNutrientReferenceBasis`; after that an offline client-side navigation
 * still resolves without a `.data` fetch, matching `/diary` and `/trends`.
 */
export async function loader() {
  return { syncServerUrl: CONFIG.sync.syncServerUrl, nutrientReferenceBasis: CONFIG.nutrients.referenceBasis };
}

////////////////////////////////////////////////////////////////////////////////
// Client loader
////////////////////////////////////////////////////////////////////////////////

export interface DashboardData {
  today: string;
  hasLoggedToday: boolean;
  /** How many entries today holds, for the lead's scale line. Zero exactly when `hasLoggedToday` is false. */
  entryCount: number;
  /** Whether this device holds no food entry on any day, which is when a desktop opens with an invitation. */
  isDiaryEmpty: boolean;
  summary: DaySummary;
  goals: {
    netCarbsCeiling: number | null;
    proteinFloor: number | null;
    /**
     * The calorie target as it is DISPLAYED and compared against: the figure the
     * person typed in, plus the EFSA pregnancy or lactation addition when one
     * applies. The raw figure they typed is what storage and the goals page keep.
     */
    kcalTarget: number | null;
    /** The population reference protein floor, used only while `proteinFloor` is null. */
    proteinReferenceG: number;
    /** Which date would make both references follow the person's real stage, or null. */
    proteinReferenceMissingDate: MissingReferenceDate | null;
    /** The eating style's lens, which decides the day's one verdict. */
    lens: EatingStyleLens;
    /** Which metric leads the hero: the person's own pick, or the one the style's lens implies. */
    mainGoal: MainGoalId;
  };
  /**
   * The week tile's Budget Ridge (M216/01), seven days as one metric against
   * its goal. It replaced the dense habit-strip dots here; `/diary` still ships
   * the dots, which is where the dot metaphor is taught.
   */
  ridge: DayRidgeModel;
  /**
   * The 13-week goal grid, the same model `/trends` draws (owner's call,
   * 2026-09-10, see this file's header). Built in the loader rather than
   * memoised in the component the way `/trends` does it, because that is this
   * page's own convention: `ridge` and `weight` are both built here too, which
   * keeps every component on this route presentational.
   */
  grid: AdherenceGridModel;
  /** The goals the grid graded each day against, carried so the card's readouts can name them. */
  adherenceGoals: AdherenceGoals;
  /**
   * The ACTIVITY streak for the grid card's header line, or null when the
   * person has switched the streak and the awards off, in which case the card
   * keeps the grid and drops the streak line (M235/06).
   */
  streak: number | null;
  /**
   * Whether the streak, the awards screen and the award note are switched off
   * (M235/06). Carried separately from `streak` because the NOTE reads the
   * store for itself (an award can become true between two renders, after a
   * sync pull), so it needs the switch rather than the number.
   */
  gamificationHidden: boolean;
  weight: WeightGlance;
  /** The stored reproductive status, or null. Read only: this page never writes it back. */
  reproductiveStatus: ReproductiveStatus | null;
  /** The stored pregnancy due date (`YYYY-MM-DD`), or null. */
  pregnancyDueDate: string | null;
  /** The stored lactation start date (`YYYY-MM-DD`), or null. */
  lactationStartDate: string | null;
  /**
   * Whether today is worth offering a whole-day repeat of yesterday (M217), and
   * with what counts. Null means the card renders exactly what it did before.
   */
  repeatYesterday: RepeatYesterdayOffer | null;
  /**
   * Whether the one-time door to Insights should render (M239/06): the person
   * has logged at least `MIN_TREND_DAYS` of the last 7 days (the same window
   * `ridge` already summarizes) AND has not waved it away on this device
   * before. Decided here, not in the component, so a dismissal recorded on a
   * PRIOR load already keeps the card gone across a reload without a second
   * localStorage read at render time.
   */
  showInsightsHint: boolean;
}

/**
 * Whether this device has already waved away the Insights hint.
 *
 * Empty (never dismissed) outside a browser, the same guard `diary.tsx`'s own
 * `readDismissedHints` uses for its per-slot hint, and for the same reason:
 * this runs in the client loader, which never sees a server.
 */
function isInsightsHintDismissedOnDevice(): boolean {
  if (globalThis.localStorage === undefined) return false;
  return isInsightsHintDismissed(globalThis.localStorage);
}

/** Records the Insights hint as dismissed on this device. A no-op outside a browser. */
function dismissInsightsHintOnDevice(): void {
  if (globalThis.localStorage === undefined) return;
  dismissInsightsHint(globalThis.localStorage);
}

export async function clientLoader({ serverLoader }: Route.ClientLoaderArgs): Promise<DashboardData> {
  const profile = await getLocalProfileGoals();
  const timezone = resolveLocalTimezone(profile);
  const today = todayInTimezone(timezone);

  const allLogs = await listLocalFoodLogs();
  const totalsForToday = computeDailyTotals(allLogs, today);

  const goals = {
    netCarbsCeiling: profile?.goalNetCarbsCeilingG ?? null,
    proteinFloor: profile?.goalProteinFloorG ?? null,
    kcalTarget: profile?.goalKcalTarget ?? null,
    // Which single verdict this account is graded by (M210). Derived here from
    // the stored style, or from the numbers for a profile written before the
    // style existed, so the card never has to know either rule.
    lens: lensForStyle(
      effectiveEatingStyle({
        goalNetCarbsCeilingG: profile?.goalNetCarbsCeilingG ?? null,
        goalKcalTarget: profile?.goalKcalTarget ?? null,
        goalProteinFloorG: profile?.goalProteinFloorG ?? null,
        eatingStyle: profile?.eatingStyle ?? null,
      }),
    ),
    // Which figure the hero leads with, the same read `/diary` makes: the
    // person's own pick, or the one the style's lens implies when they never
    // picked (`effectiveMainGoal`).
    mainGoal: effectiveMainGoal({
      goalNetCarbsCeilingG: profile?.goalNetCarbsCeilingG ?? null,
      goalKcalTarget: profile?.goalKcalTarget ?? null,
      goalProteinFloorG: profile?.goalProteinFloorG ?? null,
      eatingStyle: profile?.eatingStyle ?? null,
      mainGoal: profile?.mainGoal ?? null,
    }),
  };

  // ONE range query backs the ridge; the weight glance windows the same seven
  // days so "the last 7 days" means one thing on this page.
  const totalsWindow = computeDailyTotalsInRange(allLogs, {
    fromDate: shiftDate(today, -(WEEK_DAYS - 1)),
    toDate: today,
  });

  // Today is the window's last day, so its entry count is already counted.
  const todayWindowEntry = totalsWindow.find((day) => day.date === today);
  if (todayWindowEntry === undefined) throw new Error(`The seven-day window holds no entry for today (${today})`);

  const weightEntries = await listLocalWeightEntries();

  // A protein floor for someone who set none: scaled by their own latest
  // weigh-in, or by height and sex, and tagged `'default'` downstream so the
  // row reads as a reference rather than as a goal they chose.
  const bodyMetrics = await getLocalBodyMetrics();
  // The stage is resolved against `today`, the same device-local day key the
  // weigh-in glance windows, so every figure on this page agrees about what day
  // it is. With no date on file both resolvers answer null and the references
  // fall back to the largest figure for the status, which is what they did
  // before a date could be recorded at all.
  // The energy addition lands on the target the person TYPED IN, and only when
  // they typed one. Nothing is written back: `goalKcalTarget` in the store is
  // still their own figure. The resolved stage comes back with it, so the
  // protein reference below reads the same stage the calories did.
  const { goals: adherenceGoals, stage, kcalTarget } = resolveAdherenceGoals({ goals, bodyMetrics, today });
  const proteinReferenceG = computeReferenceProteinFloor({
    ...stage,
    latestWeighInKg: selectLatestWeighInKg(weightEntries),
    heightCm: bodyMetrics.heightCm,
    biologicalSex: bodyMetrics.biologicalSex,
    birthYear: bodyMetrics.birthYear,
    currentYear: Number(today.slice(0, 4)),
    // The instance's basis, resolved as the vitamin and mineral rows resolve
    // theirs (`nutrient-reference-basis-client.ts`): DGE by age and sex, or
    // EFSA's 0.83 g/kg.
    nutrientReferenceBasis: await readNutrientReferenceBasis(serverLoader),
  }).grams;

  // The grid's own window: 13 whole Monday to Sunday columns, selected through
  // the seam `/trends` uses so the two screens agree day for day.
  const gridDays = selectAdherenceGridDays({ allLogs, today, weeks: GRID_WEEKS });
  // The goals the grid grades against come from `resolveAdherenceGoals` above:
  // `kcalTarget` is the DISPLAYED one, reproductive addition included, so the
  // squares agree with the budget rows above them. `/trends` and the diary's
  // calendar call the same builder, so one day carries one verdict everywhere.

  // The ACTIVITY streak (M235/06), off the marks rather than off the diary:
  // the number here and the number on `/trends` are now one walk over one set
  // of facts, so the two screens cannot disagree. A day over the carb goal
  // changes nothing about it; that idea is an award family of its own.
  const gamificationHidden = isGamificationHidden(profile);

  // Built here, after `kcalTarget` above, so a kcal-lens ridge grades the day
  // against the target the rows DISPLAY, reproductive addition included.
  // Named rather than built inline in the `return`, because its
  // `loggedDayCount` is also the Insights hint's gate below, the same 7-day
  // population the week tile itself already summarizes, not a second count.
  const ridge = buildDayRidge({
    dailyTotals: totalsWindow,
    today,
    dayCount: WEEK_DAYS,
    lens: goals.lens,
    goals: { netCarbsCeiling: goals.netCarbsCeiling, kcalTarget, proteinFloor: goals.proteinFloor },
  });

  return {
    today,
    // The three fields the status prompt reads (M206/04). They ride the loader
    // rather than a second store read in the component, and they are REPORTED
    // only: nothing on this page ever writes a reproductive status back.
    reproductiveStatus: bodyMetrics.reproductiveStatus,
    pregnancyDueDate: bodyMetrics.pregnancyDueDate ?? null,
    lactationStartDate: bodyMetrics.lactationStartDate ?? null,
    hasLoggedToday: totalsForToday.hasLogs,
    entryCount: todayWindowEntry.entryCount,
    isDiaryEmpty: allLogs.length === 0,
    // Off the `allLogs` read above, so the "Wie gestern" door costs no second
    // store pass. The day keys are the timezone-derived ones this loader
    // already works in.
    repeatYesterday: selectRepeatYesterday({ logs: allLogs, today, yesterday: shiftDate(today, -1) }),
    summary: totalsForToday.summary ?? EMPTY_DAY_SUMMARY,
    goals: {
      ...goals,
      kcalTarget,
      proteinReferenceG,
      proteinReferenceMissingDate: selectMissingReferenceDate(stage),
    },
    ridge,
    // M239/06: offered once the week tile above already has something to
    // show (at least `MIN_TREND_DAYS` of the last 7 days logged), and never
    // again once this device has waved it away.
    showInsightsHint: ridge.loggedDayCount >= MIN_TREND_DAYS && !isInsightsHintDismissedOnDevice(),
    grid: buildAdherenceGrid({ today, weeks: GRID_WEEKS, days: gridDays, goals: adherenceGoals }),
    adherenceGoals,
    streak: gamificationHidden ? null : deriveActivityStreak({ marks: await listLocalActivityMarks(), today }),
    gamificationHidden,
    weight: computeWeightGlance({ entries: weightEntries, today, windowDays: WEEK_DAYS }),
  };
}
clientLoader.hydrate = true as const;

/** Shown while the client loader reads today from the on-device primary store. */
export function HydrateFallback(): ReactElement {
  const { t } = useTranslation();

  return (
    <output
      className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground md:mx-0 md:py-0 md:text-left"
      aria-live="polite"
    >
      {t('dashboard.loading')}
    </output>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Today, the page's one brand hero
////////////////////////////////////////////////////////////////////////////////

/**
 * The hero of a desktop that has no food on any day yet. The day's figures
 * would all read zero, so the card says how to start instead and leaves the
 * figures out until there is one. The phone keeps the figures: there the board
 * under them is not in view, and its hero is one size on every day.
 */
function FirstFoodInvitation(): ReactElement {
  const { t } = useTranslation();
  return (
    <div data-slot="first-food" className="hidden flex-1 items-center gap-8 py-4 md:flex">
      <PlateGlyph className="size-36 shrink-0 text-primary" />
      <div className="min-w-0">
        <h2 className="text-xl font-semibold tracking-tight text-balance">{t('diary.empty.firstEver.title')}</h2>
        <p className="mt-2 max-w-[42ch] text-base leading-relaxed text-pretty text-muted-foreground">
          {t('diary.empty.firstEver.subtitle')}
        </p>
      </div>
    </div>
  );
}

/**
 * Today at a glance, plus the buttons that start a log.
 *
 * Layout F, "main goal first" (operator decision, 2026-10-11): the person's
 * main goal leads as one large figure (`DayBudgetLead`), and every other row
 * follows as a compact ledger (`DayBudgetRows density="ledger"`). The rows are
 * the same ones `/diary` builds, in the same order, with the main goal first;
 * the lead is the first of them and the ledger is the rest. `/diary` and
 * `/catch-up` keep their own layouts. There is still no count-up tween, since
 * nothing is added on this screen.
 *
 * THE HERO IS ONE SIZE ON EVERY DAY (DESIGN.md section 7). The lead block, the
 * ledger and the verdict slot are the same height on an empty day, a logged
 * day, an over day, a reached floor and a day with no target, so the photo
 * button below them is at the same height on every one of those days. The one
 * exception is a desktop with no food on any day (`FirstFoodInvitation`).
 */
function TodayHeroCard({
  summary,
  goals,
  hasLoggedToday,
  entryCount,
  isDiaryEmpty,
  repeatYesterday,
}: {
  summary: DaySummary;
  goals: DashboardData['goals'];
  hasLoggedToday: boolean;
  entryCount: number;
  isDiaryEmpty: boolean;
  repeatYesterday: RepeatYesterdayOffer | null;
}): ReactElement {
  const { t, i18n } = useTranslation();

  const gaps = computeDayGaps({
    totals: { netCarbs: summary.netCarbs, protein: summary.protein, fiber: summary.fiber },
    goals: {
      netCarbsCeiling: goals.netCarbsCeiling,
      proteinFloor: goals.proteinFloor,
      proteinReferenceG: goals.proteinReferenceG,
      proteinReferenceMissingDate: goals.proteinReferenceMissingDate,
    },
    t,
  });

  // The kcal figure the verdict grades is the one the rows display: the target
  // the person typed in, plus any reproductive addition the loader applied.
  const verdict = dayVerdict({
    lens: goals.lens,
    gaps,
    kcal: { consumed: summary.kcal, target: goals.kcalTarget },
    protein: { consumed: summary.protein, floor: goals.proteinFloor },
  });

  const rows = buildDayBudgetRows({
    totals: {
      netCarbs: summary.netCarbs,
      kcal: summary.kcal,
      protein: summary.protein,
      fat: summary.fat,
      fiber: summary.fiber,
      hasEstimates: summary.hasEstimates,
    },
    goals: {
      netCarbsCeiling: goals.netCarbsCeiling,
      kcalTarget: goals.kcalTarget,
      proteinFloor: goals.proteinFloor,
      missingReferenceDate: goals.proteinReferenceMissingDate,
    },
    gaps,
    t,
    language: i18n.language,
    mainGoal: goals.mainGoal,
  });
  // `buildDayBudgetRows` puts the main goal's row first, always.
  const [leadRow, ...ledgerRows] = rows;
  if (leadRow === undefined) throw new Error('buildDayBudgetRows built no rows');
  const lead = buildHeroLead({
    row: leadRow,
    entryCount,
    hasEstimates: summary.hasEstimates,
    t,
    language: i18n.language,
  });

  const actions = (
    <div className="space-y-3 md:space-y-4">
      <IntakeComposer describeTo={ADD_DESCRIBE_PATH} layout="row" />
      {/*
        CONDITIONAL, and UNDER the composer (2026-10-11). It sat above it as a
        dashed card until the photo button, which is the thing people reach for
        here, turned out to sit at a different height on every day the offer
        appeared. Under the composer, what appears and disappears is below the
        thumb's target, and the photo button is where it always is. Somebody who
        eats the same thing every day thinks "wie gestern" on this screen, not
        on `/diary`, so the offer is here; it renders nothing at all on a day
        with nothing to repeat. It posts `/diary`'s existing copy intent and
        owns no write.
      */}
      {/* From `md` a quiet fill, not a second bordered box inside the card. */}
      <RepeatYesterdayRow offer={repeatYesterday} className="md:[&>div]:border-0 md:[&>div]:bg-muted/50" />
      {/*
        THE SECOND THING THE COMPOSER ABOVE IS FOR (M233/02), and it is a
        separate door rather than a fourth key inside the strip. The strip
        takes an intake; where that intake GOES is the call site's decision,
        and a person standing in front of an open fridge is answering a
        different question from one who has just eaten. Two sentences under
        the composer say which is which; a toggle inside it would make every
        photograph a guess about which list it lands in.

        From `md` it stands with the other doors, under this card.
      */}
      <ScreenDoor
        to="/pantry"
        icon="pantry"
        title={t('pantry.door.title')}
        line={t('pantry.door.line')}
        className="md:hidden"
      />
      <Link to="/diary" className={HANDOFF_LINK_CLASS}>
        {t('dashboard.today.openDiary')}
        <BrandIcon name="arrow-right" className="h-4 w-4" />
      </Link>
    </div>
  );

  // The page's single `.surface-brand` (DESIGN.md §2, one hero per screen),
  // the two glance tiles below are plain `bg-card`. What marks the hero is the
  // graph paper `.surface-brand` draws inside the panel and the hero radius,
  // not a fill or a border of its own: those are an ordinary card's since
  // M243/04.
  return (
    <Card
      className={cn(
        'surface-brand overflow-hidden md:flex md:flex-1 md:flex-col min-[75rem]:[background-position:0_0,-1px_-1px,-1px_18px]',
        // The lines of the paper run between the lines of text (DESIGN.md section 5b), which the invitation of an
        // empty diary has 2 px higher.
        isDiaryEmpty ?
          'md:[background-position:0_0,-1px_-1px,-1px_20px]'
        : 'md:[background-position:0_0,-1px_-1px,-1px_22px]',
      )}
    >
      {/* `p-4 space-y-4` rather than `p-5 space-y-5` (M243 spec 05a): the hero
          filled about four fifths of the phone, and the graph paper it now
          draws is only worth drawing if some of the page shows beside it. */}
      <CardContent className="space-y-4 p-4 sm:p-5 md:flex md:flex-1 md:flex-col md:justify-between md:gap-6 md:space-y-0 md:p-(--card-pad) min-[75rem]:pt-5">
        <div className="space-y-3 md:space-y-4">
          {/*
            The eyebrow, and the verdict chip beside it. The chip is graded on a
            day nobody has eaten yet as "Low carb impact", which is true and
            useless, so it is withheld until something is logged, exactly as
            `/diary` withholds its summary card. WITHHELD IS NOT REMOVED: on an
            untouched day the chip is drawn `invisible`, inert and hidden from
            assistive tech, so its box is on the page from the first paint and
            the first food moves nothing. A style with no lens draws no chip on
            any day. The empty-plate line that used to sit here is the lead's
            scale line now.
          */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 md:h-[1.40625rem] md:flex-nowrap">
            {/* From `md` it is a card title like the ones beside it, so the titles of a row are one line. */}
            <SectionEyebrow className="md:font-title md:text-lg md:leading-tight md:tracking-tight md:text-foreground md:normal-case">
              {t('diary.hero.eyebrow')}
            </SectionEyebrow>
            <div
              data-slot="verdict-slot"
              className={cn(!hasLoggedToday && 'invisible')}
              aria-hidden={hasLoggedToday ? undefined : true}
              inert={!hasLoggedToday}
            >
              <DayVerdictChip verdict={verdict} />
            </div>
          </div>
          {/* The 12 px under the meter put its scale line between two lines of the paper (DESIGN.md section 5b). */}
          <div
            className={cn(
              'space-y-3 md:space-y-4 md:[&_[data-slot=budget-lead]>[data-slot^=budget-track]]:mb-3',
              isDiaryEmpty && 'md:hidden',
            )}
          >
            <DayBudgetLead lead={lead} />
            {/* From `md` hairlines from edge to edge of the text, and no second frame inside the card. */}
            <div className="md:[&>ul]:border-x-0 md:[&>ul]:bg-transparent md:[&_li]:min-h-12 md:[&_li]:px-0">
              <DayBudgetRows rows={ledgerRows} density="ledger" />
            </div>
          </div>
        </div>
        {isDiaryEmpty && <FirstFoodInvitation />}
        {actions}
      </CardContent>
    </Card>
  );
}

////////////////////////////////////////////////////////////////////////////////
// The one-time door to Insights
////////////////////////////////////////////////////////////////////////////////

/**
 * The one-time door to Insights (M239/06): a small card offering the tour of
 * `/trends`'s Overview tab, dismissed for good on tap. `showInsightsHint`
 * already carries the "not dismissed yet" check from the loader; the session
 * state that hides it in the page component below only hides it for the REST
 * OF THIS SESSION the instant it's tapped, so a localStorage round trip is
 * never on the critical path of the click, the same split `diary.tsx`'s
 * "Save this as a meal?" hint uses.
 *
 * Its own bordered `Card`, not a second `.surface-brand` hero: the page's one
 * hero is `TodayHeroCard` (DESIGN.md §2), and this is a low-priority aside a
 * person can ignore forever.
 */
function InsightsHintCard({ onDismiss }: { onDismiss: () => void }): ReactElement {
  const { t } = useTranslation();

  return (
    <Card data-slot="insights-hint" className="border-dashed">
      {/* A COLUMN ON A PHONE. The sentence and the two keys used to share one
          wrapping row, and `flex-1` on a `flex-basis: 0` item never wraps: the
          sentence was squeezed into 76 px of a 326 px card and ran to five
          lines beside them. Stacked, it gets the whole card and the keys get
          their own line under it. */}
      <CardContent className="flex flex-col items-start gap-3 p-4 md:flex-row md:flex-wrap md:items-center md:justify-between md:px-(--card-pad)">
        <p className="min-w-0 text-sm text-muted-foreground md:flex-1">{t('dashboard.insightsHint.title')}</p>
        {/* WRAPS, NEVER OVERFLOWS. This row used to be `shrink-0`, so its width was the
            sum of its two `whitespace-nowrap` keys. In Victor Mono the Turkish pair is 344 px
            inside a 328 px card and pushed the document to 377 px at a 360 px phone. A
            wrapping row can drop the second key under the first instead. */}
        <div className="flex flex-wrap items-center gap-2">
          {/* One filled button under the text on a phone. On a wide window the composer's button is the page's one. */}
          <Button
            asChild
            size="sm"
            className="md:border md:border-muted-foreground/45 md:bg-background md:text-foreground md:hover:bg-accent md:hover:text-accent-foreground md:dark:bg-muted/40 md:dark:hover:bg-muted/70"
          >
            {/* `Insights` itself stays untranslated everywhere (the tab strip's
                own title does the same, M239/02), so the button reads the same
                feature name as the screen it opens in every language. */}
            <Link to="/trends?tab=overview">{t('trends.overview.openInsights', { name: t('trends.title') })}</Link>
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
            {t('diary.saveMeal.hint.dismiss')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

////////////////////////////////////////////////////////////////////////////////
// The two glance tiles
////////////////////////////////////////////////////////////////////////////////

/**
 * The last seven days as the Budget Ridge (M216/01), NOT a miniature of
 * `/trends`' 13-week adherence grid. A different time scale is a different
 * fact; a shrunken copy of the grid would be the duplication the nav catalog
 * exists to prevent. The streak NUMBER stays on `/trends` for the same reason.
 *
 * The whole tile is the door to `/trends`, not just the arrow beside the
 * title: one `Link` wraps the `Card` rather than the page's usual labelled
 * `HANDOFF_LINK_CLASS` row, because at this tile's real width that label
 * wrapped to two lines and spent 40 px of the tile's 164 px budget, which the
 * chart needs to draw in. The arrow stays as a plain, decorative span, the
 * card's own title and content already name the link, so it carries no
 * `aria-label` of its own. See `day-ridge.tsx` for the full arithmetic.
 *
 * The ridge itself renders `interactive={false}`: it used to draw a `Link`
 * per bar into that day's diary, nested inside this tile's own `Link` to
 * `/trends`, which React warned about as `<a>` inside `<a>` and which
 * silently swallowed both taps. Read-only, each bar keeps its screen-reader
 * sentence on an `sr-only` span instead (2026-09-11).
 */
function WeekGlanceCard({ ridge, className }: { ridge: DayRidgeModel; className?: string }): ReactElement {
  const { t } = useTranslation();

  return (
    <Link
      to="/trends?tab=overview"
      data-slot="week-glance-card"
      // The mark of focus is drawn on this wrapper, around the card inside it.
      className={cn('block', FOCUS_RING_CLASS, className)}
    >
      <Card className="h-full transition-colors hover:border-primary/40">
        <CardHeader className={cn(GLANCE_HEADER_CLASS, 'flex-row items-start justify-between gap-2 space-y-0')}>
          <CardTitle>{t('dashboard.week.title')}</CardTitle>
          <span className="shrink-0 text-muted-foreground">
            <BrandIcon name="arrow-right" className="h-5 w-5" />
          </span>
        </CardHeader>
        <CardContent className={GLANCE_CONTENT_CLASS}>
          <DayRidge ridge={ridge} emptyLabel={t('dashboard.week.empty')} interactive={false} />
        </CardContent>
      </Card>
    </Link>
  );
}

/** A signed weekly change in the display unit, "+0.4 kg", "−1.2 kg", "0 kg". */
function formatWeightDelta(deltaKg: number, unit: WeightUnit): string {
  const displayed = roundWeightForDisplay(fromKg(deltaKg, unit));
  const sign =
    displayed > 0 ? '+'
    : displayed < 0 ? '−'
    : '';
  return `${sign}${Math.abs(displayed)} ${unit}`;
}

/**
 * The latest weigh-in, and how it moved over the same seven days the strip
 * covers. A single weigh-in shows the figure and no delta, "0.0 over the last
 * 7 days" would read as "no change" rather than "not enough data". The whole
 * tile is the door to `/trends`; the trailing text and arrow keep their
 * `HANDOFF_LINK_CLASS` styling as the visible call to action, but are no
 * longer a link of their own.
 */
function WeightGlanceCard({ weight }: { weight: WeightGlance }): ReactElement {
  const { t, i18n } = useTranslation();
  // Device-local display preference, owned by `/settings/profile`. Read once per
  // mount, same as `/trends`.
  const [weightUnit] = useState<WeightUnit>(readStoredWeightUnit);

  return (
    <Link
      to="/trends"
      data-slot="weight-glance-card"
      // The mark of focus is drawn on this wrapper, around the card inside it.
      className={cn('block', FOCUS_RING_CLASS, 'min-[75rem]:row-start-5 min-[75rem]:mt-8', BOARD_SIDE_CLASS)}
    >
      <Card className="h-full transition-colors hover:border-primary/40 md:flex md:flex-col">
        <CardHeader className={GLANCE_HEADER_CLASS}>
          <CardTitle>{t('trends.weight.title')}</CardTitle>
        </CardHeader>
        <CardContent className={cn(GLANCE_CONTENT_CLASS, 'space-y-2 md:flex-1')}>
          {weight.latestKg === null || weight.latestDate === null ?
            <p className="text-sm text-muted-foreground">{t('trends.weight.empty')}</p>
          : <>
              <p className="text-2xl font-semibold font-mono tabular-nums md:[word-spacing:-0.35em]">
                {formatKgForDisplay(weight.latestKg, weightUnit)}{' '}
                <span className="text-base font-normal text-muted-foreground md:text-sm">{weightUnit}</span>
              </p>
              {/*
                The weigh-in DATE is the first thing to go on a phone: it is the
                least load-bearing line in the tile (the figure and the 7-day
                delta both survive), and `/trends`, one tap away on the whole
                tile, is where the dated history actually lives.
              */}
              <p className="hidden text-xs text-muted-foreground sm:block">
                <Figures
                  text={t('trends.weight.stat.latestOn', { date: formatDayLabel(weight.latestDate, i18n.language) })}
                />
              </p>
              {weight.deltaKg !== null && (
                <p className="text-xs text-muted-foreground">
                  <Figures
                    text={t('dashboard.weight.since', { delta: formatWeightDelta(weight.deltaKg, weightUnit) })}
                  />
                </p>
              )}
            </>
          }
          <span className={HANDOFF_LINK_CLASS}>
            {t('dashboard.weight.link')}
            <BrandIcon name="arrow-right" className="h-4 w-4" />
          </span>
        </CardContent>
      </Card>
    </Link>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Page
////////////////////////////////////////////////////////////////////////////////

export default function Dashboard({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const {
    hasLoggedToday,
    entryCount,
    isDiaryEmpty,
    summary,
    goals,
    ridge,
    grid,
    adherenceGoals,
    streak,
    gamificationHidden,
    showInsightsHint,
    weight,
    reproductiveStatus,
    pregnancyDueDate,
    lactationStartDate,
    repeatYesterday,
  } = loaderData;
  // Session-local, so a tap hides the card immediately; the loader's own
  // `showInsightsHint` already carries the persisted dismissal across a reload.
  const [isInsightsHintDismissedThisSession, setIsInsightsHintDismissedThisSession] = useState(false);

  return (
    <PageColumn width="full" className="space-y-4 md:space-y-8">
      {/*
        ONE BOARD, in the phone's own order (operator, 2026-12-24). The left
        column is today and the doors, the right one is the record. The cards
        of a row end on one line: the grid stretches both sides, the hero gives
        its extra height to the distance between its two halves, and the week
        tile takes what the record column has left. `BOARD_CLASS` has the rows.
      */}
      <div className={BOARD_CLASS}>
        <div className="flex min-w-0 flex-col gap-4 sm:col-span-2 md:gap-8 lg:max-[75rem]:-order-1 min-[75rem]:col-span-1 min-[75rem]:row-span-2 min-[75rem]:row-start-1">
          <TodayHeroCard
            summary={summary}
            goals={goals}
            hasLoggedToday={hasLoggedToday}
            entryCount={entryCount}
            isDiaryEmpty={isDiaryEmpty}
            repeatYesterday={repeatYesterday}
          />
          {/*
            A question, never a correction: a due date that has passed, or lactation
            older than two years, gets one dismissable line asking whether to update
            the setting. The banner decides for itself and renders nothing the rest
            of the time, and the clock is passed in here rather than read inside it.
            The app never flips the stored status (M206/04).
          */}
          <ReproductiveStatusPromptBanner
            reproductiveStatus={reproductiveStatus}
            dueDate={pregnancyDueDate}
            lactationStartDate={lactationStartDate}
            today={new Date()}
          />
        </div>
        {/*
          A newly earned award, named once and never again (M235/06). It reads
          the store for itself because an award can arrive between two renders of
          this page, and it renders nothing at all when these surfaces are off.
          Here rather than in the diary because this is the screen a person opens,
          and a note that fired in the middle of logging food would interrupt the
          one thing the app exists to make quick.
        */}
        <AwardNote hidden={gamificationHidden} className={cn(BOARD_NOTE_CLASS, 'min-[75rem]:row-start-3')} />
        {/*
          The 13-week record, directly under the hero and its banner and ABOVE
          the fast strip and the glance row (owner's call, 2026-09-10). It is the
          second thing the page says, after "where does today stand": how long
          the showing up has been going on. The whole card is one door to
          `/trends`, where the same grid is interactive.
        */}
        <StreakGridCard
          grid={grid}
          goals={adherenceGoals}
          streak={streak}
          // Beside the week and the weight it is the shorter one, so it keeps its own height.
          className={cn(
            'sm:max-lg:col-span-2 lg:max-[75rem]:row-span-2 lg:max-[75rem]:self-start min-[75rem]:row-start-1 min-[75rem]:mb-8',
            BOARD_SIDE_CLASS,
          )}
        />
        {/*
          Conditional and ABOVE the glance row (M132), see this file's header for
          the height arithmetic and why the fast outranks last week's weight for
          the space above the fold. The STRIP decides that for itself, off the
          same hook the header chip reads, so a fast that starts or ends on
          `/fasting` reaches this row without a navigation.
        */}
        <FastStrip className={cn(BOARD_NOTE_CLASS, 'min-[75rem]:row-start-4')} />
        {/*
          STACKED ON A PHONE, two-up from `sm`: half a 360 px screen leaves the
          week tile 122 px to draw a seven-column weekday row in, which needs
          141 px, so the row spilled past the card edge in English and in Turkish.
        */}
        <WeekGlanceCard ridge={ridge} className={cn('min-[75rem]:row-start-2', BOARD_SIDE_CLASS)} />
        <WeightGlanceCard weight={weight} />
        {/* On a phone a card per door. From `md` one card with hairlines, beside the weight and as tall. */}
        <div
          data-slot="screen-doors"
          className="grid grid-cols-1 gap-4 sm:max-[75rem]:col-span-2 sm:max-md:grid-cols-2 md:flex md:flex-col md:gap-0 md:border md:bg-card min-[75rem]:col-start-1 min-[75rem]:row-start-5 min-[75rem]:mt-8"
        >
          <ScreenDoor
            to="/pantry"
            icon="pantry"
            title={t('pantry.door.title')}
            line={t('pantry.door.line')}
            className="max-md:hidden"
          />
          <ScreenDoor to="/check-in" icon="check-in" title={t('checkIn.title')} line={t('checkIn.subtitle')} />
          <ScreenDoor
            to="/label-check"
            icon="label-check"
            title={t('labelCheck.title')}
            line={t('labelCheck.subtitle')}
          />
        </div>
      </div>
      {/*
        The one-time door to Insights (M239/06), UNDER the glance row: by this
        point the two tiles above already point at `/trends`, so this is a
        low-priority "there's more" aside rather than a first-run instruction.
        Gone for the rest of this session the instant it's tapped, and gone for
        good once the loader sees the dismissal on a later load.
      */}
      {showInsightsHint && !isInsightsHintDismissedThisSession && (
        <InsightsHintCard
          onDismiss={() => {
            dismissInsightsHintOnDevice();
            setIsInsightsHintDismissedThisSession(true);
          }}
        />
      )}
      {/*
        What the whole instance did today, UNDER the glance row and absent
        entirely below three contributors (M222 spec 04). The loader above
        knows nothing about it: the figures are fetched client-side after first
        paint, so a slow or unreachable pulse cannot hold this page up, and a
        device with no account never asks.

        What changed in this build, said once (ADR-0018), is the LAST thing on
        the page, handed to the pulse slot instead of drawn beside it. Both are
        drawn late, the tile after the session and a request, the card after a
        role read and a profile read, and the tile usually comes second. With
        the card placed first, the tile arriving under it pushed it down by the
        tile's height (209 px on a phone). The slot draws the card only once the
        tile is in or known to be absent, so nothing can arrive under it.
        Keep it the last child: anything put after it brings the shift back,
        and `tests/e2e/whats-new.spec.ts` fails if so. The gate is unchanged: the
        card renders nothing on a device that has been told, nothing while it is
        switched off, and a hidden card runs no effect and stamps nothing.
        `tests/e2e/dashboard-pulse-then-card.spec.ts` walks every arrival order.
      */}
      <PulseTileSlot after={<WhatsNewCard />} />
    </PageColumn>
  );
}
