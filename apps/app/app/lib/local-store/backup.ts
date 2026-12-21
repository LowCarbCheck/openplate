/**
 * Schema-versioned backup: a full-fidelity JSON export/import of the primary
 * store, plus the "days since last export" tracking that drives the backup nudge
 * (M117/01). This supersedes the server-side `export.ts` route as the durable
 * backup story for a local-first user: the whole tracker (personal foods, food
 * logs, weight, profile/goals, fasts) round-trips losslessly through a
 * device-local file, and the envelope's `schemaVersion` lets an export taken on
 * an older build migrate forward on import.
 *
 * Device-only photos are deliberately excluded, they never enter export, sync,
 * or the server (see `photos.ts`).
 *
 * Split: `serializeBackup`/`parseBackupEnvelope`/`migrateEnvelopeForward` are
 * pure (no store, no browser) so they unit-test directly; `exportBackup`/
 * `importBackup`/`restoreBackup` and the nudge readers are the thin store shell.
 */
import { z } from 'zod';
import type { Store } from 'tinybase';
import { displayPortionSchema } from '#app/lib/portions';
import { CARB_BASES } from '#app/lib/net-carbs';
import { PANTRY_CATEGORIES, PANTRY_UNITS } from '#app/services/vision/pantry-schema';
import { LenientFoodFlagsSchema, normalizeFoodFlags } from '#app/services/vision/schema';
import { EATING_STYLE_IDS } from '#app/lib/eating-style';
import { MAIN_GOAL_IDS } from '#app/lib/main-goal';
import { parseAllergens } from '#app/models/allergens';
import { micronutrientsPer100gSchema } from '#app/lib/micronutrients';
import { storedNameTranslationsSchema } from '#app/lib/food-name';
import { backfillSnapshotHistory, GAMIFICATION_BACKFILL_SCHEMA_VERSION } from '#app/lib/gamification/backfill';
import { LAST_EXPORT_VALUE } from './store';
import {
  BODY_SYMPTOMS,
  EXPERIMENT_MODES,
  GI_TAGS,
  SCHEMA_VERSION,
  STOOL_EASES,
  URINE_COLORS,
  URINE_SMELLS,
} from './schema';
import type { LocalStoreSnapshot } from './schema';
import { getPrimaryStore } from './persist';
import { getFirstDataAt } from './had-data';
import {
  getLocalProfileGoals,
  getLocalResearchIdentity,
  getLocalShareIdentity,
  listLocalFasts,
  listLocalFoodLogs,
  listLocalFoods,
  listLocalSavedMeals,
  listLocalPantryItems,
  listLocalBodyCheckins,
  listLocalSelfExperiments,
  listLocalActivityMarks,
  listLocalAwards,
  listLocalSharePeers,
  listLocalStudyEnrolments,
  listLocalWeightEntries,
  normalizeLabelWatchList,
  peekLocalFastingSettings,
  putLocalBodyCheckin,
  putLocalFast,
  putLocalFastingSettingsRecord,
  putLocalFood,
  putLocalFoodLog,
  putLocalProfileGoals,
  putLocalResearchIdentity,
  putLocalSavedMeal,
  putLocalSelfExperiment,
  putLocalPantryItem,
  putLocalActivityMark,
  putLocalAward,
  putLocalShareIdentity,
  putLocalSharePeer,
  putLocalStudyEnrolment,
  putLocalWeightEntry,
} from './primary-store';

/** A device-local backup file: the schema version, the export instant, and the data. */
export interface BackupEnvelope {
  /** The schema version the `data` was exported under (see `SCHEMA_VERSION`). */
  schemaVersion: number;
  /** ISO-8601 instant the export was taken (informational; not used for equality). */
  exportedAt: string;
  /** The full health snapshot (photos excluded). */
  data: LocalStoreSnapshot;
}

// ---------------------------------------------------------------------------
// Validation schema (mirrors the entity shapes in `schema.ts`)
// ---------------------------------------------------------------------------

const macrosSchema = z.object({
  carbs: z.number().nullable(),
  fiber: z.number().nullable(),
  sugars: z.number().nullable(),
  polyols: z.number().nullable(),
  protein: z.number().nullable(),
  fat: z.number().nullable(),
  kcal: z.number().nullable(),
});

const personalFoodSchema = z.object({
  id: z.string(),
  name: z.string(),
  // Added within v24 (M251/03), lenient like `flags`: see `storedNameTranslationsSchema`.
  nameTranslations: storedNameTranslationsSchema,
  brand: z.string().nullable(),
  macrosPer100g: macrosSchema,
  source: z.enum(['user', 'plate_ai']),
  createdAt: z.number(),
  // Added v6, the exact counterpart of `foodLogSchema.netCarbsPer100g` below,
  // and present for the identical reason: zod STRIPS unrecognized keys, so
  // omitting this line would silently drop the figure on every export/import,
  // turning a scanned-and-matched fibre-heavy food's 21.7 g back into a
  // confident, wrong 0 g the next time it surfaced as an /add candidate.
  // `.nullable().optional()` because all three states are meaningful and
  // distinct: an absent key means "no authoritative figure was captured"
  // (recompute from parts) while an explicit `null` means "an upstream source
  // was consulted and had none" (never fabricate a 0). No forward-migration
  // step is needed for the v5 → v6 bump, a v5 envelope simply lacks the key,
  // which is already the correct "never captured" state.
  netCarbsPer100g: z.number().nonnegative().nullable().optional(),
  // Added v12 (spec 13, EU/US carb basis), the exact counterpart of
  // `foodLogSchema.carbBasis` below: OPTIONAL, no `.nullable()`, because an
  // absent key is the only "unknown" state this field has (see that field's
  // doc comment in `schema.ts` for the UNKNOWN-means-`total` rule). Present
  // for the usual reason: zod STRIPS unrecognized keys, so omitting this
  // line would silently drop which panel convention a food's carbs were
  // read from on every export/import round trip. No forward-migration step
  // is needed for the v11 → v12 bump, a v11 envelope simply lacks the key,
  // which is already the correct "unknown" state.
  carbBasis: z.enum(CARB_BASES).optional(),
  // Added v10, the exact counterpart of `foodLogSchema.micronutrientsPer100g`
  // below, sharing the same `micronutrientsPer100gSchema` so a food's stored
  // snapshot and a log's can never drift. Present for the identical reason the
  // line above it is: zod STRIPS unrecognized keys, so omitting this would
  // silently drop every vitamin and mineral figure off a saved food on each
  // export/import, and the loss would be invisible, because the restored food
  // would simply start re-logging as uncovered.
  //
  // `.optional()` WITHOUT `.nullable()`, matching the log's field rather than
  // its `netCarbsPer100g` neighbour: this field is never written as an explicit
  // `null`. "Nothing was captured" is the key's absence; the finer-grained
  // unknowns live INSIDE the snapshot. No forward-migration step is needed for
  // the v9 → v10 bump, a v9 envelope's foods simply lack the key, which is
  // already the correct "never captured" state.
  micronutrientsPer100g: micronutrientsPer100gSchema.optional(),
});

