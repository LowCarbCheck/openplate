/**
 * The primary store's read/write surface, CRUD over the durable, authoritative
 * on-device tables (personal foods, food logs, weight entries, profile/goals,
 * fasts).
 * This is the "primary commit" the diary/add/weight/goals flows write to and the
 * source the aggregates (`aggregates.ts`) and backup (`backup.ts`) read from.
 *
 * Every entity is stored as ONE JSON cell per row (keyed by the entity's `id`),
 * so a row is read/written whole, the same pattern the mirror/outbox use. Reads
 * return entities in a stable order (createdAt then id) so a backup round-trip is
 * deterministic. The store is injectable (defaults to the IndexedDB-backed
 * singleton) so the pure logic and its unit tests run against a real in-memory
 * store with no browser.
 *
 * CRITICAL (M117/01): no function here ever evicts. This store is primary, not a
 * bounded cache, a write never deletes another row. The only deletes are the
 * explicit per-id `delete*` functions.
 *
 * `deleteLocalFood`, `deleteLocalFoodLog`, `deleteLocalWeightEntry`,
 * `deleteLocalFast` and `deleteLocalSavedMeal` GO THROUGH `deleteEntity`
 * (M225), which removes the row and writes the entity's key into the DELETE
 * JOURNAL in the same transaction. Sync may only mint a tombstone for a key
 * that journal names, so a delete that reached `delRow` directly is a delete
 * no other device will ever hear about. The five merged collections
 * (personal foods, food logs, weight entries, fasts since M240/01 and the
 * pantry since M240/02) journal so a peer can tombstone the row; the
 * PASS-THROUGH one (saved meals) journals for a sharper reason, no tombstone
 * describes its removals, so the journal is the only evidence `mergeSnapshots`
 * has that this device's list is short on purpose. `replaceLocalPantry` is the
 * one WHOLE-LIST reconcile among them, and it journals every row it drops. `deleteLocalShareIdentity`, `deleteLocalSharePeer` and
 * `deleteLocalStudyEnrolment` GO THROUGH IT TOO (M226). They called `delRow`
 * directly until an emptied store proved what that costs: the three rows are
 * the owner-private compartment, which is sealed and pushed WHOLE, so a
 * compartment missing a row is published as a compartment that no longer has
 * it, and an eviction is byte-for-byte the same act as an un-pin. The journal
 * is what tells those two apart, and `private-store.ts` refuses to seal a
 * shrunk compartment without it. Grep for `delRow` in this file before
 * adding a path. There is ONE other remover,
 * `removeEntitiesWithoutJournal`, and it is the opposite case, rows a PEER
 * deleted, which this device must not claim. Its own doc says why.
 *
 * The two merged SINGLETONS have no delete verb by design: nothing removes the
 * profile row or the fasting-settings row, `clearLocal*` and the `patch*`
 * helpers WRITE a record with cleared fields, so neither can ever be
 * tombstoned, which is exactly right.
 */
import { createIndexes } from 'tinybase';
import type { GetCell, Indexes, Store } from 'tinybase';
import { z } from 'zod';
import { reportMealFromLog } from '#app/lib/pulse';
import { randomUuid } from '#app/lib/uuid';
import { isYazioImportId } from '#app/lib/yazio-ids';
import { FAST_NOTE_MAX_LENGTH, selectCurrentFast } from '#app/models/fasting';
import { EMPTY_BODY_METRICS, normalizeBodyMetrics, readBodyMetrics } from '#app/models/body-metrics';
import { parseAllergens } from '#app/models/allergens';
import type { Allergen } from '#app/models/allergens';
import type { BodyMetrics } from '#app/models/body-metrics';
import {
  DELETED_AT_CELL,
  DELETED_ENTITIES_TABLE,
  FASTING_SETTINGS_ROW_ID,
  FASTING_SETTINGS_TABLE,
  FASTS_TABLE,
  FOOD_LOGS_TABLE,
  PERSONAL_FOODS_TABLE,
  PRIMARY_ENTITY_CELL,
  PROFILE_GOALS_TABLE,
  PROFILE_ROW_ID,
  RESEARCH_IDENTITY_ROW_ID,
  RESEARCH_IDENTITY_TABLE,
  SAVED_MEALS_TABLE,
  PANTRY_ITEMS_TABLE,
  BODY_CHECKINS_TABLE,
  SELF_EXPERIMENTS_TABLE,
  ACTIVITY_MARKS_TABLE,
  AWARDS_TABLE,
  SCHEMA_VERSION_VALUE,
  SHARE_IDENTITY_ROW_ID,
  SHARE_IDENTITY_TABLE,
  SHARE_PEERS_TABLE,
  STUDY_ENROLMENTS_TABLE,
  WEIGHT_ENTRIES_TABLE,
} from './store';
import { getPrimaryStore, requestPersistentStorage } from './persist';
import { markDeviceHasDataForTable } from './had-data';
import { DELETE_JOURNAL_TAG_BY_TABLE, entityKey, SCHEMA_VERSION } from './schema';
import type {
  FastMood,
  FastProtocolId,
  LocalActivityMark,
  LocalAward,
  LocalBodyCheckin,
  LocalFast,
  LocalFastingSettings,
  LocalFoodLog,
  LocalPersonalFood,
  LocalProfileGoals,
  LocalResearchIdentity,
  LocalSelfExperiment,
  LocalSavedMeal,
  LocalPantryItem,
  LocalShareIdentity,
  LocalSharePeer,
  LocalStudyEnrolment,
  LocalWeightEntry,
} from './schema';

/** Every entity kind this store persists as one JSON cell per row. */
type PrimaryEntity =
  | LocalPersonalFood
  | LocalFoodLog
  | LocalWeightEntry
  | LocalProfileGoals
  | LocalFast
  | LocalFastingSettings
  | LocalSavedMeal
  | LocalPantryItem
  | LocalBodyCheckin
  | LocalSelfExperiment
  | LocalActivityMark
  | LocalAward
  | LocalShareIdentity
  | LocalSharePeer
  | LocalResearchIdentity
  | LocalStudyEnrolment;

/** The entity cell as it comes back off the store, a TinyBase cell, not yet JSON text. */
const entityCellSchema = z.string();

/** Options accepted by every primary-store function, the store defaults to the singleton. */
interface StoreOption {
  store?: Store;
}

async function resolveStore(store: Store | undefined): Promise<Store> {
  return store ?? (await getPrimaryStore());
}

// ---------------------------------------------------------------------------
// Generic row (de)serialization
// ---------------------------------------------------------------------------

/**
 * Writes one entity as a JSON cell, and (on a real browser) requests persistent
 * storage, this is the "first tracker write" durability trigger. Stamps the
 * schema version the store was last written under, so a future migration can
 * detect the on-disk shape.
 *
 * Also stamps the durable "this device has had data before" marker on the
 * first food-log/profile write (M123 spec 01). It belongs HERE, at the one
 * chokepoint every entity write already passes through, so no future write
 * path can be added that forgets it, `markDeviceHasDataForTable` owns the
 * decision about which tables count, and is a no-op for the rest.
 */
function writeEntity(store: Store, table: string, id: string, entity: PrimaryEntity): void {
  requestPersistentStorage();
  store.setValue(SCHEMA_VERSION_VALUE, SCHEMA_VERSION);
  markDeviceHasDataForTable(store, table);
  store.setRow(table, id, { [PRIMARY_ENTITY_CELL]: JSON.stringify(entity) });
}

/**
 * Removes one row AND writes down that it was removed, atomically.
 *
 * THE ONE PLACE A DELETE BECOMES A FACT. Sync may only mint a tombstone for a
 * key this journal names (`snapshot-sync.ts`), so a delete that skipped this
 * function is a delete no peer will ever hear about, and a journal row written
 * outside the row's own transaction is a device that can end up claiming a
 * delete it did not perform. `store.transaction` is what makes the pair
 * indivisible: TinyBase commits both writes together, and the autosave
 * listener sees one change, so the disk never holds one half.
 *
 * The tag comes from {@link DELETE_JOURNAL_TAG_BY_TABLE}, NOT from the merged
 * map beside it. Fasts and saved meals are passed through whole rather than
 * merged, so they carry no tombstone, and for a long time that was read as
 * "nothing to record". It is the opposite: nothing on the wire describes their
 * removals, so the journal is the ONLY thing that can tell a list somebody
 * emptied from a list a browser evicted, and `mergeSnapshots` reads it for
 * exactly that. The three owner-private tables are in the map for the same
 * reason, one region over: the compartment is sealed whole, so the seal reads
 * the journal to tell an un-pin from an eviction. A table still absent from
 * the map has no journalled delete verb at all, and the row is simply removed.
 */
