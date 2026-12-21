/**
 * The ONLY seam between sync and the local store.
 *
 * Everything sync does to the device's data happens through the functions
 * `app/lib/local-store` already exports, `exportBackup` to read, the
 * `putLocal*`/`deleteLocal*` pair to write. No second write path, no direct
 * TinyBase access, no reaching past `persist.ts` into IndexedDB. That is not
 * politeness: those functions are what take `persist.ts`'s save lock, dedupe
 * autosaves and keep the schema-version value honest, and a parallel writer
 * would quietly bypass all three (see `sync-lock.ts` for the ordering rule
 * this preserves).
 *
 * ONE removal here is not a `deleteLocal*` call, and could not be:
 * `applyMergedSnapshot` removes rows a PEER deleted, which must not enter this
 * device's delete journal. It uses the store's own
 * `removeEntitiesWithoutJournal`, which is still a local-store function and
 * still takes the same lock, and is the only call site of it in the app.
 *
 * THE JOURNAL IS READ BY THE MERGE NOW, not only by the stamping. Saved meals
 * carry no tombstone, so the journal keys this file hands up are the only
 * evidence `mergeSnapshots` has that a short local list is short on purpose;
 * without them the account's list stands. That is why
 * `deletedEntityKeys` below is read in the same act as the snapshot. It is read
 * a SECOND time, later, by `applyMergedSnapshot`, which is a different question
 * with a different answer on purpose: what has this device written down as
 * deleted by the moment the merge is about to reach the disk.
 *
 * Keeping the seam in one small file also makes the blast radius of a
 * local-store refactor exactly one import list.
 */
import type { Store } from 'tinybase';
import { PRIMARY_DB_NAME } from '#app/lib/local-store/store';
import {
  getPrimaryStore,
  readPersistedTableRowCounts,
  storeRowCounts,
  type PersistedTablesProbe,
} from '#app/lib/local-store/persist';
import { removeEntitiesWithoutJournal } from '#app/lib/local-store/primary-store';
import {
  BODY_CHECKINS_TABLE,
  DELETE_JOURNAL_TAG_BY_TABLE,
  entityKey,
  FASTS_TABLE,
  FOOD_LOGS_TABLE,
  PANTRY_ITEMS_TABLE,
  PERSONAL_FOODS_TABLE,
  SAVED_MEALS_TABLE,
  SELF_EXPERIMENTS_TABLE,
  SHARE_IDENTITY_ROW_ID,
  SHARE_IDENTITY_TABLE,
  SHARE_PEERS_TABLE,
  STUDY_ENROLMENTS_TABLE,
  WEIGHT_ENTRIES_TABLE,
} from '#app/lib/local-store/schema';
import {
  exportBackup,
  forgetDeletedEntityKeys,
  getLocalResearchIdentity,
  getLocalShareIdentity,
  importBackup,
  listDeletedEntityKeys,
  listLocalSharePeers,
  listLocalStudyEnrolments,
  markAwardSeen,
  migrateEnvelopeForward,
  SCHEMA_VERSION,
  type LocalAward,
  type LocalStoreSnapshot,
} from '#app/lib/local-store';
import type { LocalStoreIntegrity } from './snapshot-sync';
import {
  partitionSnapshot,
  readSealedPrivateStore,
  type OwnerPrivateRegion,
  type ShareableSnapshot,
  type SyncedSnapshot,
} from './snapshot-partition';

/**
 * Reads the device's full health snapshot.
 *
 * IDENTICAL TO A BACKUP EXPORT AGAIN, as of M192. Between M187/02 and M192 it
 * was one key wider, it attached `gatewayConnection`, the gateway member
 * token a backup deliberately never carried, and that key went with the
 * gateway.
 *
 * IT MUST NOT GROW A SECOND IndexedDB READ. This function is on the PUSH path,
 * and the version that attached the gateway connection also peeked at the AI
 * store to repair a torn write. A peek was safe; an `await` on that store's
 * load would make every push depend on a database this device may never open,
 * which is a sync that hangs with nothing on screen to say so.
 *
 * The store is injectable for the tests that build a snapshot the way
 * production reads one; production passes nothing and gets the singleton.
 */
