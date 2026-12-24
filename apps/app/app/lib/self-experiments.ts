/**
 * Generic N=1 Coin-Flip Self-Experiments and Descriptive Printable 30-Day
 * Summary (M7 Spec 06).
 *
 * Pure functional core: zero named medical or disease templates, zero
 * automated lag conclusions on the printable summary, strictly descriptive
 * personal record keeping.
 */
import type {
  BodySymptom,
  BristolScale,
  ExperimentDayAssignment,
  ExperimentMode,
  GiTag,
  LocalBodyCheckin,
  LocalFoodLog,
  LocalSelfExperiment,
  StoolEase,
  UrineColor,
  UrineSmell,
} from '#app/lib/local-store/schema';
import { isDiscomfortCheckin } from './pattern-finder';

/** Deterministic Mulberry32 PRNG so coin-flip schedules reproduce cleanly from `seed`. */
function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Adds `offsetDays` calendar days to a `YYYY-MM-DD` dayKey in UTC. */
export function addDaysToDayKey(dayKey: string, offsetDays: number): string {
  const baseMs = Date.parse(`${dayKey}T00:00:00Z`);
  const next = new Date(baseMs + offsetDays * 86_400_000);
  return next.toISOString().slice(0, 10);
}

export type ExperimentScheduleMap = Record<string, ExperimentDayAssignment>;

/**
 * Builds the per-day assignment schedule for a generic N=1 self-experiment.
 *
 *  - `coin_flip`: balanced 50/50 split of `test` and `control` days, shuffled
 *    deterministically with Fisher-Yates from `seed`.
 *  - `leave_out`: every day is `control` (leaving the chosen item out).
 *  - `retest`: first half `control`, second half `test`.
 */
export function buildExperimentSchedule({
  startDayKey,
  durationDays,
  mode,
  seed,
}: {
  startDayKey: string;
  durationDays: number;
  mode: ExperimentMode;
  seed: number;
}): ExperimentScheduleMap {
  const clampedDays = Math.max(2, Math.min(60, Math.floor(durationDays)));
  const assignments: ExperimentDayAssignment[] = [];

  if (mode === 'leave_out') {
    for (let i = 0; i < clampedDays; i += 1) assignments.push('control');
  }
  if (mode === 'retest') {
    const split = Math.floor(clampedDays / 2);
    for (let i = 0; i < clampedDays; i += 1) assignments.push(i < split ? 'control' : 'test');
  }
  if (mode === 'coin_flip') {
    const testCount = Math.floor(clampedDays / 2);
    for (let i = 0; i < clampedDays; i += 1) assignments.push(i < testCount ? 'test' : 'control');
    const rng = createSeededRng(seed);
    for (let i = assignments.length - 1; i > 0; i -= 1) {
      const swapIndex = Math.floor(rng() * (i + 1));
      const current = assignments[i];
      const other = assignments[swapIndex];
      if (current !== undefined && other !== undefined) {
        assignments[i] = other;
        assignments[swapIndex] = current;
      }
    }
  }

  const entries: Array<[string, ExperimentDayAssignment]> = [];
  for (let i = 0; i < clampedDays; i += 1) {
    const assignment = assignments[i];
    if (assignment !== undefined) {
      entries.push([addDaysToDayKey(startDayKey, i), assignment]);
    }
  }
  return Object.fromEntries(entries);
}

export interface ExperimentOutcomeTally {
  experimentId: string;
  title: string;
  mode: ExperimentMode;
  testDaysTotal: number;
  testDaysLogged: number;
  testDaysDiscomfort: number;
  controlDaysTotal: number;
  controlDaysLogged: number;
  controlDaysDiscomfort: number;
  tagCounts: ReadonlyArray<{ tag: string; testDays: number; controlDays: number }>;
  shareCardLine: string;
}

/**
 * Produces a strictly descriptive raw count tally for a self-experiment
 * (for example "discomfort logged on 5 of 6 test days, 1 of 6 control days").
 */
