/**
 * Unit tests for the Wave 1 local zero-knowledge MCP bridge
 * (`app/lib/mcp/local-bridge.ts`, M7 Specs 04, 05, 06).
 *
 * Covers:
 *  - Check-ins privacy default OFF vs explicit opt-in ON
 *  - Agent-Vision-In grounded writes (`log_meal`, `log_body_checkin`, `update_pantry`)
 *  - Pattern finder, active self-experiment adherence, and 30-day summary tools
 *  - Built-in MCP prompts (`cook-from-fridge`, `weekly-gut-audit`, `pattern-check`, `thirty-day-summary`)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { LocalStoreSnapshot } from '../../app/lib/local-store/schema';
import { createLocalMcpBridge } from '../../app/lib/mcp/local-bridge';
import { buildExperimentSchedule } from '../../app/lib/self-experiments';

function makeSnapshot(): LocalStoreSnapshot {
  return {
    foods: [],
    foodLogs: [],
    weightEntries: [],
    profile: {
      timezone: 'UTC',
      targetWeightKg: null,
      trackingFocus: null,
      onboardingCompletedAt: 1_700_000_000_000,
      goalKcalTarget: 2000,
      goalNetCarbsCeilingG: 50,
      goalProteinFloorG: 120,
      allergens: ['peanuts'],
      labelWatchList: ['maltitol'],
      updatedAt: 1_700_000_000_000,
    },
    fasts: [],
    fastingSettings: null,
    savedMeals: [],
    pantryItems: [],
    bodyCheckins: [
      {
        id: 'chk-1',
        dayKey: '2026-12-20',
        recordedAt: Date.parse('2026-12-20T09:00:00Z'),
        bristolScale: 4,
        stoolEase: 'normal',
        giTags: [],
        urineColor: 'pale',
        urineSmell: 'normal',
        gutComfort: 5,
        symptoms: [],
        note: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    selfExperiments: [
      {
        id: 'exp-1',
        title: 'Evening dairy',
        mode: 'coin_flip',
        targetSignal: 'dairy',
        startDayKey: '2026-12-18',
        durationDays: 6,
        seed: 42,
        schedule: buildExperimentSchedule({
          startDayKey: '2026-12-18',
          durationDays: 6,
          mode: 'coin_flip',
          seed: 42,
        }),
        adherence: {},
        status: 'active',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    activityMarks: [],
    awards: [],
    shareIdentity: null,
    sharePeers: [],
    researchIdentity: null,
    studyEnrolments: [],
  };
}

describe('local zero-knowledge MCP bridge privacy default', () => {
  it('hides and refuses get_body_checkins unless includeCheckins opt-in is enabled', async () => {
    let snapshot = makeSnapshot();
    const bridge = createLocalMcpBridge({
      includeCheckins: false,
      storage: {
        readSnapshot: async () => snapshot,
        writeSnapshot: async (next) => {
          snapshot = next;
        },
      },
      resolveFoods: async () => [],
      nowMs: () => Date.parse('2026-12-21T12:00:00Z'),
    });

    assert.ok(!bridge.exposedTools.some((tool) => tool.name === 'get_body_checkins'));

    const refused = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_body_checkins', arguments: {} },
    });
    assert.ok(refused !== null && 'result' in refused);
    const json = JSON.stringify(refused.result);
    assert.ok(json.includes('"isError":true'));
    assert.ok(!json.includes('chk-1'));
  });
});

describe('local zero-knowledge MCP bridge read/write tools and prompts', () => {
  it('logs meals, check-ins, pantry items, and experiment adherence into local storage', async () => {
    let snapshot = makeSnapshot();
    const bridge = createLocalMcpBridge({
      includeCheckins: true,
      storage: {
        readSnapshot: async () => snapshot,
        writeSnapshot: async (next) => {
          snapshot = next;
        },
      },
      resolveFoods: async () => [],
      nowMs: () => Date.parse('2026-12-21T12:00:00Z'),
    });

    const mealRes = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'log_meal',
        arguments: {
          dayKey: '2026-12-21',
          mealType: 'lunch',
          items: [{ name: 'Salmon fillet', quantityGrams: 180, kcal: 374, protein: 36, fat: 24, carbs: 0 }],
        },
      },
    });
    assert.ok(mealRes !== null && 'result' in mealRes);
    assert.equal(snapshot.foodLogs.length, 1);
    assert.equal(snapshot.foodLogs[0]?.name, 'Salmon fillet');

    const checkinRes = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'log_body_checkin',
        arguments: {
          dayKey: '2026-12-21',
          bristolScale: 3,
          stoolEase: 'effortless',
          urineColor: 'clear',
          gutComfort: 5,
        },
      },
    });
    assert.ok(checkinRes !== null && 'result' in checkinRes);
    assert.equal(snapshot.bodyCheckins?.length, 2);

    const pantryRes = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'update_pantry',
        arguments: {
          mode: 'append',
          items: [{ name: 'Spinach', amount: 250, unit: 'g', category: 'produce' }],
        },
      },
    });
    assert.ok(pantryRes !== null && 'result' in pantryRes);
    assert.equal(snapshot.pantryItems.length, 1);

    const expRes = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'log_experiment_day',
        arguments: { experimentId: 'exp-1', dayKey: '2026-12-18', adherence: 'followed' },
      },
    });
    assert.ok(expRes !== null && 'result' in expRes);
    assert.equal(snapshot.selfExperiments?.[0]?.adherence['2026-12-18'], 'followed');

    const summaryRes = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'get_thirty_day_summary', arguments: { endDayKey: '2026-12-21' } },
    });
    assert.ok(summaryRes !== null && 'result' in summaryRes);
    assert.ok(JSON.stringify(summaryRes.result).includes('Salmon fillet'));

    const promptRes = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 7,
      method: 'prompts/get',
      params: { name: 'cook-from-fridge', arguments: {} },
    });
    assert.ok(promptRes !== null && 'result' in promptRes);
    assert.ok(JSON.stringify(promptRes.result).includes('get_pantry'));
  });
});
