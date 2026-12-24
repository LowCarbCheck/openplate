import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactElement, ReactNode } from 'react';
import type { Route } from './+types/diary';
import { Trans, useTranslation } from 'react-i18next';
import i18next from '#app/i18n/i18n';
import { formatClockTime } from '#app/lib/format-clock-time';
import { DEFAULT_LANGUAGE } from '#app/i18n/language-prefs';
import { redirect, useFetcher, useRevalidator } from 'react-router';
import { Figures } from '#app/components/figures';
import { Link } from '#app/components/link';
import { WhatsNewCard } from '#app/components/whats-new-card';
import { z } from 'zod';
import { parseWithZod } from '@conform-to/zod/v4';
import { countLoggedDays } from '#app/models/habit-strip';
import type { HabitStripDay } from '#app/models/habit-strip';
import { EMPTY_DAY_SUMMARY, summarizeDay } from '#app/models/food-log-summary';
import type { DaySummary } from '#app/models/food-log-summary';
import {
  dayBoundsInTimezone,
  enumerateDates,
  instantOnDate,
  parseDateParam,
  shiftDate,
  todayInTimezone,
} from '#app/lib/user-days';
import { mealTypeForTime } from '#app/lib/meal-time';
import { randomUuid } from '#app/lib/uuid';
import { readDayCarbTotals } from '#app/lib/day-carb-totals';
import { dayKeyToLocalDate, localDateToDayKey } from '#app/lib/day-key-date';
import { resolveDiaryEmptyState } from '#app/lib/diary-empty-state';
import type { DiaryEmptyState } from '#app/lib/diary-empty-state';
import { ADD_DESCRIBE_PATH, ADD_PHOTO_PATH, ADD_SEARCH_PATH, buildIntakeHref } from '#app/lib/intake-hrefs';
import { useDaySwipe } from '#app/hooks/use-day-swipe';
import { useSyncServerUrl } from '#app/hooks/use-public-config';
import { CONFIG } from '#app/config';
import { readNutrientReferenceBasis } from '#app/lib/nutrient-reference-basis-client';
import { computeDayGaps, dayVerdict } from '#app/lib/macro-gaps';
import { effectiveEatingStyle, lensForStyle } from '#app/lib/eating-style';
import { effectiveMainGoal, type MainGoalId } from '#app/lib/main-goal';
import type { EatingStyleLens } from '#app/lib/eating-style';
import {
  computeReferenceProteinFloor,
  selectLatestWeighInKg,
  selectMissingReferenceDate,
} from '#app/models/body-metrics';
import { resolveAdherenceGoals } from '#app/lib/adherence-goals';
import type { MissingReferenceDate } from '#app/lib/macro-gaps';
import { useCountUp } from '#app/hooks/use-count-up';
import { useCelebration } from '#app/hooks/use-celebration';
import { showFoodAddedToast } from '#app/lib/food-added-toast';
import { useCopyYesterdayToast } from '#app/hooks/use-copy-yesterday-toast';
import { remapInstantToTargetDay } from '#app/lib/copy-day';
import { selectRepeatedMealSlots } from '#app/lib/repeated-meal';
import { dismissSaveMealHint, readDismissedSaveMealHints } from '#app/lib/save-meal-hint';
import type { MealType } from '#types/enums';
import { formatDayLabel } from '#app/lib/format-day-label';
import { encodeDisplayPortion, formatPortionLabel, portionField } from '#app/lib/portions';
import { chipCarbStatus } from '#app/lib/frequent-chips';
import type { Macros } from '#app/lib/macros';
import { createOptionalNonNegativeNumberSchema } from '#app/lib/zod-numeric';
import { authoritativeNetCarbsField, encodeAuthoritativeNetCarbs } from '#app/lib/authoritative-net-carbs';
import { parseCarbBasis } from '#app/lib/net-carbs';
import { encodeMicronutrients, micronutrientsField } from '#app/lib/micronutrients';
import { cautionProfileOf, decideCautions, foodFlagsField } from '#app/lib/food-cautions';
import type { CautionProfile } from '#app/lib/food-cautions';
import { displayFoodName, encodeNameTranslations, nameTranslationsFormField } from '#app/lib/food-name';
import { FoodCautionChips } from '#app/components/food-caution-chip';
import { toStoredAttribution } from '#app/lib/attribution';
import { formatMacroNumberIn, formatMeasureIn } from '#app/lib/format-macro-number';
import { redirectWithLocalToast } from '#app/lib/client-toast';
import {
  carbStatusDotClass,
  LOW_CARB_MAX_PER_100G,
  MODERATE_CARB_MAX_PER_100G,
  type CarbStatus,
} from '#app/utils/carb-status';
import { FIELD_CLASS } from '#app/lib/field-class';
import { FOCUS_RING_CLASS, FOCUS_RING_INSET_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';
import { CHIP_NEUTRAL } from '#app/components/list-row';
import {
  buildSavedMealFromLogs,
  computeDailyTotals,
  computeDailyTotalsInRange,
  computeLocalHabitStrip,
  computeLocalRecentFoods,
  computeMicronutrientsInWindow,
  daysSinceExport,
  DEFAULT_MIN_COVERAGE_FRACTION,
  daysSinceFirstData,
  deleteLocalFoodLog,
  getLocalBodyMetrics,
  getLocalProfileGoals,
  listLocalFoodLogs,
  listLocalFoods,
  listLocalWeightEntries,
  localFoodLogToSnapshot,
  putLocalFoodLog,
  putLocalSavedMeal,
  resolveLocalTimezone,
  selectLocalFrequentChips,
} from '#app/lib/local-store';
import type { LocalDailyTotals, LocalFoodLog, LocalFrequentChip, LocalRecentFood } from '#app/lib/local-store';
import { readMicronutrientBackfillLedger } from '#app/lib/local-store/micronutrient-backfill';
import { hasPendingBackfill, withBackfilledMicronutrients } from '#app/lib/micronutrient-backfill';
import { useAppNavigate } from '#app/hooks/use-app-navigate';
import { trackEntryRestored, trackFoodLogged, trackMealSaved } from '#app/lib/matomo-events';
import { noteActivity } from '#app/lib/gamification/record';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { IntakeComposer } from '#app/components/intake/intake-composer';
import { BackupNudgeBanner } from '#app/components/backup-nudge-banner';
import { HabitStrip } from '#app/components/habit-strip';
import { PageColumn, PageSplit } from '#app/components/page-frame';
import { StickySubheader } from '#app/components/sticky-subheader';
import { PlateGlyph } from '#app/components/plate-glyph';
import { SectionEyebrow } from '#app/components/typography';
import { DayBudgetRows } from '#app/components/day-budget-rows';
import { buildDayBudgetRows, formatBudgetFigure, formatBudgetHeadline } from '#app/lib/day-budget-rows';
import type { AnimatedHeadlines } from '#app/lib/day-budget-rows';
import { DayVerdictChip, EmptyDayChip, SuggestionsDisclosure, WhatYouAte } from '#app/components/day-summary-details';
import { MicronutrientSnapshotBlock } from '#app/components/micronutrient-snapshot-block';
import type { MicronutrientSnapshotInputs } from '#app/components/micronutrient-snapshot-block';
import { nutrientsDayHref } from '#app/lib/nutrient-window';
import { Button } from '#app/components/ui/button';
import { Badge } from '#app/components/ui/badge';
import { Card, CardContent } from '#app/components/ui/card';
import { Popover, PopoverContent, PopoverTrigger } from '#app/components/ui/popover';
import { Calendar as CalendarPicker } from '#app/components/ui/calendar';
import { calendarDayButtonLabel, calendarLocale, type DayButtonLabel } from '#app/i18n/calendar-locale';
import { AdherenceLegend } from '#app/components/trends/adherence-legend';
import { countConfiguredGoals } from '#app/models/adherence-grid';
import type { AdherenceMode } from '#app/models/adherence-grid';
import { selectCalendarDayLevels } from '#app/lib/calendar-day-levels';
import type { CalendarDayLevel } from '#app/lib/calendar-day-levels';
import { CALENDAR_DAY_MODIFIER_CLASSNAMES, calendarDayModifierFor } from '#app/lib/adherence-cell-fill';
import type { CalendarDayModifier } from '#app/lib/adherence-cell-fill';
import { BrandIcon } from '#app/components/brand-icons';
import { publishStatus } from '#app/lib/status';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

/**
 * The narrow slice of i18next's `t` this route's pure helpers depend on.
 * Threaded in as an explicit parameter rather than reaching for the singleton
 * from inside them, so each helper stays directly callable from a test with a
 * stub translator and never carries a hidden global dependency.
 */
export type Translate = (key: string, params?: Readonly<Record<string, string | number | boolean | Date>>) => string;

/** `t` for the non-React paths (`clientAction` and the handlers it calls). */
function translate(key: string, params?: Readonly<Record<string, string | number | boolean | Date>>): string {
  return i18next.t(key, params);
}

/**
 * Active UI language for the non-React paths — same singleton, same
 * client-only justification as `translate`. Dates in a toast must follow the
 * language the toast's copy is written in.
 */
function currentLanguage(): string {
  return i18next.language;
}

/**
 * ROUTE-CHUNK SPLITTER RULE (React Router 8.1.0) — applies to this file and
 * every other route module with a `clientLoader`/`clientAction`/
 * `HydrateFallback`, because those exports are compiled into separate chunks.
 *
 * In a route file, an EXPORTED FUNCTION DECLARATION must not give a parameter a
 * default value that references another binding:
 *
 *   export function f(x: string = SOME_IMPORT) {}   // ❌ breaks `pnpm build`
 *   export function f(x?: string) {                 // ✅
 *     const resolved = x ?? SOME_IMPORT;
 *   }
 *
 * The splitter walks every identifier a chunked export transitively depends on.
 * When that walk lands on an identifier inside an `AssignmentPattern` (which is
 * what a default parameter is) it assumes it is looking at a destructured
 * variable and asserts that some enclosing `VariableDeclarator` exists. A
 * function declaration's parameter list has none, so the assert fires as
 * `Error: Expected a Path, but got null` from
 * `[plugin react-router:split-route-modules]` — with no file, no line, and no
 * mention of the actual identifier. It cost a failed production deploy to find.
 *
 * Two things that are NOT the trigger, so nobody re-litigates them: exported
 * ARROW functions are fine (`export const f = (x = Y) => …` has a
 * `VariableDeclarator`), and so are default parameters in non-exported
 * functions. Only the exported-declaration form is affected — and only once the
 * dependency walk actually reaches it, which is why this file built fine until
 * i18n gave the chunked exports a shared import with the component code.
 *
 * `formatEntryTime` below is the one that bit us; it is written in the ✅ shape.
 */

/**
 * Shown while the client loader reads local-first health data (M117/03 route
 * cutover — the diary now reads and writes exclusively via the on-device
 * primary store, never the server). React Router requires a `HydrateFallback`
 * on any route whose data comes solely from a `clientLoader`.
 */
export function HydrateFallback() {
  const { t } = useTranslation();
  return (
    <PageColumn width="full">
      <output className="block py-16 text-center text-sm text-muted-foreground" aria-live="polite">
        {t('diary.loading')}
      </output>
    </PageColumn>
  );
}

// Title via the pure `meta-title` seam, with the language read off the ROOT
// loader through `matches` — never the i18next singleton (see `meta-title.ts`
// for why that would leak one visitor's language into another's <title>).
export const meta: Route.MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.diary') }];

export const handle = {
  title: 'Diary',
  titleKey: 'diary.title',
};

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

/** Meal-group render order: the four meals, then entries with no meal set. Reused for both the viewed day's entry list (item 1) and the previous day's copy-source breakdown (item 5). */
const MEAL_GROUP_ORDER: readonly LocalFoodLog['mealType'][] = [...MEAL_TYPES, null];

/** Sentinel form value for "the entries with no meal set" — mirrors `diary.entry.$id.tsx`'s `NO_MEAL_VALUE`, needed here so a per-meal copy can target the null-meal bucket distinctly from "copy everything". */
const NO_MEAL_VALUE = 'none';

/** The seven per-serving macro fields carried on the quick-log chip form, in order. */
const MACRO_KEYS = ['carbs', 'fiber', 'sugars', 'polyols', 'protein', 'fat', 'kcal'] as const;

/** Width of the diary's habit strip: today plus the previous six local days. */
const HABIT_STRIP_DAYS = 7;

/** How long a freshly-created entry keeps its "just added" highlight. */
const RECENT_LOG_THRESHOLD_MS = 60_000;

/** Most-frequent recent foods surfaced as one-tap chips. */
const MAX_FREQUENT_CHIPS = 4;
/** A food must have been logged at least this many times to earn a chip. */
const MIN_CHIP_TIMES_LOGGED = 2;
/** How many recent foods to scan when picking chips + detecting the last-log gap. */
const RECENT_CHIP_SCAN_LIMIT = 50;
/** Days since the last log that flip today's empty state to "welcome back". */
const GAP_THRESHOLD_DAYS = 3;
/** How often the diary polls for another tab's writes while the tab is visible (item 9). */
const LIVE_REVALIDATE_POLL_MS = 2_000;

/**
 * The day arrows either side of the date. 44 px is the app's tap floor on a
 * phone. From `md` the arrows and the date are one group of 40 px controls, the height
 * of the composer in the same row: they share their edges, and all of them answer "which day".
 */
const DATE_NAV_ARROW_CLASS = cn(
  'size-11 shrink-0 md:size-10 md:border md:border-muted-foreground/45 md:bg-card',
  FOCUS_RING_INSET_CLASS,
);

/**
 * How much screen the calendar popover must leave at each edge. It is the page
 * gutter, so the panel lines up with everything else on the screen instead of
 * sitting flush against the left edge, which is where Radix put it at 360 px.
 */
const POPOVER_COLLISION_PADDING_PX = 16;

////////////////////////////////////////////////////////////////////////////////
// Server loader: two instance facts, and no health data (M117/04 keeps that local)
////////////////////////////////////////////////////////////////////////////////

/**
 * The two facts the protein reference needs from this server: the core server
 * to ask for the instance's basis, and this server's own basis (M263/04). Every
 * figure the day shows still comes from the on-device store via `clientLoader`,
 * which asks for these once per tab at most, through `readNutrientReferenceBasis`.
 */
export async function loader() {
  return { syncServerUrl: CONFIG.sync.syncServerUrl, nutrientReferenceBasis: CONFIG.nutrients.referenceBasis };
}

////////////////////////////////////////////////////////////////////////////////
// Action schemas (imperative shell)
////////////////////////////////////////////////////////////////////////////////

/**
 * Recreates a just-deleted entry from the snapshot the detail page's Undo toast
 * posts back. Carries the ORIGINAL `loggedAt` so the entry lands on the day it
 * belonged to, plus the full per-serving snapshot and provenance flags — a
 * faithful restore (fresh local id), not a fresh log. Every value arrives as a
 * string (form encoding); numeric/enum/boolean fields are coerced here.
 */
export const RestoreLogSchema = z.object({
  name: z.string().min(1),
  quantityGrams: z.coerce.number().positive(),
  loggedAt: z.string().min(1),
  source: z.enum(['manual', 'plate_ai']),
  mealType: z.preprocess((value) => (value === '' ? undefined : value), z.enum(MEAL_TYPES).optional()),
  foodId: z.preprocess((value) => (value === '' || value == null ? undefined : value), z.string().optional()),
  aiEstimated: z.preprocess((value) => value === 'true', z.boolean()),
  curatedSource: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
  logBatchId: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
  /** The deleted entry's authoritative per-100g net carbs, so Undo is faithful rather than lossy. */
  netCarbsPer100g: authoritativeNetCarbsField,
  /** The deleted entry's per-100 g vitamins/minerals — same reason: an Undo must restore the entry, not a version of it that has silently gone uncovered. */
  micronutrientsPer100g: micronutrientsField,
  /** The deleted entry's licence credit — same reason: an Undo must restore the entry, not a stripped copy of it. */
  attribution: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
  /**
   * The deleted entry's chosen display portion ("2 eggs") — the third field of
   * the same class, and the one this payload was still dropping: without it an
   * Undo brought the entry back as bare grams, so the person's own "2 eggs"
   * silently became "180 g" the moment they used a button labelled Undo.
   */
  portion: portionField,
  /**
   * The deleted entry's printed-panel convention (M123/13 review finding):
   * without it, an Undo of an `available`-basis entry came back UNKNOWN and
   * silently reverted to the `total` fallback formula, double-subtracting
   * fibre — the exact bug spec 13 fixes, reintroduced by delete-then-undo.
   * Blank (the "Automatic"/legacy wire value) decodes to absent, never a guess.
   */
  carbBasis: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
  /**
   * The deleted entry's raw food flags (M219/03), the fifth field of the same
   * class: without it an Undo would bring the entry back with its raw-milk
   * note gone, and the person would read the absence as "checked and fine".
   * Blank decodes to absent, which is what a database or a manual entry
   * carried in the first place.
   */
  flags: foodFlagsField,
  /** The deleted entry's name per app language (M251/03), the sixth field of the same class. Blank decodes to absent. */
  nameTranslations: nameTranslationsFormField,
  carbs: createOptionalNonNegativeNumberSchema(),
  fiber: createOptionalNonNegativeNumberSchema(),
  sugars: createOptionalNonNegativeNumberSchema(),
  polyols: createOptionalNonNegativeNumberSchema(),
  protein: createOptionalNonNegativeNumberSchema(),
  fat: createOptionalNonNegativeNumberSchema(),
  kcal: createOptionalNonNegativeNumberSchema(),
});

/**
 * One-tap re-log of a frequent/favorite chip: last-used grams + the recorded
 * per-serving snapshot, stamped onto `date` — the day the chip was tapped
 * FROM, not always "today" (item 6: favorites are surfaced on any day, so a
 * favorite tapped while browsing a past day must log to that day).
 *
 * Re-logging a favourite is the single most common action a returning user
 * takes, which makes this schema the most load-bearing entry-creating boundary
 * in the app — and it used to carry only the macro parts. The three fields
 * below are the ones a chip re-log silently dropped: the tapped favourite came
 * back as a curated-provenance entry with a double-subtracted 0 g, no licence
 * credit, and "180 g" where the person had chosen "2 eggs". Exported so the
 * whole chip → schema → entry chain is unit-testable without a store or a DOM.
 */
export const LogRecentSchema = z.object({
  name: z.string().min(1),
  quantityGrams: z.coerce.number().positive(),
  date: z.string().min(1),
  foodId: z.preprocess((value) => (value === '' || value == null ? undefined : value), z.string().optional()),
  curatedSource: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
  aiEstimated: z.preprocess((value) => value === 'true', z.boolean()),
  /**
   * The chip's authoritative per-100g net carbs. The chip carries the ORIGINAL
   * LOG's own stored figure, which is already gated at the point it was written
   * (only an upstream source ever sets it) — so unlike the add flow's portion
   * step there is no source-tier gate to repeat here: a chip built from a
   * manual or AI-estimated log simply has no figure and submits none.
   */
  netCarbsPer100g: authoritativeNetCarbsField,
  /**
   * The chip's per-100 g vitamins/minerals, carried from the original log for
   * the same reason as the figure above: a re-log is a new use of the same
   * upstream data. Dropping them would make the day's micronutrient coverage
   * depend on which screen the food was logged from.
   */
  micronutrientsPer100g: micronutrientsField,
  /** The chip's licence credit. A re-log is a new use of the same credited data, so it owes the same credit — the obligation follows the data, not the entry point. */
  attribution: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
  /** The chip's display portion ("2 eggs"). Valid at the chip's `quantityGrams`, which a re-log reuses unchanged. */
  portion: portionField,
  /**
   * The chip's printed-panel convention (M123/13 review finding). Carried
   * from the original log, same as `netCarbsPer100g` above — a re-log is a
   * new use of the same data, not a fresh entry with an unknown basis. Its
   * absence here meant `toFrequentChip`'s dot colour (already basis-aware)
   * and the entry the tap created could disagree: a green dot next to a row
   * that read a false, understated net-carbs figure.
   */
  carbBasis: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
  /** The chip's name per app language (M251/03): a re-log of an AI-named food keeps reading in its reader's language. */
  nameTranslations: nameTranslationsFormField,
  carbs: createOptionalNonNegativeNumberSchema(),
  fiber: createOptionalNonNegativeNumberSchema(),
  sugars: createOptionalNonNegativeNumberSchema(),
  polyols: createOptionalNonNegativeNumberSchema(),
  protein: createOptionalNonNegativeNumberSchema(),
  fat: createOptionalNonNegativeNumberSchema(),
  kcal: createOptionalNonNegativeNumberSchema(),
});

/** Undo of a chip re-log: delete the just-created entry. */
const DeleteLogSchema = z.object({ logId: z.string().min(1) });

/**
 * "Copy yesterday's meals" onto the viewed date — the whole day when
 * `mealType` is absent, or just one meal group when present. `NO_MEAL_VALUE`
 * targets the "no meal set" bucket distinctly from "copy everything" (item 5).
 */
const CopyYesterdaySchema = z.object({
  date: z.string().min(1),
  mealType: z.preprocess(
    (value) => {
      if (value === '' || value == null) return undefined;
      if (value === NO_MEAL_VALUE) return null;
      return value;
    },
    z.union([z.enum(MEAL_TYPES), z.null()]).optional(),
  ),
  /**
   * Item 3 (M123/07): explicit per-entry selection from the "choose entries"
   * picker. When present and non-empty this is AUTHORITATIVE and `mealType`
   * above is ignored — the person picked exact entries, which may span more
   * than one meal, so a meal filter on top would silently drop some of their
   * choices. Optional so the pre-existing whole-day/per-meal chips (which
   * never send this field) keep working exactly as before.
   */
  entryIds: z.array(z.string().min(1)).optional(),
});

/** Undo of a copy-yesterday batch: delete the whole batch. */
const DeleteBatchSchema = z.object({ batchId: z.string().min(1) });

/**
 * "Save as meal" (item 1, M123/07): bundles a set of currently-logged
 * entries — typically a whole meal group — into a named, reusable
 * `LocalSavedMeal`. `logIds` names the exact entries to snapshot, so the
 * action never has to re-derive "which entries are in this meal" and can
 * never disagree with what the person actually saw on screen.
 */
const SaveMealSchema = z.object({
  name: z.string().min(1),
  logIds: z.array(z.string().min(1)).min(1),
});

/** Builds a per-serving `Macros` from the optional numeric fields (blank → null, never 0). */
function macrosFromOptionalFields(value: {
  carbs?: number;
  fiber?: number;
  sugars?: number;
  polyols?: number;
  protein?: number;
  fat?: number;
  kcal?: number;
}): Macros {
  return {
    carbs: value.carbs ?? null,
    fiber: value.fiber ?? null,
    sugars: value.sugars ?? null,
    polyols: value.polyols ?? null,
    protein: value.protein ?? null,
    fat: value.fat ?? null,
    kcal: value.kcal ?? null,
  };
}

////////////////////////////////////////////////////////////////////////////////
// Action handlers (all local-store writes — no server round-trip)
////////////////////////////////////////////////////////////////////////////////

/**
 * Rebuilds a just-deleted entry from the snapshot its Undo toast posted back —
 * the pure core of `handleRestore`, split out so "faithful restore" is a
 * testable claim rather than an aspiration (same precedent as
 * `#app/routes/add`'s `buildLoggedEntry`). Undo is the one place where a
 * dropped field is invisible at the time and permanent afterwards: the entry
 * comes back looking right while quietly missing whatever the payload forgot.
 *
 * @param options.value - a successfully parsed `RestoreLogSchema` submission.
 * @param options.id - the fresh local id (a restore is a new row, never the old one).
 * @param options.loggedAtMs - the ORIGINAL instant, so the entry lands back on its own day.
 * @param options.dayKey - the device-local calendar day that instant belongs to.
 * @param options.createdAtMs - the instant this row was re-created on-device.
 * @returns the entry to persist.
 */
export function buildRestoredEntry({
  value,
  id,
  loggedAtMs,
  dayKey,
  createdAtMs,
}: {
  value: z.infer<typeof RestoreLogSchema>;
  id: string;
  loggedAtMs: number;
  dayKey: string;
  createdAtMs: number;
}): LocalFoodLog {
  return {
    id,
    name: value.name,
    quantityGrams: value.quantityGrams,
    macros: macrosFromOptionalFields(value),
    mealType: value.mealType ?? null,
    source: value.source,
    aiEstimated: value.aiEstimated,
    curatedSource: value.curatedSource ?? null,
    foodId: value.foodId ?? null,
    dayKey,
    loggedAt: loggedAtMs,
    createdAt: createdAtMs,
    logBatchId: value.logBatchId ?? null,
    netCarbsPer100g: value.netCarbsPer100g,
    micronutrientsPer100g: value.micronutrientsPer100g,
    attribution: toStoredAttribution(value.attribution),
    // The third field of the same class. `quantityGrams` above is restored
    // unchanged, so the portion label that was valid for it is still valid —
    // dropping it here is what turned an undone "2 eggs" back into "180 g".
    portion: value.portion ?? null,
    // The fourth field of the same class (M123/13 review finding): absent
    // (never `'total'`) unless the deleted entry genuinely carried a basis —
    // see `RestoreLogSchema.carbBasis`'s doc.
    carbBasis: parseCarbBasis(value.carbBasis) ?? undefined,
    // The fifth field of the same class (M219/03), see `RestoreLogSchema.flags`.
    flags: value.flags,
    // The sixth (M251/03), see `RestoreLogSchema.nameTranslations`.
    nameTranslations: value.nameTranslations,
  };
}

async function handleRestore(formData: FormData, timezone: string): Promise<Response> {
  const submission = parseWithZod(formData, { schema: RestoreLogSchema });
  // Restore is client-driven with well-formed data, so a parse failure is an
  // unexpected bug rather than user input — fail fast.
  if (submission.status !== 'success') throw new Response('Invalid restore payload', { status: 400 });

  const value = submission.value;
  const loggedAtMs = new Date(value.loggedAt).getTime();
  if (Number.isNaN(loggedAtMs)) throw new Response('Invalid loggedAt', { status: 400 });

  const entryDate = todayInTimezone(timezone, new Date(loggedAtMs));
  await putLocalFoodLog(
    buildRestoredEntry({ value, id: randomUuid(), loggedAtMs, dayKey: entryDate, createdAtMs: Date.now() }),
  );
  // Restoring an entry the user just deleted is not a new log, so no
  // `trackFoodLogged` here.
  trackEntryRestored();

  // Land the user on the day the restored entry belongs to (which may not be
  // the day they were viewing when they hit Undo).
  return redirectWithLocalToast(`/diary?date=${entryDate}`, {
    type: 'success',
    description: translate('diary.toast.restored', { name: displayFoodName(value, currentLanguage()) }),
  });
}

/**
 * Builds the entry a chip tap persists — the pure core of `handleLogRecent`,
 * split out for the same reason `buildLoggedEntry`/`buildRestoredEntry` were:
 * this is an entry-creating path in its own right, and the only way to prove it
 * carries every describing field is to drive it in a test without a store, a
 * clock, or a DOM. Every impure input (id, instant, meal, day) is passed in.
 *
 * @param options.value - a successfully parsed `LogRecentSchema` submission.
 * @param options.id - the client-generated entry id / idempotency key.
 * @param options.loggedAtMs - the instant the re-log is stamped with.
 * @param options.mealType - the meal derived from that instant (see `mealTypeForTime`).
 * @param options.createdAtMs - the instant the row was created on-device.
 * @returns the entry to persist.
 */
export function buildRecentLogEntry({
  value,
  id,
  loggedAtMs,
  mealType,
  createdAtMs,
}: {
  value: z.infer<typeof LogRecentSchema>;
  id: string;
  loggedAtMs: number;
  mealType: LocalFoodLog['mealType'];
  createdAtMs: number;
}): LocalFoodLog {
  return {
    id,
    name: value.name,
    quantityGrams: value.quantityGrams,
    macros: macrosFromOptionalFields(value),
    mealType,
    source: 'manual',
    aiEstimated: value.aiEstimated,
    curatedSource: value.curatedSource ?? null,
    foodId: value.foodId ?? null,
    dayKey: value.date,
    loggedAt: loggedAtMs,
    createdAt: createdAtMs,
    logBatchId: null,
    // The three fields this path used to drop. Same food, same source, same
    // grams as the chip's underlying log, so all three carry forward exactly
    // as they do in `buildCopiedEntry` — a re-log is a new use of the same
    // data, not a fresh manual entry that happens to share a name.
    netCarbsPer100g: value.netCarbsPer100g,
    micronutrientsPer100g: value.micronutrientsPer100g,
    attribution: toStoredAttribution(value.attribution),
    portion: value.portion ?? null,
    // The fourth field of the same class (M123/13 review finding) — see
    // `LogRecentSchema.carbBasis`'s doc.
    carbBasis: parseCarbBasis(value.carbBasis) ?? undefined,
    // The name per app language (M251/03): the same food, so the same names.
    nameTranslations: value.nameTranslations,
  };
}

/** A day label for the toast when the entry did NOT land on today, else null ("…so far today." only when it IS today). */
function toastDayLabel(dayKey: string, timezone: string): string | null {
  return dayKey === todayInTimezone(timezone) ? null : formatDayLabel(dayKey, currentLanguage());
}

/** Chip tap: re-log a frequent/favorite food at its last-used grams, onto `date` (see `LogRecentSchema`). */
async function handleLogRecent(
  formData: FormData,
  timezone: string,
): Promise<{
  intent: 'log-recent';
  createdLogId: string;
  name: string;
  mealLabel: string;
  netCarbsTotal: number;
  hasEstimates: boolean;
  dayLabel: string | null;
}> {
  const submission = parseWithZod(formData, { schema: LogRecentSchema });
  if (submission.status !== 'success') throw new Response('Invalid quick-log payload', { status: 400 });

  const value = submission.value;
  const now = new Date();
  // `instantOnDate` returns `now` unchanged when `value.date` IS today (the
  // existing today-only frequent-chip behavior), and maps a favorite tapped
  // on a past day onto that day at a sensible time-of-day instead of midnight.
  const loggedAt = instantOnDate(value.date, timezone, now);
  const id = randomUuid();
  const mealType = mealTypeForTime({ at: loggedAt, timezone });
  await putLocalFoodLog(
    buildRecentLogEntry({
      value,
      id,
      loggedAtMs: loggedAt.getTime(),
      mealType,
      createdAtMs: now.getTime(),
    }),
  );
  trackFoodLogged('diary-chip');
  await noteActivity({ signal: 'log.food', now: now.getTime() });
  const totals = await readDayCarbTotals(value.date);
  return {
    intent: 'log-recent',
    createdLogId: id,
    name: displayFoodName(value, currentLanguage()),
    // Translated here rather than left to the toast: the fetcher's data crosses
    // no locale boundary, and the chip's `useEffect` would otherwise have to
    // re-derive a meal it never saw.
    mealLabel: mealGroupLabel(mealType, translate),
    netCarbsTotal: totals.netCarbs,
    hasEstimates: totals.hasEstimates,
    dayLabel: toastDayLabel(value.date, timezone),
  };
}

/** Undo a chip re-log by deleting the just-created entry. */
async function handleDeleteLog(formData: FormData): Promise<{ intent: 'log-recent-undo'; ok: true }> {
  const submission = parseWithZod(formData, { schema: DeleteLogSchema });
  if (submission.status !== 'success') throw new Response('Invalid undo payload', { status: 400 });
  await deleteLocalFoodLog(submission.value.logId);
  return { intent: 'log-recent-undo', ok: true };
}

/**
 * Copies one previous-day entry onto the target day — the pure core of
 * `handleCopyYesterday`. It is a copy of the SAME FOOD from the SAME SOURCE,
 * so every describing field rides along verbatim; only identity (`id`),
 * placement (`dayKey`/`loggedAt`/`createdAt`), and grouping (`logBatchId`)
 * change. Written as an explicit field list rather than a spread precisely so
 * that adding a field to `LocalFoodLog` and forgetting it here shows up as a
 * missing line in review — but the accompanying test is what actually catches
 * it (this file has now dropped `netCarbsPer100g` and `attribution` here once
 * each).
 *
 * @param options.log - the source day's entry.
 * @param options.id - the fresh local id for the copy.
 * @param options.dayKey - the day being copied onto.
 * @param options.loggedAtMs - the source instant remapped onto that day (see `remapInstantToTargetDay`).
 * @param options.createdAtMs - the instant the copy was made on-device.
 * @param options.logBatchId - the id grouping this whole copy batch, for one-tap Undo.
 * @returns the entry to persist.
 */
export function buildCopiedEntry({
  log,
  id,
  dayKey,
  loggedAtMs,
  createdAtMs,
  logBatchId,
}: {
  log: LocalFoodLog;
  id: string;
  dayKey: string;
  loggedAtMs: number;
  createdAtMs: number;
  logBatchId: string;
}): LocalFoodLog {
  return {
    id,
    name: log.name,
    // Same food, same names (M251/03).
    nameTranslations: log.nameTranslations,
    quantityGrams: log.quantityGrams,
    macros: log.macros,
    mealType: log.mealType,
    source: log.source,
    aiEstimated: log.aiEstimated,
    curatedSource: log.curatedSource,
    foodId: log.foodId,
    dayKey,
    loggedAt: loggedAtMs,
    createdAt: createdAtMs,
    logBatchId,
    portion: log.portion,
    // Same food, same per-100g basis — the authoritative figure copies
    // forward verbatim, exactly like `macros`/`portion` above.
    netCarbsPer100g: log.netCarbsPer100g,
    // Same food, same source: the copy is a new use of the same credited
    // data, so it owes the same credit.
    attribution: log.attribution,
    // Same food, same per-100 g basis — the vitamins/minerals copy forward
    // verbatim too, or yesterday's covered day would come back uncovered.
    micronutrientsPer100g: log.micronutrientsPer100g,
    // Same food, same printed panel — the basis copies forward verbatim too
    // (M123/13 review finding), or a copied EU-basis entry silently reverted
    // to the `total` fallback and understated its net carbs on the new day.
    carbBasis: log.carbBasis,
    // Same food, same flags (M219/03): the model's answer describes the food,
    // not the day, so a copied raw-milk cheese keeps its note on the new day.
    flags: log.flags,
  };
}

/**
 * Copies the previous day's entries onto the viewed date, preserving each
 * entry's time-of-day and provenance, under one shared batch id so Undo can
 * remove the whole batch. Copies get fresh local ids (never the original id).
 * When `mealType` is present, only that meal group is copied — otherwise the
 * whole day (item 5).
 */
async function handleCopyYesterday(
  formData: FormData,
  timezone: string,
): Promise<{
  intent: 'copy-yesterday';
  copiedBatchId: string | null;
  copiedCount: number;
  firstName: string;
  netCarbsTotal: number;
  hasEstimates: boolean;
  dayLabel: string | null;
}> {
  const submission = parseWithZod(formData, { schema: CopyYesterdaySchema });
  if (submission.status !== 'success') throw new Response('Invalid copy payload', { status: 400 });

  const { date: targetDate, mealType, entryIds } = submission.value;
  const sourceDate = shiftDate(targetDate, -1);
  const allLogs = await listLocalFoodLogs();
  const hasEntrySelection = entryIds !== undefined && entryIds.length > 0;
  const sourceLogs = allLogs.filter((log) => {
    if (log.dayKey !== sourceDate) return false;
    // Explicit entry ids win outright over the meal filter — see the schema
    // comment above.
    if (hasEntrySelection) return entryIds.includes(log.id);
    return mealType === undefined || log.mealType === mealType;
  });
  if (sourceLogs.length === 0) {
    return {
      intent: 'copy-yesterday',
      copiedBatchId: null,
      copiedCount: 0,
      firstName: '',
      netCarbsTotal: 0,
      hasEstimates: false,
      dayLabel: null,
    };
  }

  const sourceDayStartMs = dayBoundsInTimezone(sourceDate, timezone).start.getTime();
  const targetDayStartMs = dayBoundsInTimezone(targetDate, timezone).start.getTime();
  const batchId = randomUuid();
  const now = Date.now();
  for (const log of sourceLogs) {
    await putLocalFoodLog(
      buildCopiedEntry({
        log,
        id: randomUuid(),
        dayKey: targetDate,
        loggedAtMs: remapInstantToTargetDay({ sourceMs: log.loggedAt, sourceDayStartMs, targetDayStartMs }),
        createdAtMs: now,
        logBatchId: batchId,
      }),
    );
  }
  // Once per copy batch, outside the loop. The empty-source path returns above
  // without writing anything, so it never reaches this line.
  trackFoodLogged('diary-copy-day');
  // `meal.repeat`, not `log.food`: copying a day IS the repeat seam (M235/04),
  // and the signal is about which function was used, not how many rows it wrote.
  await noteActivity({ signal: 'meal.repeat', now });
  const totals = await readDayCarbTotals(targetDate);
  return {
    intent: 'copy-yesterday',
    copiedBatchId: batchId,
    copiedCount: sourceLogs.length,
    firstName: sourceLogs[0] === undefined ? '' : displayFoodName(sourceLogs[0], currentLanguage()),
    netCarbsTotal: totals.netCarbs,
    hasEstimates: totals.hasEstimates,
    dayLabel: toastDayLabel(targetDate, timezone),
  };
}

/** Undo a copy-yesterday batch by deleting every entry stamped with the batch id. */
async function handleDeleteBatch(formData: FormData): Promise<{ intent: 'copy-undo'; ok: true }> {
  const submission = parseWithZod(formData, { schema: DeleteBatchSchema });
  if (submission.status !== 'success') throw new Response('Invalid undo payload', { status: 400 });
  const allLogs = await listLocalFoodLogs();
  for (const log of allLogs) {
    if (log.logBatchId === submission.value.batchId) await deleteLocalFoodLog(log.id);
  }
  return { intent: 'copy-undo', ok: true };
}

/**
 * "Save as meal" (item 1, M123/07): snapshots the named entries into a new
 * `LocalSavedMeal`. A malformed/empty `logIds` is a bug in the caller (the
 * button always submits at least one hidden `logIds` field per entry in the
 * group it renders from) rather than user input to recover from — fail fast.
 */
async function handleSaveMeal(formData: FormData): Promise<{ intent: 'save-meal'; name: string; count: number }> {
  const submission = parseWithZod(formData, { schema: SaveMealSchema });
  if (submission.status !== 'success') throw new Response('Invalid save-meal payload', { status: 400 });
  const { name, logIds } = submission.value;
  const allLogs = await listLocalFoodLogs();
  const logs = allLogs.filter((log) => logIds.includes(log.id));
  if (logs.length === 0) throw new Response('No matching entries to save', { status: 400 });
  const meal = buildSavedMealFromLogs({ logs, name, id: randomUuid(), createdAtMs: Date.now() });
  await putLocalSavedMeal(meal);
  trackMealSaved();
  return { intent: 'save-meal', name: meal.name, count: meal.items.length };
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const formData = await request.formData();
  const intent = formData.get('_intent');
  const profile = await getLocalProfileGoals();
  const timezone = resolveLocalTimezone(profile);

  // The per-entry delete lives on the entry detail page; the diary fields the
  // Undo-toast restore plus the quick-log / copy-yesterday flows below.
  if (intent === 'restore') return handleRestore(formData, timezone);
  if (intent === 'log-recent') return handleLogRecent(formData, timezone);
  if (intent === 'log-recent-undo') return handleDeleteLog(formData);
  if (intent === 'copy-yesterday') return handleCopyYesterday(formData, timezone);
  if (intent === 'copy-undo') return handleDeleteBatch(formData);
  if (intent === 'save-meal') return handleSaveMeal(formData);
  throw new Response('Invalid intent', { status: 400 });
}

////////////////////////////////////////////////////////////////////////////////
// Meal grouping (item 1) — shared by the viewed day's entry list and the
// previous day's copy-source breakdown (item 5)
////////////////////////////////////////////////////////////////////////////////

export interface MealGroup {
  mealType: LocalFoodLog['mealType'];
  logs: LocalFoodLog[];
  subtotal: DaySummary;
}

/**
 * Groups a day's entries by meal — breakfast, lunch, dinner, snack, then "no
 * meal" — skipping empty groups, each carrying its own subtotal via the same
 * `summarizeDay` arithmetic the day-level total uses. Entries within a group
 * keep the caller's ordering (the loader passes them chronological, oldest
 * first, so each meal section reads top-to-bottom by time).
 *
 * @param logs - a day's entries, any order.
 * @returns the populated meal groups, in `MEAL_GROUP_ORDER`.
 */
export function groupLogsByMeal(logs: readonly LocalFoodLog[]): MealGroup[] {
  const buckets = new Map<LocalFoodLog['mealType'], LocalFoodLog[]>();
  for (const log of logs) {
    const bucket = buckets.get(log.mealType);
    if (bucket) bucket.push(log);
    else buckets.set(log.mealType, [log]);
  }
  return MEAL_GROUP_ORDER.filter((mealType) => buckets.has(mealType)).map((mealType) => {
    const groupLogs = buckets.get(mealType) ?? [];
    return { mealType, logs: groupLogs, subtotal: summarizeDay(groupLogs.map(localFoodLogToSnapshot)) };
  });
}

/**
 * Display label for a meal group's header — "Breakfast" … "No meal".
 *
 * Translated here rather than via `#app/lib/meal-time`'s `mealLabel`, which
 * returns fixed English and is shared with `/add` — the same split `/add`
 * already made. `mealLabel` stays the source of truth for the meal TYPES; this
 * is only their wording.
 *
 * @param mealType - the meal group, or null for the "no meal" bucket.
 * @param t - the caller's translator.
 * @returns the header label.
 */
export function mealGroupLabel(mealType: LocalFoodLog['mealType'], t: Translate): string {
  return t(`diary.meals.${mealType ?? 'none'}`);
}

////////////////////////////////////////////////////////////////////////////////
// Favorites (explicit, device-local via localStorage — item 6)
////////////////////////////////////////////////////////////////////////////////

/**
 * localStorage key for the user's explicitly favorited foods, by
 * case-insensitive name. Deliberately NOT part of the TinyBase primary store
 * (`#app/lib/local-store`) — a favorite is a lightweight, low-stakes UI
 * preference (losing it costs nothing but re-tapping a star), not health data
 * needing that store's migration/backup/durability guarantees. Device-scoped,
 * same as the rest of this app's local-first data. `diary.entry.$id.tsx`
 * keeps an identical copy of this key + the toggle helpers (its `Favorite`
 * toggle lives on the entry receipt, not here) — see that file's note.
 */
const FAVORITE_FOODS_STORAGE_KEY = 'openplate:favoriteFoods';

/** Case-insensitive, whitespace-trimmed dedupe key for a favorited food name — mirrors `local-quick-add.ts`'s `nameKey`. */
function normalizeFoodNameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Parses the raw localStorage value into a favorite-name set. Never throws — corrupt/missing/malformed JSON reads as "no favorites". */
export function parseFavoriteNames(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const parsed = z.array(z.unknown()).safeParse(JSON.parse(raw));
    if (!parsed.success) return new Set();
    const names = new Set<string>();
    for (const entry of parsed.data) {
      const name = z.string().safeParse(entry);
      if (name.success) names.add(name.data);
    }
    return names;
  } catch {
    return new Set();
  }
}

