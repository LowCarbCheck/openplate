import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPrimaryStore } from '../../app/lib/local-store/store';
import {
  deleteLocalBodyCheckin,
  deleteLocalSelfExperiment,
  exportBackup,
  getLocalBodyCheckin,
  getLocalLabelWatchList,
  getLocalSelfExperiment,
  importBackup,
  listDeletedEntityKeys,
  listLocalBodyCheckins,
  listLocalBodyCheckinsForDay,
  listLocalBodyCheckinsInRange,
  listLocalSelfExperiments,
  putLocalBodyCheckin,
  putLocalLabelWatchList,
  putLocalSelfExperiment,
  restoreBackup,
  SCHEMA_VERSION,
  serializeBackup,
  type LocalBodyCheckin,
  type LocalSelfExperiment,
} from '../../app/lib/local-store';
import { partitionSnapshot } from '../../app/lib/sync/snapshot-partition';
import { mergeSnapshots, stampSnapshot, type SyncBaseline } from '../../app/lib/sync/snapshot-sync';
import { HEALTHY_STORAGE, withRecordedDeletes } from '../sync-integrity-fixtures';

function sampleCheckin(overrides: Partial<LocalBodyCheckin> = {}): LocalBodyCheckin {
  return {
    id: 'chk-1',
    dayKey: '2026-12-21',
    recordedAt: Date.parse('2026-12-21T08:15:00Z'),
    bristolScale: 4,
    stoolEase: 'effortless',
    giTags: [],
    urineColor: 'pale',
    urineSmell: 'normal',
    gutComfort: 5,
    symptoms: [],
    note: null,
    createdAt: Date.parse('2026-12-21T08:15:00Z'),
    updatedAt: Date.parse('2026-12-21T08:15:00Z'),
    ...overrides,
  };
}

function sampleExperiment(overrides: Partial<LocalSelfExperiment> = {}): LocalSelfExperiment {
  return {
    id: 'exp-1',
    title: 'Dairy',
    mode: 'coin_flip',
    targetSignal: 'dairy',
    startDayKey: '2026-12-10',
    durationDays: 12,
    seed: 42,
    schedule: { '2026-12-10': 'test', '2026-12-11': 'control' },
    adherence: { '2026-12-10': 'followed' },
    status: 'active',
    createdAt: Date.parse('2026-12-10T07:00:00Z'),
    updatedAt: Date.parse('2026-12-10T07:00:00Z'),
    ...overrides,
  };
}

const EMPTY_BASELINE: SyncBaseline = { perEntity: {}, tombstones: [] };