export interface LocalSnapshotRead {
  snapshot: LocalStoreSnapshot;
  /** What this read can prove about the device's storage. See {@link LocalStoreIntegrity}. */
  integrity: LocalStoreIntegrity;
  /**
   * The deletes this device has RECORDED and not yet published, as entity keys
   * (`SnapshotIntegrity.deletedEntityKeys`).
   *
   * Read here, off the same store and in the same act as the snapshot, rather
   * than fetched separately by the stamping. A journal read a moment later
   * could describe a different device: a delete that landed in between would be
   * authorised against a snapshot that still holds the row, and a delete that
   * landed just before would not.
   *
   * NOT part of {@link LocalStoreIntegrity}, which is the disk-versus-memory
   * comparison and is also handed to `mergeSnapshots`. The journal answers a
   * different question, and BOTH now ask it: the stamping, to authorise a
   * tombstone, and the merge, to let this device's saved meals stand against
   * the account's.
   */
  deletedEntityKeys: ReadonlySet<string>;
}

export async function readLocalSnapshot({ store }: { store?: Store } = {}): Promise<LocalSnapshotRead> {
  const resolved = store ?? (await getPrimaryStore());
  const snapshot = (await exportBackup({ store: resolved })).data;
  return {
    snapshot,
    integrity: await readStoreIntegrity(resolved),
    deletedEntityKeys: new Set(await listDeletedEntityKeys({ store: resolved })),
  };
}

/**
 * Drops the journal rows for deletes a committed cycle has now weighed.
 *
 * A thin pass-through: WHICH keys those are is the orchestrator's decision
 * (`orchestrator.ts`), and it is the set the cycle read at its start. Keys the
 * journal does not hold are ignored.
 */
export async function forgetPublishedDeletes(keys: readonly string[]): Promise<void> {
  await forgetDeletedEntityKeys(keys);
}

/**
 * The disk's opinion of what is in memory.
 *
 * THE SECOND READ THIS FUNCTION MAKES IS THE SAME DATABASE, and that is why
 * the ban above allows it: `readPersistedTableRowCounts` opens
 * `openplate-primary`, reads its table object store and closes it again. It is
 * not a second database this device may never have opened, which is the thing
 * the ban is about. (`persist.ts` holds no reusable handle to share: the
 * TinyBase persister owns its own connection and does not expose it, and this
 * probe is deliberately written to open, read and close without ever creating
 * the database as a side effect.)
 *
 * A FAILED PROBE IS TREATED AS NO DATABASE. Nothing is trusted from a read
 * that threw, and "no database" is the answer that withholds every tombstone,
 * which is the direction that keeps the diary.
 */
async function readStoreIntegrity(store: Store): Promise<LocalStoreIntegrity> {
  const probe = await readPersistedTableRowCounts(PRIMARY_DB_NAME).catch(
    (): PersistedTablesProbe => ({ kind: 'absent' }),
  );
  // `absent` AND `blocked` BOTH ANSWER "cannot speak for it". They are
  // different facts, one is "nothing was ever saved" and the other is "another
  // tab is holding the database open", and `persist.ts` must tell them apart
  // before it primes.
  // Here they collapse honestly: neither one read a single row, so neither one
  // may be read as a diary somebody emptied.
  if (probe.kind !== 'present') return { hasPersistedDatabase: false, isTableLoaded: {} };

  const persisted = probe.counts;
  const inMemory = storeRowCounts(store);
  const isTableLoaded: Record<string, boolean> = {};
  for (const table of new Set([...Object.keys(persisted), ...Object.keys(inMemory)])) {
    // EQUALITY, AND MEMORY MAY RUN AHEAD. A table the disk holds MORE of than
    // memory does is a partial or failed load, and nothing about it can be
    // read as a delete. Memory ahead of disk is an unsaved write, which is
    // ordinary and says nothing against a delete beside it.
    isTableLoaded[table] = (persisted[table] ?? 0) <= (inMemory[table] ?? 0);
  }
  return { hasPersistedDatabase: true, isTableLoaded };
}

/**
 * Reads ONLY the owner-private region straight from the store.
 *
 * Exists so the apply path has a fallback that costs nothing when a pulled
 * compartment will not open (a slot rewrapped by another device mid-flight, a
 * blob from before the partition). Falling back to what is already on the
 * device means a compartment that cannot be read changes nothing, rather than
 * blanking a clinician's key pair to represent a failure.
 */
export async function readLocalOwnerPrivateRegion(): Promise<OwnerPrivateRegion> {
  return {
    shareIdentity: await getLocalShareIdentity(),
    sharePeers: await listLocalSharePeers(),
    researchIdentity: await getLocalResearchIdentity(),
    studyEnrolments: await listLocalStudyEnrolments(),
  };
}