/** Serializes a favorite-name set back to the localStorage string form. */
export function serializeFavoriteNames(names: ReadonlySet<string>): string {
  return JSON.stringify(Array.from(names));
}

/** Toggles `name`'s favorite membership, returning a NEW set (never mutates the input). */
export function toggleFavoriteName(names: ReadonlySet<string>, name: string): Set<string> {
  const key = normalizeFoodNameKey(name);
  const next = new Set(names);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/**
 * The slots whose "Save this as a meal?" hint this device has waved away.
 *
 * Empty outside a browser, the same guard the favorites read above uses, and
 * for the same reason: this runs in the client loader, which never sees a
 * server.
 *
 * @returns the dismissed slots.
 */
function readDismissedHints(): Set<MealType> {
  if (globalThis.localStorage === undefined) return new Set();
  return readDismissedSaveMealHints(globalThis.localStorage);
}

/**
 * Records a slot's hint as dismissed on this device.
 *
 * @param slot - the slot the person waved away.
 */
function dismissHint(slot: MealType): void {
  if (globalThis.localStorage === undefined) return;
  dismissSaveMealHint(globalThis.localStorage, slot);
}

/** Reads the current favorite-name set from localStorage. Empty outside a browser (SSR/Node) or on a fresh device. */
function readFavoriteNames(): Set<string> {
  if (globalThis.localStorage === undefined) return new Set();
  return parseFavoriteNames(localStorage.getItem(FAVORITE_FOODS_STORAGE_KEY));
}

/**
 * Converts a ranked recent food into the chip shape both the frequent and
 * favorite rows render. Deliberately mirrors `selectLocalFrequentChips`'
 * mapping field-for-field (favorites skip that function's frequency filter, not
 * its projection) — the two must never disagree about what a chip carries, or
 * a favorite and a frequent chip for the SAME food would re-log differently.
 */
function toFrequentChip(recent: LocalRecentFood): LocalFrequentChip {
  return {
    name: recent.name,
    nameTranslations: recent.nameTranslations,
    lastQuantityGrams: recent.lastQuantityGrams,
    macros: recent.macros,
    foodId: recent.foodId,
    curatedSource: recent.curatedSource,
    aiEstimated: recent.aiEstimated,
    timesLogged: recent.timesLogged,
    carbStatus: chipCarbStatus(recent.macros, recent.lastQuantityGrams, {
      authoritativeNetCarbsPer100g: recent.netCarbsPer100g,
      carbBasis: recent.carbBasis,
    }),
    portion: recent.portion,
    attribution: recent.attribution,
    netCarbsPer100g: recent.netCarbsPer100g,
    carbBasis: recent.carbBasis,
  };
}

////////////////////////////////////////////////////////////////////////////////
// Client loader (local-first: reads entirely from the primary store)
////////////////////////////////////////////////////////////////////////////////

/**
 * Whole days between the most recent log and today, using the 7-day strip window
 * we already fetched. A logged day inside the window gives the exact gap (0–6);
 * an empty window with older history means the gap is at least the window width.
 */
function resolveDaysSinceLastLog(window: LocalDailyTotals[], today: string, hasAnyLogs: boolean): number | null {
  for (let index = window.length - 1; index >= 0; index--) {
    if (window[index].hasLogs) return enumerateDates(window[index].date, today).length - 1;
  }
  return hasAnyLogs ? HABIT_STRIP_DAYS : null;
}

/**
 * Whether this device has anything worth protecting with a backup export —
 * logged foods, food-log entries, or weight entries. Deliberately narrower
 * than `hasAnyLocalData` (which also counts a bare profile/goals row):
 * onboarding stamps a profile the moment a user finishes or skips it, before
 * they've logged a single food, so using that broader signal fired the
 * backup nudge on a first-ever visit with nothing yet worth losing (carbs-
 * audit round, item 6). Losing a goal setting is a minor inconvenience —
 * re-enter it; losing months of food logs is what the nudge exists to guard
 * against.
 */
export function hasDataWorthBackingUp({
  logCount,
  foodCount,
  weightEntryCount,
}: {
  logCount: number;
  foodCount: number;
  weightEntryCount: number;
}): boolean {
  return logCount > 0 || foodCount > 0 || weightEntryCount > 0;
}

/** One of yesterday's meal groups, offered as a copy target (item 5). */
export interface CopyableMeal {
  mealType: LocalFoodLog['mealType'];
  count: number;
}

/** The diary view-model — everything the component renders. */
export interface DiaryData {
  date: string;
  /** Today's local calendar date — the upper bound for navigation/the date picker (item 3). */
  today: string;
  isToday: boolean;
  /** The resolved IANA time zone, needed to render each entry's local time (item 1). */
  timezone: string;
  /**
   * The profile's reproductive status and allergy list (M219/03), the two
   * facts every entry card decides its caution chips from AT RENDER TIME. Read
   * once here off the same profile row as the timezone, never stored on a log.
   */
  cautionProfile: CautionProfile;
  logs: LocalFoodLog[];
  mealGroups: MealGroup[];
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
    /** Which figure the day card leads with. */
    mainGoal: MainGoalId;
  };
  habitStrip: HabitStripDay[];
  loggedDaysCount: number;
  frequentChips: LocalFrequentChip[];
  /** Explicitly favorited foods (item 6) — surfaced regardless of the viewed day. */
  favoriteChips: LocalFrequentChip[];
  hasAnyLogs: boolean;
  daysSinceLastLog: number | null;
  canCopyYesterday: boolean;
  /** Yesterday's meal groups, offered as copy targets — whole-day or per-meal (item 5). */
  copyableMeals: CopyableMeal[];
  /**
   * Yesterday's individual entries, chronological — the source list the
   * per-entry copy picker (item 3, M123/07) renders as checkboxes, grouped by
   * meal via the same `groupLogsByMeal` the day-level list already uses. Kept
   * separate from `copyableMeals` (which only carries counts) because the
   * picker needs each entry's own name/macros/id, not just how many there are
   * per meal.
   */
  copyableEntries: LocalFoodLog[];
  /** Whole days since the device last exported a backup, or null when never exported (M117/08 nudge). */
  daysSinceExportBackup: number | null;
  /**
   * Whole days since this device first held data, or null when the
   * `firstDataAt` marker is absent (M123/01 item 4). This is what a NEVER-
   * exported device is judged on — it has no `daysSinceExportBackup` to
   * measure, and firing the nudge the instant data appears would nag a user
   * minutes after their first log. See `shouldShowBackupNudge`.
   */
  daysSinceFirstDataLocal: number | null;
  /**
   * Whether the device holds anything irreplaceable enough to be worth
   * nudging about — logged foods, food-log entries, or weight entries (see
   * `hasDataWorthBackingUp`). Pairs with the two day-counts above: a never-
   * exported device only gets nudged once it has something to lose AND that
   * something has aged past the threshold (see `shouldShowBackupNudge`).
   */
  hasLocalData: boolean;
  /** Every food-log entry on this device — the "first food ever logged" milestone reads this (M129/03). */
  totalLogCount: number;
  /** How many entries on this device came from an AI plate identification — the "first scan" milestone. */
  aiEstimatedLogCount: number;
  /**
   * The resolved goal-adherence level for every day this device ever logged,
   * keyed by `YYYY-MM-DD`. This is what `DateNav`'s calendar paints each day
   * cell with, so paging back through months reads the same verdict and the
   * same colour the 13-week grid uses on `/trends` and Overview. Built from
   * the same goals those screens grade against, including
   * the reproductive `kcalTarget` addition, via `selectCalendarDayLevels`.
   */
  calendarDayLevels: Record<string, CalendarDayLevel>;
  /** Whether the calendar's colours are a goal-adherence ramp or a plain logged/not record, for `AdherenceLegend`. */
  calendarMode: AdherenceMode;
  /**
   * The slots whose group on this day repeats the two days before it and has
   * not been waved away, so the header can offer to save it as a meal
   * (M227/03). Resolved in the loader rather than in the component because the
   * dismissals live in `localStorage`, which the favorites above already read
   * here for the same reason.
   */
  saveMealHintSlots: MealType[];
  /**
   * The viewed day's vitamins and minerals, as far as the log alone can say:
   * the intake and coverage of that one day, the body facts a reference
   * amount is looked up by, and the year to age them against. The reference
   * amounts themselves are read by the block after the page paints, so this
   * loader never waits on the network for them (`MicronutrientSnapshotBlock`).
   */
  micronutrients: MicronutrientSnapshotInputs;
}