function deleteEntity(store: Store, table: string, id: string): void {
  const entityType: string | undefined = Object.entries(DELETE_JOURNAL_TAG_BY_TABLE).find(
    ([tableId]) => tableId === table,
  )?.[1];
  if (entityType === undefined) {
    store.delRow(table, id);
    return;
  }
  store.transaction(() => {
    store.delRow(table, id);
    store.setRow(DELETED_ENTITIES_TABLE, entityKey(entityType, id), { [DELETED_AT_CELL]: Date.now() });
  });
}

/**
 * What a caller must name to remove rows WITHOUT recording a delete.
 *
 * A one-member literal union, so the compiler asks the question at every call
 * site: this is not a delete somebody performed, it is this device catching up
 * with one a PEER performed. `reason` is never read at runtime, it is not a
 * guard, it is the sentence the type system forces a future caller to write
 * down before it can reach the only unjournalled removal path in the app.
 */
export interface EntityRemovalWithoutJournal {
  /** The one case there is. A second value belongs here only with the argument for it written beside it. */
  reason: 'applied-a-peer-tombstone';
  /** Personal-food ids the merge resolved as buried elsewhere. */
  foodIds: readonly string[];
  /** Food-log ids the merge resolved as buried elsewhere. */
  foodLogIds: readonly string[];
  /** Weight-entry ids the merge resolved as buried elsewhere. */
  weightEntryIds: readonly string[];
  /**
   * Fast ids the merge resolved as buried elsewhere (M240/01, ADR-0014).
   *
   * ONE source, and it is not this device: a peer's tombstone for a fast the
   * person removed over there. The merge adjudicates nothing about fasts, so
   * there is no other way a row leaves this list.
   */
  fastIds: readonly string[];
  /** Pantry-item ids the merge resolved as buried elsewhere (M240/02, ADR-0015). Same one source as `fastIds`. */
  pantryItemIds: readonly string[];
  /** Body check-in ids the merge resolved as buried elsewhere (M7 Spec 02). */
  bodyCheckinIds?: readonly string[];
  /** Self-experiment ids the merge resolved as buried elsewhere (M7 Spec 06). */
  selfExperimentIds?: readonly string[];
}

/**
 * Removes rows a PEER deleted, leaving the journal alone.
 *
 * THE ONE PATH OUT OF THE JOURNAL, and it exists because the journal means
 * exactly one thing: a delete THIS DEVICE performed. `applyMergedSnapshot`
 * removes rows a merge resolved as buried on another device, and routing those
 * through `deleteLocalFood` and friends made this device claim a peer act as
 * its own. That claim is not harmless the moment a cycle does not reach its
 * commit, which prunes the journal: a refused push, or a tab closed between
 * the apply and the commit, leaves the row behind, and the NEXT cycle mints a
 * fresh tombstone for it at a HIGHER lamport than the peer's. A peer that
 * re-added the entity in between can then lose the tie on device id, and the
 * entity is buried by a device that never deleted it.
 *
 * NOT EXPORTED FROM `#app/lib/local-store`. The barrel is the app-facing
 * surface, every user-facing verb reaches the store through it, and this
 * function is deliberately not on it, so arriving here takes a deep import,
 * the word `WithoutJournal` in the call, and a `reason` typed with the one
 * case there is. `tests/unit/delete-journal-single-writer.test.ts` pins the
 * call site count, so a second one fails the push rather than a review.
 */
export async function removeEntitiesWithoutJournal(
  removal: EntityRemovalWithoutJournal,
  { store }: StoreOption = {},
): Promise<void> {
  const resolved = await resolveStore(store);
  resolved.transaction(() => {
    for (const id of removal.foodIds) resolved.delRow(PERSONAL_FOODS_TABLE, id);
    for (const id of removal.foodLogIds) resolved.delRow(FOOD_LOGS_TABLE, id);
    for (const id of removal.weightEntryIds) resolved.delRow(WEIGHT_ENTRIES_TABLE, id);
    for (const id of removal.fastIds) resolved.delRow(FASTS_TABLE, id);
    for (const id of removal.pantryItemIds) resolved.delRow(PANTRY_ITEMS_TABLE, id);
    for (const id of removal.bodyCheckinIds ?? []) resolved.delRow(BODY_CHECKINS_TABLE, id);
    for (const id of removal.selfExperimentIds ?? []) resolved.delRow(SELF_EXPERIMENTS_TABLE, id);
  });
}

/**
 * Every delete this device has recorded and not yet published, as entity keys.
 *
 * Read once per sync cycle by the bridge, beside the snapshot itself, so the
 * stamping weighs the journal AS OF the read that produced the snapshot.
 */
export async function listDeletedEntityKeys({ store }: StoreOption = {}): Promise<string[]> {
  return (await resolveStore(store)).getRowIds(DELETED_ENTITIES_TABLE);
}

/**
 * Drops journal rows whose delete is now agreed.
 *
 * Called once a cycle has committed a baseline that carries the tombstone: the
 * row has done its job, and keeping it would grow a list that only ever grows.
 * Nothing is lost by dropping it, because a tombstone already in the baseline
 * is carried forward unconditionally by every later cycle.
 *
 * Keys the journal does not hold are ignored, so the caller may hand over
 * every tombstone in the payload without first working out which are its own.
 */
export async function forgetDeletedEntityKeys(keys: readonly string[], { store }: StoreOption = {}): Promise<void> {
  if (keys.length === 0) return;
  const resolved = await resolveStore(store);
  resolved.transaction(() => {
    for (const key of keys) resolved.delRow(DELETED_ENTITIES_TABLE, key);
  });
}

/** Parses one row's entity cell, or null when absent/corrupt (never throws). */
function readEntity<T>(store: Store, table: string, id: string): T | null {
  if (!store.hasRow(table, id)) return null;
  const raw = entityCellSchema.safeParse(store.getCell(table, id, PRIMARY_ENTITY_CELL));
  if (!raw.success) return null;
  try {
    // SAFETY: this cell is written only by `writeEntity` above, which stores
    // `JSON.stringify` of the very `PrimaryEntity` kind each caller reads back
    // for its own table. A malformed/foreign value throws and is caught.
    return JSON.parse(raw.data) as T;
  } catch {
    return null;
  }
}

/** Every entity in a table, corrupt rows skipped. Unordered, callers sort. */
function readEntities<T>(store: Store, table: string): T[] {
  return store
    .getRowIds(table)
    .map((id) => readEntity<T>(store, table, id))
    .filter((entity): entity is T => entity !== null);
}

/** Stable order for a backup-safe, deterministic read: oldest first, id as tiebreak. */
function byCreatedThenId<T extends { createdAt: number; id: string }>(a: T, b: T): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

// ---------------------------------------------------------------------------
// The store-level schema version
// ---------------------------------------------------------------------------

/** The stamped schema version as it comes back off the store, a TinyBase value, not yet a number. */
const schemaVersionSchema = z.number().int();

/**
 * The schema version this store was last WRITTEN under, or null when nothing
 * has ever been written here.
 *
 * {@link writeEntity} stamps it on every entity write, so a device that ran an
 * older build carries that build's number until this one writes something. It
 * is the only marker a one-time forward migration over the ROWS can ask, which
 * is what `app/lib/gamification/backfill.ts` asks it for (M235/05).
 *
 * Null is not zero: a store nobody has ever written to has no shape to migrate
 * and no history to derive anything from.
 *
 * @param options.store - the store to read, the primary store by default.
 * @returns the stamped version, or null when the value has never been written.
 */
export async function readLocalSchemaVersion({ store }: StoreOption = {}): Promise<number | null> {
  const parsed = schemaVersionSchema.safeParse((await resolveStore(store)).getValue(SCHEMA_VERSION_VALUE));
  return parsed.success ? parsed.data : null;
}

/**
 * Stamps this store as being at the current schema version, writing no row.
 *
 * The one caller is a forward migration that finished with nothing to write
 * (M235/05): a device whose diary yields no marks at all would otherwise ask
 * the same question on every boot for ever, because the stamp only moves when
 * a row moves. It claims exactly what it says, the SHAPE is current, and the
 * shape is current the moment the migration has run.
 *
 * @param options.store - the store to write, the primary store by default.
 */
export async function stampLocalSchemaVersion({ store }: StoreOption = {}): Promise<void> {
  (await resolveStore(store)).setValue(SCHEMA_VERSION_VALUE, SCHEMA_VERSION);
}

// ---------------------------------------------------------------------------
// Personal foods
// ---------------------------------------------------------------------------

/** Upserts a personal food (keyed by `id`). */
export async function putLocalFood(food: LocalPersonalFood, { store }: StoreOption = {}): Promise<LocalPersonalFood> {
  writeEntity(await resolveStore(store), PERSONAL_FOODS_TABLE, food.id, food);
  return food;
}