/**
 * Validates and migrates a snapshot that arrived from another device.
 *
 * Reuses the BACKUP envelope's validator and forward-migration chain rather
 * than growing a second one: a blob and a backup file carry the identical
 * payload, so a snapshot that a restore would reject must not be silently
 * written into the store by sync. It also means a peer running an older
 * `SCHEMA_VERSION` is migrated forward by code that already exists and is
 * already tested.
 *
 * @throws when the payload is not a valid snapshot, or is from a NEWER schema
 * this build cannot safely down-convert. Both are refusals, not warnings ,
 * writing a half-understood entity into someone's diary is worse than not
 * syncing.
 */
export function parseRemoteSnapshot({
  snapshot,
  schemaVersion,
}: {
  snapshot: unknown;
  schemaVersion: number;
}): SyncedSnapshot {
  const migrated = migrateEnvelopeForward({
    schemaVersion,
    exportedAt: new Date(0).toISOString(),
    data: snapshot,
  }).data;
  // The backup chain knows nothing about the compartment, so the two regions
  // are read separately and only the SHAREABLE half survives from it. A
  // pre-partition blob's plaintext `shareIdentity`/`sharePeers` are dropped
  // here rather than adopted: material written into the shareable region is
  // material a grantee may already hold, and re-adopting it would launder a
  // disclosure into the new format (`snapshot-partition.ts`).
  return { ...partitionSnapshot(migrated).shareable, privateStore: readSealedPrivateStore({ snapshot }) };
}

/**
 * Writes a merged snapshot onto the device.
 *
 * DELETES FIRST, then upserts. `importBackup` alone is upsert-only, so an
 * entity another device deleted would survive here forever and be re-uploaded
 * on the next cycle, the "the entry I deleted on my phone keeps coming back"
 * bug. The delete set is computed by comparing what is here now against what
 * the merge decided, so nothing is removed that the merge did not explicitly
 * resolve as a tombstone.
 *
 * ── AND THE JOURNAL IS RE-READ HERE, in the same act as the write ─────────
 *
 * A delete can land while the cycle is in flight. Row R is live when the cycle
 * reads its snapshot, the person deletes R while the pull is on the wire, and
 * the journal gets R. The merge never heard of that delete, so R is in
 * `merged`, and the removal loop above only removes rows that `local` holds and
 * `merged` lacks, so it passes R by and `importBackup` upserts it straight back
 * onto the device. The cycle then commits a baseline that names R, the next
 * cycle reads R as live and mints no tombstone, and one delete is silently
 * undone with a stale journal row left behind it.
 *
 * The invariant that closes it is exactly one sentence: THIS APPLY NEVER
 * RE-CREATES A ROW THIS DEVICE HAS WRITTEN DOWN AS DELETED. The journal read
 * below is deliberately a second, later read rather than a value handed down
 * from the cycle's snapshot read: the whole point is the keys that arrived
 * after that read.
 *
 * The journal ROW SURVIVES this, on purpose, and that is what makes the repair
 * work: the next cycle sees the committed baseline name R, the snapshot lack
 * R, and the journal hold R, which is the positive evidence `stampSnapshot`
 * needs to mint the tombstone.
 *
 * AN EDIT IN THE SAME WINDOW IS STILL LOST, and that is deliberately out of
 * scope. The journal records deletes and nothing else, so there is no evidence
 * here that a row was edited mid-flight, and this write overwrites the store's
 * copy of it. No newer stamp survives the apply, so nothing re-applies the edit
 * on a later cycle either: the person's change is simply gone. Closing it needs
 * evidence this seam does not have, a per-row write clock or an edit journal,
 * and that is its own piece of work.
 */
