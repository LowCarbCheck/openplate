import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findPatternWorthTesting } from '../../app/lib/pattern-finder';
import { addDaysToDayKey } from '../../app/lib/self-experiments';
import type { LocalBodyCheckin, LocalFoodLog } from '../../app/lib/local-store/schema';

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function logAt({
  id,
  dayKey,
  hour,
  name,
  polyols = null,
  fiber = 10,
}: {
  id: string;
  dayKey: string;
  hour: number;
  name: string;
  polyols?: number | null;
  fiber?: number;
}): LocalFoodLog {
  const hh = String(hour).padStart(2, '0');
  const loggedAt = Date.parse(`${dayKey}T${hh}:00:00Z`);
  return {
    id,
    foodId: null,
    name,
    quantityGrams: 200,
    macros: { carbs: 20, fiber: fiber * 2, sugars: 4, polyols: polyols === null ? null : polyols * 2, protein: 30, fat: 16, kcal: 380 },
    mealType: hour < 11 ? 'breakfast' : hour < 15 ? 'lunch' : 'dinner',
    source: 'manual',
    aiEstimated: false,
    curatedSource: null,
    loggedAt,
    createdAt: loggedAt,
    dayKey,
    logBatchId: null,
    flags: { allergens: [], mayContain: [], pregnancy: [] },
  };
}

function checkinAt({ id, dayKey, isBad }: { id: string; dayKey: string; isBad: boolean }): LocalBodyCheckin {
  const recordedAt = Date.parse(`${dayKey}T19:00:00Z`);
  return {
    id,
    dayKey,
    recordedAt,
    bristolScale: isBad ? 2 : 4,
    stoolEase: isBad ? 'straining' : 'normal',
    giTags: isBad ? ['bloated'] : [],
    urineColor: 'pale',
    urineSmell: 'normal',
    gutComfort: isBad ? 2 : 5,
    symptoms: [],
    note: null,
    createdAt: recordedAt,
    updatedAt: recordedAt,
  };
}

describe('Two-Bucket Pattern Finder statistical calibration (Spec 05)', () => {
  it('detects a planted 24h delayed polyol pattern and skips daily constant wheat/bread', () => {
    const start = '2026-11-01';
    const logs: LocalFoodLog[] = [];
    const checkins: LocalBodyCheckin[] = [];
    const polyolDays = new Set([2, 5, 9, 13, 17, 21, 25]);

    for (let day = 0; day < 30; day += 1) {
      const dayKey = addDaysToDayKey(start, day);
      // Eaten EVERY day -> must be skipped as constant (no control days).
      logs.push(logAt({ id: `bread-${day}`, dayKey, hour: 8, name: 'Wholemeal bread' }));
      if (polyolDays.has(day)) {
        logs.push(logAt({ id: `poly-${day}`, dayKey, hour: 15, name: 'Maltitol protein bar', polyols: 12 }));
      }
      const isBad = polyolDays.has(day - 1);
      checkins.push(checkinAt({ id: `chk-${day}`, dayKey, isBad }));
    }

    const result = findPatternWorthTesting({ foodLogs: logs, bodyCheckins: checkins });
    assert.ok(result.suggestion !== null, 'expected planted 24h polyol pattern to surface');
    assert.equal(result.suggestion.signal, 'polyols_sugar_alcohols');
    assert.equal(result.suggestion.bucket, '12_48h');
    assert.ok(result.skippedConstantSignals.includes('wheat_gluten'));
    assert.match(result.suggestion.prompt, /worth a personal test/i);
    assert.doesNotMatch(result.suggestion.prompt, /\btrigger\b/i);
  });

  it('CONTROL: bounds false-positive suggestions to <= 3% across 1,000 habit-realistic noise diaries', () => {
    const start = '2026-11-01';
    let falsePositives = 0;

    for (let trial = 1; trial <= 1000; trial += 1) {
      const rng = createRng(trial * 7919);
      const logs: LocalFoodLog[] = [];
      const checkins: LocalBodyCheckin[] = [];

      for (let day = 0; day < 30; day += 1) {
        const dayKey = addDaysToDayKey(start, day);
        // Realistic daily constant habit (morning coffee + daily bread).
        logs.push(logAt({ id: `c-${day}`, dayKey, hour: 8, name: 'Morning coffee' }));
        logs.push(logAt({ id: `b-${day}`, dayKey, hour: 12, name: 'Sourdough bread' }));
        if (rng() < 0.3) logs.push(logAt({ id: `d-${day}`, dayKey, hour: 13, name: 'Greek yogurt' }));
        if (rng() < 0.25) logs.push(logAt({ id: `a-${day}`, dayKey, hour: 20, name: 'Red wine' }));
        if (rng() < 0.2) logs.push(logAt({ id: `p-${day}`, dayKey, hour: 15, name: 'Maltitol bar', polyols: 10 }));
        if (rng() < 0.2) logs.push(logAt({ id: `lc-${day}`, dayKey, hour: 16, name: 'Afternoon espresso' }));
        // Pure independent random bad days (25% baseline rate).
        checkins.push(checkinAt({ id: `chk-${day}`, dayKey, isBad: rng() < 0.25 }));
      }

      const result = findPatternWorthTesting({ foodLogs: logs, bodyCheckins: checkins });
      if (result.suggestion !== null) falsePositives += 1;
    }

    assert.ok(falsePositives <= 30, `expected <= 30 false positives in 1000 noise diaries, got ${falsePositives}`);
  });
});