export async function clientLoader({ request, serverLoader }: Route.ClientLoaderArgs): Promise<DiaryData> {
  const profile = await getLocalProfileGoals();
  const timezone = resolveLocalTimezone(profile);
  const url = new URL(request.url);
  const today = todayInTimezone(timezone);
  // A malformed `?date=` falls back to today (matches /add and /scan). A
  // well-formed but FUTURE date bounces straight back to today (item 3) — a
  // future diary day has nothing to show and no honest Add affordance (you
  // can't log food you haven't eaten yet).
  const requestedDate = parseDateParam(url.searchParams.get('date')) ?? today;
  if (requestedDate > today) throw redirect('/diary');
  const date = requestedDate;
  const isToday = date === today;

  const allLogs = await listLocalFoodLogs();
  const logsForDay = allLogs.filter((log) => log.dayKey === date).toSorted((a, b) => a.loggedAt - b.loggedAt);
  // What LowCarbCheck answered for old entries whose food had no vitamins when
  // they were logged. Lent to the vitamins block below and nowhere else.
  const backfillLedger = await readMicronutrientBackfillLedger();
  const mealGroups = groupLogsByMeal(logsForDay);
  const totalsForDay = computeDailyTotals(allLogs, date);
  const summary = totalsForDay.summary ?? EMPTY_DAY_SUMMARY;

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
    // Which figure the day card leads with: the person's own pick, or the one
    // the style's lens implies when they never picked (`effectiveMainGoal`).
    mainGoal: effectiveMainGoal({
      goalNetCarbsCeilingG: profile?.goalNetCarbsCeilingG ?? null,
      goalKcalTarget: profile?.goalKcalTarget ?? null,
      goalProteinFloorG: profile?.goalProteinFloorG ?? null,
      eatingStyle: profile?.eatingStyle ?? null,
      mainGoal: profile?.mainGoal ?? null,
    }),
  };

  // The habit strip always ends on the real "today" (not the viewed date), so
  // it stays a stable at-a-glance streak even while paging back through history.
  // ONE range query backs both the strip and the last-log-gap detection.
  const windowStart = shiftDate(today, -(HABIT_STRIP_DAYS - 1));
  const totalsWindow = computeDailyTotalsInRange(allLogs, { fromDate: windowStart, toDate: today });
  const habitStrip = computeLocalHabitStrip({
    dailyTotals: totalsWindow,
    today,
    dayCount: HABIT_STRIP_DAYS,
    netCarbsCeiling: goals.netCarbsCeiling,
  });

  // One recents computation drives the frequent chips, the favorite chips, and
  // "has the user ever logged?".
  const recents = computeLocalRecentFoods(allLogs, { limit: RECENT_CHIP_SCAN_LIMIT });
  const hasAnyLogs = recents.length > 0;

  // Favorites (item 6): an EXPLICIT choice, so they're surfaced regardless of
  // the viewed day. A favorited name is excluded from the frequent row so the
  // same food never appears in both (a favorite already says "I want this
  // here").
  const favoriteNames = readFavoriteNames();
  const favoriteChips = recents
    .filter((recent) => favoriteNames.has(normalizeFoodNameKey(recent.name)))
    .map(toFrequentChip);
  const favoriteNameKeys = new Set(favoriteChips.map((chip) => normalizeFoodNameKey(chip.name)));
  // M123/07 item 2: frequent chips used to compute only `isToday ? … : []`,
  // and the render below additionally hid BOTH chip rows on the
  // "returning-after-gap" empty state. That combination hid the fastest
  // re-log shortcut in the app on exactly the two occasions it matters most —
  // a person checking a past day's log, and a person coming back after a
  // break who is the most likely to reach for "the usual" rather than search
  // from scratch. The heuristic (`minTimesLogged`/`MAX_FREQUENT_CHIPS`) is
  // unchanged; only the day- and empty-state gates are gone. Computed for
  // every viewed day now, not only today.
  const frequentChips = selectLocalFrequentChips(recents, {
    limit: MAX_FREQUENT_CHIPS,
    minTimesLogged: MIN_CHIP_TIMES_LOGGED,
  }).filter((chip) => !favoriteNameKeys.has(normalizeFoodNameKey(chip.name)));
  const daysSinceLastLog = resolveDaysSinceLastLog(totalsWindow, today, hasAnyLogs);

  // Copy-from-yesterday (item 5): offered whenever the previous day has
  // anything worth copying — no longer gated on the viewed day being empty —
  // broken down per meal so a single meal can be copied, not only the whole day.
  const previousDate = shiftDate(date, -1);
  const previousDayLogs = allLogs
    .filter((log) => log.dayKey === previousDate)
    .toSorted((a, b) => a.loggedAt - b.loggedAt);
  const copyableMeals: CopyableMeal[] = groupLogsByMeal(previousDayLogs).map((group) => ({
    mealType: group.mealType,
    count: group.logs.length,
  }));

  // Backup-nudge gating (item 6): deliberately NOT `hasAnyLocalData()` — see
  // `hasDataWorthBackingUp`'s doc for why a bare profile/goals row shouldn't
  // count.
  const [personalFoods, weightEntries] = await Promise.all([listLocalFoods(), listLocalWeightEntries()]);

  // A protein floor for someone who set none: scaled by their own latest
  // weigh-in, or by height and sex, and tagged `'default'` downstream so the
  // row reads as a reference rather than as a goal they chose.
  const bodyMetrics = await getLocalBodyMetrics();
  // The stage is resolved against the real `today`, never the viewed date: the
  // reference follows where the person is now, and paging back through history
  // must not re-date a pregnancy.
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
    // Aged against the real `today`, like the stage above.
    birthYear: bodyMetrics.birthYear,
    currentYear: Number(today.slice(0, 4)),
    // The instance's basis, resolved as the vitamin and mineral rows resolve
    // theirs (`nutrient-reference-basis-client.ts`): DGE by age and sex, or
    // EFSA's 0.83 g/kg.
    nutrientReferenceBasis: await readNutrientReferenceBasis(serverLoader),
  }).grams;

  // The calendar's per-day paint, built off the SAME goals Overview and
  // `/trends` grade against: `resolveAdherenceGoals` is the one builder all
  // three call, so a day never shows one verdict on the popover calendar and a
  // different one on a grid. `allLogs` is already the whole device history
  // (read above for the habit strip and the recents), so this costs no second
  // store read.
  const calendarDayLevels = selectCalendarDayLevels({ allLogs, goals: adherenceGoals, today });
  // Same rule `buildAdherenceGrid` uses for its own `.mode`: whether goals are
  // configured at all, never whether the calendar happens to have painted a
  // day yet, so the legend is right even before the first log lands.
  const calendarMode: AdherenceMode = countConfiguredGoals(adherenceGoals) > 0 ? 'adherence' : 'activity';

  // The nudge toward "save as meal" (M227/03). The run itself is decided by a
  // pure selector over every entry on the device; this only subtracts the
  // slots the person has already waved away, so a dismissal survives a reload
  // without the component having to remember anything.
  const dismissedHints = readDismissedHints();
  const saveMealHintSlots = selectRepeatedMealSlots({ logs: allLogs, date }).filter(
    (slot) => !dismissedHints.has(slot),
  );

  return {
    date,
    today,
    isToday,
    timezone,
    cautionProfile: cautionProfileOf(profile),
    logs: logsForDay,
    mealGroups,
    summary,
    goals: {
      ...goals,
      kcalTarget,
      proteinReferenceG,
      proteinReferenceMissingDate: selectMissingReferenceDate(stage),
    },
    habitStrip,
    loggedDaysCount: countLoggedDays(habitStrip),
    frequentChips,
    favoriteChips,
    hasAnyLogs,
    daysSinceLastLog,
    canCopyYesterday: copyableMeals.length > 0,
    copyableMeals,
    copyableEntries: previousDayLogs,
    totalLogCount: allLogs.length,
    aiEstimatedLogCount: allLogs.filter((log) => log.aiEstimated).length,
    daysSinceExportBackup: await daysSinceExport(),
    // Read from the `firstDataAt` marker in the store's VALUES partition, so
    // it still reports the true age of this device's data after a tables wipe.
    daysSinceFirstDataLocal: await daysSinceFirstData(),
    hasLocalData: hasDataWorthBackingUp({
      logCount: allLogs.length,
      foodCount: personalFoods.length,
      weightEntryCount: weightEntries.length,
    }),
    calendarDayLevels,
    calendarMode,
    saveMealHintSlots,
    micronutrients: {
      // The same window arithmetic and the same coverage bar `/nutrients`
      // uses, over the one viewed day.
      intake: computeMicronutrientsInWindow(
        withBackfilledMicronutrients({ logs: logsForDay, ledger: backfillLedger }),
        { fromDate: date, toDate: date },
        { minCoverageFraction: DEFAULT_MIN_COVERAGE_FRACTION },
      ),
      isFillPending: hasPendingBackfill({ logs: logsForDay, ledger: backfillLedger }),
      metrics: bodyMetrics,
      // Aged against the real `today`, like the protein reference above.
      currentYear: Number(today.slice(0, 4)),
    },
  };
}
clientLoader.hydrate = true as const;

