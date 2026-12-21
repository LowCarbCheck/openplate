/**
 * Contract and non-diagnostic wording tests for MCP tools
 * `get_active_experiment` and `log_experiment_day` (M7 Spec 06).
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
      allergens: [],
      labelWatchList: [],
      updatedAt: 1_700_000_000_000,
    },
    fasts: [],
    fastingSettings: null,
    savedMeals: [],
    pantryItems: [],
    bodyCheckins: [
      {
        id: 'chk-18',
        dayKey: '2026-12-18',
        recordedAt: Date.parse('2026-12-18T18:00:00Z'),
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
      {
        id: 'chk-19',
        dayKey: '2026-12-19',
        recordedAt: Date.parse('2026-12-19T18:00:00Z'),
        bristolScale: 6,
        stoolEase: 'painful',
        giTags: ['bloated'],
        urineColor: 'yellow',
        urineSmell: 'normal',
        gutComfort: 2,
        symptoms: [],
        note: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    selfExperiments: [
      {
        id: 'exp-dairy',
        title: 'Skip evening dairy',
        mode: 'coin_flip',
        targetSignal: 'dairy',
        startDayKey: '2026-12-18',
        durationDays: 6,
        seed: 77,
        schedule: buildExperimentSchedule({
          startDayKey: '2026-12-18',
          durationDays: 6,
          mode: 'coin_flip',
          seed: 77,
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

describe('MCP experiment tools (get_active_experiment & log_experiment_day)', () => {
  it('exposes get_active_experiment and returns descriptive non-diagnostic tallies', async () => {
    const snapshot = makeSnapshot();
    const bridge = createLocalMcpBridge({
      includeCheckins: true,
      storage: { readSnapshot: async () => snapshot, writeSnapshot: async () => {} },
      resolveFoods: async () => [],
    });

    assert.ok(bridge.exposedTools.some((tool) => tool.name === 'get_active_experiment'));
    assert.ok(bridge.exposedTools.some((tool) => tool.name === 'log_experiment_day'));

    const res = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_active_experiment', arguments: {} },
    });
    assert.ok(res !== null && 'result' in res);
    const json = JSON.stringify(res.result);
    const lower = json.toLowerCase();
    assert.ok(json.includes('Skip evening dairy'));
    assert.ok(!lower.includes('trigger'));
    assert.ok(!lower.includes('diagnosis'));
    assert.ok(!lower.includes('cured'));
  });

  it('persists daily adherence and validates schema on log_experiment_day', async () => {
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
    });

    const okRes = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'log_experiment_day',
        arguments: { experimentId: 'exp-dairy', dayKey: '2026-12-18', adherence: 'followed' },
      },
    });
    assert.ok(okRes !== null && 'result' in okRes);
    assert.equal(snapshot.selfExperiments?.[0]?.adherence['2026-12-18'], 'followed');

    const badEnum = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'log_experiment_day',
        arguments: { experimentId: 'exp-dairy', dayKey: '2026-12-19', adherence: 'maybe' },
      },
    });
    assert.ok(badEnum !== null && 'error' in badEnum);
    assert.equal(badEnum.error.code, -32602);

    const missingExp = await bridge.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'log_experiment_day',
        arguments: { experimentId: 'does-not-exist', dayKey: '2026-12-19', adherence: 'skipped' },
      },
    });
    assert.ok(missingExp !== null && 'result' in missingExp);
    assert.ok(JSON.stringify(missingExp.result).includes('"isError":true'));
  });
});