const foodLogSchema = z.object({
  id: z.string(),
  name: z.string(),
  // Added within v24 (M251/03), lenient like `flags`: see `storedNameTranslationsSchema`.
  nameTranslations: storedNameTranslationsSchema,
  quantityGrams: z.number(),
  macros: macrosSchema,
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack']).nullable(),
  source: z.enum(['manual', 'plate_ai']),
  aiEstimated: z.boolean(),
  curatedSource: z.string().nullable(),
  foodId: z.string().nullable(),
  dayKey: z.string(),
  loggedAt: z.number(),
  createdAt: z.number(),
  logBatchId: z.string().nullable(),
  // Added v3 (household portions), `.nullable().optional()` for the same
  // reason as `attribution` below: a pre-v3 envelope simply lacks the key,
  // while a post-v3 gram-only entry carries an explicit `null`, and both must
  // parse. Reuses `displayPortionSchema` rather than re-declaring the shape,
  // so this validator can never drift from the one every FORM already parses
  // through (`portionField`).
  //
  // This line was deliberately deferred when the field was added, on the
  // grounds that `backup.ts` wasn't owned by that round, which left a real
  // gap: zod STRIPS unrecognized keys, so an export → import round trip
  // silently turned every "2 eggs" entry back into a bare gram figure. The
  // grams always survived (`quantityGrams` is the authoritative amount), so
  // nothing miscomputed, but the person's own chosen unit vanished from
  // their own backup, with no error to notice it by.
  portion: displayPortionSchema.nullable().optional(),
  // Added v4 (durability round), OPTIONAL (not just nullable), matching
  // `LocalFoodLog.attribution`'s own convention, so a pre-v4 envelope (whose
  // `foodLogs[].attribution` key is simply absent) still parses cleanly with
  // no migration step: `.optional()` alone would satisfy `z.infer` as
  // `string | undefined`, but this is deliberately `.nullable().optional()`
  // to also accept an explicit `null` (an entry logged post-v4 whose source
  // carried no licence credit), not just a missing key.
  attribution: z.string().nullable().optional(),
  // Added v5, `.nullable().optional()` for the same reason as `attribution`,
  // but here the two non-numeric states are semantically DISTINCT and both
  // must survive the round-trip: an absent key means "no authoritative figure
  // was captured" (recompute from parts) while an explicit `null` means "an
  // upstream source was consulted and had none" (never fabricate a 0). Zod
  // strips unrecognized keys, so omitting this line would silently drop the
  // figure on every export/import, turning a fibre-heavy curated entry's
  // 21.7 g back into a confident, wrong 0 g. No forward-migration step is
  // needed for the v4 → v5 bump: a v4 envelope simply lacks the key, which is
  // already the correct "never captured" state.
  netCarbsPer100g: z.number().nonnegative().nullable().optional(),
  // Added v12 (spec 13, EU/US carb basis), which printed-panel convention
  // (`total`/`available`) this entry's `macros.carbs` was read from, see
  // `LocalFoodLog.carbBasis`'s doc comment in `schema.ts`. OPTIONAL WITHOUT
  // `.nullable()`: unlike `netCarbsPer100g` above, there is no explicit-null
  // "consulted and unknown" state here, absence alone means unknown, and
  // unknown is treated exactly as `total`. Present for the usual reason: zod
  // STRIPS unrecognized keys, so omitting this would silently drop the basis
  // on every export/import, quietly reverting an EU-basis entry's fallback
  // formula back to double-subtracting fibre. No forward-migration step is
  // needed for the v11 → v12 bump, a v11 envelope simply lacks the key.
  carbBasis: z.enum(CARB_BASES).optional(),
  // Added v9 (micronutrients, M135), one OPTIONAL field on an EXISTING
  // entity, so this follows the `attribution`/`netCarbsPer100g` rules above and
  // not the `fasts` rule below: a v8 envelope simply lacks the key, which is
  // already the correct "no micronutrients were captured" state, so no
  // forward-migration step is needed. The line itself IS needed, zod strips
  // unrecognized keys, so omitting it would drop every vitamin and mineral
  // figure on each export/import round trip, and the loss would be invisible:
  // the aggregation would just report the day as uncovered.
  //
  // `.optional()` WITHOUT `.nullable()`, unlike its neighbours: this field is
  // never written as an explicit `null`. "Nothing was captured" is expressed by
  // the key's absence, and the finer-grained unknowns live INSIDE the snapshot
  // (an absent block, or a `null` value in a present one), see
  // `micronutrientsPer100gSchema`, which is shared with the food-resolution
  // parser so a stored snapshot and a freshly-parsed one can never drift.
  micronutrientsPer100g: micronutrientsPer100gSchema.optional(),
  // Added within v24 (the food flags, M219/03), one more OPTIONAL field on
  // the same entity, under the same rules as every one above it: an older
  // envelope lacks the key, which already reads as "no flags", so no
  // forward-migration step was added. The line is needed because zod strips
  // unrecognized keys, and without it a re-imported diary would stop showing
  // the raw-milk note on last month's cheese with no word said.
  //
  // Lenient, through the SAME schema and narrowing the wire answer gets: an
  // unknown category in a file written by a build with a longer list is
  // dropped, not refused, the `allergens` line on the profile above follows
  // the same rule. No `.nullable()`, the store never writes `null` here;
  // absence is how "never had flags" is spelled.
  flags: LenientFoodFlagsSchema.transform((raw) => normalizeFoodFlags(raw)).optional(),
});

const weightEntrySchema = z.object({
  id: z.string(),
  dayKey: z.string(),
  weightKg: z.number(),
  loggedAt: z.number(),
  createdAt: z.number(),
});