export async function applyMergedSnapshot({
  merged,
  local,
}: {
  /** The full device shape, the shareable region the merge produced, recomposed with an OPENED compartment. */
  merged: LocalStoreSnapshot;
  /** Only the shareable region is needed here: every delete set below is computed from an id-bearing diary collection. */
  local: ShareableSnapshot;
}): Promise<void> {
  const survivingFoods = new Set(merged.foods.map((food) => food.id));
  const survivingLogs = new Set(merged.foodLogs.map((log) => log.id));
  const survivingWeights = new Set(merged.weightEntries.map((entry) => entry.id));
  // AND A `survivingFasts` SET SINCE M240/01 (ADR-0014), which this apply
  // deliberately had none of for as long as fasts were passed through. A fast
  // is merged now, so `merged.fasts` is an answer about the ACCOUNT rather
  // than a copy of this device's own list, and a fast missing from it was
  // buried by a tombstone a peer published. The row has to leave this device,
  // or the next cycle re-publishes it and the person's Remove never lands.
  const survivingFasts = new Set(merged.fasts.map((entry) => entry.id));
  // AND A `survivingPantry` SET SINCE M240/02 (ADR-0015), for the identical
  // reason one line up. The pantry is merged now, so a row missing from
  // `merged.pantryItems` was removed on another device and has to leave this
  // one, or the next cycle re-publishes it and the person's edit never lands.
  const survivingPantry = new Set(merged.pantryItems.map((entry) => entry.id));
  const survivingCheckins = new Set((merged.bodyCheckins ?? []).map((entry) => entry.id));
  const survivingExperiments = new Set((merged.selfExperiments ?? []).map((entry) => entry.id));
  //
  // No surviving-set for `fastingSettings`, and it IS merged too
  // (`snapshot-sync.ts`). It is a SINGLETON with no id
  // so there is no set to diff: the merge hands back one record or `null`, and
  // `importBackup` writes it whole through `putLocalFastingSettingsRecord`.
  // A `null` means no device has ever set a routine, and this path deliberately
  // does not delete on it: the local row, if there is one, is what the merge
  // was built from.
  //
  // AND NO SURVIVING SET FOR `activityMarks` OR `awards` (M235/03), which are
  // merged and still have nothing to remove. Neither table has a delete verb,
  // so no tombstone for either can ever be trusted, so the merge can never
  // hand back a list with a row REMOVED from it: the worst a pull can do is add
  // the peer's rows. Computing a delete set here would invent a removal nobody
  // performed, on the one pair of tables whose whole promise is that a record
  // of what somebody did is never taken back.

  // NOT THROUGH `deleteLocalFood` AND FRIENDS, on purpose. Those verbs write
  // the DELETE JOURNAL, and the journal means one thing: a delete THIS DEVICE
  // performed. Every row removed here was deleted somewhere else, and a device
  // that records a peer's delete as its own can mint a second, LATER tombstone
  // for it on a cycle that never reached its commit, burying an entity the
  // peer has since re-added. See `removeEntitiesWithoutJournal`.
  await removeEntitiesWithoutJournal({
    reason: 'applied-a-peer-tombstone',
    foodIds: local.foods.filter((food) => !survivingFoods.has(food.id)).map((food) => food.id),
    foodLogIds: local.foodLogs.filter((log) => !survivingLogs.has(log.id)).map((log) => log.id),
    weightEntryIds: local.weightEntries.filter((entry) => !survivingWeights.has(entry.id)).map((entry) => entry.id),
    fastIds: local.fasts.filter((entry) => !survivingFasts.has(entry.id)).map((entry) => entry.id),
    pantryItemIds: local.pantryItems.filter((entry) => !survivingPantry.has(entry.id)).map((entry) => entry.id),
    bodyCheckinIds: (local.bodyCheckins ?? [])
      .filter((entry) => !survivingCheckins.has(entry.id))
      .map((entry) => entry.id),
    selfExperimentIds: (local.selfExperiments ?? [])
      .filter((entry) => !survivingExperiments.has(entry.id))
      .map((entry) => entry.id),
  });

  const writable = withoutJournalledRows({
    merged,
    deletedEntityKeys: new Set(await listDeletedEntityKeys()),
  });
  await importBackup({ schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), data: writable });
  await adoptSeenAwardStamps(merged.awards);
}

/**
 * Stamps every award the merge says was SEEN and this device still thinks is
 * unseen (M235/03).
 *
 * The one field an upsert cannot carry here, and the reason is upstream:
 * `putLocalAward` is WRITE-ONCE by key, so `importBackup` above keeps this
 * device's row whenever it already holds the award, `seenAt` and all. That is
 * right for a restore, where the file may be months older than the store, and
 * it leaves one thing undone for a merge.
 *
 * Without this line the two devices never agree about `seenAt` and never stop
 * arguing: the one holding the stamp commits a baseline saying null, reads its
 * own store, sees a change, and pushes the stamp back; the other does the same
 * in reverse, and every cycle from then on writes a blob version over one
 * dismissed note.
 *
 * `markAwardSeen` makes the field MONOTONE, which is what ends it: it fills a
 * null and never overwrites a stamp, so an award goes unseen to seen exactly
 * once, per device, whichever side's number wins the merge. A key this device
 * does not hold is ignored, which is the ordinary case for an award that
 * arrived in the same pull and was just written unseen.
 */