////////////////////////////////////////////////////////////////////////////////
// Display helpers
////////////////////////////////////////////////////////////////////////////////

/**
 * Renders a per-serving macro value with its unit, or "unknown" when the
 * macro wasn't recorded. Replaces the old `formatMacro` + template-literal-
 * appended unit pairing, which rendered a bare em dash followed by a stray
 * unit ("protein —g") for any unrecorded macro (carbs-audit round, item 1).
 */
export function formatMacroOrUnknown(value: number | null, unit: string, t: Translate, language: string): string {
  return value === null ? t('diary.macros.unknown') : formatMeasureIn(language, value, unit);
}

/**
 * Net-carb display shared by every level of this page — a single entry, a
 * meal subtotal, and the day total — so the tracked metric never differs in
 * precision or rounding depending on where it's read (carbs-audit round,
 * item 4: entry rows used to show one decimal place while the meal/day
 * totals rounded to whole grams). Hedged with a leading "~" when the total it
 * describes includes AI estimates.
 */
export function formatNetCarbGrams(value: number, hasEstimates: boolean, language: string): string {
  return `${hasEstimates ? '~' : ''}${formatMacroNumberIn(language, value)}`;
}

/**
 * One entry's net carbs, reusing `summarizeDay`'s per-entry rule via a
 * one-item array rather than re-deriving the carbs-minus-fiber-minus-polyols
 * subtraction locally. Going through the shared `localFoodLogToSnapshot` is
 * what makes a curated entry's stored authoritative figure win here — a
 * hand-rolled projection is precisely how this row rendered "0 g net carbs"
 * for a fibre-heavy curated food.
 */
function entryNetCarbs(log: LocalFoodLog): number {
  return summarizeDay([localFoodLogToSnapshot(log)]).netCarbs;
}

/**
 * The entry row's single carbs figure. This is the fix for the primary
 * defect this round: entry rows used to render TOTAL carbs while the day
 * headline and every meal-section header rendered NET carbs — same word, two
 * different numbers, one screen. Every level of this page now shows the same
 * metric, labeled the same way: "unknown" (never a misleading "0g net
 * carbs") when this entry has no carbs data at all, otherwise the same
 * one-decimal, "~"-hedged figure the meal and day totals use.
 */
export function formatEntryNetCarbs(log: LocalFoodLog, t: Translate, language: string): string {
  if (hasUnknownNetCarbs(log)) return t('diary.entry.netCarbsUnknown');
  return t('diary.netCarbsValue', { value: formatNetCarbGrams(entryNetCarbs(log), log.aiEstimated, language) });
}

/** Whether this entry has no net-carb figure at all, the one rule the row and the meal pill above it both read. */
function hasUnknownNetCarbs(log: LocalFoodLog): boolean {
  return log.macros.carbs === null;
}

/**
 * A meal group's net-carb pill.
 *
 * A group whose entries ALL read "net carbs unknown" has no subtotal to state:
 * `summarizeDay` counts an unknown as nothing, so the pill said "0 g net
 * carbs" over rows that each said "unknown" one line below it (the mobile
 * audit found this on two meals of the demo diary). It says the same thing its
 * rows say instead, in the same words, so the two can never disagree.
 *
 * A group with SOME known entries keeps its partial figure. That is the rule
 * the day headline already follows, where `getSummaryCaveat` adds a caveat
 * line rather than withholding the number.
 */
export function formatGroupNetCarbs(group: MealGroup, t: Translate, language: string): string {
  if (group.logs.length > 0 && group.logs.every(hasUnknownNetCarbs)) return t('diary.entry.netCarbsUnknown');
  return t('diary.netCarbsValue', {
    value: formatNetCarbGrams(group.subtotal.netCarbs, group.subtotal.hasEstimates, language),
  });
}

/**
 * Single caveat line for the day summary. Missing data takes precedence over
 * estimate hedging — a total built on unknown macros is more suspect than one
 * built on estimates. Returns null when the totals are fully known and manual.
 */
function getSummaryCaveat(summary: DaySummary, t: Translate): string | null {
  if (summary.hasUnknowns) return t('diary.caveat.missingData');
  if (summary.hasEstimates) return t('diary.caveat.estimates');
  return null;
}

/** Hidden-input string for an optional per-serving macro (null → empty, so unknowns stay blank). */
function macroHidden(value: number | null): string {
  return value === null ? '' : String(value);
}

/** An entry's portion for display: the chosen household unit ("2 eggs") when one was recorded, plus the authoritative grams — otherwise a plain gram figure (item 7). */
export function formatEntryPortion(log: LocalFoodLog, language?: string | null): string {
  // Whole grams here (`Math.round`, matching the old `toFixed(0)`) — a portion
  // is a coarse figure — but through the SHARED unit helper, so the row reads
  // "182 g" like every other gram figure on the page rather than "182g".
  const grams = formatMeasureIn(language, Math.round(log.quantityGrams), 'g');
  if (!log.portion) return grams;
  const label = formatPortionLabel({ unit: log.portion.unit, quantity: log.portion.quantity, language });
  return `${label} (${grams})`;
}

/**
 * An entry's logged time, in the resolved local time zone — "8:32 AM" in
 * English, "08:32" in German (12- vs 24-hour is a locale convention, not a
 * setting). An omitted `language` falls back to English so existing callers
 * and tests keep their current output.
 *
 * The formatting itself is `#app/lib/format-clock-time`'s — this wrapper exists
 * only for the positional `(loggedAt, timezone, language?)` signature its
 * callers and tests already use, and for the language fallback.
 *
 * The fallback is resolved in the BODY, not as a `language = DEFAULT_LANGUAGE`
 * default parameter, and that is load-bearing rather than stylistic: it is what
 * makes this file buildable. React Router 8.1.0's route-chunk splitter walks
 * the identifiers each chunked export (`clientLoader`, `clientAction`,
 * `HydrateFallback`) depends on, and when that walk reaches an identifier
 * sitting in an `AssignmentPattern` — a default parameter — inside an EXPORTED
 * function declaration, it looks for an enclosing `VariableDeclarator`, finds
 * none, and throws `Expected a Path, but got null` with no source location.
 * Moving the reference into the body takes it out of the pattern and the walk
 * completes. See the note above `HydrateFallback` for the full rule.
 */
export function formatEntryTime(loggedAt: number, timezone: string, language?: string): string {
  const resolved = language ?? DEFAULT_LANGUAGE;
  return formatClockTime(loggedAt, { timezone, language: resolved });
}

/**
 * Id of the newest log entry when it was created within the last minute, else
 * null — used to briefly highlight a row that a scan, quick-add, or chip just
 * landed. Client-only (via a mount effect) so the wall-clock read never causes
 * an SSR/hydration mismatch, and re-evaluated whenever the loaded logs change (a
 * fresh insert bumps the newest `createdAt`).
 */
function useJustAddedLogId(logs: LocalFoodLog[]): string | null {
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    setNowMs(Date.now());
  }, [logs]);

  if (nowMs === null) return null;
  const newest = logs.reduce<LocalFoodLog | null>(
    (latest, log) => (latest === null || log.createdAt > latest.createdAt ? log : latest),
    null,
  );
  if (newest === null) return null;
  const ageMs = nowMs - newest.createdAt;
  return ageMs >= 0 && ageMs < RECENT_LOG_THRESHOLD_MS ? newest.id : null;
}

/**
 * Cross-tab convergence (item 9): the primary store already reconciles
 * another tab's write into THIS tab's in-memory TinyBase store within about a
 * second (see `local-store/persist.ts`'s `startAutoLoad` doc), but this
 * route's rendered data is a point-in-time snapshot taken by `clientLoader` —
 * nothing re-runs it just because the underlying store changed underneath.
 * Polling `revalidate()` while the tab is visible is the simplest fix that
 * needs no changes to `local-store` itself: a background/hidden tab does no
 * work (paused on `visibilitychange`), and a visible tab picks up another
 * tab's write within one poll tick after the store's own reconciliation
 * window. Skips a poll while a revalidation is already in flight.
 */
function useLiveDiaryRevalidation(): void {
  const revalidator = useRevalidator();
  useEffect(() => {
    if (globalThis.document === undefined) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer !== null) return;
      timer = setInterval(() => {
        if (revalidator.state === 'idle') revalidator.revalidate();
      }, LIVE_REVALIDATE_POLL_MS);
    };
    const stop = () => {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') start();
      else stop();
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [revalidator]);
}

////////////////////////////////////////////////////////////////////////////////
// Date nav + habit strip
////////////////////////////////////////////////////////////////////////////////

/**
 * Day navigation: prev/next paging (next disabled once the viewed day IS
 * today — item 3), the human day label, and a calendar popover for jumping
 * straight to any past day (carbs-audit round → date-nav rework: replaces a
 * hidden native `<input type="date">` opened via `showPicker()` plus a tiny
 * underlined "Today" link floating under the heading — reported as "weird
 * and confusing" — with the shadcn `Popover`/`Calendar` pair below).
 *
 * The center date button IS the popover trigger: tapping it (or its
 * chevron-down) opens a `CalendarPicker` anchored underneath, in single-select
 * mode, disabling any day after `today` (item 3 — a future diary day has
 * nothing to show). The calendar's displayed month starts on the viewed
 * date, via `month={dayKeyToLocalDate(date)}` — so paging back several days
 * with Prev/Next still opens the popover on the right month rather than
 * always defaulting to the current one.
 *
 * "Back to today" is now a real, clearly-labeled `Button` (never a bare
 * underlined word) rather than a fragment floating unexplained under the
 * date — it appears in two places when browsing a past day: inline next to
 * the date button, and again as the popover's footer action, so it's
 * reachable whether or not the calendar is open. The date label itself picks
 * up a muted amber tint while viewing a past day, a second, quieter cue that
 * doesn't rely on either button being visible.
 *
 * Selecting a day in the calendar converts the `Date` back to a `YYYY-MM-DD`
 * day key via `localDateToDayKey` (never `toISOString()` — see
 * `#app/lib/day-key-date`'s header for the UTC-shift bug that would
 * reintroduce) and navigates to `/diary?date=<key>` (or bare `/diary` for
 * today), closing the popover.
 *
 * Every day cell also carries a goal-adherence fill, reusing the exact model
 * and the exact colours the 13-week grid draws on `/trends` and Overview
 * (`#app/lib/calendar-day-levels`, `#app/lib/adherence-cell-fill`), so a day
 * can never read one verdict there and a different one here. The
 * `AdherenceLegend` in the popover's footer explains the colours without any
 * new copy, and is always visible, not only while browsing a past day.
 */