/** Every personal food, oldest first. */
export async function listLocalFoods({ store }: StoreOption = {}): Promise<LocalPersonalFood[]> {
  return readEntities<LocalPersonalFood>(await resolveStore(store), PERSONAL_FOODS_TABLE).toSorted(byCreatedThenId);
}

/** One personal food by id, or null. */
export async function getLocalFood(id: string, { store }: StoreOption = {}): Promise<LocalPersonalFood | null> {
  return readEntity<LocalPersonalFood>(await resolveStore(store), PERSONAL_FOODS_TABLE, id);
}

/** Removes one personal food by id. */
export async function deleteLocalFood(id: string, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), PERSONAL_FOODS_TABLE, id);
}

// ---------------------------------------------------------------------------
// Food logs
// ---------------------------------------------------------------------------

/**
 * Where a food log came from.
 *
 * `restore` is the bulk path: a backup import, and the merge a sync pull ends
 * in, both of which write hundreds of rows the person is not logging right
 * now. It exists ONLY so that the community pulse below can tell a meal from a
 * copy of a meal. Without it, restoring a backup would report a year of
 * dinners as having been eaten this afternoon.
 */
export type FoodLogOrigin = 'user' | 'restore';

/**
 * Upserts a food log (keyed by its `id`/`clientId`, so a replay is
 * exactly-once).
 *
 * THIS IS THE APP'S ONE "a meal was logged" MOMENT, and therefore the single
 * place the community pulse is told about one (M222 spec 03). Five routes
 * write a log and there is no other function they all pass through;
 * `trackFoodLogged` in `matomo-events.ts` is the only near miss, and that file
 * is barred from carrying a numeric value at all, which a calorie figure is.
 *
 * `reportMealFromLog` does the deciding: it sends nothing unless the person
 * turned the pulse on, it rounds, and it folds rows that share a `logBatchId`
 * into one meal. Nothing here can throw.
 */
export async function putLocalFoodLog(
  log: LocalFoodLog,
  { store, origin = 'user' }: StoreOption & { origin?: FoodLogOrigin } = {},
): Promise<LocalFoodLog> {
  writeEntity(await resolveStore(store), FOOD_LOGS_TABLE, log.id, log);
  if (origin === 'user') reportMealFromLog(log);
  return log;
}

/** Every food log, oldest first. */
export async function listLocalFoodLogs({ store }: StoreOption = {}): Promise<LocalFoodLog[]> {
  return readEntities<LocalFoodLog>(await resolveStore(store), FOOD_LOGS_TABLE).toSorted(byCreatedThenId);
}

/**
 * The id of every food log, unordered, with no row parsed. For a reader that
 * decides by id alone, such as "Remove YAZIO entries" (M254/05) counting the
 * rows an import wrote, and re-counting after every write.
 */
export async function listLocalFoodLogIds({ store }: StoreOption = {}): Promise<string[]> {
  return (await resolveStore(store)).getRowIds(FOOD_LOGS_TABLE);
}

/**
 * The index that files every food log under its `dayKey`, so a read can ask for
 * a run of days without parsing the rest of the diary.
 *
 * NO SCHEMA CHANGE. The row still holds one JSON cell; the index is derived in
 * memory from that cell, which is why adding it needed no `SCHEMA_VERSION`
 * bump and no migration. TinyBase builds it once per store (one parse per row)
 * and then keeps it current from its own change listeners, so every later
 * bounded read parses only the rows it returns.
 */
const FOOD_LOGS_BY_DAY_INDEX = 'foodLogsByDay';

/** One day index per store, built on first use. A store that is dropped takes its index with it. */
const foodLogDayIndexes = new WeakMap<Store, Indexes>();

/** The `dayKey` a food log row carries, read out of its JSON cell. */
const dayKeyCellSchema = z.object({ dayKey: z.string() });

/**
 * The slice a food log row belongs to: its `dayKey`, or no slice at all when
 * the cell is corrupt. A corrupt row is skipped here exactly as `readEntity`
 * skips it, so the bounded read and the whole read agree about what exists.
 */
function foodLogDaySlice(getCell: GetCell): string[] {
  const raw = entityCellSchema.safeParse(getCell(PRIMARY_ENTITY_CELL));
  if (!raw.success) return [];
  try {
    const parsed = dayKeyCellSchema.safeParse(JSON.parse(raw.data));
    return parsed.success ? [parsed.data.dayKey] : [];
  } catch {
    return [];
  }
}

/** Orders `YYYY-MM-DD` slice ids oldest first; the format sorts as text. */
function byDayKey(left: string, right: string): number {
  return left.localeCompare(right);
}

/** The store's food-log day index, created the first time a bounded read asks for it. */
function foodLogDayIndex(store: Store): Indexes {
  const existing = foodLogDayIndexes.get(store);
  if (existing !== undefined) return existing;
  const indexes = createIndexes(store).setIndexDefinition(
    FOOD_LOGS_BY_DAY_INDEX,
    FOOD_LOGS_TABLE,
    foodLogDaySlice,
    undefined,
    byDayKey,
  );
  foodLogDayIndexes.set(store, indexes);
  return indexes;
}

/** An inclusive run of local calendar days, `YYYY-MM-DD` at both ends. */
export interface DayKeyRange {
  fromDate: string;
  toDate: string;
}

/**
 * The food logs whose `dayKey` falls inside `range`, both ends included,
 * oldest first in the same order `listLocalFoodLogs` returns.
 *
 * Only the rows inside the range are parsed. A screen that shows 90 days of a
 * five-year diary reads 90 days, not five years.
 *
 * @param range - the inclusive `fromDate`..`toDate` window.
 * @returns the logs on those days, oldest first.
 */
export async function listLocalFoodLogsInRange(
  { fromDate, toDate }: DayKeyRange,
  { store }: StoreOption = {},
): Promise<LocalFoodLog[]> {
  const resolved = await resolveStore(store);
  const index = foodLogDayIndex(resolved);
  return index
    .getSliceIds(FOOD_LOGS_BY_DAY_INDEX)
    .filter((dayKey) => dayKey >= fromDate && dayKey <= toDate)
    .flatMap((dayKey) => index.getSliceRowIds(FOOD_LOGS_BY_DAY_INDEX, dayKey))
    .map((id) => readEntity<LocalFoodLog>(resolved, FOOD_LOGS_TABLE, id))
    .filter((log): log is LocalFoodLog => log !== null)
    .toSorted(byCreatedThenId);
}

/**
 * The oldest `dayKey` any food log carries, or null when there are none. Read
 * off the day index, so no log is parsed to answer it.
 */
export async function getEarliestLocalFoodLogDayKey({ store }: StoreOption = {}): Promise<string | null> {
  return foodLogDayIndex(await resolveStore(store)).getSliceIds(FOOD_LOGS_BY_DAY_INDEX)[0] ?? null;
}

/** One food log by id, or null (the diary entry-detail route's single-row read). */
export async function getLocalFoodLog(id: string, { store }: StoreOption = {}): Promise<LocalFoodLog | null> {
  return readEntity<LocalFoodLog>(await resolveStore(store), FOOD_LOGS_TABLE, id);
}

/** The food logs on a given device-local day (`YYYY-MM-DD`), oldest first. */
export async function listLocalFoodLogsForDay(dayKey: string, { store }: StoreOption = {}): Promise<LocalFoodLog[]> {
  return (await listLocalFoodLogs({ store })).filter((log) => log.dayKey === dayKey);
}

/** Removes one food log by id. */
export async function deleteLocalFoodLog(id: string, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), FOOD_LOGS_TABLE, id);
}

// ---------------------------------------------------------------------------
// Weight entries
// ---------------------------------------------------------------------------

/** Upserts a weight entry (keyed by `id`). */
export async function putLocalWeightEntry(
  entry: LocalWeightEntry,
  { store }: StoreOption = {},
): Promise<LocalWeightEntry> {
  writeEntity(await resolveStore(store), WEIGHT_ENTRIES_TABLE, entry.id, entry);
  return entry;
}

/** Every weight entry, oldest first. */
export async function listLocalWeightEntries({ store }: StoreOption = {}): Promise<LocalWeightEntry[]> {
  return readEntities<LocalWeightEntry>(await resolveStore(store), WEIGHT_ENTRIES_TABLE).toSorted(byCreatedThenId);
}

/** The id of every weight entry, unordered, with no row parsed. The weigh-in twin of `listLocalFoodLogIds`. */
export async function listLocalWeightEntryIds({ store }: StoreOption = {}): Promise<string[]> {
  return (await resolveStore(store)).getRowIds(WEIGHT_ENTRIES_TABLE);
}

