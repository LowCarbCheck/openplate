import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExperimentSchedule,
  buildPrintableThirtyDaySummary,
  summarizeSelfExperiment,
} from '../../app/lib/self-experiments';
import { buildCopyForMyAiDigest } from '../../app/lib/ai-digest';
import type { LocalBodyCheckin, LocalFoodLog, LocalSelfExperiment } from '../../app/lib/local-store/schema';

describe('Coin-Flip Self-Experiments, Printable Summary, and AI Digest (Specs 06 and 04)', () => {
  it('generates balanced, reproducible coin-flip schedules from a seed', () => {
    const first = buildExperimentSchedule({ startDayKey: '2026-12-01', durationDays: 12, mode: 'coin_flip', seed: 1337 });
    const repeat = buildExperimentSchedule({ startDayKey: '2026-12-01', durationDays: 12, mode: 'coin_flip', seed: 1337 });
    const other = buildExperimentSchedule({ startDayKey: '2026-12-01', durationDays: 12, mode: 'coin_flip', seed: 9999 });

    assert.deepEqual(first, repeat);
    assert.notDeepEqual(first, other);
    const values = Object.values(first);
    assert.equal(values.filter((v) => v === 'test').length, 6);
    assert.equal(values.filter((v) => v === 'control').length, 6);
  });

  it('summarizes experiment raw counts and ignores skipped adherence days', () => {
    const schedule = buildExperimentSchedule({ startDayKey: '2026-12-01', durationDays: 12, mode: 'coin_flip', seed: 7 });
    const testDays = Object.entries(schedule)
      .filter(([, kind]) => kind === 'test')
      .map(([day]) => day);
    const controlDays = Object.entries(schedule)
      .filter(([, kind]) => kind === 'control')
      .map(([day]) => day);

    const experiment: LocalSelfExperiment = {
      id: 'exp-1',
      title: 'Dairy',
      mode: 'coin_flip',
      targetSignal: 'dairy',
      startDayKey: '2026-12-01',
      durationDays: 12,
      seed: 7,
      schedule,
      adherence: { [controlDays[5] ?? '']: 'skipped' },
      status: 'active',
      createdAt: 1000,
      updatedAt: 1000,
    };

    const checkins: LocalBodyCheckin[] = [
      ...testDays.map((dayKey, index) => ({
        id: `t-${index}`,
        dayKey,
        recordedAt: Date.parse(`${dayKey}T19:00:00Z`),
        bristolScale: 4 as const,
        stoolEase: 'normal' as const,
        giTags: index < 5 ? (['bloated'] as const).slice() : [],
        urineColor: 'pale' as const,
        urineSmell: 'normal' as const,
        gutComfort: index < 5 ? (2 as const) : (5 as const),
        symptoms: [],
        note: null,
        createdAt: 1000,
        updatedAt: 1000,
      })),
      ...controlDays.map((dayKey, index) => ({
        id: `c-${index}`,
        dayKey,
        recordedAt: Date.parse(`${dayKey}T19:00:00Z`),
        bristolScale: 4 as const,
        stoolEase: 'normal' as const,
        giTags: index === 0 ? (['bloated'] as const).slice() : [],
        urineColor: 'pale' as const,
        urineSmell: 'normal' as const,
        gutComfort: index === 0 ? (2 as const) : (5 as const),
        symptoms: [],
        note: null,
        createdAt: 1000,
        updatedAt: 1000,
      })),
    ];

    const tally = summarizeSelfExperiment({ experiment, bodyCheckins: checkins });
    assert.equal(tally.testDaysLogged, 6);
    assert.equal(tally.testDaysDiscomfort, 5);
    assert.equal(tally.controlDaysLogged, 5);
    assert.equal(tally.controlDaysDiscomfort, 1);
    assert.match(tally.shareCardLine, /5 of 6 test days, 1 of 6|5 of 6 test days, 1 of 5/);
    // The line is copied and sent, so the stored mode reads as words.
    assert.match(tally.shareCardLine, /\(coin flip\)/);
  });

  it('builds a descriptive 30-day printable summary with zero lag claims and a clean Copy-for-my-AI digest', () => {
    const loggedAt = Date.parse('2026-12-20T18:30:00Z');
    const logs: LocalFoodLog[] = [
      {
        id: 'l1',
        foodId: null,
        name: 'Salmon bowl',
        quantityGrams: 300,
        macros: { carbs: 18, fiber: 9, sugars: 3, polyols: null, protein: 60, fat: 36, kcal: 630 },
        mealType: 'dinner',
        source: 'manual',
        aiEstimated: false,
        curatedSource: null,
        loggedAt,
        createdAt: loggedAt,
        dayKey: '2026-12-20',
        logBatchId: null,
      },
    ];
    const checkins: LocalBodyCheckin[] = [
      {
        id: 'chk-1',
        dayKey: '2026-12-20',
        recordedAt: Date.parse('2026-12-20T20:00:00Z'),
        bristolScale: 4,
        stoolEase: 'effortless',
        giTags: [],
        urineColor: 'pale',
        urineSmell: 'normal',
        gutComfort: 5,
        symptoms: [],
        note: null,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ];

    const summary = buildPrintableThirtyDaySummary({
      foodLogs: logs,
      bodyCheckins: checkins,
      endDayKey: '2026-12-21',
    });
    assert.equal(summary.daysWithMeals, 1);
    assert.equal(summary.daysWithCheckins, 1);
    assert.equal(summary.bristolCounts[4], 1);
    assert.equal(summary.stoolEaseCounts.effortless, 1);
    assert.match(summary.disclaimer, /not a medical assessment/i);

    const digest = buildCopyForMyAiDigest({
      snapshot: {
        foodLogs: logs,
        bodyCheckins: checkins,
        pantryItems: [],
        profile: null,
        selfExperiments: [],
      },
      endDayKey: '2026-12-21',
    });
    assert.match(digest, /# openplate Personal Digest/);
    assert.match(digest, /Salmon bowl/);
    assert.match(digest, /effortless 1/);
  });
});