describe('body check-ins, self-experiments, and label watch-list local store', () => {
  it('stores, filters by day and range, updates, and deletes with delete-journal tracking', async () => {
    const store = createPrimaryStore();
    await putLocalBodyCheckin(sampleCheckin({ id: 'c2', dayKey: '2026-12-22', recordedAt: 2000 }), { store });
    await putLocalBodyCheckin(sampleCheckin({ id: 'c1', dayKey: '2026-12-21', recordedAt: 1000 }), { store });
    await putLocalBodyCheckin(sampleCheckin({ id: 'c3', dayKey: '2026-12-21', recordedAt: 1500, stoolEase: 'straining' }), {
      store,
    });

    const all = await listLocalBodyCheckins({ store });
    assert.deepEqual(
      all.map((entry) => entry.id),
      ['c1', 'c3', 'c2'],
    );
    assert.equal((await listLocalBodyCheckinsForDay('2026-12-21', { store })).length, 2);
    assert.equal(
      (await listLocalBodyCheckinsInRange({ fromDate: '2026-12-21', toDate: '2026-12-21' }, { store })).length,
      2,
    );
    assert.equal((await getLocalBodyCheckin('c3', { store }))?.stoolEase, 'straining');

    await deleteLocalBodyCheckin('c3', { store });
    assert.equal(await getLocalBodyCheckin('c3', { store }), null);
    assert.ok((await listDeletedEntityKeys({ store })).includes('bodyCheckin:c3'));
  });

  it('round-trips body check-ins, self-experiments, and labelWatchList through JSON backup', async () => {
    const source = createPrimaryStore();
    await putLocalBodyCheckin(
      sampleCheckin({
        id: 'chk-rt',
        bristolScale: 2,
        stoolEase: 'straining',
        giTags: ['bloated'],
        urineColor: 'amber',
        urineSmell: 'strong',
        gutComfort: 2,
        symptoms: ['brain_fog', 'fatigue'],
        note: 'after travel day',
      }),
      { store: source },
    );
    await putLocalSelfExperiment(sampleExperiment({ id: 'exp-rt' }), { store: source });
    await putLocalLabelWatchList(['  Maltitol ', 'inulin', 'maltitol', ''], { store: source });

    const envelope = await exportBackup({ store: source });
    assert.equal(envelope.schemaVersion, SCHEMA_VERSION);
    const json = serializeBackup(envelope);

    const target = createPrimaryStore();
    await restoreBackup(json, { store: target });

    const restoredCheckin = await getLocalBodyCheckin('chk-rt', { store: target });
    assert.equal(restoredCheckin?.bristolScale, 2);
    assert.equal(restoredCheckin?.urineSmell, 'strong');
    assert.deepEqual(restoredCheckin?.giTags, ['bloated']);
    assert.deepEqual(restoredCheckin?.symptoms, ['brain_fog', 'fatigue']);

    const restoredExp = await getLocalSelfExperiment('exp-rt', { store: target });
    assert.equal(restoredExp?.title, 'Dairy');
    assert.equal(restoredExp?.mode, 'coin_flip');

    assert.deepEqual(await getLocalLabelWatchList({ store: target }), ['maltitol', 'inulin']);
  });

  it('rejects non-neutral diagnostic urine smell labels in backup parsing (control)', async () => {
    const store = createPrimaryStore();
    await putLocalBodyCheckin(sampleCheckin({ id: 'chk-bad' }), { store });
    const raw = serializeBackup(await exportBackup({ store })).replace('"urineSmell":"normal"', '"urineSmell":"sweet"');
    const target = createPrimaryStore();
    await assert.rejects(() => restoreBackup(raw, { store: target }));
  });

  it('imports pre-M7 v24 envelopes lacking bodyCheckins and selfExperiments cleanly', async () => {
    const store = createPrimaryStore();
    const envelope = await exportBackup({ store });
    const legacyJson = JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      exportedAt: envelope.exportedAt,
      data: {
        foods: [],
        foodLogs: [],
        weightEntries: [],
        profile: null,
        fasts: [],
        fastingSettings: null,
        savedMeals: [],
        pantryItems: [],
        activityMarks: [],
        awards: [],
        shareIdentity: null,
        sharePeers: [],
        researchIdentity: null,
        studyEnrolments: [],
      },
    });
    const migrated = await restoreBackup(legacyJson, { store });
    assert.deepEqual(migrated.data.bodyCheckins, []);
    assert.deepEqual(migrated.data.selfExperiments, []);
  });

  it('merges bodyCheckins and selfExperiments across two devices and propagates journalled deletes', async () => {
    const phone = createPrimaryStore();
    const tablet = createPrimaryStore();
    await putLocalBodyCheckin(sampleCheckin({ id: 'from-phone', dayKey: '2026-12-20' }), { store: phone });
    await putLocalBodyCheckin(sampleCheckin({ id: 'from-tablet', dayKey: '2026-12-21' }), { store: tablet });
    await putLocalSelfExperiment(sampleExperiment({ id: 'exp-phone' }), { store: phone });

    const phoneSnap = partitionSnapshot((await exportBackup({ store: phone })).data).shareable;
    const tabletSnap = partitionSnapshot((await exportBackup({ store: tablet })).data).shareable;

    const phoneSynced = { ...phoneSnap, privateStore: null };
    const tabletSynced = { ...tabletSnap, privateStore: null };
    const stampedPhone = stampSnapshot({
      snapshot: phoneSynced,
      baseline: EMPTY_BASELINE,
      deviceId: 'phone',
      integrity: withRecordedDeletes(HEALTHY_STORAGE, []),
    });
    const stampedTablet = stampSnapshot({
      snapshot: tabletSynced,
      baseline: EMPTY_BASELINE,
      deviceId: 'tablet',
      integrity: withRecordedDeletes(HEALTHY_STORAGE, []),
    });

    const merged = mergeSnapshots({
      local: { snapshot: phoneSynced, meta: stampedPhone.meta },
      remote: { snapshot: tabletSynced, meta: stampedTablet.meta },
      integrity: HEALTHY_STORAGE,
      baseline: EMPTY_BASELINE,
      deletedEntityKeys: new Set(),
    });

    assert.deepEqual(
      (merged.snapshot.bodyCheckins ?? []).map((entry) => entry.id).toSorted(),
      ['from-phone', 'from-tablet'],
    );
    assert.deepEqual(
      (merged.snapshot.selfExperiments ?? []).map((entry) => entry.id),
      ['exp-phone'],
    );

    // Apply merged snapshot to phone, then delete exp-phone and verify delete journal + tombstone.
    await importBackup(
      {
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        data: {
          ...merged.snapshot,
          shareIdentity: null,
          sharePeers: [],
          researchIdentity: null,
          studyEnrolments: [],
        },
      },
      { store: phone },
    );
    await deleteLocalSelfExperiment('exp-phone', { store: phone });
    const deletedKeys = new Set(await listDeletedEntityKeys({ store: phone }));
    assert.ok(deletedKeys.has('selfExperiment:exp-phone'));
    assert.equal((await listLocalSelfExperiments({ store: phone })).length, 0);
  });
});
