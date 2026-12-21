/**
 * THE SNAPSHOT PARTITION (`openplate-core` ADR-0002, "The snapshot is
 * partitioned, amendment, 2026-08-27").
 *
 * The device's snapshot is formally two regions, and this module is the one
 * place that says which key belongs to which:
 *
 *  - **the shareable region**, diary and preferences. This is what a
 *    clinician grant means.
 *  - **the owner-private compartment**, key material and trust pins. This is
 *    what a grant must never mean.
 *
 * A share is full-DEK and the blob is the WHOLE snapshot, so anything left in
 * the shareable region is disclosed to every grantee. Leaving the owner's
 * share PRIVATE key there was a CASCADE rather than a leak: a grantee holding
 * it can open every wrap addressed to that grantor, reaching people who made
 * no trust decision about the recipient.
 *
 * ── The map fails CLOSED, and that is the whole design ────────────────────
 *
 * {@link SNAPSHOT_KEY_REGIONS} classifies EVERY `LocalStoreSnapshot` key, and
 * an unclassified key is an ERROR, never a default to `shared`. Two gates
 * enforce it: `satisfies Record<keyof LocalStoreSnapshot, SnapshotRegion>`
 * fails the typecheck when a key is added and not classified, and
 * {@link classifySnapshotKey} throws at runtime, which is what
 * `tests/unit/snapshot-partition.test.ts` drives from a fully populated
 * fixture built by the REAL snapshot builder.
 *
 * That test replaces a one-time audit, because a point-in-time audit of a
 * moving structure is stale the day the structure moves, and this one proved
 * it inside a single milestone, on the same day: spec 01's gate passed while
 * the snapshot held only diary data, and spec 04 put a private key into it
 * hours later.
 *
 * ── What is LOCAL and what is WIRE ───────────────────────────────────────
 *
 * `LocalStoreSnapshot` carries both regions in the clear. That is correct: it
 * is the device's own store and its own backup file, and stripping the share
 * key from a backup would leave a restored device unable to open a single
 * patient's wrap. Only the SYNCED shape ({@link SyncedSnapshot}) partitions,
 * because only a blob is ever handed to a second person.
 *
 * ONE key used to break that symmetry: `gatewayConnection` (M187/02) held a
 * gateway member token, which is a provider credential rather than this app's
 * own key material, so it synced and was never exported. M192 deleted it with
 * the gateway, and the two regions line up again. The asymmetry is worth
 * remembering rather than forgetting: the next key that is a credential
 * somebody else issued belongs on the same footing.
 */
import { z } from 'zod';
import type { LocalStoreSnapshot } from '#app/lib/local-store';
import {
  DELETE_JOURNAL_TAG_BY_TABLE,
  entityKey,
  RESEARCH_IDENTITY_ROW_ID,
  SHARE_IDENTITY_ROW_ID,
  SHARE_IDENTITY_TABLE,
  SHARE_PEERS_TABLE,
  STUDY_ENROLMENTS_TABLE,
} from '#app/lib/local-store/schema';

/** Which side of the partition a snapshot key sits on. There is no third value and no "unknown", absent means fail. */
export type SnapshotRegion = 'shared' | 'owner-private';

/**
 * THE CLASSIFICATION MAP, frozen, total, and fail-closed.
 *
 * Adding a key to `LocalStoreSnapshot` without adding it here is a TYPE ERROR
 * (`satisfies`) and a RED TEST (`classifySnapshotKey` throws). Both are
 * deliberate: the decision "may a clinician read this?" is a human one, and
 * the cost of getting it wrong by omission is disclosure.
 *
 * `owner-private` today is ADR-0002's two, the account's own share key pair,
 * and the peer keys pinned by a passed fingerprint ceremony, plus ADR-0003's
 * two. The pinned peer list is the second half of the cascade: it hands every
 * grantee a subset of the care graph that §9.2 only admits the SERVER learns.
 *
 * ADR-0003's two are here for the same shape of reason, one recipient class
 * over. `researchIdentity` holds the PSEUDONYM ROOT, and a grantee who learned
 * it could recompute this person's pseudonym in every study they will ever
 * join, the unlinkability the research design turns on (prohibition 3).
 * `studyEnrolments` is which studies they joined, which is health data even
 * though the keys in it are public.
 */
