import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyObservableSignals } from '../../app/lib/pattern-signals';
import type { LocalBodyCheckin, LocalFoodLog } from '../../app/lib/local-store/schema';

function makeLog(overrides: Partial<LocalFoodLog>): LocalFoodLog {
  const loggedAt = Date.parse('2026-12-10T12:30:00Z');
  return {
    id: 'log-1',
    foodId: null,
    name: 'Grilled chicken',
    quantityGrams: 150,
    macros: { carbs: 0, fiber: 0, sugars: 0, polyols: null, protein: 45, fat: 4.5, kcal: 225 },
    mealType: 'lunch',
    source: 'manual',
    aiEstimated: false,
    curatedSource: null,
    loggedAt,
    createdAt: loggedAt,
    dayKey: '2026-12-10',
    logBatchId: null,
    flags: { allergens: [], mayContain: [], pregnancy: [] },
    ...overrides,
  };
}

function makeCheckin(overrides: Partial<LocalBodyCheckin> = {}): LocalBodyCheckin {
  return {
    id: 'chk-1',
    dayKey: '2026-12-10',
    recordedAt: Date.parse('2026-12-10T18:00:00Z'),
    bristolScale: 4,
    stoolEase: 'normal',
    giTags: [],
    urineColor: 'pale',
    urineSmell: 'normal',
    gutComfort: 4,
    symptoms: [],
    note: null,
    createdAt: Date.parse('2026-12-10T18:00:00Z'),
    updatedAt: Date.parse('2026-12-10T18:00:00Z'),
    ...overrides,
  };
}

describe('Six observable pattern signals (Spec 05)', () => {
  it('classifies polyols, dairy, wheat/gluten, alcohol, late caffeine, and low fiber/hydration', () => {
    const logs: LocalFoodLog[] = [
      makeLog({
        id: 'l1',
        name: 'Keto chocolate bar',
        quantityGrams: 50,
        macros: { carbs: 20, fiber: 2, sugars: 0.5, polyols: 15, protein: 4, fat: 12.5, kcal: 190 },
      }),
      makeLog({ id: 'l2', name: 'Greek yogurt bowl', flags: { allergens: ['milk'], mayContain: [], pregnancy: [] } }),
      makeLog({ id: 'l3', name: 'Sourdough pasta', flags: { allergens: ['gluten'], mayContain: [], pregnancy: [] } }),
      makeLog({ id: 'l4', name: 'Red wine', flags: { allergens: [], mayContain: [], pregnancy: ['alcohol'] } }),
      makeLog({
        id: 'l5',
        name: 'Afternoon espresso',
        loggedAt: Date.parse('2026-12-10T16:30:00Z'),
        flags: { allergens: [], mayContain: [], pregnancy: ['caffeine'] },
      }),
      // Morning coffee should NOT classify as late_caffeine.
      makeLog({
        id: 'l6',
        name: 'Morning coffee',
        loggedAt: Date.parse('2026-12-10T08:00:00Z'),
        flags: { allergens: [], mayContain: [], pregnancy: ['caffeine'] },
      }),
    ];

    const result = classifyObservableSignals({
      foodLogs: logs,
      bodyCheckins: [makeCheckin({ urineColor: 'dark' })],
    });

    const signals = new Set(result.occurrences.map((item) => item.signal));
    assert.ok(signals.has('polyols_sugar_alcohols'));
    assert.ok(signals.has('dairy'));
    assert.ok(signals.has('wheat_gluten'));
    assert.ok(signals.has('alcohol'));
    assert.ok(signals.has('late_caffeine'));
    assert.ok(signals.has('low_fiber_or_hydration_day'));
    assert.equal(
      result.occurrences.filter((item) => item.signal === 'late_caffeine').length,
      1,
      'morning coffee must not fire late_caffeine',
    );
    assert.equal(result.coverage, 'complete');
  });

  it('marks coverage partial when any meal lacks flags', () => {
    const result = classifyObservableSignals({
      foodLogs: [makeLog({ id: 'no-flags', flags: undefined })],
      bodyCheckins: [],
    });
    assert.equal(result.coverage, 'partial');
    assert.equal(result.unflaggedMealCount, 1);
  });
});