/** Removes one weight entry by id. */
export async function deleteLocalWeightEntry(id: string, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), WEIGHT_ENTRIES_TABLE, id);
}

/**
 * Records a weigh-in for `dayKey`, replacing any existing entry for that same
 * day, one weigh-in per calendar day, the local counterpart of the server's
 * `(userId, measuredAt)` unique-index upsert. Reuses the existing row's id
 * (and original `createdAt`) when one exists for the day, so the row is
 * updated in place rather than duplicated; otherwise mints a fresh id. Shared
 * by every route that logs a weigh-in (`settings.goals.tsx`, `onboarding.tsx`).
 *
 * EXCEPT OVER AN IMPORTED WEIGH-IN (M254/05). A day holding a YAZIO import's
 * row (`isYazioImportId`) gets the person's weigh-in as a NEW row: the
 * imported one is deleted through `deleteLocalWeightEntry`, so the delete
 * journal names it, and the new row takes a fresh id and `createdAt`. Reusing
 * the imported id would make the person's own measurement look imported, and
 * "Remove YAZIO entries" or a re-import of the same file would then take it.
 */
export async function upsertLocalWeightEntryForDay(
  { dayKey, weightKg }: { dayKey: string; weightKg: number },
  { store }: StoreOption = {},
): Promise<LocalWeightEntry> {
  const resolved = await resolveStore(store);
  const onDay = (await listLocalWeightEntries({ store: resolved })).find((entry) => entry.dayKey === dayKey);
  const isImported = onDay !== undefined && isYazioImportId(onDay.id);
  if (onDay !== undefined && isImported) await deleteLocalWeightEntry(onDay.id, { store: resolved });
  const existing = isImported ? undefined : onDay;
  const now = Date.now();
  const entry: LocalWeightEntry = {
    id: existing?.id ?? randomUuid(),
    dayKey,
    weightKg,
    loggedAt: now,
    createdAt: existing?.createdAt ?? now,
  };
  writeEntity(resolved, WEIGHT_ENTRIES_TABLE, entry.id, entry);
  return entry;
}

// ---------------------------------------------------------------------------
// Profile / goals (singleton)
// ---------------------------------------------------------------------------

/** The singleton profile/goals row, or null when never written. */
export async function getLocalProfileGoals({ store }: StoreOption = {}): Promise<LocalProfileGoals | null> {
  return readEntity<LocalProfileGoals>(await resolveStore(store), PROFILE_GOALS_TABLE, PROFILE_ROW_ID);
}

/** Writes the singleton profile/goals row. */
export async function putLocalProfileGoals(
  profile: LocalProfileGoals,
  { store }: StoreOption = {},
): Promise<LocalProfileGoals> {
  writeEntity(await resolveStore(store), PROFILE_GOALS_TABLE, PROFILE_ROW_ID, profile);
  return profile;
}

/** The "nothing set yet" profile/goals row, every field unset. */
const EMPTY_PROFILE_GOALS: LocalProfileGoals = {
  timezone: null,
  goalNetCarbsCeilingG: null,
  goalProteinFloorG: null,
  goalKcalTarget: null,
  targetWeightKg: null,
  trackingFocus: null,
  onboardingCompletedAt: null,
  updatedAt: 0,
  heightCm: null,
  birthYear: null,
  biologicalSex: null,
  reproductiveStatus: null,
  pregnancyDueDate: null,
  lactationStartDate: null,
  // Added v20 (M210). `null` is the honest default and not a hidden pick: the
  // readers go through `effectiveEatingStyle`, which derives a style from the
  // goal numbers while this is null, so a device that has never onboarded is
  // graded by what it actually knows.
  eatingStyle: null,
  // Added within v24 (the main goal). `null` is "never picked", which
  // `effectiveMainGoal` reads as the lens's own lead, so a device that has
  // never seen the setting shows the card it always showed.
  mainGoal: null,
  // Added within v23 (M235/06). `null` is "never asked, never answered", which
  // the surfaces read as "show them", so a device that has never seen the
  // switch behaves exactly as it did before the switch existed.
  gamificationHidden: null,
};

/**
 * Merges `patch` onto the existing profile/goals row (or the empty defaults
 * when never written) and writes the result, stamping a fresh `updatedAt`.
 * `undefined` in `patch` leaves a field alone; `null` clears it (same
 * undefined-vs-null convention as the server's `updateUserProfile`). Shared by
 * every route that partially updates the profile (`onboarding.tsx`,
 * `settings.goals.tsx`) so none of them has to hand-spread every field.
 */
export async function patchLocalProfileGoals(
  patch: Partial<Omit<LocalProfileGoals, 'updatedAt'>>,
  { store }: StoreOption = {},
): Promise<LocalProfileGoals> {
  const resolved = await resolveStore(store);
  const existing = (await getLocalProfileGoals({ store: resolved })) ?? EMPTY_PROFILE_GOALS;
  const merged: LocalProfileGoals = { ...existing, ...patch, updatedAt: Date.now() };
  writeEntity(resolved, PROFILE_GOALS_TABLE, PROFILE_ROW_ID, merged);
  return merged;
}

// ---------------------------------------------------------------------------
// Body metrics (M135), four optional profile fields, read/written together
// ---------------------------------------------------------------------------

/**
 * The optional body metrics off the singleton profile, with every unset field
 * as `null` (an older row lacks the keys entirely, see `readBodyMetrics`).
 * Returns the fully-unset shape when no profile has ever been written, so no
 * caller has to special-case a brand-new device.
 */
export async function getLocalBodyMetrics({ store }: StoreOption = {}): Promise<BodyMetrics> {
  return readBodyMetrics(await getLocalProfileGoals({ store }));
}

/**
 * Writes every body metric at once, normalising the sex, status and date
 * invariants first (`normalizeBodyMetrics` is the single enforcement point, so
 * no route can store a pregnancy status, a due date or a lactation start date
 * the person can no longer see or withdraw).
 *
 * Whole-record, not a patch, on purpose: the settings form and the onboarding
 * step both submit every field, and a `null` here CLEARS, which is how the
 * person takes an answer back. Nothing on this path is ever sent anywhere; it
 * lands in IndexedDB and travels only through the JSON backup and the E2EE sync
 * payload, exactly like the rest of the profile.
 */
export async function putLocalBodyMetrics(metrics: BodyMetrics, { store }: StoreOption = {}): Promise<BodyMetrics> {
  const normalized = normalizeBodyMetrics(metrics);
  await patchLocalProfileGoals(normalized, { store });
  return normalized;
}

/** Clears every body metric back to unset, the "remove these details" affordance. */
export async function clearLocalBodyMetrics({ store }: StoreOption = {}): Promise<BodyMetrics> {
  return putLocalBodyMetrics({ ...EMPTY_BODY_METRICS }, { store });
}

// ---------------------------------------------------------------------------
// Allergens (M219/02), one optional list off the singleton profile
// ---------------------------------------------------------------------------

/**
 * The allergens this person listed, with an absent key (a profile written
 * before the question existed, or a device that skipped it) read as the empty
 * list. Narrowed through `parseAllergens` on the way out as well as on the
 * way in, so a row a newer build wrote with an entry this build does not know
 * reads back as the entries it does know rather than as a crash later.
 */
export async function getLocalAllergens({ store }: StoreOption = {}): Promise<Allergen[]> {
  const profile = await getLocalProfileGoals({ store });
  return parseAllergens(profile?.allergens ?? []);
}

/**
 * Writes the whole allergen list at once. Whole-list, not a toggle, because
 * both forms that ask submit every chip in one save, and an empty list is how
 * a person takes every answer back. Nothing on this path is ever sent
 * anywhere; it lands in IndexedDB and travels only through the JSON backup and
 * the E2EE sync payload, exactly like the rest of the profile.
 */
export async function putLocalAllergens(
  allergens: readonly string[],
  { store }: StoreOption = {},
): Promise<Allergen[]> {
  const parsed = parseAllergens(allergens);
  await patchLocalProfileGoals({ allergens: parsed }, { store });
  return parsed;
}

// ---------------------------------------------------------------------------
// Fasts (M132)
// ---------------------------------------------------------------------------

/**
 * Thrown by `createLocalFast` when a non-ended fast already exists. A typed
 * error (not a string match) so the route can branch on `instanceof` and show
 * a neutral message instead of a stack trace.
 */
export class FastConflictError extends Error {
  constructor() {
    super('A fast is already scheduled or running.');
    this.name = 'FastConflictError';
  }
}