async function adoptSeenAwardStamps(awards: readonly LocalAward[]): Promise<void> {
  for (const award of awards) {
    if (award.seenAt === null) continue;
    await markAwardSeen({ key: award.key, seenAt: award.seenAt });
  }
}

/**
 * The merged snapshot with every row this device has journalled as deleted
 * dropped from it.
 *
 * EVERY COLLECTION WITH A DELETE VERB, which is all six id-bearing ones plus
 * the three that ride inside the owner-private compartment. A saved meal
 * carries no tombstone, so a mid-flight clear of one is undone by the same
 * upsert, and `mergeSnapshots` hands the pass-through list back whole, which
 * makes the account's copy the thing that lands. A fast is merged since
 * M240/01 and is filtered here anyway, for the ordinary merged reason the
 * three above it are: the merge never heard about a delete that landed while
 * the cycle was in flight, so the row is still in `merged` and this upsert
 * would write it straight back.
 *
 * THE COMPARTMENT IS THE SAME SHAPE ONE LEVEL IN. A seal that HELD
 * (`private-store.ts`) re-emits the account's bytes, so the region this apply
 * recomposes still names the peer this device just un-pinned, and
 * `importBackup` would put the row straight back. The journal is what says the
 * removal was a person's; the orchestrator KEEPS that key for the next cycle
 * on a held compartment, which is the other half of this filter and not
 * optional: the filter alone, with the key forgotten, would wedge the device
 * between a row it will not write and a shrink it can no longer prove.
 *
 * The singletons are untouched: `profile` and `fastingSettings` have no id and
 * no delete verb, so no key can name them. `researchIdentity` has none either,
 * which is why the pseudonym root is not filtered here.
 */
function withoutJournalledRows({
  merged,
  deletedEntityKeys,
}: {
  merged: LocalStoreSnapshot;
  deletedEntityKeys: ReadonlySet<string>;
}): LocalStoreSnapshot {
  if (deletedEntityKeys.size === 0) return merged;
  const isJournalled = (table: keyof typeof DELETE_JOURNAL_TAG_BY_TABLE, id: string): boolean =>
    deletedEntityKeys.has(entityKey(DELETE_JOURNAL_TAG_BY_TABLE[table], id));
  return {
    ...merged,
    foods: merged.foods.filter((food) => !isJournalled(PERSONAL_FOODS_TABLE, food.id)),
    foodLogs: merged.foodLogs.filter((entry) => !isJournalled(FOOD_LOGS_TABLE, entry.id)),
    weightEntries: merged.weightEntries.filter((entry) => !isJournalled(WEIGHT_ENTRIES_TABLE, entry.id)),
    fasts: merged.fasts.filter((entry) => !isJournalled(FASTS_TABLE, entry.id)),
    pantryItems: merged.pantryItems.filter((entry) => !isJournalled(PANTRY_ITEMS_TABLE, entry.id)),
    bodyCheckins: (merged.bodyCheckins ?? []).filter((entry) => !isJournalled(BODY_CHECKINS_TABLE, entry.id)),
    selfExperiments: (merged.selfExperiments ?? []).filter((entry) => !isJournalled(SELF_EXPERIMENTS_TABLE, entry.id)),
    savedMeals: merged.savedMeals.filter((entry) => !isJournalled(SAVED_MEALS_TABLE, entry.id)),
    // A SINGLETON, so `null` is the whole removal: `importBackup` writes the
    // share identity only when the snapshot carries one.
    //
    // IDLE TODAY, and correct anyway: `deleteLocalShareIdentity` has no caller
    // anywhere in `app/`, so nothing writes the key this line reads. It stays
    // because the day a caller appears is the day the filter is needed, and a
    // filter added beside a new verb is a filter somebody has to remember.
    shareIdentity: isJournalled(SHARE_IDENTITY_TABLE, SHARE_IDENTITY_ROW_ID) ? null : merged.shareIdentity,
    sharePeers: merged.sharePeers.filter((peer) => !isJournalled(SHARE_PEERS_TABLE, peer.id)),
    studyEnrolments: merged.studyEnrolments.filter((entry) => !isJournalled(STUDY_ENROLMENTS_TABLE, entry.id)),
  };
}
