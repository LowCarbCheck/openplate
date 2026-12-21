/**
 * Two-Bucket Pattern Finder ("Patterns Worth Testing", M7 Spec 05).
 *
 * Compares 0-12h and 12-48h windows before a person's uncomfortable check-in
 * days against their own normal days across the 6 observable signals.
 *
 * Guardrails against p-hacking and EU MDR drift:
 *  - Skips any signal present on >85% or <15% of observed days (no controls).
 *  - Uses exact one-sided Fisher hypergeometric p-values with Bonferroni
 *    correction across all 12 (signal x bucket) tests.
 *  - Surfaces AT MOST ONE candidate suggestion at a time.
 *  - Reports NO pre-test effect size and NEVER labels any food a "Trigger".
 */
import type { LocalBodyCheckin, LocalFoodLog } from '#app/lib/local-store/schema';
import { classifyObservableSignals, OBSERVABLE_SIGNALS, type ObservableSignal } from './pattern-signals';

export type LagBucket = '0_12h' | '12_48h';

export interface PatternSuggestion {
  signal: ObservableSignal;
  bucket: LagBucket;
  badDaysExposed: number;
  badDaysTotal: number;
  normalDaysExposed: number;
  normalDaysTotal: number;
  exampleMeals: readonly string[];
  prompt: string;
}

export interface PatternFinderResult {
  suggestion: PatternSuggestion | null;
  checkedDays: number;
  badDays: number;
  normalDays: number;
  skippedConstantSignals: readonly ObservableSignal[];
  coverage: 'complete' | 'partial';
  note: string;
}

const MIN_BAD_DAYS = 4;
const MIN_NORMAL_DAYS = 6;
const MIN_EXPOSED_DAYS = 3;
const MIN_UNEXPOSED_DAYS = 3;
const MAX_EXPOSURE_FRACTION = 0.85;
const MIN_EXPOSURE_FRACTION = 0.15;
const MIN_RATE_DIFFERENCE = 0.35;
const BONFERRONI_ALPHA = 0.05 / (OBSERVABLE_SIGNALS.length * 2);

const HOUR_MS = 3_600_000;

/** Descriptive classification of whether a check-in day logged discomfort or stool/symptom difficulty. */
export function isDiscomfortCheckin(checkin: LocalBodyCheckin): boolean {
  if (checkin.gutComfort !== null && checkin.gutComfort <= 2) return true;
  if (checkin.stoolEase === 'straining' || checkin.stoolEase === 'painful') return true;
  if (
    checkin.bristolScale === 1 ||
    checkin.bristolScale === 2 ||
    checkin.bristolScale === 6 ||
    checkin.bristolScale === 7
  ) {
    return true;
  }
  if (checkin.giTags.length > 0) return true;
  return checkin.symptoms.length > 0;
}

function logFactorial(n: number): number {
  let sum = 0;
  for (let index = 2; index <= n; index += 1) {
    sum += Math.log(index);
  }
  return sum;
}

function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return Number.NEGATIVE_INFINITY;
  return logFactorial(n) - logFactorial(k) - logFactorial(n - k);
}

/** Exact one-sided Fisher hypergeometric p-value P(X >= a) for 2x2 table [[a, b], [c, d]]. */
function fisherUpperTailP(a: number, b: number, c: number, d: number): number {
  const row1 = a + b;
  const row2 = c + d;
  const col1 = a + c;
  const total = row1 + row2;
  const maxA = Math.min(row1, col1);
  const denom = logChoose(total, col1);
  let p = 0;
  for (let x = a; x <= maxA; x += 1) {
    const prob = Math.exp(logChoose(row1, x) + logChoose(row2, col1 - x) - denom);
    p += prob;
  }
  return Math.min(1, p);
}

function signalLabel(signal: ObservableSignal): string {
  const labels = {
    polyols_sugar_alcohols: 'sugar alcohols (polyols)',
    dairy: 'dairy',
    wheat_gluten: 'wheat or gluten',
    alcohol: 'alcohol',
    late_caffeine: 'afternoon or evening caffeine',
    low_fiber_or_hydration_day: 'low-fiber or low-hydration days',
  } as const satisfies Record<ObservableSignal, string>;
  return labels[signal];
}

function bucketLabel(bucket: LagBucket): string {
  return bucket === '0_12h' ? '0 to 12 hours earlier' : '12 to 48 hours earlier';
}

interface DayCheckinSummary {
  dayKey: string;
  anchorMs: number;
  isBad: boolean;
}

function summarizeDays(bodyCheckins: readonly LocalBodyCheckin[]): DayCheckinSummary[] {
  const byDay = new Map<string, LocalBodyCheckin[]>();
  for (const entry of bodyCheckins) {
    const existing = byDay.get(entry.dayKey);
    if (existing === undefined) byDay.set(entry.dayKey, [entry]);
    else existing.push(entry);
  }
  const days: DayCheckinSummary[] = [];
  for (const [dayKey, entries] of byDay) {
    const badEntries = entries.filter(isDiscomfortCheckin);
    const isBad = badEntries.length > 0;
    const anchorSource = isBad ? badEntries : entries;
    const anchorMs = Math.max(...anchorSource.map((entry) => entry.recordedAt));
    days.push({ dayKey, anchorMs, isBad });
  }
  return days.toSorted((left, right) => left.dayKey.localeCompare(right.dayKey));
}