/**
 * Thrown when a reflection note is longer than `FAST_NOTE_MAX_LENGTH`. A typed
 * error for the same reason `FastConflictError` is one: the route branches on
 * `instanceof` and says "that is too long" in the person's language, instead
 * of matching a string or showing a stack trace.
 *
 * REJECT, never truncate. Cutting somebody's own sentence in half and storing
 * the stump loses words they wrote and cannot see were lost, the same class
 * of silent damage as auto-ending a running fast.
 */
export class FastNoteTooLongError extends Error {
  constructor(length: number) {
    super(`A fast note may be at most ${FAST_NOTE_MAX_LENGTH} characters; this one is ${length}.`);
    this.name = 'FastNoteTooLongError';
  }
}

/**
 * How a fast felt and what the person wrote about it, the pair every
 * reflection write takes, so `endLocalFast` and `setLocalFastReflection` can
 * never disagree about the rules.
 *
 * Both members are optional AND nullable, and the three states differ:
 * absent leaves the stored value alone on an edit, `null` clears it, and a
 * value sets it.
 */
export interface FastReflection {
  mood?: FastMood | null;
  note?: string | null;
}

/**
 * THE one enforcement point for the note ceiling.
 *
 * @throws {FastNoteTooLongError} when the note is longer than
 * `FAST_NOTE_MAX_LENGTH`. An absent or `null` note passes, because neither is
 * a note.
 */
function assertNoteWithinLimit(note: string | null | undefined): void {
  if (note === undefined || note === null) return;
  if (note.length > FAST_NOTE_MAX_LENGTH) throw new FastNoteTooLongError(note.length);
}

/**
 * Applies a reflection to a fast row. `undefined` leaves a field as it stands,
 * so `setLocalFastReflection(id, { note })` edits the note without erasing a
 * mood the person recorded when the fast ended.
 */
function withReflection(fast: LocalFast, { mood, note }: FastReflection): LocalFast {
  // Each key is ASSIGNED only when it was given, rather than written as
  // `mood: mood ?? fast.mood`. Assigning `undefined` would leave the key
  // PRESENT-and-undefined on the returned row, which is a different object
  // from the one that never had it, `JSON.stringify` drops it on the way to
  // the store, so the row a caller holds and the row it reads back would stop
  // being equal.
  const reflected: LocalFast = { ...fast };
  if (mood !== undefined) reflected.mood = mood;
  if (note !== undefined) reflected.note = note;
  return reflected;
}

/** Every stored fast, oldest first (createdAt then id). */
export async function listLocalFasts({ store }: StoreOption = {}): Promise<LocalFast[]> {
  return readEntities<LocalFast>(await resolveStore(store), FASTS_TABLE).toSorted(byCreatedThenId);
}

/** One fast by id, or null. */
export async function getLocalFast(id: string, { store }: StoreOption = {}): Promise<LocalFast | null> {
  return readEntity<LocalFast>(await resolveStore(store), FASTS_TABLE, id);
}

/**
 * The single non-ended fast, or null. When the invariant has been broken by a
 * backup restore (see `putLocalFast`), returns the one with the LATEST
 * effective start, and it does so by CALLING `selectCurrentFast` rather than
 * re-implementing its tiebreak, so the store and the model can never disagree
 * about which fast is "the" one. `app/models/fasting.ts` is pure (it imports
 * only types from `schema.ts`), so this import adds no runtime cycle.
 */
export async function findOpenLocalFast({ store }: StoreOption = {}): Promise<LocalFast | null> {
  return selectCurrentFast(await listLocalFasts({ store }));
}

/**
 * Creates a fast, GUARDED: throws `FastConflictError` when a non-ended fast
 * already exists. This is the single enforcement point for the one-fast-at-a-
 * time invariant.
 *
 * REJECT, never auto-end the prior fast: silently stamping an `endedAt` on
 * someone's running fast to make room for a new one writes a duration they
 * never declared into their own history, which is a lie the person can't see
 * being told. The UI never offers the picker while a fast is open, so this
 * throw is a belt-and-braces backstop against a double submit or a second tab,
 * not a user-facing error path.
 */
export async function createLocalFast(
  input: {
    protocolId: FastProtocolId;
    targetDurationMs: number;
    plannedStartAt: number | null;
    startedAt: number | null;
  },
  { store }: StoreOption = {},
): Promise<LocalFast> {
  const resolved = await resolveStore(store);
  const open = await findOpenLocalFast({ store: resolved });
  if (open !== null) throw new FastConflictError();
  const fast: LocalFast = {
    id: randomUuid(),
    protocolId: input.protocolId,
    targetDurationMs: input.targetDurationMs,
    plannedStartAt: input.plannedStartAt,
    startedAt: input.startedAt,
    endedAt: null,
    createdAt: Date.now(),
  };
  writeEntity(resolved, FASTS_TABLE, fast.id, fast);
  return fast;
}

/**
 * UNGUARDED upsert. Exists for exactly two callers:
 *  - `backup.ts`'s `importSnapshot`, which must restore whatever the file
 *    holds rather than reject it, and
 *  - the adjust/end paths below, which write a row that already exists.
 * Never call this to create a NEW fast from the UI, that is `createLocalFast`.
 */
export async function putLocalFast(fast: LocalFast, { store }: StoreOption = {}): Promise<LocalFast> {
  writeEntity(await resolveStore(store), FASTS_TABLE, fast.id, fast);
  return fast;
}

/** Reads one fast and refuses when it is missing, the shared guard of every mutation below. */
async function requireLocalFast(id: string, store: Store): Promise<LocalFast> {
  const fast = await getLocalFast(id, { store });
  if (fast === null) throw new Error(`No fast with id ${id}.`);
  return fast;
}

/**
 * Stamps `endedAt`. Throws if the fast does not exist or is already ended ,
 * a double-end is a bug, not a no-op, and silently swallowing it would make a
 * duplicated submit look successful while discarding the second end instant.
 */
export async function endLocalFast(
  id: string,
  { endedAt, mood, note }: { endedAt: number } & FastReflection,
  { store }: StoreOption = {},
): Promise<LocalFast> {
  // BEFORE the read and before any write: a rejected end must leave the fast
  // running, not end it and then complain about the note.
  assertNoteWithinLimit(note);
  const resolved = await resolveStore(store);
  const fast = await requireLocalFast(id, resolved);
  if (fast.endedAt !== null) throw new Error(`Fast ${id} has already ended.`);
  const ended: LocalFast = { ...withReflection(fast, { mood, note }), endedAt };
  writeEntity(resolved, FASTS_TABLE, ended.id, ended);
  return ended;
}

/**
 * Records or edits the reflection on a fast that has ALREADY ended, the
 * "I meant to say" path, reached from the history list long after the summary
 * card is gone.
 *
 * Deliberately NOT restricted to ended fasts: a person may want to note how a
 * running fast is going, and refusing would be a rule the screen cannot
 * explain. What it does refuse is a note over the ceiling, through the same
 * `assertNoteWithinLimit` the end path uses.
 *
 * @throws {FastNoteTooLongError} when the note is too long.
 * @throws when no fast has that id.
 */
export async function setLocalFastReflection(
  id: string,
  { mood, note }: FastReflection,
  { store }: StoreOption = {},
): Promise<LocalFast> {
  assertNoteWithinLimit(note);
  const resolved = await resolveStore(store);
  const fast = await requireLocalFast(id, resolved);
  const reflected = withReflection(fast, { mood, note });
  writeEntity(resolved, FASTS_TABLE, reflected.id, reflected);
  return reflected;
}

/**
 * Sets `startedAt` on an open fast (the Adjust affordance). Also clears
 * `plannedStartAt` to null: once the person has declared a real start, the
 * plan is spent, and leaving both set means two sources for one fact.
 */
export async function setLocalFastStart(
  id: string,
  { startedAt }: { startedAt: number },
  { store }: StoreOption = {},
): Promise<LocalFast> {
  const resolved = await resolveStore(store);
  const fast = await requireLocalFast(id, resolved);
  if (fast.endedAt !== null) throw new Error(`Fast ${id} has already ended.`);
  const started: LocalFast = { ...fast, startedAt, plannedStartAt: null };
  writeEntity(resolved, FASTS_TABLE, started.id, started);
  return started;
}

/**
 * Moves a SCHEDULED fast's planned start. Throws when the fast has already
 * started (`startedAt !== null`) or ended, those take `setLocalFastStart`.
 */
export async function setLocalFastPlannedStart(
  id: string,
  { plannedStartAt }: { plannedStartAt: number },
  { store }: StoreOption = {},
): Promise<LocalFast> {
  const resolved = await resolveStore(store);
  const fast = await requireLocalFast(id, resolved);
  if (fast.endedAt !== null) throw new Error(`Fast ${id} has already ended.`);
  if (fast.startedAt !== null) throw new Error(`Fast ${id} has already started, adjust its start instead.`);
  const rescheduled: LocalFast = { ...fast, plannedStartAt };
  writeEntity(resolved, FASTS_TABLE, rescheduled.id, rescheduled);
  return rescheduled;
}