export const SNAPSHOT_KEY_REGIONS = {
  foods: 'shared',
  foodLogs: 'shared',
  weightEntries: 'shared',
  profile: 'shared',
  // A fast (M132), MERGED across devices since M240/01 (ADR-0014). `shared`
  // has never been about the merge: it decides whether a clinician holding a
  // grant may read the row, and a fast is diary content exactly like a meal.
  fasts: 'shared',
  // The fasting ROUTINE (the fasting rework). `shared`, and the reasoning is
  // the profile row's, not the fasts' beside it: a routine is a preference in
  // the same class as a carb ceiling, which this map has always classified
  // `shared`, so a clinician holding a grant reads "16:8 from 20:00" exactly
  // as she already reads the person's goals. There is no key material in it
  // and no trust pin, which are the only two things the compartment is for.
  fastingSettings: 'shared',
  savedMeals: 'shared',
  // What is in the fridge (M233/02). `shared`, and the reasoning is the
  // `savedMeals` row's rather than the compartment's: there is no key material
  // in it and no trust pin, which are the only two things `owner-private` is
  // for, and a clinician holding a grant reading "eggs, butter, spinach" is
  // reading the same class of fact as the diary she was granted.
  //
  // `shared` decides DISCLOSURE, never merge, and the merge answer changed
  // twice without this line moving: the pantry was passed through from the
  // local side until M240/02 (ADR-0015) and is merged now.
  pantryItems: 'shared',
  // Daily gut, urine, and symptom check-ins plus user-defined N=1 self-experiments
  // (M7 Spec 02 and Spec 06). `shared` means included in an explicit whole-diary
  // clinician share grant (ADR-0002), not key material. Shared Family Vaults
  // (Spec 03) use a separate household key and never read these personal tables.
  bodyCheckins: 'shared',
  selfExperiments: 'shared',
  // The activity marks and the awards (M235/02). `shared`, and the reasoning is
  // the pantry's one row up: there is no key material in either and no trust
  // pin, which are the only two things `owner-private` is for, and a clinician
  // holding a grant already reads the diary DAYS these marks summarise. A mark
  // says "this day was used", which is strictly less than the meals she can
  // already see on it.
  //
  // `shared` decides DISCLOSURE, never merge. Both tables are whole-record
  // last-write-wins per row id, which is safe here because every row is written
  // once and never updated, so two devices never contend for one.
  activityMarks: 'shared',
  awards: 'shared',
  shareIdentity: 'owner-private',
  sharePeers: 'owner-private',
  researchIdentity: 'owner-private',
  studyEnrolments: 'owner-private',
} as const satisfies Record<keyof LocalStoreSnapshot, SnapshotRegion>;

/** The snapshot keys the map assigns to `region`. Derived from the map, so the map is what moves a key. */
// `-?` is kept although no key is optional today. It was needed while
// `gatewayConnection` was `?:` (M187/02 to M192), and without it a mapped
// type's value for an optional key includes `undefined`, which `Pick` rejects
// outright, a compile error several files away from the `?:` that caused it.
type KeysInRegion<TRegion extends SnapshotRegion> = {
  [TKey in keyof LocalStoreSnapshot]-?: (typeof SNAPSHOT_KEY_REGIONS)[TKey] extends TRegion ? TKey : never;
}[keyof LocalStoreSnapshot];

/** The diary-and-preferences half, everything a grant is allowed to mean. */
export type ShareableSnapshot = Pick<LocalStoreSnapshot, KeysInRegion<'shared'>>;

/** The compartment's plaintext, key material and trust pins, never disclosed by a share. */
export type OwnerPrivateRegion = Pick<LocalStoreSnapshot, KeysInRegion<'owner-private'>>;

/** The compartment on a device that has generated no share key and pinned no peer. */
export const EMPTY_OWNER_PRIVATE_REGION: OwnerPrivateRegion = {
  shareIdentity: null,
  sharePeers: [],
  researchIdentity: null,
  studyEnrolments: [],
};

/**
 * Every row in a region, as the DELETE JOURNAL would name it: `sharePeer:12`.
 *
 * The compartment is sealed and pushed WHOLE, so the wire carries no removal
 * of its own for any row inside it: a plaintext that stopped naming a pinned
 * peer IS the removal. That makes "this region is smaller than the one this
 * session last read" the only observable event, and it has two causes, a
 * person un-pinning a peer and a browser evicting the table, which the bytes
 * cannot tell apart. These keys are what lets the journal tell them apart
 * (`private-store.ts`), and they are spelled by {@link DELETE_JOURNAL_TAG_BY_TABLE}
 * so the seal reads exactly the strings the delete verbs write.
 *
 * PURE, and a list rather than a set: the caller decides what to do with it,
 * and every caller so far wants to subtract one list from another.
 *
 * The research identity is in it too, under a tag no verb can ever write.
 * That is not an oversight: nothing removes the pseudonym root, so its
 * absence from a region this session once read is ALWAYS an eviction, and a
 * key that can never be journalled is exactly how that is said. Re-pseudonymising
 * somebody in every study they have ever joined is the one loss here with no
 * recovery at all.
 */