interface TimeWindowBounds {
  startMs: number;
  endMs: number;
}

function windowBoundsMs(anchorMs: number, bucket: LagBucket): TimeWindowBounds {
  if (bucket === '0_12h') {
    return { startMs: anchorMs - 12 * HOUR_MS, endMs: anchorMs };
  }
  return { startMs: anchorMs - 48 * HOUR_MS, endMs: anchorMs - 12 * HOUR_MS };
}

/**
 * Evaluates recent meals and body check-ins and returns at most one
 * statistically guarded "worth a personal test" suggestion.
 */
export function findPatternWorthTesting({
  foodLogs,
  bodyCheckins,
}: {
  foodLogs: readonly LocalFoodLog[];
  bodyCheckins: readonly LocalBodyCheckin[];
}): PatternFinderResult {
  const classification = classifyObservableSignals({ foodLogs, bodyCheckins });
  const days = summarizeDays(bodyCheckins);
  const badDays = days.filter((day) => day.isBad);
  const normalDays = days.filter((day) => !day.isBad);

  if (badDays.length < MIN_BAD_DAYS || normalDays.length < MIN_NORMAL_DAYS) {
    return {
      suggestion: null,
      checkedDays: days.length,
      badDays: badDays.length,
      normalDays: normalDays.length,
      skippedConstantSignals: [],
      coverage: classification.coverage,
      note: 'Keep logging meals and daily check-ins. At least 4 uncomfortable days and 6 normal days are needed before comparing patterns.',
    };
  }

  const skippedConstant = new Set<ObservableSignal>();
  let bestCandidate: { suggestion: PatternSuggestion; pValue: number } | null = null;
  const buckets: readonly LagBucket[] = ['0_12h', '12_48h'];

  for (const signal of OBSERVABLE_SIGNALS) {
    const signalEvents = classification.occurrences.filter((item) => item.signal === signal);

    for (const bucket of buckets) {
      let badExposed = 0;
      let normalExposed = 0;
      const examples: string[] = [];

      for (const day of days) {
        const { startMs, endMs } = windowBoundsMs(day.anchorMs, bucket);
        const match = signalEvents.find((event) => event.atMs >= startMs && event.atMs <= endMs);
        if (match === undefined) continue;
        if (day.isBad) {
          badExposed += 1;
          if (examples.length < 3 && !examples.includes(match.evidence)) examples.push(match.evidence);
          continue;
        }
        normalExposed += 1;
      }

      const totalExposed = badExposed + normalExposed;
      const totalUnexposed = days.length - totalExposed;
      const exposureFraction = totalExposed / days.length;
      if (exposureFraction > MAX_EXPOSURE_FRACTION || exposureFraction < MIN_EXPOSURE_FRACTION) {
        skippedConstant.add(signal);
        continue;
      }
      if (totalExposed < MIN_EXPOSED_DAYS || totalUnexposed < MIN_UNEXPOSED_DAYS) continue;

      const badRate = badExposed / badDays.length;
      const normalRate = normalExposed / normalDays.length;
      if (badRate - normalRate < MIN_RATE_DIFFERENCE) continue;

      const badUnexposed = badDays.length - badExposed;
      const normalUnexposed = normalDays.length - normalExposed;
      const pValue = fisherUpperTailP(badExposed, badUnexposed, normalExposed, normalUnexposed);
      if (pValue > BONFERRONI_ALPHA) continue;

      if (bestCandidate === null || pValue < bestCandidate.pValue) {
        bestCandidate = {
          pValue,
          suggestion: {
            signal,
            bucket,
            badDaysExposed: badExposed,
            badDaysTotal: badDays.length,
            normalDaysExposed: normalExposed,
            normalDaysTotal: normalDays.length,
            exampleMeals: examples,
            prompt: `Worth a personal test: ${signalLabel(signal)} showed up more often ${bucketLabel(bucket)} before uncomfortable days (${badExposed} of ${badDays.length}) than before normal days (${normalExposed} of ${normalDays.length}). Run a simple coin-flip self-experiment to check for yourself.`,
          },
        };
      }
    }
  }

  return {
    suggestion: bestCandidate?.suggestion ?? null,
    checkedDays: days.length,
    badDays: badDays.length,
    normalDays: normalDays.length,
    skippedConstantSignals: [...skippedConstant],
    coverage: classification.coverage,
    note:
      bestCandidate === null
        ? 'No single observable pattern stood out cleanly above everyday variation. This is descriptive record keeping, not medical advice.'
        : 'Pattern comparison shows co-occurrence only, not cause. Confirm with a personal test, and speak with a clinician for persistent symptoms.',
  };
}