const profileGoalsSchema = z.object({
  timezone: z.string().nullable(),
  goalNetCarbsCeilingG: z.number().nullable(),
  goalProteinFloorG: z.number().nullable(),
  goalKcalTarget: z.number().nullable(),
  // Added v2 (M117/03), see `migrateProfileToV2` for the v1 → v2 default fill.
  targetWeightKg: z.number().nullable(),
  trackingFocus: z.enum(['net-carbs', 'calories', 'habit']).nullable(),
  onboardingCompletedAt: z.number().nullable(),
  updatedAt: z.number(),
  // Added v8 (body metrics, M135), four OPTIONAL fields on an EXISTING
  // entity, so these follow the `attribution`/`netCarbsPer100g` rules above
  // and not the `fasts` rule below: a v7 envelope simply lacks the keys, which
  // is already the correct "never told us" state, so no forward-migration step
  // is needed. The lines themselves ARE needed: zod strips unrecognized keys,
  // so omitting them would silently empty a person's body metrics on every
  // export/import round trip, and `reproductiveStatus` is the most sensitive
  // datum in the file to lose without a word.
  //
  // `.nullable().optional()` rather than just `.optional()` because the store
  // writes an explicit `null` when a field is cleared, and a cleared field must
  // round-trip as faithfully as a set one.
  heightCm: z.number().positive().nullable().optional(),
  birthYear: z.number().int().nullable().optional(),
  biologicalSex: z.enum(['female', 'male']).nullable().optional(),
  reproductiveStatus: z.enum(['none', 'pregnant', 'lactating']).nullable().optional(),
  // Added v19 (a due date not a trimester, M206), two more OPTIONAL fields on
  // the same entity, under the same rules as the v8 four above: a v18 envelope
  // lacks both keys, which is already "never told us", so no forward-migration
  // step was added. The lines are needed for the same reason the v8 lines are,
  // and the loss is worse than a stale figure here: the due date is what makes
  // the pregnancy self-advancing, so an export that dropped it would restore a
  // pregnancy with no idea how far along it is.
  //
  // Deliberately `z.string()` and not a date-shaped refinement: an envelope is
  // read back before `normalizeBodyMetrics` runs, and a malformed date must
  // import as a value the readers ignore (`resolveGestation` returns null for
  // it) rather than reject the whole backup.
  pregnancyDueDate: z.string().nullable().optional(),
  lactationStartDate: z.string().nullable().optional(),
  // Added v20 (the eating style, M210), one more OPTIONAL field on the same
  // entity, under the same rules as the six above: a v19 envelope lacks the
  // key, which already reads as "picked before the pick existed", so no
  // forward-migration step was added. The line is needed because zod strips
  // unrecognized keys, and a dropped style is not merely a lost preference.
  // `deriveEatingStyle` would read `just-track` back out of an account that
  // deliberately chose it, and one that simply never set a goal, with no way
  // to tell them apart afterwards.
  //
  // `z.enum(EATING_STYLE_IDS)` rather than `z.string()`, unlike the two date
  // fields above: an unknown style id is not a value the readers can ignore,
  // it is one the lens cannot resolve, so it must not import.
  eatingStyle: z.enum(EATING_STYLE_IDS).nullable().optional(),
  // Added within v23 (M235/06), one more OPTIONAL field on the same entity,
  // under the same rules as every one above it. The line is needed because zod
  // strips unrecognized keys: without it, a person who switched the streak and
  // the awards off would have them back on after any export and re-import, and
  // the switch would also fail to reach their other device, since the merged
  // snapshot goes through this same schema.
  gamificationHidden: z.boolean().nullable().optional(),
  // Added v24 (the allergens, M219/02), one more OPTIONAL field on the same
  // entity, under the same rules as every one above it: a v23 envelope lacks
  // the key, which already reads as "none listed", so no forward-migration
  // step was added. The line is needed because zod strips unrecognized keys,
  // and this is the one field in the file whose loss can put a person at
  // risk rather than merely lose them a preference: a re-imported diary would
  // stop flagging the milk they told it about, with no word said.
  //
  // `.transform(parseAllergens)` rather than `z.array(z.enum(ALLERGEN_VALUES))`:
  // an unknown entry is dropped, not refused, so a hand-edited file or one
  // written by a build with a longer list restores with the entries this
  // build knows, the same way an unknown reproductive status reads as `null`.
  // There is no `.nullable()` because the store never writes `null` here, an
  // empty list is how "none" is spelled (`putLocalAllergens`).
  allergens: z.array(z.string()).transform(parseAllergens).optional(),
  // Added within v24 (M7 Spec 07), optional custom ingredient watch-list for Label Check.
  labelWatchList: z.array(z.string()).transform(normalizeLabelWatchList).optional(),
  // Added within v24 (the main goal, 2026-09-23), one more OPTIONAL field on
  // the same entity, under the same rules as every one above it: an envelope
  // without the key reads as "never picked", and the diary then leads with
  // the eating style's lens. No version bump and no migration step. The line
  // is needed because zod strips unrecognized keys: without it the pick would
  // vanish on every export and import, and it could never reach a second
  // device, since the merged snapshot goes through this same schema.
  //
  // THE TRADE-OFF, stated once: a build older than this line (0.39.0 and
  // before) does the stripping itself. It syncs on, because an unknown key is
  // not an error, but it can write the profile back without the key, and the
  // pick is then lost on every device. The app falls back to the lens, so
  // nothing wrong shows; the person sees the default lead and can pick again.
  // That is the risk `eatingStyle` and `gamificationHidden` accepted too, and
  // it is why this is a new key rather than a fourth `trackingFocus` value,
  // which an older build would refuse outright.
  //
  // `.catch(null)` rather than a bare enum, unlike `eatingStyle`: an unknown
  // main goal is a value the reader CAN ignore (`effectiveMainGoal` falls back
  // on it), so a file or a blob written by a build with a longer list must
  // import with the pick cleared, never be refused whole. A refusal there
  // would be the very sync stall this field was shaped to avoid.
  mainGoal: z.enum(MAIN_GOAL_IDS).nullable().optional().catch(null),
});

const fastSchema = z.object({
  id: z.string(),
  // Widened at v21 with the four extended presets. A widening needs no
  // migration in this direction, every id a v20 device wrote is still a
  // member, but it is why the version bump is not optional: a v20 build
  // reading a `48h` row fails this enum and refuses the whole file.
  protocolId: z.enum(['16:8', '18:6', '20:4', '24h', '36h', '48h', '72h', 'custom']),
  targetDurationMs: z.number().positive(),
  plannedStartAt: z.number().nullable(),
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  createdAt: z.number(),
  // Added v21 (the fasting rework), two OPTIONAL fields on an EXISTING
  // entity, so they follow the `portion`/`attribution` rules above and not the
  // `fasts` rule below: a v20 envelope's fasts simply lack both keys, which is
  // already "nothing was said", so no forward-migration step was added. The
  // two lines ARE needed, because zod strips unrecognized keys and would drop
  // a person's own words on every export/import round trip.
  mood: z.enum(['rough', 'ok', 'good']).nullable().optional(),
  // DELIBERATELY UNBOUNDED, although the store refuses a note over
  // `FAST_NOTE_MAX_LENGTH`. The store guards what this app WRITES; a validator
  // guards what it can READ, and a file holding a longer note (hand-edited, or
  // written by a build with a higher ceiling) must import rather than have the
  // whole backup refused over one long sentence. Same reasoning as
  // `pregnancyDueDate` being an unrefined `z.string()`.
  note: z.string().nullable().optional(),
});

/**
 * The singleton fasting routine (added v21).
 *
 * `updatedAt` is carried verbatim, which is why `importSnapshot` writes this
 * record through `putLocalFastingSettingsRecord` rather than the merging
 * `putLocalFastingSettings`: re-stamping it on a restore would make an old
 * routine look like this device's freshest edit.
 */
const fastingSettingsSchema = z.object({
  routineProtocolId: z.enum(['16:8', '18:6', '20:4', '24h', '36h', '48h', '72h', 'custom']).nullable(),
  // `int().min(0).max(1439)` rather than a bare number: a minute-of-day out of
  // range is not a value any reader can ignore, it is one that would render a
  // start time that does not exist. Unlike a malformed due date, there is
  // nothing here to fall back on.
  routineStartMinute: z.number().int().min(0).max(1_439).nullable(),
  routineCustomHours: z.number().int().positive().nullable(),
  extendedAcknowledgedAt: z.number().nullable(),
  updatedAt: z.number(),
});