/**
 * Removes one fast by id, AND writes the removal into the delete journal.
 *
 * Through `deleteEntity` like every other delete verb. Since M240/01
 * (ADR-0014) the journal row does the ordinary merged job: `stampSnapshot`
 * mints a tombstone from it, which is what carries the deletion to the
 * person's other devices. A bare `delRow` here would make a real deletion
 * indistinguishable from an evicted database, no tombstone would ever be
 * minted, and the account's copy would come back on the next pull, for ever.
 */
export async function deleteLocalFast(id: string, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), FASTS_TABLE, id);
}

// ---------------------------------------------------------------------------
// Fasting settings (the fasting rework), a SINGLETON, mirroring the profile
// row above: a whole-record write for the restore path, a merging patch for
// every screen.
// ---------------------------------------------------------------------------

/**
 * The "nothing set yet" fasting settings, every field unset, and `updatedAt`
 * 0 so a never-written record LOSES any merge against a real one.
 *
 * Null across the board is the honest default, not a hidden pick: a device
 * that has never opened `/fasting` has chosen no routine, and offering 16:8
 * here would put a decision on screen that nobody made.
 */
const EMPTY_FASTING_SETTINGS: LocalFastingSettings = {
  routineProtocolId: null,
  routineStartMinute: null,
  routineCustomHours: null,
  extendedAcknowledgedAt: null,
  updatedAt: 0,
};

/**
 * The singleton fasting settings row, or the fully-unset defaults when it has
 * never been written.
 *
 * Returns defaults rather than `null`, unlike `getLocalProfileGoals`, because
 * every caller of this one wants a record to read fields off, and the "has a
 * routine" question is answered by `routineProtocolId !== null` rather than by
 * the record's existence. The BACKUP path needs the distinction and reads the
 * row directly (`peekLocalFastingSettings`), so an untouched device exports
 * `fastingSettings: null` instead of a row of nulls.
 */
export async function getLocalFastingSettings({ store }: StoreOption = {}): Promise<LocalFastingSettings> {
  // A COPY of the defaults, never the module constant itself: a caller that
  // mutated what it got back would rewrite the "nothing set yet" answer for
  // every later reader in the page.
  return (await peekLocalFastingSettings({ store })) ?? { ...EMPTY_FASTING_SETTINGS };
}

/**
 * The stored row as it actually is: `null` when this device has never written
 * one. The one reader that must tell "never set" from "set to nothing", the
 * backup/sync snapshot builder, which would otherwise export a record of nulls
 * from a device that has no routine, and hand it to the merge as a real
 * answer.
 */
export async function peekLocalFastingSettings({ store }: StoreOption = {}): Promise<LocalFastingSettings | null> {
  return readEntity<LocalFastingSettings>(await resolveStore(store), FASTING_SETTINGS_TABLE, FASTING_SETTINGS_ROW_ID);
}

/**
 * Merges `patch` onto the stored settings (or the unset defaults) and writes
 * the result, stamping a fresh `updatedAt`. `undefined` leaves a field alone;
 * `null` clears it, the same undefined-versus-null convention
 * `patchLocalProfileGoals` uses, so no screen has to hand-spread the record.
 *
 * This is the path every screen takes. The restore path is
 * {@link putLocalFastingSettingsRecord}, which must NOT re-stamp.
 */
export async function putLocalFastingSettings(
  patch: Partial<Omit<LocalFastingSettings, 'updatedAt'>>,
  { store }: StoreOption = {},
): Promise<LocalFastingSettings> {
  const resolved = await resolveStore(store);
  const existing = (await peekLocalFastingSettings({ store: resolved })) ?? EMPTY_FASTING_SETTINGS;
  const merged: LocalFastingSettings = { ...existing, ...patch, updatedAt: Date.now() };
  writeEntity(resolved, FASTING_SETTINGS_TABLE, FASTING_SETTINGS_ROW_ID, merged);
  return merged;
}

/**
 * Writes the record WHOLE, `updatedAt` included. Exists for exactly two
 * callers, the same two `putLocalFast` serves:
 *  - `backup.ts`'s `importSnapshot`, and
 *  - the sync apply path, which goes through that same importer.
 *
 * Never call it from a screen. Re-stamping `updatedAt` on a restore would make
 * every import look like a fresh local edit, which is a change this device
 * would then push over a peer's genuinely newer routine.
 */
export async function putLocalFastingSettingsRecord(
  settings: LocalFastingSettings,
  { store }: StoreOption = {},
): Promise<LocalFastingSettings> {
  writeEntity(await resolveStore(store), FASTING_SETTINGS_TABLE, FASTING_SETTINGS_ROW_ID, settings);
  return settings;
}

// ---------------------------------------------------------------------------
// Saved meals (M123/07 item 1)
// ---------------------------------------------------------------------------

/** Upserts a saved meal (keyed by `id`). */
export async function putLocalSavedMeal(meal: LocalSavedMeal, { store }: StoreOption = {}): Promise<LocalSavedMeal> {
  writeEntity(await resolveStore(store), SAVED_MEALS_TABLE, meal.id, meal);
  return meal;
}

/** Every saved meal, oldest first. */
export async function listLocalSavedMeals({ store }: StoreOption = {}): Promise<LocalSavedMeal[]> {
  return readEntities<LocalSavedMeal>(await resolveStore(store), SAVED_MEALS_TABLE).toSorted(byCreatedThenId);
}

/** One saved meal by id, or null. */
export async function getLocalSavedMeal(id: string, { store }: StoreOption = {}): Promise<LocalSavedMeal | null> {
  return readEntity<LocalSavedMeal>(await resolveStore(store), SAVED_MEALS_TABLE, id);
}

/**
 * Removes one saved meal by id, AND writes the removal into the delete journal.
 *
 * Never touches any entry already re-logged from it (items were copied in, not
 * referenced). The journal row is there for the same reason as
 * {@link deleteLocalFast}'s: saved meals are passed through, so nothing on the
 * wire carries this removal, and the journal is the only proof it happened.
 */
export async function deleteLocalSavedMeal(id: string, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), SAVED_MEALS_TABLE, id);
}

// ---------------------------------------------------------------------------
// The pantry: what is in the fridge (M233/02)
// ---------------------------------------------------------------------------

/** Upserts one pantry item (keyed by `id`). */
export async function putLocalPantryItem(
  item: LocalPantryItem,
  { store }: StoreOption = {},
): Promise<LocalPantryItem> {
  writeEntity(await resolveStore(store), PANTRY_ITEMS_TABLE, item.id, item);
  return item;
}

/** Every pantry item, oldest first. */
export async function listLocalPantryItems({ store }: StoreOption = {}): Promise<LocalPantryItem[]> {
  return readEntities<LocalPantryItem>(await resolveStore(store), PANTRY_ITEMS_TABLE).toSorted(byCreatedThenId);
}

/**
 * Removes one pantry item by id, AND writes the removal into the delete
 * journal.
 *
 * THE JOURNAL ROW ARRIVED WITH M240/02 (ADR-0015), and this verb did not
 * change: `PANTRY_ITEMS_TABLE` entered `DELETE_JOURNAL_TAG_BY_TABLE`, and
 * `deleteEntity` reads that map, so the write appeared by itself. It is spelled
 * out here anyway because the previous comment said the opposite, at length.
 *
 * A pantry row is a merged entity now, so the journal row does the ordinary
 * merged job: `stampSnapshot` mints a tombstone from it, which is what carries
 * the removal to the person's other device. A bare `delRow` here would make a
 * real removal indistinguishable from an evicted database, no tombstone would
 * ever be minted, and the account's copy would come back on the next pull.
 *
 * NO CALLER IN `app/` TODAY, and it stays exported. `/pantry` performs every
 * removal through {@link replaceLocalPantry}, which is the screen's own verb;
 * this one is the per-row door the barrel already offered, and the day a caller
 * appears is the day the journal row has to be there already.
 */
export async function deleteLocalPantryItem(id: string, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), PANTRY_ITEMS_TABLE, id);
}

