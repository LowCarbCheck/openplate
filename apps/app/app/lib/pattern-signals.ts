/**
 * Fixed 6-signal classifier for Two-Bucket Pattern Finder (M7 Spec 05).
 *
 * Only classifies signals openplate can genuinely observe from logged food
 * macros, model-emitted flags, meal timestamps, and daily hydration/fiber
 * totals. Unproven buckets (nightshades, seed oils) and invisible aromatics
 * (garlic, onion in 2D plate photos) are deliberately omitted.
 */
import type { LocalBodyCheckin, LocalFoodLog } from '#app/lib/local-store/schema';

export const OBSERVABLE_SIGNALS = [
  'polyols_sugar_alcohols',
  'dairy',
  'wheat_gluten',
  'alcohol',
  'late_caffeine',
  'low_fiber_or_hydration_day',
] as const;

export type ObservableSignal = (typeof OBSERVABLE_SIGNALS)[number];

export interface SignalOccurrence {
  signal: ObservableSignal;
  dayKey: string;
  atMs: number;
  evidence: string;
}

export interface SignalClassificationResult {
  occurrences: readonly SignalOccurrence[];
  coverage: 'complete' | 'partial';
  unflaggedMealCount: number;
}

const POLYOL_WORDS = ['maltitol', 'sorbitol', 'xylitol', 'erythritol', 'isomalt', 'lactitol', 'sugar-free', 'zuckerfrei'];
const DAIRY_WORDS = ['milk', 'cheese', 'yogurt', 'yoghurt', 'cream', 'butter', 'whey', 'milch', 'käse', 'kaese', 'joghurt', 'sahne', 'latte', 'cappuccino'];
const WHEAT_GLUTEN_WORDS = ['bread', 'pasta', 'wheat', 'noodle', 'pizza', 'bagel', 'croissant', 'cake', 'brot', 'brötchen', 'nudeln', 'weizen', 'spaghetti', 'tortilla'];
const ALCOHOL_WORDS = ['wine', 'beer', 'vodka', 'whisky', 'gin', 'rum', 'cocktail', 'wein', 'bier', 'prosecco', 'champagne'];
const CAFFEINE_WORDS = ['coffee', 'espresso', 'cappuccino', 'latte', 'americano', 'energy drink', 'black tea', 'green tea', 'matcha', 'kaffee', 'cola'];

const LATE_CAFFEINE_HOUR_THRESHOLD = 14;
const LOW_FIBER_DAY_GRAMS = 15;

function containsAnyWord(text: string, words: readonly string[]): string | null {
  const lower = text.toLowerCase();
  for (const word of words) {
    if (lower.includes(word)) return word;
  }
  return null;
}

function localHourOf(loggedAtMs: number): number {
  return new Date(loggedAtMs).getUTCHours();
}

/**
 * Classifies logged foods and daily check-ins into the fixed 6 observable
 * signals, preserving honest `partial` coverage whenever meals lack flags.
 */
export function classifyObservableSignals({
  foodLogs,
  bodyCheckins,
}: {
  foodLogs: readonly LocalFoodLog[];
  bodyCheckins: readonly LocalBodyCheckin[];
}): SignalClassificationResult {
  const occurrences: SignalOccurrence[] = [];
  let unflaggedMealCount = 0;

  const fiberByDay = new Map<string, number>();
  const loggedMealDays = new Set<string>();

  for (const log of foodLogs) {
    const atMs = log.loggedAt;
    const name = log.name;
    const flags = log.flags;
    if (flags === undefined) {
      unflaggedMealCount += 1;
    }

    loggedMealDays.add(log.dayKey);
    const fiberGrams = log.macros.fiber ?? 0;
    fiberByDay.set(log.dayKey, (fiberByDay.get(log.dayKey) ?? 0) + fiberGrams);

    const polyolGrams = log.macros.polyols ?? 0;
    const polyolWord = containsAnyWord(name, POLYOL_WORDS);
    if (polyolGrams >= 2 || polyolWord !== null) {
      occurrences.push({
        signal: 'polyols_sugar_alcohols',
        dayKey: log.dayKey,
        atMs,
        evidence: polyolGrams >= 2 ? `${Math.round(polyolGrams)}g polyols in ${name}` : `${name} (${polyolWord ?? 'polyol'})`,
      });
    }

    const hasMilkFlag = flags?.allergens.includes('milk') === true;
    const dairyWord = containsAnyWord(name, DAIRY_WORDS);
    if (hasMilkFlag || dairyWord !== null) {
      occurrences.push({
        signal: 'dairy',
        dayKey: log.dayKey,
        atMs,
        evidence: name,
      });
    }

    const hasGlutenFlag = flags?.allergens.includes('gluten') === true;
    const glutenWord = containsAnyWord(name, WHEAT_GLUTEN_WORDS);
    if (hasGlutenFlag || glutenWord !== null) {
      occurrences.push({
        signal: 'wheat_gluten',
        dayKey: log.dayKey,
        atMs,
        evidence: name,
      });
    }

    const hasAlcoholFlag = flags?.pregnancy.includes('alcohol') === true;
    const alcoholWord = containsAnyWord(name, ALCOHOL_WORDS);
    if (hasAlcoholFlag || alcoholWord !== null) {
      occurrences.push({
        signal: 'alcohol',
        dayKey: log.dayKey,
        atMs,
        evidence: name,
      });
    }

    const hasCaffeineFlag = flags?.pregnancy.includes('caffeine') === true;
    const caffeineWord = containsAnyWord(name, CAFFEINE_WORDS);
    const hour = localHourOf(atMs);
    if ((hasCaffeineFlag || caffeineWord !== null) && hour >= LATE_CAFFEINE_HOUR_THRESHOLD) {
      occurrences.push({
        signal: 'late_caffeine',
        dayKey: log.dayKey,
        atMs,
        evidence: `${name} (${hour}:00)`,
      });
    }
  }

  const darkUrineDays = new Set<string>();
  for (const checkin of bodyCheckins) {
    if (checkin.urineColor === 'amber' || checkin.urineColor === 'dark') {
      darkUrineDays.add(checkin.dayKey);
    }
  }

  for (const dayKey of loggedMealDays) {
    const fiberTotal = fiberByDay.get(dayKey) ?? 0;
    const isDarkUrine = darkUrineDays.has(dayKey);
    if (fiberTotal < LOW_FIBER_DAY_GRAMS || isDarkUrine) {
      occurrences.push({
        signal: 'low_fiber_or_hydration_day',
        dayKey,
        atMs: Date.parse(`${dayKey}T20:00:00Z`),
        evidence:
          isDarkUrine && fiberTotal < LOW_FIBER_DAY_GRAMS
            ? `low fiber (${Math.round(fiberTotal)}g) and darker urine`
            : isDarkUrine
              ? 'darker urine logged'
              : `low fiber (${Math.round(fiberTotal)}g)`,
      });
    }
  }

  return {
    occurrences,
    coverage: unflaggedMealCount > 0 ? 'partial' : 'complete',
    unflaggedMealCount,
  };
}