// Added v11 (saved meals, M123/07), one item's shape mirrors `foodLogSchema`
// minus placement, for the same reason `schema.ts`'s `LocalSavedMealItem`
// doc comment gives: a saved meal is a template, not a pinned-to-a-day log.
const savedMealItemSchema = z.object({
  name: z.string(),
  // Added within v24 (M251/03), lenient like `flags`: see `storedNameTranslationsSchema`.
  nameTranslations: storedNameTranslationsSchema,
  quantityGrams: z.number(),
  macros: macrosSchema,
  source: z.enum(['manual', 'plate_ai']),
  aiEstimated: z.boolean(),
  curatedSource: z.string().nullable(),
  foodId: z.string().nullable(),
  portion: displayPortionSchema.nullable().optional(),
  attribution: z.string().nullable().optional(),
  netCarbsPer100g: z.number().nonnegative().nullable().optional(),
  // Added v12 (spec 13), mirrors `foodLogSchema.carbBasis`, for the same
  // lossless-round-trip reason this item's whole field set mirrors
  // `foodLogSchema`'s (see `LocalSavedMealItem`'s doc comment in schema.ts):
  // without it, re-logging a saved EU-basis item would silently fall back to
  // the `total` formula and double-subtract fibre every time.
  carbBasis: z.enum(CARB_BASES).optional(),
  micronutrientsPer100g: micronutrientsPer100gSchema.optional(),
  // Added within v24 (M219/03), mirrors `foodLogSchema.flags` for the same
  // lossless-round-trip reason: without it a re-imported saved meal would
  // re-log its raw-milk cheese with no chip. Same lenient narrowing.
  flags: LenientFoodFlagsSchema.transform((raw) => normalizeFoodFlags(raw)).optional(),
});

const savedMealSchema = z.object({
  id: z.string(),
  name: z.string(),
  items: z.array(savedMealItemSchema),
  createdAt: z.number(),
});

/**
 * Added v22 (the pantry, M233/02).
 *
 * The unit and the category are `z.enum` over the SAME closed lists the model
 * is asked for (`#app/services/vision/pantry-schema`), so an item that could
 * not have been produced by a reading cannot be imported as one either. They
 * are strict rather than `.catch()`-softened, because unlike `carbBasis` there
 * is no "not decided" fallback that keeps the row meaningful: a row whose unit
 * this build does not recognise would render an amount against nothing.
 *
 * `amount` and `unit` are nullable, never optional, because they are null
 * TOGETHER and null is the meaning "not stated" (see `LocalPantryItem`).
 */
const pantryItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  // Added within v24 (M251/03), lenient like `flags`: see `storedNameTranslationsSchema`.
  nameTranslations: storedNameTranslationsSchema,
  amount: z.number().nullable(),
  unit: z.enum(PANTRY_UNITS).nullable(),
  category: z.enum(PANTRY_CATEGORIES),
  source: z.enum(['photo', 'text', 'manual']),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const bristolScaleSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
]);

const gutComfortScaleSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]);