/**
 * Makes the stored pantry exactly `items`, in one transaction.
 *
 * THE WHOLE-LIST WRITE IS THE PANTRY'S NATURAL VERB. A capture answers "what
 * is on this shelf now", and the review form a person confirms is the whole
 * answer, so a sequence of puts and deletes would be this one fact taken apart
 * and reassembled, with a window in the middle where the disk holds neither
 * list. `store.transaction` closes that window: TinyBase commits every row
 * together and the autosave listener sees one change.
 *
 * ROWS ABSENT FROM `items` ARE JOURNALLED SINCE M240/02 (ADR-0015), in the
 * same transaction as the removal, and this is the path that matters: `/pantry`
 * performs EVERY removal a person makes through this one verb, so a
 * reconcile that skipped the journal would be a pantry a merged device could
 * never shrink. An evicted store would look identical to a person who emptied
 * their shelf, and ADR-0013 would correctly refuse both.
 *
 * It goes through `deleteEntity`, one id at a time, rather than a bare
 * `delRow` loop, for the reason `deleteEntity` exists: the journal tag is
 * looked up in one place. `deleteEntity` opens its own transaction per row,
 * and TinyBase nests those inside the one opened here, so the whole reconcile
 * is still one commit and one autosave.
 *
 * @param items - the complete pantry after the change, in the order to store it.
 * @returns the same list, so a caller can render what it just wrote.
 */
export async function replaceLocalPantry(
  items: readonly LocalPantryItem[],
  { store }: StoreOption = {},
): Promise<LocalPantryItem[]> {
  const resolved = await resolveStore(store);
  const kept = new Set(items.map((item) => item.id));
  resolved.transaction(() => {
    for (const id of resolved.getRowIds(PANTRY_ITEMS_TABLE)) {
      if (!kept.has(id)) deleteEntity(resolved, PANTRY_ITEMS_TABLE, id);
    }
    for (const item of items) writeEntity(resolved, PANTRY_ITEMS_TABLE, item.id, item);
  });
  return [...items];
}

/**
 * Normalizes a custom Label Check watch-list: trims whitespace, lowercases,
 * drops empties, deduplicates in order, and caps at 60 terms.
 */
export function normalizeLabelWatchList(terms: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of terms) {
    const cleaned = raw.trim().toLowerCase();
    if (cleaned === '' || seen.has(cleaned)) continue;
    seen.add(cleaned);
    normalized.push(cleaned);
    if (normalized.length >= 60) break;
  }
  return normalized;
}

/** Custom Label Check watch-list words stored on the profile row. */
export async function getLocalLabelWatchList({ store }: StoreOption = {}): Promise<string[]> {
  const profile = await getLocalProfileGoals({ store });
  return normalizeLabelWatchList(profile?.labelWatchList ?? []);
}

/** Saves the normalized Label Check watch-list onto the profile row. */
export async function putLocalLabelWatchList(
  terms: readonly string[],
  { store }: StoreOption = {},
): Promise<string[]> {
  const normalized = normalizeLabelWatchList(terms);
  await patchLocalProfileGoals({ labelWatchList: normalized }, { store });
  return normalized;
}

// ---------------------------------------------------------------------------
// Daily gut, urine, and personal symptom check-ins (M7 Spec 02)
// ---------------------------------------------------------------------------

/** Upserts one body check-in row (keyed by `id`). */
export async function putLocalBodyCheckin(
  checkin: LocalBodyCheckin,
  { store }: StoreOption = {},
): Promise<LocalBodyCheckin> {
  writeEntity(await resolveStore(store), BODY_CHECKINS_TABLE, checkin.id, checkin);
  return checkin;
}

/** Every body check-in on this device, oldest recorded first. */
export async function listLocalBodyCheckins({ store }: StoreOption = {}): Promise<LocalBodyCheckin[]> {
  return readEntities<LocalBodyCheckin>(await resolveStore(store), BODY_CHECKINS_TABLE).toSorted(
    (left, right) => left.recordedAt - right.recordedAt || left.id.localeCompare(right.id),
  );
}

/** Body check-ins recorded on a specific local calendar day (`YYYY-MM-DD`). */
export async function listLocalBodyCheckinsForDay(
  dayKey: string,
  { store }: StoreOption = {},
): Promise<LocalBodyCheckin[]> {
  return (await listLocalBodyCheckins({ store })).filter((entry) => entry.dayKey === dayKey);
}

/** Body check-ins within an inclusive `YYYY-MM-DD` dayKey window. */
export async function listLocalBodyCheckinsInRange(
  range: DayKeyRange,
  { store }: StoreOption = {},
): Promise<LocalBodyCheckin[]> {
  return (await listLocalBodyCheckins({ store })).filter(
    (entry) => entry.dayKey >= range.fromDate && entry.dayKey <= range.toDate,
  );
}

/** One body check-in by id, or null. */
export async function getLocalBodyCheckin(
  id: string,
  { store }: StoreOption = {},
): Promise<LocalBodyCheckin | null> {
  return readEntity<LocalBodyCheckin>(await resolveStore(store), BODY_CHECKINS_TABLE, id);
}

/** Removes one body check-in by id and journals the deletion for sync. */
export async function deleteLocalBodyCheckin(id: string, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), BODY_CHECKINS_TABLE, id);
}

// ---------------------------------------------------------------------------
// Generic N=1 self-experiments (M7 Spec 06)
// ---------------------------------------------------------------------------

/** Upserts one self-experiment row (keyed by `id`). */
export async function putLocalSelfExperiment(
  experiment: LocalSelfExperiment,
  { store }: StoreOption = {},
): Promise<LocalSelfExperiment> {
  writeEntity(await resolveStore(store), SELF_EXPERIMENTS_TABLE, experiment.id, experiment);
  return experiment;
}

/** Every self-experiment on this device, newest created first. */
export async function listLocalSelfExperiments({ store }: StoreOption = {}): Promise<LocalSelfExperiment[]> {
  return readEntities<LocalSelfExperiment>(await resolveStore(store), SELF_EXPERIMENTS_TABLE).toSorted(
    (left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id),
  );
}

/** One self-experiment by id, or null. */
export async function getLocalSelfExperiment(
  id: string,
  { store }: StoreOption = {},
): Promise<LocalSelfExperiment | null> {
  return readEntity<LocalSelfExperiment>(await resolveStore(store), SELF_EXPERIMENTS_TABLE, id);
}

/** Removes one self-experiment by id and journals the deletion for sync. */
export async function deleteLocalSelfExperiment(id: string, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), SELF_EXPERIMENTS_TABLE, id);
}

// ---------------------------------------------------------------------------
// Activity marks and awards (M235/02)
// ---------------------------------------------------------------------------

/**
 * Records that `mark.dayKey` carried `mark.signal`, ONCE.
 *
 * WRITE-ONCE BY ID, AND THE READ BEFORE THE WRITE IS THE POINT. A person who
 * opens the app ten times a day fires the same signal ten times, and
 * `writeEntity` would rewrite identical bytes on each one. An unchanged row
 * mints no new Lamport stamp in `stampSnapshot`, so the cheap keyed read here
 * is what keeps ordinary use from pushing churn a peer has to merge.
 *
 * NO DELETE VERB EXISTS, here or anywhere: a day that carried a signal carried
 * it, so `ACTIVITY_MARKS_TABLE` is absent from `DELETE_JOURNAL_TAG_BY_TABLE`
 * and no mark can ever be tombstoned.
 *
 * @param mark - the mark to record. Its `id` must be `markId(dayKey, signal)`.
 * @returns the mark as it now stands, whether this call wrote it or a previous one did.
 */
export async function putLocalActivityMark({
  store,
  mark,
}: StoreOption & { mark: LocalActivityMark }): Promise<LocalActivityMark> {
  const resolved = await resolveStore(store);
  const existing = readEntity<LocalActivityMark>(resolved, ACTIVITY_MARKS_TABLE, mark.id);
  if (existing !== null) return existing;
  writeEntity(resolved, ACTIVITY_MARKS_TABLE, mark.id, mark);
  return mark;
}

/** Every mark this device holds, by id, oldest day first. There is no `createdAt` to sort on; the id carries the day. */
export async function listLocalActivityMarks({ store }: StoreOption = {}): Promise<LocalActivityMark[]> {
  return readEntities<LocalActivityMark>(await resolveStore(store), ACTIVITY_MARKS_TABLE).toSorted((a, b) =>
    a.id.localeCompare(b.id),
  );
}

/**
 * Whether this device already holds the mark with this id.
 *
 * The cheap question a caller asks before building a mark at all, so a hot path
 * that fires on every render costs one `hasRow` rather than one JSON parse.
 */
export async function hasLocalActivityMark({ store, id }: StoreOption & { id: string }): Promise<boolean> {
  return (await resolveStore(store)).hasRow(ACTIVITY_MARKS_TABLE, id);
}

/**
 * Records an earned award, ONCE.
 *
 * WRITE-ONCE BY KEY, for {@link putLocalActivityMark}'s reason and one more:
 * a second write would reset `seenAt` to null and show the person a note they
 * have already dismissed. An award is never revoked, so there is no delete
 * verb and no journal tag either.
 *
 * @param award - the award to record. Its `key` is also its row id.
 * @returns the award as it now stands, which is the STORED one when the key was already held.
 */
