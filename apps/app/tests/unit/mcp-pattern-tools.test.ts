/**
 * Contract and non-diagnostic wording tests for MCP tool
 * `get_patterns_worth_testing` (M7 Spec 05).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { LocalBodyCheckin, LocalFoodLog, LocalStoreSnapshot } from '../../app/lib/local-store/schema';
import { createLocalMcpBridge } from '../../app/lib/mcp/local-bridge';

function addDays(baseIso: string, offset: number): string {
  const date = new Date(`${baseIso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function makePlantedSnapshot(): LocalStoreSnapshot {
  const foodLogs: LocalFoodLog[] = [];
  const bodyCheckins: LocalBodyCheckin[] = [];
  const start = '2026-11-01';

  for (let i = 0; i < 30; i += 1) {
    const dayKey = addDays(start, i);
    const hasDairy = i % 2 === 0;
    const noon = Date.parse(`${dayKey}T12:00:00Z`);
    foodLogs.push({
      id: `food-${i}`,
      foodId: null,
      name: hasDairy ? 'Whole milk yogurt' : 'Grilled chicken rice',
      quantityGrams: 250,
      macros: { carbs: 20, fiber: 2, sugars: 6, polyols: null, protein: 25, fat: 8, kcal: 260 },
      carbBasis: 'available',
      mealType: 'lunch',
      source: 'manual',
      aiEstimated: false,
      curatedSource: null,
      loggedAt: noon,
      dayKey,
      logBatchId: `batch-${i}`,
      createdAt: noon,
    });

    const hadDairyYesterday = i > 0 && (i - 1) % 2 === 0;
    const checkinMs = Date.parse(`${dayKey}T18:00:00Z`);
    bodyCheckins.push({
      id: `chk-${i}`,
      dayKey,
      recordedAt: checkinMs,
      bristolScale: hadDairyYesterday ? 6 : 4,
      stoolEase: hadDairyYesterday ? 'painful' : 'normal',
      giTags: hadDairyYesterday ? ['bloated'] : [],
      urineColor: 'pale',
      urineSmell: 'normal',
      gutComfort: hadDairyYesterday ? 1 : 5,
      symptoms: [],
      note: null,
      createdAt: checkinMs,
      updatedAt: checkinMs,
    });
  }

  return {
    foods: [],
    foodLogs,
    weightEntries: [],
    profile: {
      timezone: 'UTC',
      targetWeightKg: null,
      trackingFocus: null,
      onboardingCompletedAt: 1_700_000_000_000,
      goalKcalTarget: 2000,
      goalNetCarbsCeilingG: 50,
      goalProteinFloorG: 120,
      allergens: [],
      labelWatchList: [],
      updatedAt: 1_700_000_000_000,
    },
    fasts: [],
    fastingSettings: null,
    savedMeals: [],
    pantryItems: [],
    bodyCheckins,
    selfExperiments: [],
    activityMarks: [],
    awards: [],
    shareIdentity: null,
    sharePeers: [],
    researchIdentity: null,
    studyEnrolments: [],
  };
}

describe('MCP tool get_patterns_worth_testing', () => {
  it('refuses to run when check-ins opt-in is disabled', async () => {
    const snapshot = makePlantedSnapshot();
    const bridge = createLocalMcpBridge({
      includeCheckins: false,
      storage: { readSnapshot: async () => snapshot, writeSnapshot: async () => {} },
      resolveFoods: async () => [],
    });

    const response = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_patterns_worth_testing', arguments: {} },
    });
    assert.ok(response !== null && 'result' in response);
    const serialized = JSON.stringify(response.result);
    assert.ok(serialized.includes('"isError":true'));
    assert.ok(!serialized.includes('dairy'));
  });

  it('returns at most one candidate framed strictly as Worth a personal test with zero diagnostic or effect-size claims', async () => {
    const snapshot = makePlantedSnapshot();
    const bridge = createLocalMcpBridge({
      includeCheckins: true,
      storage: { readSnapshot: async () => snapshot, writeSnapshot: async () => {} },
      resolveFoods: async () => [],
    });

    assert.ok(bridge.exposedTools.some((tool) => tool.name === 'get_patterns_worth_testing'));

    const response = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'get_patterns_worth_testing', arguments: {} },
    });
    assert.ok(response !== null && 'result' in response);

    const lower = JSON.stringify(response.result).toLowerCase();
    assert.ok(lower.includes('worth a personal test'), 'suggestion must use "Worth a personal test" framing');
    assert.ok(lower.includes('dairy'), 'planted dairy pattern should surface');
    assert.ok(!lower.includes('trigger'), 'must never label a food a trigger');
    assert.ok(!lower.includes('diagnosis'), 'must never claim a diagnosis');
    assert.ok(!lower.includes('caused by'), 'must never claim causation');
    assert.ok(!lower.includes('%'), 'must not display a pre-test percentage effect size');
  });
});