const bodyCheckinSchema = z.object({
  id: z.string(),
  dayKey: z.string(),
  recordedAt: z.number(),
  bristolScale: bristolScaleSchema.nullable(),
  stoolEase: z.enum(STOOL_EASES).nullable(),
  giTags: z.array(z.enum(GI_TAGS)).default([]),
  urineColor: z.enum(URINE_COLORS).nullable(),
  urineSmell: z.enum(URINE_SMELLS).nullable(),
  gutComfort: gutComfortScaleSchema.nullable(),
  symptoms: z.array(z.enum(BODY_SYMPTOMS)).default([]),
  note: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const selfExperimentSchema = z.object({
  id: z.string(),
  title: z.string(),
  mode: z.enum(EXPERIMENT_MODES),
  targetSignal: z.string().nullable(),
  startDayKey: z.string(),
  durationDays: z.number().int().positive(),
  seed: z.number().int(),
  schedule: z.record(z.string(), z.enum(['test', 'control'])),
  adherence: z.record(z.string(), z.enum(['followed', 'skipped'])),
  status: z.enum(['active', 'completed']),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/**
 * Added v23 (M235/02), one mark per (day, signal).
 *
 * `signal` IS `z.string()` AND MUST STAY ONE. An enum here would make an older
 * build REFUSE a whole backup file that happened to contain a signal a newer
 * build records, which is the failure the v20 -> v21 `FastProtocolId` note in
 * `schema.ts` describes from the other side. The widening is the whole point:
 * a mark is held, not adjudicated.
 */
const activityMarkSchema = z.object({
  id: z.string(),
  dayKey: z.string(),
  signal: z.string(),
});

/**
 * Added v23 (M235/02), one row per earned award.
 *
 * `key` IS `z.string()` for `activityMarkSchema.signal`'s reason, and the cost
 * of getting it wrong is larger here: the catalog grows every round, so an
 * enum would turn "this person earned a badge my build has not heard of" into
 * "this entire backup is invalid". An unknown key is kept and rendered by
 * nothing.
 */
const awardSchema = z.object({
  key: z.string(),
  earnedAt: z.number(),
  earnedOnDay: z.string(),
  seenAt: z.number().nullable(),
});

/**
 * Added v13 (clinician sharing, M160/04). Base64 rather than bytes because a
 * snapshot is JSON; the lengths are NOT asserted here on purpose, a wrong
 * length fails loudly at `crypto.subtle.importKey`, and a zod refinement that
 * merely rejected the whole envelope would make one malformed key un-importable
 * ALONGSIDE somebody's entire diary.
 */
const shareIdentitySchema = z.object({
  publicKeyRaw: z.string(),
  privateKeyPkcs8: z.string(),
  createdAt: z.number(),
});

const sharePeerSchema = z.object({
  id: z.string(),
  accountId: z.number().int(),
  publicKeyRaw: z.string(),
  label: z.string().nullable(),
  createdAt: z.number(),
});

/**
 * Added v15 (research contributions, M161/03). Base64 for the same reason
 * `shareIdentitySchema`'s halves are, and the length is unasserted for the
 * same reason too: a wrong length fails loudly where the root is actually
 * used (`deriveStudyPseudonym`), whereas a refinement here would make one
 * malformed root reject somebody's entire diary.
 */
const researchIdentitySchema = z.object({
  pseudonymRoot: z.string(),
  createdAt: z.number(),
});

/**
 * Added v16 (M163/01), the window this device last SENT to a study. Named
 * here for the reason every field in this file is named: zod STRIPS
 * unrecognized keys, so omitting it would drop the window on every export,
 * every import, and every compartment seal/open round-trip, leaving a screen
 * that had days to name yesterday and none today.
 */
const submittedWindowSchema = z.object({
  fromDayKey: z.string(),
  toDayKey: z.string(),
  at: z.number(),
});

const studyEnrolmentSchema = z.object({
  id: z.string(),
  studyAccountId: z.number().int(),
  publicKeyRaw: z.string(),
  label: z.string().nullable(),
  createdAt: z.number(),
  // `.default(null)` IS the whole v15 -> v16 forward migration: a v15 row has
  // no key at all, and "this device had sent nothing" is the honest reading.
  lastSubmission: submittedWindowSchema.nullable().default(null),
});

/**
 * THE SHAREABLE REGION (`openplate-core` ADR-0002, "The snapshot is
 * partitioned"): diary and preferences. This is what a clinician grant means,
 * and it is the ONLY part of the snapshot a full-DEK share may disclose.
 *
 * Exported as its own schema so `app/lib/sync/snapshot-partition.ts` can
 * validate a WIRE snapshot, which carries this region plus one opaque
 * compartment ciphertext, without a second copy of every entity schema
 * above. Two copies would be a silent way for a backup and a blob to drift.
 */
export const shareableSnapshotFields = {
  foods: z.array(personalFoodSchema),
  foodLogs: z.array(foodLogSchema),
  weightEntries: z.array(weightEntrySchema),
  profile: profileGoalsSchema.nullable(),
  // Added v7 (fasting, M132). READ THIS BEFORE COPYING THE PATTERN ABOVE:
  // every earlier bump in this file added an OPTIONAL FIELD to an existing
  // entity, which needed no migration because a pre-bump row simply lacked the
  // key and `.optional()` accepted it. This bump adds a REQUIRED ARRAY to the
  // snapshot itself, and a v6 envelope has no `fasts` key at all, without a
  // default it would fail `snapshotSchema.safeParse` and every older backup on
  // every device would become un-importable.
  //
  // `.default([])` IS the complete v6 -> v7 forward migration ("this device had
  // no fasts, because fasts did not exist"), which is why there is no
  // `migrateSnapshotToV7` step in `migrateEnvelopeForward` to match
  // `migrateProfileToV2`. Any FUTURE change to `fastSchema`'s own fields is
  // back to the optional-field rules the comments above describe.
  fasts: z.array(fastSchema).default([]),
  // Added v11 (saved meals, M123/07). Same rule as `fasts` above (a whole new
  // entity, not an optional field on an existing one): a v10 envelope has no
  // `savedMeals` key, and `.default([])` IS the complete v10 -> v11 forward
  // migration, "this device had no saved meals, because saved meals did not
  // exist". No `migrateSnapshotToV11` step, for the identical reason there is
  // no `migrateSnapshotToV7` one. See the `NOTE (M123/07, saved meals)` block
  // in `schema.ts`.
  savedMeals: z.array(savedMealSchema).default([]),
  // Added v21 (the fasting rework). Same rule as `fasts` and `savedMeals`
  // above (a whole new entity, not an optional field on an existing one): a
  // v20 envelope has no `fastingSettings` key, and `.default(null)` IS the
  // complete v20 -> v21 forward migration, "this device had no fasting
  // routine, because a routine could not be expressed". No
  // `migrateSnapshotToV21` step, for the identical reason there is no
  // `migrateSnapshotToV11` one.
  //
  // `.nullable().default(null)` rather than an array default, because this is
  // a SINGLETON: the shape it follows is `shareIdentity`'s, one region over.
  // It sits in the SHAREABLE region because a fasting routine is a preference
  // like the profile's goals, not key material, see `snapshot-partition.ts`
  // which is where that decision is recorded and enforced.
  fastingSettings: fastingSettingsSchema.nullable().default(null),
  // Added v22 (the pantry, M233/02). Same rule as `fasts` and `savedMeals`
  // above (a whole new entity, not an optional field on an existing one): a
  // v21 envelope has no `pantryItems` key, and `.default([])` IS the complete
  // v21 -> v22 forward migration, "this device had no pantry, because a pantry
  // did not exist". No `migrateSnapshotToV22` step, for the identical reason
  // there is no `migrateSnapshotToV11` one. See the
  // `NOTE (M233/02, the pantry)` block in `schema.ts`.
  //
  // It sits in the SHAREABLE region because what is in somebody's fridge is
  // diary-adjacent content, not key material and not a trust pin, which are
  // the only two things the owner-private compartment is for. That it rides in
  // the region does not mean it MERGES: `snapshot-sync.ts` passes the local
  // side through untouched, the `fasts` stance.
  pantryItems: z.array(pantryItemSchema).default([]),
  // Added within v24 (M7 Spec 02 and Spec 06). Defaulting to [] preserves full
  // backward compatibility with v24 envelopes that lack these keys.
  bodyCheckins: z.array(bodyCheckinSchema).default([]),
  selfExperiments: z.array(selfExperimentSchema).default([]),
  // Added v23 (M235/02). Same rule as `fasts`, `savedMeals` and `pantryItems`
  // above (whole new entities, not optional fields on existing ones): a v22
  // envelope has NEITHER key, and these two `.default([])`s ARE the complete
  // v22 -> v23 forward migration, "this device had no marks and no awards,
  // because neither existed". No `migrateSnapshotToV23` step, for the identical
  // reason there is no `migrateSnapshotToV22` one. See the
  // `NOTE (M235/02, ...)` block in `schema.ts`.
  //
  // They sit in the SHAREABLE region because a mark says a day was used and an
  // award says something was achieved, neither of which is key material or a
  // trust pin, the only two things the owner-private compartment is for. See
  // `snapshot-partition.ts`, which is where that decision is recorded and
  // enforced.
  activityMarks: z.array(activityMarkSchema).default([]),
  awards: z.array(awardSchema).default([]),
} as const;

/**
 * THE OWNER-PRIVATE COMPARTMENT's plaintext: key material and trust pins.
 * This is what a grant must NEVER mean, see ADR-0002's partition amendment
 * for why a grantee holding the grantor's share private key is a cascade
 * rather than a leak.
 *
 * It stays in the BACKUP file in the clear, and that is deliberate: a backup
 * is the owner's own copy of their own device, and dropping the share key from
 * it would leave a restored device unable to open a single patient's wrap. It
 * is only the SYNCED blob that must partition, because only a blob is ever
 * handed to a second person.
 */
export const ownerPrivateRegionFields = {
  // Added v13 (clinician sharing, M160/04). Same rule as `fasts` and
  // `savedMeals` above (whole new entities, not optional fields): a v12
  // envelope has neither key, and these two defaults ARE the complete v12 ->
  // v13 forward migration, "this device had no share key, because sharing did
  // not exist". No `migrateSnapshotToV13` step, for the identical reason there
  // is no `migrateSnapshotToV11` one.
  //
  // Present here for the usual reason every field in this file is: zod STRIPS
  // unrecognized keys. Omitting these two lines would silently drop a
  // clinician's share PRIVATE KEY on every export/import and every sync
  // round-trip, and the loss would be invisible until a patient's wrap
  // stopped opening on a restored device.
  shareIdentity: shareIdentitySchema.nullable().default(null),
  sharePeers: z.array(sharePeerSchema).default([]),
  // Added v15 (research contributions, M161/03). Same rule again: a v14
  // envelope has neither key, and these two defaults ARE the complete v14 ->
  // v15 forward migration, "this device had no research identity, because
  // contributing did not exist". No `migrateSnapshotToV15` step.
  //
  // They belong in THIS object rather than the shareable one for the reason
  // ADR-0003 prohibition 3 gives: the root recomputes every pseudonym this
  // person will ever present to any study, and the enrolment list is the set
  // of studies they joined. Neither is anything a clinician grant may mean.
  researchIdentity: researchIdentitySchema.nullable().default(null),
  studyEnrolments: z.array(studyEnrolmentSchema).default([]),
} as const;

/** The shareable region as a schema, what a wire snapshot validates its diary half against. */
export const shareableSnapshotSchema = z.object(shareableSnapshotFields);

/**
 * The compartment's plaintext as a schema, what a just-decrypted compartment
 * is validated against.
 *
 * IDENTICAL TO A BACKUP'S OWNER-PRIVATE HALF AGAIN, as of v18. M187/02 made it
 * one key wider, the compartment carried `gatewayConnection` and a backup
 * deliberately did not, and M192 deleted that key along with the gateway. The
 * two are spelled as one spread rather than merged into `snapshotSchema`
 * outright, because the reason they differed is a live one: the moment
 * something belongs in the compartment and not in an export, it is added HERE
 * and the export path cannot emit it, since the shape it validates against has
 * no such field.
 *
 * A compartment sealed at v17 still carries `gatewayConnection` in its
 * plaintext. Zod STRIPS what it does not list, and here that is the intended
 * outcome for once: the key is a dead credential (see `schema.ts`'s v18 note),
 * so dropping it on the next open is the migration.
 */
export const ownerPrivateRegionSchema = z.object({ ...ownerPrivateRegionFields });

/** A BACKUP file's payload, the shareable region plus the owner-private keys a backup is allowed to carry. See above for the one it is not. */
const snapshotSchema = z.object({ ...shareableSnapshotFields, ...ownerPrivateRegionFields });

/**
 * The WRAPPER shape shared by every envelope version, schema-agnostic about
 * `data`. This is deliberately the ONLY thing `parseBackupEnvelope` validates;
 * see the ordering note on `migrateEnvelopeForward` below for why.
 */
const rawEnvelopeSchema = z.object({
  schemaVersion: z.number().int(),
  exportedAt: z.string(),
  data: z.unknown(),
});

/** A parsed-but-not-yet-migrated envelope: the version is known, the payload shape is not (yet). */
export type RawBackupEnvelope = z.infer<typeof rawEnvelopeSchema>;

// ---------------------------------------------------------------------------
// Pure serialize / parse / migrate
// ---------------------------------------------------------------------------

/** Serializes an envelope to the JSON string a download writes. Pure. */
export function serializeBackup(envelope: BackupEnvelope): string {
  return JSON.stringify(envelope);
}

/**
 * Parses a backup JSON string into a `RawBackupEnvelope`, validating ONLY the
 * version-agnostic wrapper (`schemaVersion`/`exportedAt`/`data` presence), not
 * the shape of `data` itself. Throws a clear error on anything malformed (fail
 * fast, a bad backup file must never partly import). Pure.
 *
 * ORDERING FIX (review of commit 6264322): this used to validate `data`
 * against the CURRENT, full `snapshotSchema` at parse time, which would have
 * rejected a genuinely OLDER envelope (a real pre-v2+ payload shape) before
 * `migrateEnvelopeForward` ever got a chance to upgrade it. Validating only
 * the wrapper here, and validating the migrated payload's final shape inside
 * `migrateEnvelopeForward` (AFTER the version-specific upgrade steps run),
 * means older envelopes reach the migration step instead of being
 * short-circuited by a check written for the current version.
 */
export function parseBackupEnvelope(json: string): RawBackupEnvelope {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('Invalid backup file: not valid JSON.');
  }
  const result = rawEnvelopeSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid backup file: ${result.error.issues[0]?.message ?? 'unrecognized shape'}.`);
  }
  return result.data;
}

/**
 * v1 → v2 upgrade step (M117/03): `LocalProfileGoals` gained `targetWeightKg`,
 * `trackingFocus`, and `onboardingCompletedAt`. A v1 envelope's `data.profile`
 * (when present and non-null) predates those fields, fill them with their
 * "unset" default (`null`) rather than rejecting an otherwise-valid older
 * backup. Leaves everything else untouched; a missing/null `profile` (or a
 * `data` shape that isn't even an object) passes through unchanged, so the
 * final schema validation below still catches a genuinely malformed envelope.
 *
 * The "is this even a v1 profile carrier" test is the schema below: a payload
 * that is not an object, or carries no object-valued `profile`, simply fails
 * the parse at the call site and passes through untouched.
 */
const v1ProfileCarrierSchema = z.looseObject({ profile: z.looseObject({}) });
type V1ProfileCarrier = z.infer<typeof v1ProfileCarrierSchema>;

function migrateProfileToV2(payload: V1ProfileCarrier): V1ProfileCarrier {
  return {
    ...payload,
    profile: {
      targetWeightKg: null,
      trackingFocus: null,
      onboardingCompletedAt: null,
      ...payload.profile,
    },
  };
}

/**
 * Migrates a `RawBackupEnvelope` forward to the current `SCHEMA_VERSION`,
 * validating the FINAL payload shape only AFTER any version-specific upgrade
 * steps have run (see the ordering note on `parseBackupEnvelope`). A
 * newer-than-supported envelope is rejected up front, since this build can't
 * know how to safely down-convert it. Pure.
 */
export function migrateEnvelopeForward(envelope: RawBackupEnvelope): BackupEnvelope {
  if (envelope.schemaVersion > SCHEMA_VERSION) {
    throw new Error(
      `Backup is schema v${envelope.schemaVersion}, newer than this app supports (v${SCHEMA_VERSION}). Update the app to import it.`,
    );
  }
  // Per-version upgrade steps slot in here as the schema evolves, each
  // transforming `migratedData` from the previous version's shape into the
  // next, in turn, BEFORE the final validation below.
  let migratedData = envelope.data;
  if (envelope.schemaVersion < 2) {
    const carrier = v1ProfileCarrierSchema.safeParse(migratedData);
    if (carrier.success) migratedData = migrateProfileToV2(carrier.data);
  }
  // There is deliberately no `if (envelope.schemaVersion < 8) …` step for the
  // v7 → v8 body-metrics bump (M135): it added only OPTIONAL fields to an
  // EXISTING entity, so a v7 envelope's profile simply lacks the four keys and
  // `profileGoalsSchema`'s `.nullable().optional()` accepts it as-is, the
  // absent keys already mean "never told us". Filling them with an explicit
  // `null` the way `migrateProfileToV2` had to would change nothing a reader
  // can observe. See `schema.ts`'s `NOTE (M135, body metrics)`.
  //
  // There is deliberately no `if (envelope.schemaVersion < 9) …` step for the
  // v8 → v9 micronutrient bump either, for the same reason: it added ONE
  // OPTIONAL field to the EXISTING food-log entity, so a v8 envelope's logs
  // simply lack `micronutrientsPer100g` and `foodLogSchema`'s `.optional()`
  // accepts them as-is. Filling the key with an empty object would be actively
  // WRONG here, an empty snapshot is indistinguishable from a populated one at
  // the type level, whereas an absent key is exactly "we captured nothing",
  // which is what a pre-v9 log means.
  //
  // Nor is there one for v9 → v10, which put the SAME optional field on the
  // personal-food entity: a v9 envelope's foods simply lack
  // `micronutrientsPer100g` and `personalFoodSchema`'s `.optional()` accepts
  // them as-is. Back-filling it from anywhere would be worse than useless here
  //, the only honest source for a saved food's micronutrients is the match it
  // was created from, which the envelope does not carry, and re-deriving one
  // from a live lookup would rewrite history for a food that has since been
  // edited. Absent means absent.
  //
  // Nor is there one for v10 → v11 (saved meals, M123/07), that bump is back
  // under the `fasts` rule, not the optional-field rule: `snapshotSchema`'s
  // `savedMeals: z.array(savedMealSchema).default([])` IS the complete
  // migration, exactly as it was for `fasts` at v6 → v7. A v10 envelope simply
  // has no `savedMeals` key, and `.default([])` reads that as "this device had
  // no saved meals, because saved meals did not exist", there is nothing left
  // for a per-version step to do.

  // Nor is there one for v13 -> v14 (the snapshot partition, M160/07), and
  // that one is worth a sentence because the version number moved without the
  // shape moving: the bump exists to invalidate the sync envelope's AAD for
  // pre-partition clients (`schema.ts`'s NOTE), and the BACKUP file's shape is
  // byte-for-byte unchanged. A v13 envelope is already a valid v14 one.

  // Nor is there one for v18 -> v19 (a due date not a trimester, M206): it put
  // two more OPTIONAL fields, `pregnancyDueDate` and `lactationStartDate`, on
  // the EXISTING profile entity, so a v18 envelope lacks both keys and
  // `profileGoalsSchema` accepts it as-is. There is nothing to back-fill from
  // either: a person who used to be able to say only "pregnant" never told this
  // app a date, and inventing one would report a gestation week nobody entered.

  // Nor is there one for v19 -> v20 (the eating style, M210): it put ONE more
  // OPTIONAL field, `eatingStyle`, on the EXISTING profile entity, so a v19
  // envelope lacks the key and `profileGoalsSchema` accepts it as-is. Nothing
  // is back-filled on purpose, because `deriveEatingStyle` reads a style out of the
  // goal numbers on every read, so writing a guess here would freeze a
  // derivation that is meant to follow the numbers.

  // Nor is there one for `nameTranslations` (a food's name in every
  // language, M251/03): it is ONE OPTIONAL field on four EXISTING entities,
  // added within v24 with no bump (the main-goal precedent, see `schema.ts`),
  // so an older envelope lacks the key everywhere and every schema accepts it
  // as-is. Nothing is back-filled: an older name stays in the one language it
  // arrived in, which is a milestone non-goal, not a gap.

  const result = snapshotSchema.safeParse(migratedData);
  if (!result.success) {
    throw new Error(
      `Backup migration failed: ${result.error.issues[0]?.message ?? 'payload does not match the current schema'}.`,
    );
  }
  // The v22 -> v23 step (M235/05), and the ONE upgrade step in this function
  // that runs AFTER the validation rather than before it. Every step above
  // repairs a payload the current schema would otherwise refuse; this one
  // DERIVES two tables from rows the schema has already accepted, so running
  // it on the validated value is what lets it read a typed diary instead of an
  // `unknown`. `.default([])` (spec 02) is still what makes an old file import
  // at all; this is what makes it arrive with the history it implies, rather
  // than as a device that started today.
  if (envelope.schemaVersion < GAMIFICATION_BACKFILL_SCHEMA_VERSION) {
    return {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: envelope.exportedAt,
      data: backfillSnapshotHistory(result.data),
    };
  }
  return { schemaVersion: SCHEMA_VERSION, exportedAt: envelope.exportedAt, data: result.data };
}

// ---------------------------------------------------------------------------
// Store shell: export / import
// ---------------------------------------------------------------------------

async function resolveStore(store: Store | undefined): Promise<Store> {
  return store ?? (await getPrimaryStore());
}

/**
 * Reads the full health snapshot from the primary store (deterministic order).
 *
 * THE ALLOWLIST, one line per key. It is an allowlist rather than a spread so
 * that a new entity has to be added here deliberately, the export file is the
 * one artefact a person carries off this device, and a credential that reached
 * it would leave with them. `openplate-ai` and `openplate-session` are
 * different databases entirely and there is no code path from here to either.
 */
async function readSnapshot(store?: Store): Promise<LocalStoreSnapshot> {
  return {
    foods: await listLocalFoods({ store }),
    foodLogs: await listLocalFoodLogs({ store }),
    weightEntries: await listLocalWeightEntries({ store }),
    profile: await getLocalProfileGoals({ store }),
    fasts: await listLocalFasts({ store }),
    // `peek`, not `get`: the reader that returns unset DEFAULTS would export a
    // record of nulls from a device that has never set a routine, and the sync
    // merge would then treat that as an answer competing with a peer's real
    // one. `null` here means "never set", which is what it must mean on the
    // wire too.
    fastingSettings: await peekLocalFastingSettings({ store }),
    savedMeals: await listLocalSavedMeals({ store }),
    pantryItems: await listLocalPantryItems({ store }),
    bodyCheckins: await listLocalBodyCheckins({ store }),
    selfExperiments: await listLocalSelfExperiments({ store }),
    activityMarks: await listLocalActivityMarks({ store }),
    awards: await listLocalAwards({ store }),
    shareIdentity: await getLocalShareIdentity({ store }),
    sharePeers: await listLocalSharePeers({ store }),
    researchIdentity: await getLocalResearchIdentity({ store }),
    studyEnrolments: await listLocalStudyEnrolments({ store }),
  };
}

/**
 * Whether the primary store currently holds ANY trackable data, foods, food
 * logs, weight entries, fasts, or a saved profile/goals row. This is the `hasData`
 * signal `#app/lib/backup-nudge`'s `shouldShowBackupNudge` needs to nudge a
 * device that's never exported (the population most at risk of losing its
 * only copy) WITHOUT nagging a genuinely brand-new, still-empty device that
 * has nothing to lose yet.
 */
export async function hasAnyLocalData({ store }: { store?: Store } = {}): Promise<boolean> {
  const snapshot = await readSnapshot(store);
  return (
    snapshot.foods.length > 0 ||
    snapshot.foodLogs.length > 0 ||
    snapshot.weightEntries.length > 0 ||
    // A device whose only data is a fast must not be told it has nothing to lose.
    snapshot.fasts.length > 0 ||
    // Nor one whose only data is a saved meal, it took real effort to name
    // and bundle, and losing it silently would be exactly the failure this
    // nudge exists to prevent.
    snapshot.savedMeals.length > 0 ||
    (snapshot.bodyCheckins?.length ?? 0) > 0 ||
    (snapshot.selfExperiments?.length ?? 0) > 0 ||
    // `fastingSettings` is deliberately NOT counted either, on the same
    // footing: a routine is a preference, not something a person would
    // recognise as data of theirs to lose, and counting it would fire the
    // nudge at somebody who has picked a window and logged nothing.
    //
    // `activityMarks` and `awards` are deliberately NOT counted either
    // (M235/02), and that answer is the same one `had-data.ts` gives: a mark
    // says the app was OPENED and used, not that anything was tracked. A
    // device whose only content is "you opened this seven days running" has
    // nothing a person would recognise as theirs to lose, and nudging them to
    // export it would teach them the nudge means nothing.
    //
    // `shareIdentity` and `sharePeers` are deliberately NOT counted. This
    // signal drives the backup nudge, and a key pair on its own is not
    // "trackable data" a person would recognise as theirs to lose, nagging a
    // device whose only content is a keypair would fire the nudge at someone
    // with an empty diary.
    snapshot.profile !== null
  );
}

/** Upserts every entity in a snapshot into the primary store (non-destructive). */
async function importSnapshot(snapshot: LocalStoreSnapshot, store?: Store): Promise<void> {
  for (const food of snapshot.foods) await putLocalFood(food, { store });
  // `origin: 'restore'`, and it is load-bearing: this loop writes rows the
  // person is not logging right now (a backup import, and the merge every sync
  // pull ends in). Without it a restored year of dinners would be reported to
  // the community pulse as having been eaten this afternoon.
  for (const log of snapshot.foodLogs) await putLocalFoodLog(log, { store, origin: 'restore' });
  for (const entry of snapshot.weightEntries) await putLocalWeightEntry(entry, { store });
  // The UNGUARDED put, deliberately: a restore must reproduce the file rather
  // than adjudicate it, so it may land a second open fast on a device that
  // already has one. `selectCurrentFast` picks the latest effective start and
  // the loser shows in history as "Still open" with a Remove action, nothing
  // is invented, nothing is silently dropped.
  //
  // A SYNC PULL REACHES THIS LOOP TOO, and since M240/01 (ADR-0014) it can
  // carry a fast another device started, so the second open row is no longer
  // a restore-only state. The answer is the same one, and it stays the
  // person's: `mergeSnapshots` adjudicates nothing.
  for (const fast of snapshot.fasts) await putLocalFast(fast, { store });
  for (const meal of snapshot.savedMeals) await putLocalSavedMeal(meal, { store });
  // The UPSERT, not `replaceLocalPantry`: a restore is non-destructive here
  // exactly as it is for every loop around it, so importing a file onto a
  // device that already has a shelf adds to it rather than replacing it with
  // whatever the file remembered. `replaceLocalPantry` is the SCREEN's verb,
  // for a person confirming what is on the shelf now.
  for (const item of snapshot.pantryItems) await putLocalPantryItem(item, { store });
  for (const checkin of snapshot.bodyCheckins ?? []) await putLocalBodyCheckin(checkin, { store });
  for (const experiment of snapshot.selfExperiments ?? []) await putLocalSelfExperiment(experiment, { store });
  // WRITE-ONCE, so a restore onto a device that already earned an award keeps
  // the stamp it has rather than the file's. That is the right way round: the
  // store's copy may already carry a `seenAt` the file predates, and taking the
  // file's null would show the person a note they dismissed months ago.
  for (const mark of snapshot.activityMarks) await putLocalActivityMark({ mark, store });
  for (const award of snapshot.awards) await putLocalAward({ award, store });
  // The WHOLE-RECORD write, deliberately: `putLocalFastingSettings` would
  // merge and re-stamp `updatedAt`, which would make every restore look like
  // a fresh local edit of the routine.
  if (snapshot.fastingSettings) {
    await putLocalFastingSettingsRecord(snapshot.fastingSettings, { store });
  }
  for (const peer of snapshot.sharePeers) await putLocalSharePeer(peer, { store });
  for (const enrolment of snapshot.studyEnrolments) await putLocalStudyEnrolment(enrolment, { store });
  if (snapshot.profile) await putLocalProfileGoals(snapshot.profile, { store });
  // The share identity restores like the profile row: present-or-absent, never
  // merged. A restore that dropped it would leave a clinician holding shares
  // she can no longer open, with nothing on screen to say why.
  if (snapshot.shareIdentity) await putLocalShareIdentity(snapshot.shareIdentity, { store });
  // The research identity restores like the share identity: present-or-absent,
  // never merged. Dropping it would silently re-root this person, every study
  // they already contribute to would start receiving a NEW pseudonym, which a
  // researcher reads as a second participant.
  if (snapshot.researchIdentity) await putLocalResearchIdentity(snapshot.researchIdentity, { store });
}

/** Builds a schema-versioned export envelope from the primary store's current data. */
export async function exportBackup({ store, now }: { store?: Store; now?: () => Date } = {}): Promise<BackupEnvelope> {
  const clock = now ?? (() => new Date());
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: clock().toISOString(),
    data: await readSnapshot(store),
  };
}

/**
 * Imports a (possibly older-version) envelope into the primary store, migrating
 * it forward first. Upsert semantics: existing rows with matching ids are
 * overwritten, others are added, a restore into a fresh store is exact, and a
 * restore into a populated store merges.
 */
export async function importBackup(envelope: BackupEnvelope, { store }: { store?: Store } = {}): Promise<void> {
  const migrated = migrateEnvelopeForward(envelope);
  await importSnapshot(migrated.data, store);
}

/** Parses a backup JSON string and restores it into the primary store. Returns the migrated envelope. */
export async function restoreBackup(json: string, { store }: { store?: Store } = {}): Promise<BackupEnvelope> {
  const migrated = migrateEnvelopeForward(parseBackupEnvelope(json));
  await importSnapshot(migrated.data, store);
  return migrated;
}

// ---------------------------------------------------------------------------
// Backup nudge: last-export tracking (copy/placement is spec 08's job)
// ---------------------------------------------------------------------------

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Whole days between an export instant and `now`; null when never exported. Pure. */
export function computeDaysSinceExport(lastExportMs: number | null, nowMs: number): number | null {
  if (lastExportMs === null) return null;
  return Math.max(0, Math.floor((nowMs - lastExportMs) / MS_PER_DAY));
}

/** The last-export instant as it comes back off the store, a TinyBase value, not yet an epoch-ms. */
const lastExportValueSchema = z.number();

/** Records that the user has just exported a backup (stamps the last-export instant). */
export async function markExported({ store, now }: { store?: Store; now?: () => number } = {}): Promise<void> {
  const clock = now ?? Date.now;
  (await resolveStore(store)).setValue(LAST_EXPORT_VALUE, clock());
}

/** The epoch-ms of the last export, or null when the user has never exported. */
export async function getLastExportAt({ store }: { store?: Store } = {}): Promise<number | null> {
  const value = lastExportValueSchema.safeParse((await resolveStore(store)).getValue(LAST_EXPORT_VALUE));
  return value.success ? value.data : null;
}

/**
 * Whole days since the last backup export, or null when never exported, the
 * datum the spec-08 nudge banner ("you have N days of un-exported data") reads.
 */
export async function daysSinceExport({ store, now }: { store?: Store; now?: () => number } = {}): Promise<
  number | null
> {
  const clock = now ?? Date.now;
  return computeDaysSinceExport(await getLastExportAt({ store }), clock());
}

// ---------------------------------------------------------------------------
// Backup nudge: "days since data first existed" (M123/01 item 4)
// ---------------------------------------------------------------------------

/**
 * Whole days between the instant this device first held data and `now`; null
 * when the device never has (or its marker is unreadable). Pure.
 *
 * Deliberately identical in shape to `computeDaysSinceExport`, same floor-to-
 * whole-days rounding, same `Math.max(0, …)` clamp against a clock that has
 * moved backwards, and the same null-means-"no instant to measure from"
 * semantics. The two feed one comparison against
 * `BACKUP_NUDGE_THRESHOLD_DAYS`, so they must not round differently.
 */
export function computeDaysSinceFirstData(firstDataMs: number | null, nowMs: number): number | null {
  if (firstDataMs === null) return null;
  return Math.max(0, Math.floor((nowMs - firstDataMs) / MS_PER_DAY));
}

/**
 * Whole days since this device first held data, or null when it never has ,
 * the datum `shouldShowBackupNudge` measures a NEVER-EXPORTED device against,
 * in place of the `daysSinceExport` it has no value for.
 *
 * Reads `getFirstDataAt`, which lives in the store's VALUES partition and so
 * survives the tables wipe this spec exists to contain, meaning a device that
 * just lost its tables still reports the true age of its data, not zero.
 */
export async function daysSinceFirstData({ store, now }: { store?: Store; now?: () => number } = {}): Promise<
  number | null
> {
  const clock = now ?? Date.now;
  return computeDaysSinceFirstData(await getFirstDataAt({ store }), clock());
}