export async function putLocalAward({ store, award }: StoreOption & { award: LocalAward }): Promise<LocalAward> {
  const resolved = await resolveStore(store);
  const existing = readEntity<LocalAward>(resolved, AWARDS_TABLE, award.key);
  if (existing !== null) return existing;
  writeEntity(resolved, AWARDS_TABLE, award.key, award);
  return award;
}

/** Every award this device holds, oldest earned first, key as the tiebreak. */
export async function listLocalAwards({ store }: StoreOption = {}): Promise<LocalAward[]> {
  return readEntities<LocalAward>(await resolveStore(store), AWARDS_TABLE).toSorted(
    (a, b) => a.earnedAt - b.earnedAt || a.key.localeCompare(b.key),
  );
}

/**
 * Stamps when the person was shown the note for an award. THE ONE MUTATING
 * VERB on either of these two tables, and the only one there will be.
 *
 * A key this device does not hold is ignored rather than created: an award is
 * earned by `evaluateAwards` and written by {@link putLocalAward}, and seeing a
 * note for something never earned is not a state this app can reach.
 *
 * @param key - the catalog key, which is the row id.
 * @param seenAt - epoch milliseconds the note was shown.
 * @returns the stored award after the stamp, or null when the key is not held.
 */
export async function markAwardSeen({
  store,
  key,
  seenAt,
}: StoreOption & { key: string; seenAt: number }): Promise<LocalAward | null> {
  const resolved = await resolveStore(store);
  const existing = readEntity<LocalAward>(resolved, AWARDS_TABLE, key);
  if (existing === null) return null;
  if (existing.seenAt !== null) return existing;
  const seen: LocalAward = { ...existing, seenAt };
  writeEntity(resolved, AWARDS_TABLE, key, seen);
  return seen;
}

// ---------------------------------------------------------------------------
// Clinician sharing: this account's own key pair, and the peers it has pinned
// (M160/04, `openplate-core` ADR-0002)
// ---------------------------------------------------------------------------

/**
 * Stores this account's share key pair. A SINGLETON, like the profile row.
 *
 * The private key half is written here and nowhere else. It reaches another
 * device only inside the DEK-encrypted sync blob; no caller may post it, log
 * it, or put it in an error message.
 */
export async function putLocalShareIdentity(
  identity: LocalShareIdentity,
  { store }: StoreOption = {},
): Promise<LocalShareIdentity> {
  writeEntity(await resolveStore(store), SHARE_IDENTITY_TABLE, SHARE_IDENTITY_ROW_ID, identity);
  return identity;
}

/** This account's share key pair, or null on a device that has never generated one (the normal state, sharing is opt-in). */
export async function getLocalShareIdentity({ store }: StoreOption = {}): Promise<LocalShareIdentity | null> {
  return readEntity<LocalShareIdentity>(await resolveStore(store), SHARE_IDENTITY_TABLE, SHARE_IDENTITY_ROW_ID);
}

/**
 * Removes this account's share key pair.
 *
 * Deleting it makes every wrap ever addressed to it permanently unopenable ,
 * the same one-way act as deleting a key record. Nothing calls this
 * automatically, and nothing may.
 */
export async function deleteLocalShareIdentity({ store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), SHARE_IDENTITY_TABLE, SHARE_IDENTITY_ROW_ID);
}

/**
 * Pins a peer's share public key.
 *
 * CALL THIS ONLY FROM A PASSED FINGERPRINT CEREMONY (ADR-0002 prohibition 6).
 * The existence of the row is what records that the ceremony happened, so a
 * call from anywhere else, a server response, an invite payload taken on
 * trust, an "accept the changed key?" prompt, writes a lie that every later
 * re-wrap then believes.
 */
export async function putLocalSharePeer(peer: LocalSharePeer, { store }: StoreOption = {}): Promise<LocalSharePeer> {
  writeEntity(await resolveStore(store), SHARE_PEERS_TABLE, peer.id, peer);
  return peer;
}

/** Every pinned peer, oldest first. */
export async function listLocalSharePeers({ store }: StoreOption = {}): Promise<LocalSharePeer[]> {
  return readEntities<LocalSharePeer>(await resolveStore(store), SHARE_PEERS_TABLE).toSorted(byCreatedThenId);
}

/** One pinned peer by account id, or null when this device has never verified that account's key. */
export async function getLocalSharePeer(
  accountId: number,
  { store }: StoreOption = {},
): Promise<LocalSharePeer | null> {
  return readEntity<LocalSharePeer>(await resolveStore(store), SHARE_PEERS_TABLE, String(accountId));
}

/**
 * Un-pins a peer. Local only, it revokes nothing on the server, which is a
 * separate, explicit act.
 *
 * JOURNALLED (M226). The pin lives in the owner-private compartment, which is
 * pushed as one sealed blob, so the account learns about this removal only by
 * receiving a compartment that no longer names the peer. The journal row is
 * the evidence that makes that write legitimate; without it the seal holds the
 * old bytes, because a compartment that lost a row to an eviction looks
 * exactly the same.
 */
export async function deleteLocalSharePeer(accountId: number, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), SHARE_PEERS_TABLE, String(accountId));
}

// ---------------------------------------------------------------------------
// Research contributions: this account's pseudonym root, and the studies it
// has pinned (M161/03, `openplate-core` ADR-0003)
// ---------------------------------------------------------------------------

/**
 * Stores this account's pseudonym root. A SINGLETON, like the share identity.
 *
 * WRITE IT ONCE. Overwriting an existing root re-pseudonymises this person in
 * every study they already contribute to, and a researcher reads the new
 * pseudonym as a second participant with no history, so the only callers are
 * first enrolment (`runEnrolmentCeremony`, which reuses any existing root) and
 * a backup restore, which is reproducing a root rather than minting one.
 */
export async function putLocalResearchIdentity(
  identity: LocalResearchIdentity,
  { store }: StoreOption = {},
): Promise<LocalResearchIdentity> {
  writeEntity(await resolveStore(store), RESEARCH_IDENTITY_TABLE, RESEARCH_IDENTITY_ROW_ID, identity);
  return identity;
}

/** This account's pseudonym root, or null on a device that has never enrolled in a study (the normal state, contributing is opt-in). */
export async function getLocalResearchIdentity({ store }: StoreOption = {}): Promise<LocalResearchIdentity | null> {
  return readEntity<LocalResearchIdentity>(
    await resolveStore(store),
    RESEARCH_IDENTITY_TABLE,
    RESEARCH_IDENTITY_ROW_ID,
  );
}

/**
 * Pins a study's public key.
 *
 * CALL THIS ONLY FROM A PASSED FINGERPRINT CEREMONY (ADR-0003's second-ranked
 * attack). The row's existence is what records that the fingerprint printed in
 * the study's consent materials was typed and matched, a call from anywhere
 * else writes a lie that every later contribution is then sealed to.
 */
export async function putLocalStudyEnrolment(
  enrolment: LocalStudyEnrolment,
  { store }: StoreOption = {},
): Promise<LocalStudyEnrolment> {
  writeEntity(await resolveStore(store), STUDY_ENROLMENTS_TABLE, enrolment.id, enrolment);
  return enrolment;
}

/** Every study this account has enrolled in, oldest first. */
export async function listLocalStudyEnrolments({ store }: StoreOption = {}): Promise<LocalStudyEnrolment[]> {
  return readEntities<LocalStudyEnrolment>(await resolveStore(store), STUDY_ENROLMENTS_TABLE).toSorted(byCreatedThenId);
}

/** One enrolment by study account id, or null when this device has never joined that study. */
export async function getLocalStudyEnrolment(
  studyAccountId: number,
  { store }: StoreOption = {},
): Promise<LocalStudyEnrolment | null> {
  return readEntity<LocalStudyEnrolment>(await resolveStore(store), STUDY_ENROLMENTS_TABLE, String(studyAccountId));
}

/**
 * Removes an enrolment. LOCAL ONLY, it withdraws nothing on the server, which
 * is a separate, explicit act (`DELETE /contributions/:studyAccountId`), and
 * the server's copy is the one erasure has to reach.
 */
export async function deleteLocalStudyEnrolment(studyAccountId: number, { store }: StoreOption = {}): Promise<void> {
  deleteEntity(await resolveStore(store), STUDY_ENROLMENTS_TABLE, String(studyAccountId));
}
// ---------------------------------------------------------------------------
// The gateway this account joined (M187/02), the singleton that travels in
// the owner-private compartment
// ---------------------------------------------------------------------------