export function summarizeSelfExperiment({
  experiment,
  bodyCheckins,
}: {
  experiment: LocalSelfExperiment;
  bodyCheckins: readonly LocalBodyCheckin[];
}): ExperimentOutcomeTally {
  const checkinsByDay = new Map<string, LocalBodyCheckin[]>();
  for (const checkin of bodyCheckins) {
    const existing = checkinsByDay.get(checkin.dayKey);
    if (existing === undefined) checkinsByDay.set(checkin.dayKey, [checkin]);
    else existing.push(checkin);
  }

  let testDaysTotal = 0;
  let testDaysLogged = 0;
  let testDaysDiscomfort = 0;
  let controlDaysTotal = 0;
  let controlDaysLogged = 0;
  let controlDaysDiscomfort = 0;
  const tagMap = new Map<string, { testDays: number; controlDays: number }>();

  for (const [dayKey, assignment] of Object.entries(experiment.schedule)) {
    const adherence = experiment.adherence[dayKey];
    if (assignment === 'test') testDaysTotal += 1;
    else controlDaysTotal += 1;

    if (adherence === 'skipped') continue;
    const dayCheckins = checkinsByDay.get(dayKey) ?? [];
    if (dayCheckins.length === 0) continue;

    const hadDiscomfort = dayCheckins.some(isDiscomfortCheckin);
    if (assignment === 'test') {
      testDaysLogged += 1;
      if (hadDiscomfort) testDaysDiscomfort += 1;
    } else {
      controlDaysLogged += 1;
      if (hadDiscomfort) controlDaysDiscomfort += 1;
    }

    const tagsToday = new Set<string>();
    for (const checkin of dayCheckins) {
      for (const tag of checkin.giTags) tagsToday.add(tag);
      for (const symptom of checkin.symptoms) tagsToday.add(symptom);
    }
    for (const tag of tagsToday) {
      const counts = tagMap.get(tag) ?? { testDays: 0, controlDays: 0 };
      if (assignment === 'test') counts.testDays += 1;
      else counts.controlDays += 1;
      tagMap.set(tag, counts);
    }
  }

  const tagCounts = [...tagMap.entries()]
    .map(([tag, counts]) => ({ tag, testDays: counts.testDays, controlDays: counts.controlDays }))
    .toSorted((left, right) => right.testDays + right.controlDays - (left.testDays + left.controlDays));

  // The stored mode in words, "coin flip": a person copies this line and an AI reads it.
  const shareCardLine =
    `${experiment.title} (${experiment.mode.replaceAll('_', ' ')}): discomfort logged on ${testDaysDiscomfort} of ${testDaysLogged} test days, ` +
    `${controlDaysDiscomfort} of ${controlDaysLogged} control days.`;

  return {
    experimentId: experiment.id,
    title: experiment.title,
    mode: experiment.mode,
    testDaysTotal,
    testDaysLogged,
    testDaysDiscomfort,
    controlDaysTotal,
    controlDaysLogged,
    controlDaysDiscomfort,
    tagCounts,
    shareCardLine,
  };
}

export interface PrintableSummaryDayRow {
  dayKey: string;
  mealCount: number;
  kcal: number;
  netCarbsG: number;
  proteinG: number;
  fiberG: number;
  checkinCount: number;
  bristolValues: readonly BristolScale[];
  stoolEases: readonly StoolEase[];
  urineColors: readonly UrineColor[];
  urineSmells: readonly UrineSmell[];
  tags: readonly string[];
}

export interface PrintableThirtyDaySummary {
  fromDayKey: string;
  toDayKey: string;
  daysWithMeals: number;
  daysWithCheckins: number;
  avgKcalPerLoggedDay: number;
  avgNetCarbsGPerLoggedDay: number;
  avgProteinGPerLoggedDay: number;
  avgFiberGPerLoggedDay: number;
  bristolCounts: Readonly<Record<BristolScale, number>>;
  stoolEaseCounts: Readonly<Record<StoolEase, number>>;
  urineColorCounts: Readonly<Record<UrineColor, number>>;
  urineSmellCounts: Readonly<Record<UrineSmell, number>>;
  giTagCounts: Readonly<Record<GiTag, number>>;
  symptomCounts: Readonly<Record<BodySymptom, number>>;
  days: readonly PrintableSummaryDayRow[];
  disclaimer: string;
}

/**
 * Builds the Wave 1 descriptive Printable 30-Day Personal Summary.
 * Deliberately carries raw counts and timelines only, with ZERO automated lag
 * or trigger claims so it stays pure personal record keeping.
 */