export function ownerPrivateRegionKeys(region: OwnerPrivateRegion): string[] {
  const keys: string[] = [];
  if (region.shareIdentity !== null) {
    keys.push(entityKey(DELETE_JOURNAL_TAG_BY_TABLE[SHARE_IDENTITY_TABLE], SHARE_IDENTITY_ROW_ID));
  }
  for (const peer of region.sharePeers) keys.push(entityKey(DELETE_JOURNAL_TAG_BY_TABLE[SHARE_PEERS_TABLE], peer.id));
  if (region.researchIdentity !== null) keys.push(entityKey(RESEARCH_IDENTITY_JOURNAL_TAG, RESEARCH_IDENTITY_ROW_ID));
  for (const enrolment of region.studyEnrolments) {
    keys.push(entityKey(DELETE_JOURNAL_TAG_BY_TABLE[STUDY_ENROLMENTS_TABLE], enrolment.id));
  }
  return keys;
}

/**
 * The tag the pseudonym root would carry if anything could delete it.
 *
 * Written here rather than in `DELETE_JOURNAL_TAG_BY_TABLE`, which is the map
 * of tables WITH a delete verb, and this table has none. The one spelling risk
 * a second literal usually carries, a writer and a reader drifting apart, does
 * not exist for a key nothing ever writes.
 */
const RESEARCH_IDENTITY_JOURNAL_TAG = 'researchIdentity';

/**
 * The sealed compartment, as it rides inside the snapshot on the wire.
 *
 * Base64 rather than `Uint8Array` for the same reason `LocalShareIdentity`'s
 * halves are: the payload is JSON, and a typed array round-trips through JSON
 * as an object of numeric keys.
 *
 * **This needs no protocol change.** `PROTOCOL.md` §3.2 already declares
 * everything inside `snapshot` opaque to the protocol, so a nested ciphertext
 * field violates nothing.
 */
export interface SealedPrivateStore {
  /** `iv || AES-256-GCM(CDK, plaintext, aad)`, the compartment itself. Opaque to every grantee. */
  ciphertext: string;
  /** Slot 1: the CDK wrapped under `K_pp` (HKDF of the Argon2id hash, `PRIVATE_STORE_KEK`). Rewrapped by a passphrase change. */
  cdkWrapPassphrase: string;
  /** Slot 2: the CDK wrapped under `K_pr` (HKDF of the recovery code, `PRIVATE_STORE_RECOVERY_KEK`). The second, independent door. */
  cdkWrapRecovery: string;
}

/**
 * The snapshot AS SYNCED: the shareable region, plus one opaque compartment.
 *
 * The owner-private keys are structurally absent, not empty, absent, so
 * there is no code path that can populate them on the wire by accident.
 */
export interface SyncedSnapshot extends ShareableSnapshot {
  /** `null` on a device whose compartment has never been established (no share key, or an account created before the partition). */
  privateStore: SealedPrivateStore | null;
}

/** The compartment's own wire shape. Exported so the wire parser and the tests read one definition. */
export const sealedPrivateStoreSchema = z.object({
  ciphertext: z.string(),
  cdkWrapPassphrase: z.string(),
  cdkWrapRecovery: z.string(),
});

/**
 * A pulled payload, seen only as "something that may carry a compartment".
 *
 * `looseObject` because the rest of the snapshot is validated by the BACKUP
 * migration chain (`local-store-bridge.ts`), this reads the one key that
 * chain knows nothing about, without a second copy of every entity schema.
 */
const privateStoreCarrierSchema = z.looseObject({
  privateStore: sealedPrivateStoreSchema.nullable().default(null),
});

/**
 * Reads the sealed compartment off a raw pulled snapshot.
 *
 * @throws when a compartment is present but malformed. Deliberately not a
 * silent `null`: a `null` would make the next push OVERWRITE the damaged
 * compartment with an empty one, destroying the account's share keys to hide
 * a parse error.
 */
export function readSealedPrivateStore({ snapshot }: { snapshot: unknown }): SealedPrivateStore | null {
  return privateStoreCarrierSchema.parse(snapshot).privateStore;
}

/**
 * Re-emits a pulled snapshot carrying a DIFFERENT sealed compartment, leaving
 * every other key exactly as it arrived.
 *
 * The rewrap path is not a sync cycle and must not decide anything about the
 * diary, so the payload is passed through by spread rather than rebuilt from a
 * shape this build understands, a peer on a newer schema must get its own
 * fields back untouched.
 */