function DateNav({
  date,
  today,
  calendarDayLevels,
  calendarMode,
}: {
  date: string;
  today: string;
  /** Every logged day's resolved paint, keyed by `YYYY-MM-DD` (see `#app/lib/calendar-day-levels`). */
  calendarDayLevels: Record<string, CalendarDayLevel>;
  /** Whether the calendar reads as a goal-adherence ramp or a plain logged/not record. */
  calendarMode: AdherenceMode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useAppNavigate();
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const isToday = date === today;
  const canGoNext = date < today;
  const todayDate = dayKeyToLocalDate(today);

  const goToDay = (nextDate: Date) => {
    const nextKey = localDateToDayKey(nextDate);
    navigate(nextKey === today ? '/diary' : `/diary?date=${nextKey}`);
    setIsPickerOpen(false);
  };

  // Which of the six paintable states (`#app/lib/adherence-cell-fill`) one
  // calendar day is in, or null for a day with no log at all, or for the
  // SELECTED day itself. The selected day is excluded on purpose: it already
  // carries the calendar's one pre-existing solid fill (the `selected`
  // classnames in `calendar.tsx`), and a second `[&>button]:bg-*` class
  // competing for the same background would have to depend on Tailwind's
  // generated CSS order to lose, a guarantee nothing here can make. Leaving
  // the selected day out of every bucket makes "selected wins" unconditional
  // rather than a coincidence of build order.
  const modifierForDate = useCallback(
    (candidate: Date): CalendarDayModifier | null => {
      const key = localDateToDayKey(candidate);
      if (key === date) return null;
      const entry = calendarDayLevels[key];
      return entry === undefined ? null : calendarDayModifierFor(entry);
    },
    [calendarDayLevels, date],
  );

  const dayModifiers = useMemo(
    () =>
      ({
        logged: (candidate: Date) => modifierForDate(candidate) === 'logged',
        unrated: (candidate: Date) => modifierForDate(candidate) === 'unrated',
        rated1: (candidate: Date) => modifierForDate(candidate) === 'rated1',
        rated2: (candidate: Date) => modifierForDate(candidate) === 'rated2',
        rated3: (candidate: Date) => modifierForDate(candidate) === 'rated3',
        rated4: (candidate: Date) => modifierForDate(candidate) === 'rated4',
      }) satisfies Record<CalendarDayModifier, (candidate: Date) => boolean>,
    [modifierForDate],
  );

  // The day button's accessible name: react-day-picker's own locale-aware
  // date phrase, plus the day's verdict. `unrated` and `logged` repeat the
  // exact sentence the 13-week grid already speaks
  // (`trends.grid.cell.unrated`/`.logged`).
  //
  // A `rated` day gets `trends.grid.cell.level`, which names the RAMP STEP and
  // not a goal count. `calendarDayLevels` carries only `status`/`level`, and a
  // level is `levelForShare`'s 1-to-4 scaling of the SHARE of goals met, so
  // somebody who set one goal and met it is on level 4 with one goal. Saying
  // "4 of 4 goals" there would be false; saying "level 4 of 4" is the same
  // thing the legend's own ramp says. The grid's `metCount` string is the one
  // that may speak in goals, because the grid has the counts.
  // THE PICKER'S LOCALE, named here as well as defaulted in the wrapper,
  // because the day label below builds on it: react-day-picker's exported
  // `labelDayButton` is the English one and appends "Today" and "selected" in
  // English whatever the locale, so the base has to come from the locale's own
  // labels (M251 spec 01).
  const pickerLocale = calendarLocale(i18n.language);
  const localeLabelDayButton = calendarDayButtonLabel(i18n.language);
  const labelDayButton = useCallback(
    (...args: Parameters<DayButtonLabel>): string => {
      const base = localeLabelDayButton(...args);
      const entry = calendarDayLevels[localDateToDayKey(args[0])];
      if (entry === undefined) return base;
      if (entry.status === 'logged') return `${base}. ${t('trends.grid.cell.logged')}`;
      if (entry.status === 'unrated') return `${base}. ${t('trends.grid.cell.unrated')}`;
      return `${base}. ${t('trends.grid.cell.level', { level: entry.level })}`;
    },
    [calendarDayLevels, localeLabelDayButton, t],
  );

  const hasUnratedCalendarDays = useMemo(
    () => Object.values(calendarDayLevels).some((entry) => entry.status === 'unrated'),
    [calendarDayLevels],
  );

  return (
    <div
      data-slot="date-nav"
      className="flex items-center justify-between gap-2 max-md:w-full md:shrink-0 md:justify-start md:gap-0"
    >
      <Button
        variant="ghost"
        size="icon"
        asChild
        aria-label={t('diary.nav.previousDay')}
        className={DATE_NAV_ARROW_CLASS}
      >
        <Link to={`/diary?date=${shiftDate(date, -1)}`}>
          <BrandIcon name="chevron-left" className="h-4 w-4 md:size-5" />
        </Link>
      </Button>

      <div className="flex min-w-0 items-center gap-2 md:contents">
        <Popover open={isPickerOpen} onOpenChange={setIsPickerOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              aria-label={t('diary.nav.openCalendar', { day: formatDayLabel(date, i18n.language) })}
              className={cn(
                'h-11 gap-1.5 px-2 text-lg font-semibold tabular-nums min-[400px]:px-4',
                // One width for every day, so the arrow beside it stays under the mouse while a person pages.
                // With it the group is as wide as the calendar, which opens under it edge to edge.
                // Under 1200 px of window the add field stands in the same bar and needs the room for its words.
                'md:h-10 md:min-w-51.5 md:gap-2 md:border-y md:border-muted-foreground/45 md:bg-card md:px-3 md:text-sm lg:max-[75rem]:min-w-44',
                FOCUS_RING_INSET_CLASS,
                !isToday && 'text-accent-amber',
              )}
            >
              <BrandIcon name="calendar" className="hidden text-muted-foreground md:block md:size-5" />
              {/* THE LABEL KEEPS ONE BOX, as wide as the longest day of the six languages. Inter draws a day up
                  to 11 px wider than its fallback, so a late font moved the date and the icons beside it. At
                  320 px there is no room to keep. */}
              <span className="text-center min-[360px]:min-w-[6.8em]">{formatDayLabel(date, i18n.language)}</span>
              <BrandIcon name="chevron-down" className="h-4 w-4 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          {/* `collisionPadding` keeps the panel a gutter's width off both
              screen edges. Without it Radix flushed it against the left edge
              at 360px, where the popover is wider than the room its trigger
              leaves (the mobile audit measured left 0, width 278). */}
          <PopoverContent className="w-auto p-0" align="center" collisionPadding={POPOVER_COLLISION_PADDING_PX}>
            <CalendarPicker
              locale={pickerLocale}
              mode="single"
              selected={dayKeyToLocalDate(date)}
              // The month it opens on, not the month it stays on: with `month` and no handler its arrows did nothing.
              defaultMonth={dayKeyToLocalDate(date)}
              disabled={{ after: todayDate }}
              modifiers={dayModifiers}
              modifiersClassNames={CALENDAR_DAY_MODIFIER_CLASSNAMES}
              labels={{ labelDayButton }}
              onSelect={(nextDate) => {
                if (!nextDate) return;
                goToDay(nextDate);
              }}
            />
            <div className="space-y-2 border-t p-2">
              <AdherenceLegend mode={calendarMode} hasUnratedDays={hasUnratedCalendarDays} />
              {!isToday && (
                <Button variant="secondary" size="sm" className="w-full" onClick={() => goToDay(todayDate)}>
                  {t('diary.nav.jumpToToday')}
                </Button>
              )}
            </div>
          </PopoverContent>
        </Popover>
        {/*
          THE SHORTCUT IS AN ICON ON A NARROW PHONE. Spelled out, this button and the
          date beside it needed 383 px of a 328 px row at 360, and the "next
          day" arrow was pushed off the right edge of the screen (worse in
          German, where the label is "Zu heute springen"). The word comes back
          at 400 px, and the icon-only state still says the same sentence to a
          screen reader and in its tooltip, so nothing is lost but the width.
        */}
        {!isToday && (
          <Button
            variant="outline"
            size="sm"
            asChild
            aria-label={t('diary.nav.jumpToToday')}
            title={t('diary.nav.jumpToToday')}
            className="h-11 w-11 shrink-0 p-0 min-[400px]:h-8 min-[400px]:w-auto min-[400px]:px-2 min-[400px]:text-xs md:order-last md:ml-2 md:h-10 md:px-3 md:text-sm"
          >
            <Link to="/diary">
              <BrandIcon name="chevrons-right" className="h-4 w-4 min-[400px]:hidden" />
              {/* One short word on screen ("Today"), the full sentence in the
                  label and the tooltip. The sentence spelled out ran past the
                  next-day arrow at 411 px (operator, 2026-09-23). */}
              <span className="hidden whitespace-nowrap min-[400px]:inline">{t('diary.nav.today')}</span>
            </Link>
          </Button>
        )}
      </div>

      {canGoNext ?
        <Button
          variant="ghost"
          size="icon"
          asChild
          data-slot="next-day"
          aria-label={t('diary.nav.nextDay')}
          className={DATE_NAV_ARROW_CLASS}
        >
          <Link to={`/diary?date=${shiftDate(date, 1)}`}>
            <BrandIcon name="chevron-right" className="h-4 w-4 md:size-5" />
          </Link>
        </Button>
      : <Button
          variant="ghost"
          size="icon"
          disabled
          data-slot="next-day"
          aria-label={t('diary.nav.nextDay')}
          title={t('diary.nav.alreadyToday')}
          className={DATE_NAV_ARROW_CLASS}
        >
          <BrandIcon name="chevron-right" className="h-4 w-4 md:size-5" />
        </Button>
      }
    </div>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Goal-aware day summary
////////////////////////////////////////////////////////////////////////////////

interface DiaryGoals {
  netCarbsCeiling: number | null;
  proteinFloor: number | null;
  /** The calorie target as displayed: what the person typed in, plus any EFSA pregnancy or lactation addition. */
  kcalTarget: number | null;
  /** The population reference protein floor, used only while `proteinFloor` is null. */
  proteinReferenceG: number;
  /** Which date would make both references follow the person's real stage, or null. */
  proteinReferenceMissingDate: MissingReferenceDate | null;
  /** The eating style's lens, which decides the day's one verdict. */
  lens: EatingStyleLens;
  /** Which figure the day card leads with (`effectiveMainGoal`). */
  mainGoal: MainGoalId;
}

/**
 * Pure formatter for the day's full macro-breakdown line. Two defects fixed
 * here: (1) Carbs/Fiber/Protein/Fat now share the headline's own one-decimal
 * rounding (`formatMacroNumber`) instead of a hard `Math.round()` — a small
 * day's fractional grams no longer disappear into "Carbs 0g" directly under
 * a "0.3g net carbs" headline, the same sub-gram vanishing act already fixed
 * at the headline level but not here; (2) "kcal" is spelled out as
 * "calories". Exported for direct testability.
 */
export function formatMacroBreakdownLine(summary: DaySummary, t: Translate, language: string): string {
  return t('diary.macros.breakdownLine', {
    carbs: formatMacroNumberIn(language, summary.carbs),
    fiber: formatMacroNumberIn(language, summary.fiber),
    protein: formatMacroNumberIn(language, summary.protein),
    fat: formatMacroNumberIn(language, summary.fat),
    kcal: Math.round(summary.kcal),
  });
}

/**
 * The distances that leave the graph paper room between the hero's lines of text, from `md`. The label stands 10 px over
 * the figure, and the second line of a caption one cell of 28 px under the first. Where the rows stand beside the figure,
 * on the paper, each is two cells high, with a meter or without one, so one shift clears them all.
 */
const HERO_TEXT_PITCH_CLASS =
  'md:[&_[data-slot=budget-lead]_p+p]:mt-2.5 md:[&_[data-slot=budget-lead]>p]:gap-y-2 md:@xl/day:[&_li:first-child]:min-h-11 md:@xl/day:[&_li:not(:first-child,:last-child)]:min-h-14';

/**
 * Where the lines of the graph paper stand in the day's hero, from `md`: between its lines of text, never through one
 * (DESIGN.md section 5b). The text stands on three heights, by the verdict chip over it and the target under it, and the
 * page has one column under 1200 px and two from there, so there are six measured places.
 *
 * Beside the meals the card is also 338 px inside, and the paper's last upright line stood 2 px from the border. Twelve
 * pixels to the left, and it ends between two lines.
 */
function heroPaperClass({ hasChip, hasTarget }: { hasChip: boolean; hasTarget: boolean }): string {
  if (hasChip)
    return 'md:[background-position:0_0,-1px_-1px,-1px_10px] min-[75rem]:[background-position:0_0,-13px_-1px,-1px_5px]';
  if (hasTarget)
    return 'md:[background-position:0_0,-1px_-1px,-1px_16px] min-[75rem]:[background-position:0_0,-13px_-1px,-1px_11px]';
  return 'md:[background-position:0_0,-1px_-1px,-1px_21px] min-[75rem]:[background-position:0_0,-13px_-1px,-1px_16px]';
}

/**
 * The day summary, openplate's most-looked-at surface, recomposed as BUDGET
 * ROWS.
 *
 * M129/06 made this card novice-first and M200 spec 02 gave it one ring per
 * goal the person set; this pass drops the rings. A ring carries one metric
 * per circle and a phone fits two of them, so protein and fiber stayed buried
 * in a "Day details" drawer while two circles fought over the top of the card.
 * Four rows say the same thing in less height than two rings, and what was in
 * the drawer is simply on the card now.
 *
 * Top to bottom: the qualitative carb verdict, the budget rows, what the day
 * was made of, and one collapsed offer of foods that would close the day's
 * dominant gap. `buildDayBudgetRows` owns which rows exist and every word in
 * them, so nothing about the day is decided here.
 *
 * THE TWO MIDDLE BLOCKS ASK DIFFERENT QUESTIONS, and keeping them that way is
 * this function's one real composition rule. `DayBudgetRows` states AMOUNTS
 * against what the person set. `WhatYouAte` states the day's SHAPE: the ratio
 * bar and the four shares under it, plus the facts no row carries.
 *
 * A design audit found the rule broken. `buildDayBudgetRows` pushes a protein,
 * a fat and a fiber row for every account, unconditionally, and "What you ate"
 * printed those same three gram figures again a few hundred pixels below, as
 * bare numbers with no goal beside them. The reader met two similar dark blocks
 * saying almost the same thing. The fix was to take the repeat out of the lower
 * block rather than to weaken either one: see `MacroBreakdown`.
 *
 * `kcalLine` below is the same rule, and it is the older half of it: the
 * absolute calorie figure is withheld exactly when a calorie budget row is
 * carrying it. A new figure added to this card belongs in ONE of the two
 * blocks, never in both.
 */
function DaySummaryColumn({
  week,
  hasLogs,
  summary,
  goals,
  addBase,
  date,
  loggedFoodNames,
  celebrating,
  micronutrients,
}: {
  /** The week strip, which stands between the two cards from `md` and over them on a phone. */
  week: ReactNode;
  /** False on an empty day, where the column stands at zero. */
  hasLogs: boolean;
  summary: DaySummary;
  goals: DiaryGoals;
  addBase: string;
  /** The viewed day, scopes the count-up so paging days doesn't tween one day's figure into another's, and rotates the suggestions. */
  date: string;
  /** The names of the foods logged on that day, so the suggestions don't offer back what was already eaten. */
  loggedFoodNames: readonly string[];
  /** True while a one-time celebration is playing, which pulses this card's edge. */
  celebrating: boolean;
  /** The day's vitamins and minerals, for the block under "What you ate". */
  micronutrients: MicronutrientSnapshotInputs;
}) {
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
  const hasAnyGoal = goals.netCarbsCeiling !== null || goals.proteinFloor !== null || goals.kcalTarget !== null;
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
  // The main goal's row leads (`buildDayBudgetRows` puts it first), and it is
  // no longer always net carbs, so the two budget rows are found by KEY. Net
  // carbs is always built; calories only for a calorie target or a calorie
  // main goal.
  const leadRow = rows[0];
  const netCarbsRow = rows.find((row) => row.key === 'netCarbs');
  if (netCarbsRow === undefined) throw new Error('buildDayBudgetRows built no net-carb row');
  const caloriesRow = rows.find((row) => row.key === 'calories') ?? null;

  // ONE tweened scalar per BUDGET row: the headline counts toward its own
  // figure and the meter follows the settled fraction. Keyed by day + framing
  // so switching days or goal modes resets instead of tweening across. Fixed
  // calls rather than one per row, because the number of rows changes with the
  // person's goals and a hook may not.
  const animatedNetCarbs = useCountUp(
    netCarbsRow.headlineNumeric ?? 0,
    `${date}:${netCarbsRow.headlineMode ?? 'none'}`,
  );
  const animatedCalories = useCountUp(
    caloriesRow?.headlineNumeric ?? 0,
    `${date}:${caloriesRow?.headlineMode ?? 'none'}`,
  );
  // The lead's big figure is what the day CONSUMED, and it counts toward it
  // the same way (DESIGN.md section 7, the hero figure counts old to new).
  // Keyed by the lead's metric as well, so switching the main goal resets
  // rather than tweening protein grams into calories.
  const animatedLeadConsumed = useCountUp(leadRow.consumed, `${date}:lead:${leadRow.key}`);
  const animatedLeadFigure = formatBudgetFigure({
    row: leadRow,
    numericValue: animatedLeadConsumed,
    language: i18n.language,
    t,
  });
  const animatedHeadlines: AnimatedHeadlines = {
    netCarbs: formatBudgetHeadline({
      row: netCarbsRow,
      numericValue: animatedNetCarbs,
      hasEstimates: summary.hasEstimates,
      language: i18n.language,
      t,
    }),
    calories:
      caloriesRow === null ? null : (
        formatBudgetHeadline({
          row: caloriesRow,
          numericValue: animatedCalories,
          hasEstimates: summary.hasEstimates,
          language: i18n.language,
          t,
        })
      ),
  };

  // The absolute calorie figure is a "What you ate" fact, and only for someone
  // with no calorie target. With a target, the calorie BUDGET row above
  // already carries the same number, framed as an answer.
  const kcalLine =
    caloriesRow !== null ? null : (
      <p className="text-sm text-muted-foreground">
        <Figures text={t('diary.kcal.absolute', { value: Math.round(summary.kcal) })} />
      </p>
    );

  // The hero panel (M129/01, reworked in M243/04): this is the diary's single
  // most-looked-at card, so it wears `.surface-brand`, an ordinary card fill
  // with graph paper drawn inside it (see app.css).
  // The celebration pulse rides on the hero card's own edge: no extra element,
  // no layout shift, and gated behind `motion-safe:` so a reduced-motion
  // visitor simply doesn't get it (see app.css).
  const heroCardClass = cn(
    'surface-brand @container/day overflow-hidden max-md:order-2 max-md:border-b-0 md:order-1',
    heroPaperClass({ hasChip: verdict.lens !== 'none', hasTarget: leadRow.target !== null }),
    // A phone has one column, and on an empty day the empty state is all of it.
    !hasLogs && 'max-md:hidden',
    celebrating && 'motion-safe:animate-celebrate',
  );
  const detailCardClass = cn(
    '@container/details max-md:order-3 max-md:-mt-6 max-md:border-t-0 md:order-4',
    // Where the page is one column the details close it, and the details of nothing are not worth a card there.
    !hasLogs && 'max-[75rem]:hidden',
  );

  return (
    <>
      <div className="max-md:order-1 md:order-2">{week}</div>
      <Card className={heroCardClass}>
        {/* `p-4 space-y-4` on a phone (M243 spec 05a): the hero filled about
            four fifths of the screen, and the graph paper is only worth drawing
            if some of the page shows beside it. */}
        <CardContent className="space-y-4 p-4 sm:p-5 md:space-y-5 md:p-(--card-pad)">
          {/* No eyebrow here: the date navigation directly above already names
              the day this card describes. */}
          {/* A style with no lens gets no verdict, on any day. With one, an
              empty day holds the chip's place with a plain statement: a grade
              for nothing eaten would be praise for an empty plate. */}
          {hasLogs ?
            <DayVerdictChip verdict={verdict} />
          : verdict.lens !== 'none' && <EmptyDayChip />}
          <div className={cn('space-y-1', HERO_TEXT_PITCH_CLASS)}>
            <DayBudgetRows
              rows={rows}
              animatedHeadlines={animatedHeadlines}
              lead={{ animatedFigure: animatedLeadFigure }}
            />
            {/* `inline-flex min-h-11` rather than `inline-block` (M243 spec
                05a): 16 px of ink is not a target a thumb can hit, so the words
                keep their size and sit centred in a 44 px box. */}
            {/* Withheld when the lead already says "No daily target" as a link to
                the same page: two links to one place, one line apart, is one too
                many. */}
            {!hasAnyGoal && leadRow.target !== null && (
              <Link
                to="/settings/nutrition"
                className="inline-flex min-h-11 items-center text-xs text-primary underline-offset-4 hover:underline md:min-h-5 md:pt-2 md:text-sm"
              >
                {t('diary.drilldown.setTargets')}
              </Link>
            )}
          </div>
        </CardContent>
      </Card>
      {/* The day in detail. On a phone it closes the card above, with one
          hairline between them. From `md` it is a card of its own under the
          week, so the week stays in sight beside the figure it explains. */}
      <Card className={detailCardClass}>
        <CardContent className="space-y-4 p-4 pt-0 sm:p-5 sm:pt-0 md:space-y-6 md:p-(--card-pad) md:@2xl/details:grid md:@2xl/details:grid-cols-2 md:@2xl/details:gap-x-12 md:@2xl/details:gap-y-6 md:@2xl/details:space-y-0">
          <div className="border-t pt-4 md:border-t-0 md:pt-0">
            <WhatYouAte
              summary={summary}
              caveat={getSummaryCaveat(summary, t)}
              kcalLine={kcalLine}
              isDayEmpty={!hasLogs}
            />
          </div>
          {/* What the day held beyond the macros: the vitamin and mineral
              count, the gaps, and the door into `/nutrients` for this one day.
              A part of the day summary, not a second hero, so it draws no
              surface of its own. */}
          {hasLogs && (
            <div className="border-t pt-4 md:pt-6 md:@2xl/details:border-t-0 md:@2xl/details:pt-2.5">
              <MicronutrientSnapshotBlock {...micronutrients} to={nutrientsDayHref(date)} scope={{ kind: 'day' }} />
            </div>
          )}
          {/* An empty day is not a day with a gap in it. */}
          {hasLogs && (
            <SuggestionsDisclosure gaps={gaps} addBase={addBase} dateKey={date} loggedFoodNames={loggedFoodNames} />
          )}
        </CardContent>
      </Card>
    </>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Entry list, grouped by meal (item 1)
////////////////////////////////////////////////////////////////////////////////

/**
 * Provenance pill derived from the log row: a curated match wins a neutral
 * "From our food database" chip — no brand name on every row (carbs-audit
 * round, item 3; matches the wording the add flow already uses for the same
 * source). The licence credit for that data is discharged once, at the point
 * of adding a food, not repeated as a brand chip on every diary row.
 * Otherwise an AI-estimated entry gets the existing "AI estimated" badge; a
 * plain manual entry gets nothing.
 */
function ProvenanceBadge({ log }: { log: LocalFoodLog }) {
  const { t } = useTranslation();
  if (log.curatedSource) {
    return (
      <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
        {t('diary.entry.fromDatabase')}
      </Badge>
    );
  }
  if (log.aiEstimated) {
    return <Badge variant="secondary">{t('diary.entry.aiEstimated')}</Badge>;
  }
  return null;
}

/** One fact of an entry row, with the dot that separates it from the fact before it. */
const ENTRY_FACT_CLASS = "relative whitespace-nowrap pl-4 before:absolute before:left-1.5 before:content-['·']";

/**
 * A day's log entry, a whole-row link to its detail receipt (where editing,
 * re-logging, and deleting live). The row is a single interactive element — no
 * nested buttons, so the entire touch target is tappable; a chevron signals
 * the drill-in. The meal itself is no longer repeated per row, the section
 * header above already states it (item 1), but the logged TIME now is.
 *
 * A card of its own on a phone, a row of the meal's one card from `md`. There
 * the net carbs leave the line of facts for a column at the right, under the
 * meal's subtotal, so a day can be read down one edge.
 */
function LogEntryRow({
  log,
  justAdded,
  time,
  cautionProfile,
}: {
  log: LocalFoodLog;
  justAdded: boolean;
  time: string;
  /** The profile facts the chips are decided from (M219/03). */
  cautionProfile: CautionProfile;
}) {
  const { t, i18n } = useTranslation();
  // DECIDED HERE, EVERY RENDER (M219/03 D6): the row stores the model's raw
  // flags and nothing else, so a status or an allergy changed on the profile
  // re-evaluates this card the next time it is drawn, with no migration.
  const cautions = decideCautions({
    flags: log.flags,
    reproductiveStatus: cautionProfile.reproductiveStatus,
    allergens: cautionProfile.allergens,
  });
  return (
    <Card
      className={cn(
        // Brand-token hover (M129 soul pass) — the row lifts onto a faint
        // teal wash instead of the old literal `teal-300`/`teal-600` border
        // pair, so a brand retune moves the whole app at once. Deliberately
        // restrained: entry rows are the densest thing on the page and must
        // stay scannable, so the tint is a hover state, never a resting one.
        'transition-colors duration-300 hover:border-primary/40 hover:bg-primary/5',
        justAdded && 'border-primary/50 bg-primary/10',
        'md:border-x-0 md:border-b-0 md:border-border md:hover:border-border',
        !justAdded && 'md:bg-transparent md:hover:bg-primary/5',
      )}
    >
      <Link to={`/diary/entry/${log.id}`} className={cn('block', FOCUS_RING_INSET_CLASS)}>
        <CardContent className="flex min-h-[3.5rem] items-center justify-between gap-4 p-4 md:gap-3 md:px-(--card-pad) md:py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium md:text-sm">{displayFoodName(log, i18n.language)}</span>
              {justAdded && (
                <Badge variant="outline" className="text-muted-foreground">
                  {t('diary.entry.justAdded')}
                </Badge>
              )}
              <ProvenanceBadge log={log} />
            </div>
            {/* The cautions, beside the provenance badge in reading order but on
                their own wrapping row, because a hedged sentence is longer than
                a badge and a badge row that wrapped one read as two badges. */}
            <FoodCautionChips cautions={cautions} className="mt-1" />
            {/*
              ONE SPAN PER FACT, each `whitespace-nowrap`. The row used to be a
              single run of text, so a narrow screen broke it wherever a space
              happened to fall and left "protein" ending one line with "17.5 g"
              starting the next. The dot belongs to the fact AFTER it and sits
              in that fact's left padding. The row is pulled left by the same
              amount and clipped, so the first fact of every line shows no dot,
              and no line can end on one.
            */}
            <div data-slot="entry-facts" className="mt-1 overflow-x-clip text-sm text-muted-foreground md:mt-0.5">
              <div className="-ml-4 flex flex-wrap gap-y-0.5">
                <span className={cn(ENTRY_FACT_CLASS, 'tabular-nums')}>{time}</span>
                <span className={ENTRY_FACT_CLASS}>
                  <Figures text={formatEntryPortion(log, i18n.language)} />
                </span>
                {/* From `md` the column at the right draws this figure, and a screen reader still meets it here in words. */}
                <span className={cn(ENTRY_FACT_CLASS, 'md:sr-only')}>
                  <Figures text={formatEntryNetCarbs(log, t, i18n.language)} />
                </span>
                <span className={ENTRY_FACT_CLASS}>
                  {t('diary.entry.protein')}{' '}
                  <Figures text={formatMacroOrUnknown(log.macros.protein, 'g', t, i18n.language)} />
                </span>
                <span className={ENTRY_FACT_CLASS}>
                  {t('diary.entry.fat')} <Figures text={formatMacroOrUnknown(log.macros.fat, 'g', t, i18n.language)} />
                </span>
                {/* "calories" already says what the number is, so appending the
                    jargon unit "kcal" on top said it twice (defect). */}
                <span className={ENTRY_FACT_CLASS}>
                  {t('diary.entry.calories')}{' '}
                  <Figures text={formatMacroOrUnknown(log.macros.kcal, '', t, i18n.language)} />
                </span>
              </div>
            </div>
          </div>
          <span
            aria-hidden="true"
            className={cn(
              'hidden shrink-0 text-right md:block',
              hasUnknownNetCarbs(log) ?
                'text-sm text-muted-foreground'
              : 'text-base font-semibold font-mono tabular-nums',
            )}
          >
            {hasUnknownNetCarbs(log) ?
              t('diary.macros.unknown')
            : `${formatNetCarbGrams(entryNetCarbs(log), log.aiEstimated, i18n.language)} g`}
          </span>
          {/* As wide as the button in the meal's head, so the figures above and below share one right edge. */}
          <span className="shrink-0 md:flex md:w-8 md:justify-center">
            <BrandIcon name="chevron-right" className="h-5 w-5 text-muted-foreground" />
          </span>
        </CardContent>
      </Link>
    </Card>
  );
}

/** One meal's section: a header (meal name + net-carb subtotal) over its entries. */
function MealGroupSection({
  group,
  justAddedLogId,
  timezone,
  cautionProfile,
  hintSlot,
}: {
  group: MealGroup;
  justAddedLogId: string | null;
  timezone: string;
  /** The profile facts each card's caution chips are decided from (M219/03). */
  cautionProfile: CautionProfile;
  /** The slot to offer the "save this as a meal" hint for, or null for no hint. */
  hintSlot: MealType | null;
}) {
  const { t, i18n } = useTranslation();
  // LIFTED, so the hint and the header button drive ONE naming form and one
  // write. A hint with its own form would be a second way to save a meal, and
  // two ways is how the two paths drift apart.
  const [isNaming, setIsNaming] = useState(false);
  const [isHintDismissed, setIsHintDismissed] = useState(false);
  return (
    // The meal is named on the ELEMENT, not only in the translated heading, so
    // a browser check can assert an entry landed in a particular slot without
    // pinning a wordsmith-owned sentence (the `data-slot="trend-bar"`
    // precedent, one screen over).
    //
    // ONE CARD PER MEAL FROM `md`: this box is the card, and its head and the
    // entries are rows with a hairline between them. On a phone the entries are
    // the cards and the head stands on the page.
    <div
      className="space-y-2 md:space-y-0 md:border md:bg-card"
      data-slot="meal-group"
      data-meal={group.mealType ?? 'none'}
    >
      {/*
        Meal headers carry the app's shared section label: grey, uppercase,
        with a hairline running from the label to the subtotal so the two read
        as one row rather than two loose fragments at opposite edges. The
        subtotal sits in a quiet neutral pill for the same reason, it is a
        figure about the group, not body copy.

        BOTH WERE BRAND TEAL until M243. A group's name and a group's
        arithmetic are not where a screen's accent belongs: the label is
        `text-muted-foreground` through `SectionEyebrow` and the pill is
        `CHIP_NEUTRAL`, so the teal is left for the tab, the one primary
        action and the links (DESIGN.md section 2).
      */}
      {/*
        THE ROW WRAPS. The naming form `SaveMealButton` opens used to be a
        fourth item on this one line, which squeezed the subtotal pill to 48 px
        and three lines. It takes a line of its own now (`basis-full` there),
        and the pill states its figure on one line whatever else is beside it.
      */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 md:gap-x-3 md:px-(--card-pad) md:py-2.5">
        <SectionEyebrow as="h3">{mealGroupLabel(group.mealType, t)}</SectionEyebrow>
        <span className="h-px flex-1 bg-primary/20 md:bg-transparent" aria-hidden="true" />
        <span
          data-slot="meal-subtotal"
          className={cn(
            CHIP_NEUTRAL,
            'text-xs font-medium whitespace-nowrap md:bg-transparent md:p-0 md:text-sm md:font-semibold',
          )}
        >
          {formatGroupNetCarbs(group, t, i18n.language)}
        </span>
        <SaveMealButton group={group} isNaming={isNaming} onNamingChange={setIsNaming} />
      </div>
      {/* The condition is spelled out rather than aliased so `hintSlot` is
          narrowed where it is passed. The hint hides itself while the naming
          field is open, because at that point the person has already said yes
          and a question under an answer is noise. */}
      {hintSlot !== null && !isHintDismissed && !isNaming && (
        <SaveMealHint
          slot={hintSlot}
          onSave={() => setIsNaming(true)}
          onDismiss={(slot) => {
            dismissHint(slot);
            setIsHintDismissed(true);
          }}
        />
      )}
      <div className="space-y-2 md:space-y-0">
        {group.logs.map((log) => (
          <LogEntryRow
            key={log.id}
            log={log}
            justAdded={log.id === justAddedLogId}
            time={formatEntryTime(log.loggedAt, timezone, i18n.language)}
            cautionProfile={cautionProfile}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * The one-line nudge toward the button above (M227/03).
 *
 * WHY IT EXISTS. "Save as meal" has been on every meal header since M123/07,
 * and two people in five days never found it. The icon is a door, this is the
 * app saying the door is there, on the one morning the person has just logged
 * the same breakfast for the third day in a row (`selectRepeatedMealSlots`).
 *
 * IT WRITES NOTHING. The English reads "Save this as a meal?" (the copy is
 * `diary.saveMeal.hint.title`), and its action only OPENS the naming field
 * that `SaveMealButton` already owns, so the bundle is built by the one
 * handler and announced by the one status message. A second form here would
 * be a second write path.
 *
 * THE DISMISSAL IS PER SLOT and per device, held in `localStorage` (see
 * `#app/lib/save-meal-hint`), so waving away the breakfast question does not
 * silence dinner and does not travel in a backup.
 */
function SaveMealHint({
  slot,
  onSave,
  onDismiss,
}: {
  slot: MealType;
  /** Opens the naming field the header button owns. */
  onSave: () => void;
  /** Records the dismissal, taking the slot back so no closure has to narrow it. */
  onDismiss: (slot: MealType) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      data-slot="save-meal-hint"
      data-meal={slot}
      className="flex flex-wrap items-center gap-x-2 gap-y-1 border border-dashed border-primary/40 bg-card/60 px-3 py-1.5 text-xs text-muted-foreground md:border-x-0 md:border-b-0 md:border-solid md:border-border md:bg-muted/50 md:px-(--card-pad) md:text-sm"
    >
      <span className="min-w-0 flex-1">{t('diary.saveMeal.hint.title')}</span>
      <button
        type="button"
        onClick={onSave}
        className={cn(
          'shrink-0 px-2 py-0.5 font-medium text-primary transition-colors hover:bg-primary/10 md:min-h-8',
          FOCUS_RING_CLASS,
        )}
      >
        {t('diary.saveMeal.trigger')}
      </button>
      <button
        type="button"
        onClick={() => onDismiss(slot)}
        className={cn(
          'shrink-0 px-2 py-0.5 transition-colors hover:bg-primary/10 hover:text-foreground md:-mr-2 md:min-h-8',
          FOCUS_RING_CLASS,
        )}
      >
        {t('diary.saveMeal.hint.dismiss')}
      </button>
    </div>
  );
}

/**
 * "Save as meal" (item 1, M123/07): a small button on the meal header that
 * bundles every entry in THIS group into a named, reusable `LocalSavedMeal`
 * (re-logged/deleted from `/meals`). Local UI state, own fetcher — the same
 * inline-toggle-then-submit shape `CopyFromYesterday`'s "choose entries"
 * picker already established, so a person familiar with one recognizes the
 * other.
 */
function SaveMealButton({
  group,
  isNaming,
  onNamingChange,
}: {
  group: MealGroup;
  /** Whether the naming field is open. Owned by `MealGroupSection`, because the hint opens it too. */
  isNaming: boolean;
  /** Opens or closes the naming field. */
  onNamingChange: (isNaming: boolean) => void;
}) {
  const { t } = useTranslation();
  const fetcher = useFetcher<typeof clientAction>();
  const shownRef = useRef(false);
  const [name, setName] = useState('');
  const isSaving = fetcher.state !== 'idle';

  useEffect(() => {
    const data = fetcher.data;
    if (!data || !('intent' in data) || data.intent !== 'save-meal' || shownRef.current) return;
    shownRef.current = true;
    publishStatus({ text: t('diary.saveMeal.toast', { name: data.name, count: data.count }), tone: 'success' });
    onNamingChange(false);
    setName('');
  }, [fetcher.data, onNamingChange, t]);

  if (!isNaming) {
    return (
      // 28 px of ink, 44 px of hit area. The `after:` box is the app's tap
      // floor without a 44 px circle landing in the middle of a meal header,
      // which would make every meal header 16 px taller.
      //
      // IT GROWS LEFT, NEVER RIGHT. This button sits on the content's right
      // edge, so a box that reached past it poked into the page gutter and
      // `meal-group` measured 336 px of content in a 328 px column. Leftward
      // it reaches over the last few pixels of the subtotal pill, which is
      // text and not a control, so nothing is taken from anything.
      <button
        type="button"
        onClick={() => onNamingChange(true)}
        data-slot="save-meal-trigger"
        aria-label={t('diary.saveMeal.trigger')}
        title={t('diary.saveMeal.trigger')}
        className={cn(
          "relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors after:absolute after:-inset-y-2 after:-left-4 after:right-0 after:content-[''] hover:bg-primary/10 hover:text-primary md:size-8 md:rounded-none md:after:hidden",
          FOCUS_RING_CLASS,
        )}
      >
        <BrandIcon name="saved" className="h-3.5 w-3.5 md:size-5" />
      </button>
    );
  }

  return (
    <>
      {/* The button's place in the head, so the subtotal stays over its column while the form is open. */}
      <span aria-hidden="true" className="hidden md:block md:size-8" />
      <fetcher.Form
        method="post"
        data-slot="save-meal-form"
        className="flex basis-full items-center gap-1.5 md:gap-2 md:pb-1.5"
        onSubmit={(event) => {
          if (name.trim().length === 0) event.preventDefault();
        }}
      >
        <input type="hidden" name="_intent" value="save-meal" />
        {group.logs.map((log) => (
          <input key={log.id} type="hidden" name="logIds" value={log.id} />
        ))}
        <input
          type="text"
          name="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('diary.saveMeal.namePlaceholder')}
          aria-label={t('diary.saveMeal.namePlaceholder')}
          className={cn(FIELD_CLASS, 'h-11 flex-1 px-2.5 text-xs md:h-9 md:max-w-72 md:px-3 md:text-sm')}
        />
        <Button
          type="submit"
          className="px-3 text-xs md:px-4 md:text-sm"
          disabled={isSaving || name.trim().length === 0}
        >
          {isSaving ? t('diary.saveMeal.saving') : t('diary.saveMeal.save')}
        </Button>
        <Button type="button" variant="ghost" className="px-3 text-xs md:text-sm" onClick={() => onNamingChange(false)}>
          {t('diary.copy.cancel')}
        </Button>
      </fetcher.Form>
    </>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Quick-add chips: frequent (today only, unchanged) + favorites (any day, item 6)
////////////////////////////////////////////////////////////////////////////////

/**
 * A single one-tap quick-add chip (frequent or favorite). Submitting re-logs
 * the food at its last-used grams via its own fetcher (so the tapped chip
 * shows its own pending state) onto `date` — the day being viewed, not always
 * "today" (item 6), then publishes an "Added … · Undo" header status whose Undo
 * deletes the just-created entry. The traffic-light dot reads the food's
 * net-carb status.
 *
 * Exported so its OWN rendered hidden inputs can drive the re-log chain in a
 * test (the precedent `PortionStep`/`ConfirmDraftForm` set): every field this
 * form omits is a field the re-logged entry silently loses, and reading the
 * fields off the real markup is the only way to catch that.
 */
export function QuickAddChipButton({ chip, date }: { chip: LocalFrequentChip; date: string }) {
  const { t, i18n } = useTranslation();
  const logFetcher = useFetcher<typeof clientAction>();
  const undoFetcher = useFetcher<typeof clientAction>();
  const shownRef = useRef<Set<string>>(new Set());
  const isLogging = logFetcher.state !== 'idle';

  useEffect(() => {
    const data = logFetcher.data;
    if (!data || !('intent' in data) || data.intent !== 'log-recent') return;
    if (shownRef.current.has(data.createdLogId)) return;
    shownRef.current.add(data.createdLogId);
    const logId = data.createdLogId;
    showFoodAddedToast({
      name: data.name,
      mealLabel: data.mealLabel,
      netCarbsTotal: data.netCarbsTotal,
      hasEstimates: data.hasEstimates,
      dayLabel: data.dayLabel,
      t,
      language: i18n.language,
      action: {
        label: t('diary.actions.undo'),
        onClick: () => undoFetcher.submit({ _intent: 'log-recent-undo', logId }, { method: 'post' }),
        // Every Undo is the same icon button, named by this label (M265/07).
        icon: 'undo',
      },
    });
  }, [logFetcher.data, undoFetcher, t, i18n.language]);

  return (
    // `min-w-0` is what makes the button's `max-w-full` below mean anything:
    // this form is the flex item, and without it the item sizes to its
    // content, so a 60 character food name drew a 601 px chip in a 358 px
    // column and the whole page scrolled sideways.
    <logFetcher.Form method="post" className="min-w-0 max-w-full">
      <input type="hidden" name="_intent" value="log-recent" />
      <input type="hidden" name="name" value={chip.name} />
      <input type="hidden" name="quantityGrams" value={String(chip.lastQuantityGrams)} />
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="foodId" value={chip.foodId ?? ''} />
      <input type="hidden" name="curatedSource" value={chip.curatedSource ?? ''} />
      <input type="hidden" name="aiEstimated" value={chip.aiEstimated ? 'true' : 'false'} />
      {/* The three fields a chip tap used to lose. No source gate on any of
          them (unlike /add's portion step): these are the ORIGINAL LOG's own
          already-gated values, not a candidate's re-derived estimate — a chip
          from a manual or AI-estimated food simply carries none, and each
          encoder maps "none" to a value that decodes straight back to it. */}
      <input type="hidden" name="netCarbsPer100g" value={encodeAuthoritativeNetCarbs(chip.netCarbsPer100g)} />
      {/* The fourth field of the same class (M135): the original log's
          vitamins/minerals, so a chip re-log lands as covered a day as the
          first log did. */}
      <input type="hidden" name="micronutrientsPer100g" value={encodeMicronutrients(chip.micronutrientsPer100g)} />
      <input type="hidden" name="attribution" value={chip.attribution ?? ''} />
      <input type="hidden" name="portion" value={encodeDisplayPortion(chip.portion)} />
      {/* M123/13 review finding: `chip.carbStatus` above is already
          basis-aware (it reads `chip.carbBasis`), so without this field the
          dot showed the right colour while the tap created a row that
          silently reverted to the `total` fallback. */}
      <input type="hidden" name="carbBasis" value={chip.carbBasis ?? ''} />
      {/* The name per app language (M251/03), so the re-logged row reads in
          its reader's language like the one it was copied from. */}
      <input type="hidden" name="nameTranslations" value={encodeNameTranslations(chip.nameTranslations)} />
      {MACRO_KEYS.map((key) => (
        <input key={key} type="hidden" name={key} value={macroHidden(chip.macros[key])} />
      ))}
      <button
        type="submit"
        disabled={isLogging}
        data-slot="quick-add-chip"
        /* In flight the chip breathes rather than only dimming. A tap on a
           quick-add chip writes to IndexedDB and usually settles before the
           progress bar's 150ms delay elapses, so this chip is the only place
           that slow taps show up at all — and `pulse-soft` costs no layout, so
           a row of chips can't reflow as one of them goes pending. */
        className={cn(
          'inline-flex min-h-11 max-w-full items-center gap-2 border border-border bg-card px-3 py-1.5 text-sm transition-colors hover:border-primary/50 hover:bg-primary/5 disabled:opacity-60 md:min-h-8 md:border-muted-foreground/45 md:py-1',
          FOCUS_RING_CLASS,
          isLogging && 'pulse-soft',
        )}
      >
        <BrandIcon name="add" className="size-4 text-muted-foreground" />
        {chip.carbStatus && (
          <span className={cn('h-2 w-2 shrink-0 rounded-full', carbStatusDotClass[chip.carbStatus])} />
        )}
        {/* WRAPS, NEVER CLIPS (M243 spec 08 sweep, fixed in spec 05a). The
            name used to `truncate`, which was invisible while the body face
            was Inter and lost the last two words of a 35 character food name
            in Victor Mono at 360 px, in every language. A pill may be two
            lines tall; a food nobody can read is worse. `break-words` only
            breaks inside a word when the word alone cannot fit a line, so an
            ordinary name still breaks at its spaces. */}
        <span className="min-w-0 break-words text-left">{displayFoodName(chip, i18n.language)}</span>
      </button>
    </logFetcher.Form>
  );
}

/** What each dot stands for, in grams of net carbs per 100 g. The figures are the tiers' own bounds. */
const CARB_DOT_KEY = [
  { status: 'low', bound: `≤ ${LOW_CARB_MAX_PER_100G} g` },
  { status: 'moderate', bound: `≤ ${MODERATE_CARB_MAX_PER_100G} g` },
  { status: 'high', bound: `> ${MODERATE_CARB_MAX_PER_100G} g` },
] as const satisfies readonly { status: CarbStatus; bound: string }[];

/** The key to the dots on the chips above it. A colour with no words beside it told nobody anything. */
function CarbDotKey(): ReactElement {
  const { t } = useTranslation();
  return (
    <p
      data-slot="carb-dot-key"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground md:-mt-3"
    >
      {CARB_DOT_KEY.map(({ status, bound }) => (
        <span key={status} className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums">
          <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', carbStatusDotClass[status])} />
          {bound}
        </span>
      ))}
      <span>
        <Figures text={t('diary.chips.dotKey')} />
      </span>
    </p>
  );
}

/** A labeled row of quick-add chips — shared by the "Favorites" and "Quick add" sections. */
function QuickAddChips({ title, chips, date }: { title: string; chips: LocalFrequentChip[]; date: string }) {
  return (
    <div className="space-y-2 md:space-y-3">
      <SectionEyebrow>{title}</SectionEyebrow>
      <div className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <QuickAddChipButton key={`${chip.name}:${chip.foodId ?? 'none'}`} chip={chip} date={date} />
        ))}
      </div>
    </div>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Copy from yesterday (item 5) — whole day or a single meal, any day
////////////////////////////////////////////////////////////////////////////////

/**
 * The chips of the copy section. Dashed on a phone, where they stand under the
 * quick-add chips and must read as something else at a glance. Beside a mouse
 * they are 32 px chips like those.
 */
const COPY_CHIP_CLASS = cn(
  'inline-flex min-h-11 max-w-full items-center gap-1.5 border border-dashed border-muted-foreground/45 bg-card/60 px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-foreground md:min-h-8 md:gap-2 md:border-solid md:bg-card md:py-1 md:text-foreground',
  FOCUS_RING_CLASS,
);

/**
 * One copy affordance: the whole previous day (`mealType` omitted) or a
 * single meal group (`mealType` set — `NO_MEAL_VALUE` for the "no meal"
 * bucket). Own fetcher per chip, same mutate-with-Undo convention as the
 * quick-add chips above.
 */
function CopyFromYesterdayChip({
  date,
  mealType,
  label,
}: {
  date: string;
  mealType: LocalFoodLog['mealType'] | undefined;
  label: string;
}) {
  const { t } = useTranslation();
  const copyFetcher = useFetcher<typeof clientAction>();
  const isCopying = copyFetcher.state !== 'idle';

  // The toast and its Undo live in the shared hook (M217): the door on the
  // dashboard and the composer announce the same batch through the same code.
  useCopyYesterdayToast({ data: copyFetcher.data });

  return (
    // Same reason as `QuickAddChipButton`'s form: the flex item has to be
    // allowed to shrink or the label inside it cannot.
    <copyFetcher.Form method="post" className="min-w-0 max-w-full">
      <input type="hidden" name="_intent" value="copy-yesterday" />
      <input type="hidden" name="date" value={date} />
      {mealType !== undefined && <input type="hidden" name="mealType" value={mealType ?? NO_MEAL_VALUE} />}
      <button
        type="submit"
        disabled={isCopying}
        /* Same treatment as the quick-add chip above — the label already swaps
           to "Copying…", the pulse is what keeps it from looking stuck. */
        className={cn(COPY_CHIP_CLASS, 'disabled:opacity-60', isCopying && 'pulse-soft')}
      >
        <BrandIcon name="copy" className="h-3.5 w-3.5 shrink-0 md:size-4" />
        <span className="truncate">{isCopying ? t('diary.copy.copying') : <Figures text={label} />}</span>
      </button>
    </copyFetcher.Form>
  );
}

/**
 * "Copy from yesterday" section: a whole-day chip (only shown when yesterday
 * spans more than one meal — a single-meal day would just duplicate the one
 * per-meal chip below) plus one chip per populated meal group. Rendered
 * whenever yesterday has anything to copy, regardless of whether the viewed
 * day is empty (item 5).
 */
function CopyFromYesterday({
  date,
  timezone,
  copyableMeals,
  copyableEntries,
}: {
  date: string;
  timezone: string;
  copyableMeals: CopyableMeal[];
  copyableEntries: LocalFoodLog[];
}) {
  const { t } = useTranslation();
  const [isPicking, setIsPicking] = useState(false);
  const totalCount = copyableMeals.reduce((sum, group) => sum + group.count, 0);
  return (
    <div className="space-y-2 max-md:order-5 md:order-3 md:space-y-3">
      <SectionEyebrow>{t('diary.copy.title')}</SectionEyebrow>
      <div className="flex flex-wrap gap-2">
        {copyableMeals.length > 1 && (
          <CopyFromYesterdayChip date={date} mealType={undefined} label={t('diary.copy.all', { total: totalCount })} />
        )}
        {copyableMeals.map((group) => (
          <CopyFromYesterdayChip
            key={group.mealType ?? NO_MEAL_VALUE}
            date={date}
            mealType={group.mealType}
            label={t('diary.copy.meal', { meal: mealGroupLabel(group.mealType, t), n: group.count })}
          />
        ))}
        {/* Item 3 (M123/07): the whole-day and per-meal chips above stay
            all-or-nothing WITHIN their own scope — copying "lunch" still means
            every lunch entry. This toggle is the escape hatch for someone who
            wants a handful of specific entries, possibly spanning more than
            one meal, without either re-logging from scratch or copying
            everything and deleting the rest. */}
        {!isPicking && (
          <button
            type="button"
            onClick={() => setIsPicking(true)}
            data-slot="copy-choose-entries"
            className={COPY_CHIP_CLASS}
          >
            {t('diary.copy.chooseEntries')}
          </button>
        )}
      </div>
      {isPicking && (
        <CopyEntryPicker
          date={date}
          timezone={timezone}
          entries={copyableEntries}
          onClose={() => setIsPicking(false)}
        />
      )}
    </div>
  );
}

/**
 * The per-entry copy picker (item 3, M123/07): a checkbox list of yesterday's
 * entries, grouped by meal via the same `groupLogsByMeal` the day view uses,
 * so its sections read identically to the list the person is already used to.
 * Selection is local UI state — nothing is copied until "Copy selected" is
 * pressed, which posts every checked id as a repeated `entryIds` field (the
 * schema reads them via `formData.getAll`, same as any other Conform array
 * field).
 */
function CopyEntryPicker({
  date,
  timezone,
  entries,
  onClose,
}: {
  date: string;
  timezone: string;
  entries: LocalFoodLog[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const copyFetcher = useFetcher<typeof clientAction>();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const isCopying = copyFetcher.state !== 'idle';
  const groups = groupLogsByMeal(entries);

  // Same shared announcement as the chips above; the picker only adds closing
  // itself once the batch has landed.
  useCopyYesterdayToast({ data: copyFetcher.data, onCopied: onClose });

  function toggle(id: string): void {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (selectedIds.size === 0) return;
    const formData = new FormData();
    formData.set('_intent', 'copy-yesterday');
    formData.set('date', date);
    for (const id of selectedIds) formData.append('entryIds', id);
    copyFetcher.submit(formData, { method: 'post' });
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-4 md:p-(--card-pad)">
        <form onSubmit={handleSubmit} className="space-y-3 md:space-y-4">
          <div className="max-h-64 space-y-3 overflow-y-auto md:max-h-80">
            {groups.map((group) => (
              <div key={group.mealType ?? NO_MEAL_VALUE} className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">{mealGroupLabel(group.mealType, t)}</p>
                {group.logs.map((log) => (
                  // The whole label is the target, which is why the row and
                  // not the 16 px box carries the 44 px floor: the audit
                  // measured these rows at 28 px tall.
                  <label
                    key={log.id}
                    data-slot="copy-entry-row"
                    className="-mx-1 flex min-h-11 cursor-pointer items-center justify-between gap-3 px-1 transition-colors hover:bg-muted/50 md:min-h-9"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(log.id)}
                        onChange={() => toggle(log.id)}
                        className="h-4 w-4 shrink-0 accent-primary"
                      />
                      <span className="min-w-0 break-words text-sm">{displayFoodName(log, i18n.language)}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {formatEntryTime(log.loggedAt, timezone, i18n.language)}
                    </span>
                  </label>
                ))}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {t('diary.copy.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={selectedIds.size === 0 || isCopying}>
              {isCopying ?
                t('diary.copy.copying')
              : <Figures text={t('diary.copy.copySelected', { count: selectedIds.size })} />}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Empty states + add affordances
////////////////////////////////////////////////////////////////////////////////

/**
 * First-ever empty state: zero food logs on this device — which is either a
 * brand-new user (the common case: search is the zero-setup path) OR a
 * device with nothing on it yet because its data lives elsewhere (a fresh
 * install, a second device before spec 06's sync, a cleared browser). This
 * screen never assumes the first case silently (M117/08 item 2, counsel End
 * User review): it names the alternative plainly and links both ways out, so
 * a blank diary never reads as a bug.
 *
 * A ROW ON A PHONE, NOT A POSTER (M243 spec 05a). It was a centred column: a 18 px
 * title over a centred sentence over a centred composer, which is the template
 * empty state every product ships and which says "this screen is broken" more
 * than it says "there is no figure yet". The words sit left, at the size of a
 * data row's label and caption, and the composer directly under them.
 *
 * THE PAGE'S OWN SUBJECT FROM `md` (2026-12-24). In a 700 px column that row was
 * one small card on a blank page. See `EmptyDayPanel`.
 */
function FirstEverEmpty({ describeTo, scanTo }: { describeTo: string; scanTo: string }) {
  const { t } = useTranslation();
  const syncServerUrl = useSyncServerUrl();
  return (
    <EmptyDayPanel
      slot="diary-empty-first-ever"
      title={t('diary.empty.firstEver.title')}
      sentence={t('diary.empty.firstEver.subtitle')}
      describeTo={describeTo}
      scanTo={scanTo}
    >
      {/*
        `Trans` rather than three sentence fragments glued around two links:
        German puts "auf diesem Gerät" and the verb somewhere English doesn't,
        and a split-key version would pin an English word order onto every
        translation. The two links are named slots the catalog string moves
        freely.

        TWO KEYS, not one with a hidden slot: on an instance without
        `CORE_URL` there is no sync to enable, and offering it here
        would send someone to a 404. Blanking the slot inside the shared
        sentence would leave a dangling "or" in both languages, so the
        sync-free instance gets its own, complete sentence.
      */}
      <Trans
        i18nKey={syncServerUrl === null ? 'diary.empty.firstEver.noDataBackupOnly' : 'diary.empty.firstEver.noData'}
        components={{
          backup: (
            <Link to="/settings/data#import-backup" className="underline underline-offset-2 hover:text-foreground" />
          ),
          sync: <Link to="/settings/account" className="underline underline-offset-2 hover:text-foreground" />,
        }}
      />
    </EmptyDayPanel>
  );
}

/**
 * The empty day in the main column: what goes here, how to start it, and the
 * second way as a quiet line.
 *
 * It is `EmptyPanel`'s page form by eye, and a component of this page because of
 * the phone: there it is the small row card the phone layout was approved with,
 * and the composer under it is one element at every width, so a camera that is
 * open while a tablet turns keeps its input.
 *
 * @param slot - the `data-slot` a check finds this state by.
 * @param title - what the day is.
 * @param sentence - one sentence under it.
 * @param children - the second way in, or nothing.
 */
function EmptyDayPanel({
  slot,
  title,
  sentence,
  describeTo,
  scanTo,
  children,
}: {
  slot: string;
  title: string;
  sentence: string;
  describeTo: string;
  scanTo: string;
  children?: ReactNode;
}) {
  return (
    <Card data-slot={slot} className="max-md:order-7 md:order-1">
      <CardContent className="space-y-3 p-4 md:space-y-8 md:p-12">
        <div className="flex flex-col gap-3 sm:max-md:flex-row sm:max-md:items-center md:gap-8">
          <div className="min-w-0 sm:max-md:flex-1 md:flex md:items-center md:gap-8">
            <PlateGlyph className="hidden shrink-0 text-primary md:block md:size-28" />
            <div className="min-w-0 space-y-0.5 md:space-y-2">
              <h2
                data-slot="card-title"
                className="font-body text-sm font-semibold text-foreground md:font-title md:text-xl md:tracking-tight md:text-balance"
              >
                {title}
              </h2>
              <p className="max-w-[52ch] text-xs text-muted-foreground md:text-base md:leading-relaxed">{sentence}</p>
            </div>
          </div>
          <IntakeComposer
            describeTo={describeTo}
            scanTo={scanTo}
            layout="row"
            className="sm:max-md:w-72 sm:max-md:shrink-0"
          />
        </div>
        {children !== undefined && (
          <p className="border-t pt-3 text-xs text-muted-foreground md:pt-6 md:text-sm">{children}</p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Returning-after-a-gap empty state: a warm fresh start, no backfill prompts, no guilt.
 *
 * The same panel as its first-ever sibling above, with no second way to offer.
 */
function WelcomeBackEmpty({ describeTo, scanTo }: { describeTo: string; scanTo: string }) {
  const { t } = useTranslation();
  return (
    <EmptyDayPanel
      slot="diary-empty-welcome-back"
      title={t('diary.empty.welcomeBack.title')}
      sentence={t('diary.empty.welcomeBack.subtitle')}
      describeTo={describeTo}
      scanTo={scanTo}
    />
  );
}

/** Ordinary empty day: neutral copy plus the add affordances. Copy-from-yesterday now renders as its own always-available section (item 5), not nested in here. */
function OrdinaryEmpty({ describeTo, scanTo }: { describeTo: string; scanTo: string }) {
  const { t } = useTranslation();
  return (
    // The empty day is the one screen with nothing to look at, so it carries
    // the brand mark at a size and opacity where it actually READS (the first
    // pass drew it at `/20`, which — as a filled blob — was an illegible
    // smudge). A dashed hairline over the soft panel marks it as a placeholder
    // surface rather than a card that failed to load; the dashes say that, not
    // the colour of the edge (M243/04).
    //
    // From `md` it is the solid panel its two siblings are, so an empty day
    // looks the same whichever reason it has.
    <Card
      data-slot="diary-empty-ordinary"
      className="border-dashed border-border max-md:order-7 max-md:bg-muted/40 md:order-1 md:border-solid"
    >
      <CardContent className="flex flex-col items-center gap-5 px-6 py-10 text-center md:grid md:grid-cols-[auto_minmax(0,1fr)] md:gap-8 md:p-12 md:text-left">
        <PlateGlyph className="h-16 w-16 text-primary/60 md:size-28 md:text-primary" />
        <p className="text-sm text-muted-foreground md:font-title md:text-xl md:font-semibold md:tracking-tight md:text-foreground">
          {t('diary.empty.ordinary.line')}
        </p>
        <div className="flex w-full flex-col items-center md:col-span-2 md:items-stretch">
          <IntakeComposer describeTo={describeTo} scanTo={scanTo} layout="row" className="sm:max-md:max-w-72" />
        </div>
      </CardContent>
    </Card>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Route
////////////////////////////////////////////////////////////////////////////////

/**
 * The diary's swipe-between-days gesture (M129/04) — a BONUS affordance layered
 * over the chevrons and the date picker, which remain the visible, discoverable
 * controls. It navigates to exactly the same URLs `DateNav` does (via
 * `buildIntakeHref`), and honours the same upper bound: swiping forward on
 * today does nothing, because there is no tomorrow to log.
 *
 * All the intent logic is elsewhere and testable — thresholds in
 * `#app/lib/swipe-day-navigation`, eligibility guards in `#app/hooks/use-day-swipe`.
 * This hook only maps a resolved direction onto a day.
 *
 * @param date - the currently viewed day (`YYYY-MM-DD`).
 * @param today - the user's local today; the forward limit.
 * @returns touch props to spread onto the diary's root element.
 */
function useDiaryDaySwipe({ date, today }: { date: string; today: string }) {
  const navigate = useAppNavigate();
  return useDaySwipe((direction) => {
    if (direction === 'next' && date >= today) return;
    const target = shiftDate(date, direction === 'next' ? 1 : -1);
    navigate(buildIntakeHref('/diary', { date: target, today }));
  });
}

/**
 * Between `md` and 1200 px of window the page is one column with the day's figures on top. The details of the day
 * arrive with its first entry, so they stand under the meals there: above them they pushed the new entry and the
 * add row out of the window. The aside gives up its box, and its three cards and the main column share one order.
 */
const DETAILS_LAST_CLASS =
  'md:max-[75rem]:[&>[data-slot=page-split-aside]]:contents md:max-[75rem]:[&>[data-slot=page-split-main]]:order-3';

export default function Diary({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  useLiveDiaryRevalidation();
  const {
    date,
    today,
    isToday,
    timezone,
    cautionProfile,
    logs,
    mealGroups,
    summary,
    goals,
    habitStrip,
    loggedDaysCount,
    frequentChips,
    favoriteChips,
    hasAnyLogs,
    daysSinceLastLog,
    canCopyYesterday,
    copyableMeals,
    copyableEntries,
    daysSinceExportBackup,
    daysSinceFirstDataLocal,
    hasLocalData,
    totalLogCount,
    aiEstimatedLogCount,
    calendarDayLevels,
    calendarMode,
    saveMealHintSlots,
    micronutrients,
  } = loaderData;
  const justAddedLogId = useJustAddedLogId(logs);
  // One-time celebrations for genuine firsts only — see `#app/lib/celebration`
  // for what qualifies as a first and why each one can only ever fire once.
  // The weight facts are the neutral values, not a claim: the diary doesn't
  // read weigh-ins, and `target-weight` is resolved on /trends, which does.
  const celebration = useCelebration({
    totalLogCount,
    aiEstimatedLogCount,
    loggedDaysInWindow: loggedDaysCount,
    windowDays: habitStrip.length,
    weighInCount: 0,
    crossedTargetOnLatest: false,
  });
  const hasLogs = logs.length > 0;
  // Carry the viewed day into the compose, search and scan flows only when it
  // isn't today, so a back-dated log, typed or photographed, returns to the day
  // the user is looking at (not "today").
  //
  // TWO DESTINATIONS, not one. `/add/describe` is where a person writes or
  // says a meal; `/add/search` is the database SEARCH, and it is still what a
  // food SUGGESTION links to, because a suggestion already names one exact
  // food and rides in on `?q=`.
  const describeTo = buildIntakeHref(ADD_DESCRIBE_PATH, { date, today });
  const addTo = buildIntakeHref(ADD_SEARCH_PATH, { date, today });
  const scanTo = buildIntakeHref(ADD_PHOTO_PATH, { date, today });
  const emptyState: DiaryEmptyState = resolveDiaryEmptyState({
    hasAnyLogs,
    isToday,
    daysSinceLastLog,
    gapThresholdDays: GAP_THRESHOLD_DAYS,
  });

  // Both chip rows are surfaced on every day AND on the "returning-after-gap"
  // empty state (item 2) — that state used to suppress them on the theory
  // that a fresh-start screen should stay calm, but "the person hasn't logged
  // in a few days" is exactly when a one-tap re-log of what they usually eat
  // is the most useful shortcut in the app, not a state that should hide it.
  const showFavoriteChips = favoriteChips.length > 0;
  const showFrequentChips = frequentChips.length > 0;
  const swipeHandlers = useDiaryDaySwipe({ date, today });

  return (
    <PageColumn width="full" className="space-y-6 md:space-y-8" {...swipeHandlers}>
      <BackupNudgeBanner
        daysSinceExport={daysSinceExportBackup}
        daysSinceFirstData={daysSinceFirstDataLocal}
        hasData={hasLocalData}
      />
      {/* The date navigator pins under the app header (see
          `sticky-subheader.tsx`): on a long day it is the only thing on screen
          that says which day these rows belong to, and the only way to step to
          the day before without scrolling back to the top. The swipe handlers on
          the column still cover this bar, because it is a child of it. */}
      <StickySubheader>
        {/* `md:min-h-10` holds the composer's height, so the first entry of a day
            brings the composer up here and moves nothing under the bar. */}
        <div className="flex items-center justify-between gap-6 md:min-h-10">
          <DateNav date={date} today={today} calendarDayLevels={calendarDayLevels} calendarMode={calendarMode} />
          {hasLogs && (
            <IntakeComposer
              describeTo={describeTo}
              scanTo={scanTo}
              layout="row"
              className="min-w-0 max-lg:hidden lg:w-auto"
            />
          )}
        </div>
      </StickySubheader>

      {/* `mixed`: a phone has one column and an order of its own, so every part
          below names its place twice, `max-md:order-*` for the phone and
          `md:order-*` for its place in the desktop column. */}
      <PageSplit
        phoneOrder="mixed"
        className={DETAILS_LAST_CLASS}
        aside={
          <DaySummaryColumn
            week={
              <HabitStrip days={habitStrip} loggedCount={loggedDaysCount} hasCeiling={goals.netCarbsCeiling !== null} />
            }
            hasLogs={hasLogs}
            summary={summary}
            goals={goals}
            addBase={addTo}
            date={date}
            loggedFoodNames={logs.map((log) => log.name)}
            celebrating={celebration !== null}
            micronutrients={micronutrients}
          />
        }
        main={
          <>
            {(showFavoriteChips || showFrequentChips) && (
              <div className="flex flex-col gap-6 max-md:order-4 md:order-2">
                {showFavoriteChips && (
                  <QuickAddChips title={t('diary.chips.favorites')} chips={favoriteChips} date={date} />
                )}
                {showFrequentChips && (
                  <QuickAddChips title={t('diary.chips.quickAdd')} chips={frequentChips} date={date} />
                )}
                {[...favoriteChips, ...frequentChips].some((chip) => chip.carbStatus !== null) && <CarbDotKey />}
              </div>
            )}

            {canCopyYesterday && (
              <CopyFromYesterday
                date={date}
                timezone={timezone}
                copyableMeals={copyableMeals}
                copyableEntries={copyableEntries}
              />
            )}

            {hasLogs && (
              <div className="space-y-5 max-md:order-6 md:order-1 md:space-y-6">
                {mealGroups.map((group) => (
                  <MealGroupSection
                    key={group.mealType ?? NO_MEAL_VALUE}
                    group={group}
                    justAddedLogId={justAddedLogId}
                    timezone={timezone}
                    cautionProfile={cautionProfile}
                    /* Null for the "no meal" bucket, which is never a routine: see
                 `selectRepeatedMealSlots`. */
                    hintSlot={
                      group.mealType !== null && saveMealHintSlots.includes(group.mealType) ? group.mealType : null
                    }
                  />
                ))}
              </div>
            )}

            {!hasLogs && emptyState === 'first-ever' && <FirstEverEmpty describeTo={describeTo} scanTo={scanTo} />}
            {!hasLogs && emptyState === 'returning-after-gap' && (
              <WelcomeBackEmpty describeTo={describeTo} scanTo={scanTo} />
            )}
            {!hasLogs && emptyState === 'ordinary' && <OrdinaryEmpty describeTo={describeTo} scanTo={scanTo} />}

            {/* A second copy of the composer, not one that a script moves: the input
          behind the camera must survive a tablet that turns while the camera is
          open. The bar holds the other one from `lg`. */}
            {hasLogs && (
              <IntakeComposer
                describeTo={describeTo}
                scanTo={scanTo}
                layout="row"
                className="max-md:order-8 md:order-first lg:hidden"
              />
            )}
          </>
        }
      />

      {/*
        What changed in this build, said once (ADR-0018), as the LAST thing on the
        page, and on the dashboard too. It is drawn after an effect (a role read
        and a profile read), so it always arrives after first paint. At the top
        that arrival pushed the whole day down by the card's height (a 0.2226
        layout shift, 234 px on a phone). Here nothing sits under it in the page
        flow, only the padding above the tab bar, so it displaces nothing, and
        tapping Dismiss lifts nothing. Keep it the last child: anything put after
        it brings the shift back, and `tests/e2e/whats-new.spec.ts` fails if so.
        It renders nothing at all on a device that has been told, which is every
        device on every day but one, and nothing while the card is switched off.
      */}
      <WhatsNewCard />
    </PageColumn>
  );
}