export function buildPrintableThirtyDaySummary({
  foodLogs,
  bodyCheckins,
  endDayKey,
  windowDays = 30,
}: {
  foodLogs: readonly LocalFoodLog[];
  bodyCheckins: readonly LocalBodyCheckin[];
  endDayKey: string;
  windowDays?: number;
}): PrintableThirtyDaySummary {
  const fromDayKey = addDaysToDayKey(endDayKey, -(windowDays - 1));
  const logsInRange = foodLogs.filter((entry) => entry.dayKey >= fromDayKey && entry.dayKey <= endDayKey);
  const checkinsInRange = bodyCheckins.filter((entry) => entry.dayKey >= fromDayKey && entry.dayKey <= endDayKey);

  const bristolCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 } satisfies Record<BristolScale, number>;
  const stoolEaseCounts = { effortless: 0, normal: 0, straining: 0, painful: 0, none: 0 } satisfies Record<
    StoolEase,
    number
  >;
  const urineColorCounts = { clear: 0, pale: 0, yellow: 0, amber: 0, dark: 0 } satisfies Record<UrineColor, number>;
  const urineSmellCounts = { normal: 0, strong: 0, unusual: 0 } satisfies Record<UrineSmell, number>;
  const giTagCounts = { bloated: 0, cramps: 0, urgent: 0, reflux: 0 } satisfies Record<GiTag, number>;
  const symptomCounts = {
    joint_stiffness: 0,
    skin_flare: 0,
    brain_fog: 0,
    headache: 0,
    fatigue: 0,
    low_energy: 0,
    poor_sleep: 0,
  } satisfies Record<BodySymptom, number>;

  interface DayAccumulator {
    mealCount: number;
    kcal: number;
    netCarbsG: number;
    proteinG: number;
    fiberG: number;
    checkinCount: number;
    bristolValues: BristolScale[];
    stoolEases: StoolEase[];
    urineColors: UrineColor[];
    urineSmells: UrineSmell[];
    tags: Set<string>;
  }

  const dayMap = new Map<string, DayAccumulator>();

  const ensureDay = (dayKey: string): DayAccumulator => {
    const existing = dayMap.get(dayKey);
    if (existing !== undefined) return existing;
    const fresh: DayAccumulator = {
      mealCount: 0,
      kcal: 0,
      netCarbsG: 0,
      proteinG: 0,
      fiberG: 0,
      checkinCount: 0,
      bristolValues: [],
      stoolEases: [],
      urineColors: [],
      urineSmells: [],
      tags: new Set<string>(),
    };
    dayMap.set(dayKey, fresh);
    return fresh;
  };

  for (const log of logsInRange) {
    const row = ensureDay(log.dayKey);
    const netCarbsG =
      log.netCarbsPer100g !== undefined && log.netCarbsPer100g !== null
        ? (log.netCarbsPer100g * log.quantityGrams) / 100
        : Math.max(0, (log.macros.carbs ?? 0) - (log.macros.fiber ?? 0) - (log.macros.polyols ?? 0));
    row.mealCount += 1;
    row.kcal += log.macros.kcal ?? 0;
    row.netCarbsG += netCarbsG;
    row.proteinG += log.macros.protein ?? 0;
    row.fiberG += log.macros.fiber ?? 0;
  }

  for (const checkin of checkinsInRange) {
    const row = ensureDay(checkin.dayKey);
    row.checkinCount += 1;
    if (checkin.bristolScale !== null) {
      bristolCounts[checkin.bristolScale] += 1;
      row.bristolValues.push(checkin.bristolScale);
    }
    if (checkin.stoolEase !== null) {
      stoolEaseCounts[checkin.stoolEase] += 1;
      row.stoolEases.push(checkin.stoolEase);
    }
    if (checkin.urineColor !== null) {
      urineColorCounts[checkin.urineColor] += 1;
      row.urineColors.push(checkin.urineColor);
    }
    if (checkin.urineSmell !== null) {
      urineSmellCounts[checkin.urineSmell] += 1;
      row.urineSmells.push(checkin.urineSmell);
    }
    for (const tag of checkin.giTags) {
      giTagCounts[tag] += 1;
      row.tags.add(tag);
    }
    for (const symptom of checkin.symptoms) {
      symptomCounts[symptom] += 1;
      row.tags.add(symptom);
    }
  }

  const days: PrintableSummaryDayRow[] = [...dayMap.entries()]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([dayKey, row]) => ({
      dayKey,
      mealCount: row.mealCount,
      kcal: Math.round(row.kcal),
      netCarbsG: Math.round(row.netCarbsG * 10) / 10,
      proteinG: Math.round(row.proteinG * 10) / 10,
      fiberG: Math.round(row.fiberG * 10) / 10,
      checkinCount: row.checkinCount,
      bristolValues: row.bristolValues,
      stoolEases: row.stoolEases,
      urineColors: row.urineColors,
      urineSmells: row.urineSmells,
      tags: [...row.tags],
    }));

  const mealDays = days.filter((row) => row.mealCount > 0);
  const checkinDays = days.filter((row) => row.checkinCount > 0);
  const divisor = Math.max(1, mealDays.length);

  return {
    fromDayKey,
    toDayKey: endDayKey,
    daysWithMeals: mealDays.length,
    daysWithCheckins: checkinDays.length,
    avgKcalPerLoggedDay: Math.round(mealDays.reduce((sum, row) => sum + row.kcal, 0) / divisor),
    avgNetCarbsGPerLoggedDay: Math.round((mealDays.reduce((sum, row) => sum + row.netCarbsG, 0) / divisor) * 10) / 10,
    avgProteinGPerLoggedDay: Math.round((mealDays.reduce((sum, row) => sum + row.proteinG, 0) / divisor) * 10) / 10,
    avgFiberGPerLoggedDay: Math.round((mealDays.reduce((sum, row) => sum + row.fiberG, 0) / divisor) * 10) / 10,
    bristolCounts,
    stoolEaseCounts,
    urineColorCounts,
    urineSmellCounts,
    giTagCounts,
    symptomCounts,
    days,
    disclaimer: 'Personal descriptive record only. Not a medical assessment or diagnosis.',
  };
}