export function replaceSealedPrivateStore({ snapshot, sealed }: { snapshot: unknown; sealed: SealedPrivateStore }) {
  return { ...privateStoreCarrierSchema.parse(snapshot), privateStore: sealed };
}

/**
 * Which region a snapshot key belongs to.
 *
 * @throws when the key is not in {@link SNAPSHOT_KEY_REGIONS}. ABSENT MEANS
 * FAIL, never means shared, a field nobody has classified must stop the sync,
 * not quietly become part of what a clinician can read.
 */
export function classifySnapshotKey(key: string): SnapshotRegion {
  // Entry iteration rather than an index: indexing this frozen map would need
  // it widened to a string dictionary, which throws away the very literal
  // types `KeysInRegion` reads to build the two region types.
  for (const [classified, region] of Object.entries(SNAPSHOT_KEY_REGIONS)) {
    if (classified === key) return region;
  }
  throw new Error(
    `snapshot key "${key}" is not classified in SNAPSHOT_KEY_REGIONS, classify it as 'shared' or 'owner-private' (openplate-core ADR-0002)`,
  );
}

/** The two halves a snapshot splits into. */
export interface SnapshotPartition {
  shareable: ShareableSnapshot;
  ownerPrivate: OwnerPrivateRegion;
}

/**
 * Splits a device snapshot into its two regions, DRIVEN BY THE MAP.
 *
 * Written as a loop over the snapshot's actual keys rather than a destructure
 * of the ones this build happens to know: a rest-destructure would let a newly
 * added key ride into the shareable half silently, which is the exact failure
 * the map exists to prevent. Here an unknown key throws instead.
 */
export function partitionSnapshot(snapshot: LocalStoreSnapshot): SnapshotPartition {
  // THE FAIL-CLOSED GUARD, and it runs over the snapshot's ACTUAL keys rather
  // than the ones this build knows about. A key nobody has classified stops
  // the sync here, before either region is built, it never becomes part of
  // what a clinician can read by default.
  for (const key of Object.keys(snapshot)) classifySnapshotKey(key);

  const { foods, foodLogs, weightEntries, profile, fasts, fastingSettings, savedMeals, pantryItems } = snapshot;
  const { activityMarks, awards } = snapshot;
  const bodyCheckins = snapshot.bodyCheckins ?? [];
  const selfExperiments = snapshot.selfExperiments ?? [];
  const { shareIdentity, sharePeers, researchIdentity, studyEnrolments } = snapshot;
  // Written out name by name, and the two literals are the type-level half of
  // the same guard: move a key between regions in the map above, or add one,
  // and these stop compiling until a human has put it on a side.
  return {
    shareable: {
      foods,
      foodLogs,
      weightEntries,
      profile,
      fasts,
      fastingSettings,
      savedMeals,
      pantryItems,
      bodyCheckins,
      selfExperiments,
      activityMarks,
      awards,
    },
    ownerPrivate: { shareIdentity, sharePeers, researchIdentity, studyEnrolments },
  };
}

/**
 * Puts the two regions back together into the shape the local store writes.
 *
 * The inverse of {@link partitionSnapshot}, and the only way owner-private
 * material re-enters a full snapshot, so a merged blob cannot reach the
 * device's importer without a compartment having been opened for it.
 *
 * The shared half is destructured NAME BY NAME rather than spread, and that is
 * load-bearing twice over. At the live call site `shareable` is a
 * `SyncedSnapshot`, which also carries the sealed compartment, a spread would
 * copy that ciphertext into the object handed to the local store's importer.
 * And a literal fails the typecheck the moment the map moves a key or gains
 * one, which is the same fail-closed pressure {@link classifySnapshotKey}
 * applies at runtime.
 */
export function recomposeSnapshot({ shareable, ownerPrivate }: SnapshotPartition): LocalStoreSnapshot {
  const { foods, foodLogs, weightEntries, profile, fasts, fastingSettings, savedMeals, pantryItems } = shareable;
  const { activityMarks, awards } = shareable;
  const bodyCheckins = shareable.bodyCheckins ?? [];
  const selfExperiments = shareable.selfExperiments ?? [];
  return {
    foods,
    foodLogs,
    weightEntries,
    profile,
    fasts,
    fastingSettings,
    savedMeals,
    pantryItems,
    bodyCheckins,
    selfExperiments,
    activityMarks,
    awards,
    ...ownerPrivate,
  };
}

// A compartment plaintext is validated by `compartment-kind.ts`'s
// `parseCompartmentPlaintext` (M164/02), which does the same schema parse and
// additionally refuses the OTHER kind of compartment. The one-line wrapper
// that used to live here was replaced by it rather than layered over it: a
// second entry point that skipped the kind check is exactly the drift the
// shared helper exists to prevent.
