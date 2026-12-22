/**
 * Household Vault UI actions (M7 Spec 03, ADR-0011).
 *
 * Composition root for `/household`: combines the unlocked `SyncVault`,
 * this account's P-256 share identity (`ensureShareIdentity`), and the pure
 * `H_DEK` E2EE helpers in `household-vault.ts`. Personal diary keys (`vault.dek`)
 * are NEVER wrapped into a household or mixed with `H_DEK`.
 */
import {
  getLocalShareIdentity,
  listLocalSharePeers,
  putLocalSharePeer,
} from '#app/lib/local-store';
import { base64ToBytes, bytesToBase64 } from './engine/crypto/base64';
import { generateDek } from './engine/crypto/dek-wrap';
import {
  SHARE_PUBLIC_KEY_BYTES,
  shareFingerprintMatchesTyped,
  shareKeyFingerprint,
} from './engine/crypto/share-wrap';
import { ENVELOPE_VERSION } from './engine/protocol';
import type { HouseholdSummary, SurfaceRead } from './engine/client/http-client';
import {
  buildHouseholdAllergyProfiles,
  clearCachedHouseholdAllergies,
  createEmptyHouseholdPayload,
  decryptHouseholdPayload,
  encryptHouseholdPayload,
  unwrapHouseholdDekAsRecipient,
  wrapHouseholdDekForRecipient,
  writeCachedHouseholdAllergies,
  type HouseholdVaultPayload,
} from './household-vault';
import { ensureShareIdentity } from './share-actions';
import { markSyncPending, syncNow } from './sync-actions';
import { getSyncVault, type SyncVault } from './sync-session';

function requireVault(operation: string): SyncVault {
  const vault = getSyncVault();
  if (vault === null) throw new Error(`${operation} called without an open sync session`);
  return vault;
}

export interface OpenedHouseholdVault {
  household: HouseholdSummary;
  blobVersion: number;
  keyVersion: number;
  payload: HouseholdVaultPayload;
}

export type InviteHouseholdMemberOutcome =
  | { status: 'added' }
  | { status: 'invalid-key' }
  | { status: 'fingerprint-mismatch' }
  | { status: 'conflict'; reason: string }
  | { status: 'forbidden' }
  | { status: 'not-found' };

export type RemoveHouseholdMemberOutcome =
  | { status: 'removed'; newKeyVersion: number; newBlobVersion: number | null }
  | { status: 'missing-member-keys'; missingAccountIds: number[] }
  | { status: 'conflict'; reason: string }
  | { status: 'forbidden' }
  | { status: 'not-found' };

export type SaveHouseholdVaultOutcome =
  | { status: 'saved'; newVersion: number; keyVersion: number }
  | { status: 'conflict' }
  | { status: 'key-rotation-required' };

async function readOwnIdentityBytes(): Promise<{
  publicKeyRaw: Uint8Array;
  privateKeyPkcs8: Uint8Array;
  fingerprint: string;
}> {
  await ensureShareIdentity();
  const identity = await getLocalShareIdentity();
  if (identity === null) throw new Error('share identity unavailable');
  const publicKeyRaw = base64ToBytes(identity.publicKeyRaw);
  const privateKeyPkcs8 = base64ToBytes(identity.privateKeyPkcs8);
  const fingerprint = await shareKeyFingerprint(publicKeyRaw);
  return { publicKeyRaw, privateKeyPkcs8, fingerprint };
}

function updateAllergyCache(household: HouseholdSummary, payload: HouseholdVaultPayload): void {
  writeCachedHouseholdAllergies({
    householdId: household.id,
    householdName: household.name,
    profiles: buildHouseholdAllergyProfiles(payload),
    updatedAt: payload.updatedAt,
  });
}

/** Lists all households this account belongs to, or `unavailable` if `SYNC_HOUSEHOLDS` is off. */
export async function loadHouseholds(): Promise<SurfaceRead<HouseholdSummary[]>> {
  const vault = requireVault('loadHouseholds');
  return vault.http.listHouseholds();
}

/** Creates a brand-new encrypted household with a dedicated random `H_DEK` wrapped to the owner. */
export async function createNewHousehold(name: string): Promise<SurfaceRead<OpenedHouseholdVault>> {
  const vault = requireVault('createNewHousehold');
  const own = await readOwnIdentityBytes();
  const householdDek = generateDek();
  const wrappedSelf = await wrapHouseholdDekForRecipient({
    householdDek,
    recipientPublicKeyRaw: own.publicKeyRaw,
  });
  const created = await vault.http.createHousehold({
    name: name.trim(),
    wrappedHouseholdDek: wrappedSelf,
    recipientKeyFingerprint: own.fingerprint,
  });
  if (created.status === 'unavailable') return { status: 'unavailable' };

  const initialPayload = createEmptyHouseholdPayload(Date.now());
  const ciphertext = await encryptHouseholdPayload({
    payload: initialPayload,
    householdDek,
    householdId: created.value.id,
    keyVersion: created.value.keyVersion,
  });
  const pushed = await vault.http.pushHouseholdBlob({
    householdId: created.value.id,
    baseVersion: 0,
    keyVersion: created.value.keyVersion,
    envelopeVersion: ENVELOPE_VERSION,
    ciphertext,
  });
  const blobVersion = pushed.status === 'accepted' ? pushed.newVersion : 0;
  updateAllergyCache(created.value, initialPayload);
  return {
    status: 'available',
    value: {
      household: created.value,
      blobVersion,
      keyVersion: created.value.keyVersion,
      payload: initialPayload,
    },
  };
}

/** Pulls and decrypts the active household vault blob using this member's wrapped `H_DEK`. */
export async function openHouseholdVault(household: HouseholdSummary): Promise<SurfaceRead<OpenedHouseholdVault>> {
  const vault = requireVault('openHouseholdVault');
  const own = await readOwnIdentityBytes();
  const pulled = await vault.http.getHouseholdBlob(household.id);
  if (pulled.status === 'unavailable') return { status: 'unavailable' };

  const householdDek = await unwrapHouseholdDekAsRecipient({
    wrap: pulled.value.myWrappedHouseholdDek,
    privateKeyPkcs8: own.privateKeyPkcs8,
    ownPublicKeyRaw: own.publicKeyRaw,
  });

  if (pulled.value.blob === null) {
    const empty = createEmptyHouseholdPayload(Date.now());
    updateAllergyCache(household, empty);
    return {
      status: 'available',
      value: {
        household,
        blobVersion: 0,
        keyVersion: pulled.value.keyVersion,
        payload: empty,
      },
    };
  }

  const payload = await decryptHouseholdPayload({
    ciphertext: pulled.value.blob.ciphertext,
    householdDek,
    householdId: household.id,
    keyVersion: pulled.value.blob.keyVersion,
  });
  updateAllergyCache(household, payload);
  return {
    status: 'available',
    value: {
      household,
      blobVersion: pulled.value.blob.version,
      keyVersion: pulled.value.keyVersion,
      payload,
    },
  };
}

/** Encrypts and pushes an updated `HouseholdVaultPayload` with optimistic CAS. */
export async function saveHouseholdVault({
  household,
  baseVersion,
  keyVersion,
  payload,
}: {
  household: HouseholdSummary;
  baseVersion: number;
  keyVersion: number;
  payload: HouseholdVaultPayload;
}): Promise<SaveHouseholdVaultOutcome> {
  const vault = requireVault('saveHouseholdVault');
  const own = await readOwnIdentityBytes();
  const householdDek = await unwrapHouseholdDekAsRecipient({
    wrap: household.myWrappedHouseholdDek,
    privateKeyPkcs8: own.privateKeyPkcs8,
    ownPublicKeyRaw: own.publicKeyRaw,
  });
  const stamped: HouseholdVaultPayload = { ...payload, updatedAt: Date.now() };
  const ciphertext = await encryptHouseholdPayload({
    payload: stamped,
    householdDek,
    householdId: household.id,
    keyVersion,
  });
  const result = await vault.http.pushHouseholdBlob({
    householdId: household.id,
    baseVersion,
    keyVersion,
    envelopeVersion: ENVELOPE_VERSION,
    ciphertext,
  });
  if (result.status === 'accepted') {
    updateAllergyCache(household, stamped);
    return { status: 'saved', newVersion: result.newVersion, keyVersion: result.keyVersion };
  }
  if (result.status === 'key-rotation-required') return { status: 'key-rotation-required' };
  return { status: 'conflict' };
}

/**
 * Adds an adult member to the household after verifying their typed 12-char
 * Crockford fingerprint against their 65-byte P-256 public key (ADR-0011 + ADR-0002).
 */
export async function inviteHouseholdMember({
  household,
  accountId,
  publicKeyBase64,
  typedFingerprint,
  label,
}: {
  household: HouseholdSummary;
  accountId: number;
  publicKeyBase64: string;
  typedFingerprint: string;
  label: string | null;
}): Promise<InviteHouseholdMemberOutcome> {
  const vault = requireVault('inviteHouseholdMember');
  let peerPublicKeyRaw: Uint8Array;
  try {
    peerPublicKeyRaw = base64ToBytes(publicKeyBase64.trim());
  } catch {
    return { status: 'invalid-key' };
  }
  if (peerPublicKeyRaw.byteLength !== SHARE_PUBLIC_KEY_BYTES) {
    return { status: 'invalid-key' };
  }
  const computedFingerprint = await shareKeyFingerprint(peerPublicKeyRaw);
  if (!shareFingerprintMatchesTyped({ typed: typedFingerprint, fingerprint: computedFingerprint })) {
    return { status: 'fingerprint-mismatch' };
  }

  const own = await readOwnIdentityBytes();
  const householdDek = await unwrapHouseholdDekAsRecipient({
    wrap: household.myWrappedHouseholdDek,
    privateKeyPkcs8: own.privateKeyPkcs8,
    ownPublicKeyRaw: own.publicKeyRaw,
  });
  const wrappedForPeer = await wrapHouseholdDekForRecipient({
    householdDek,
    recipientPublicKeyRaw: peerPublicKeyRaw,
  });

  const added = await vault.http.addHouseholdMember({
    householdId: household.id,
    accountId,
    wrappedHouseholdDek: wrappedForPeer,
    recipientKeyFingerprint: computedFingerprint,
  });
  if (added.status !== 'added') return added;

  // Pin peer's verified public key locally so future `H_DEK` rotations can re-wrap for them.
  await putLocalSharePeer({
    id: String(accountId),
    accountId,
    publicKeyRaw: bytesToBase64(peerPublicKeyRaw),
    label: label?.trim() || null,
    createdAt: Date.now(),
  });
  markSyncPending();
  await syncNow();
  return { status: 'added' };
}

/**
 * Removes an adult member and atomically rotates `H_DEK` to `keyVersion + 1`,
 * wrapping the fresh key only for the remaining members and re-encrypting the
 * shared household blob (ADR-0011 prohibition 2).
 */
export async function removeHouseholdMemberAndRotate({
  household,
  targetAccountId,
  currentPayload,
}: {
  household: HouseholdSummary;
  targetAccountId: number;
  currentPayload: HouseholdVaultPayload;
}): Promise<RemoveHouseholdMemberOutcome> {
  const vault = requireVault('removeHouseholdMemberAndRotate');
  const own = await readOwnIdentityBytes();
  const remaining = household.members.filter((member) => member.accountId !== targetAccountId);
  const pinnedPeers = await listLocalSharePeers();
  const peerById = new Map(pinnedPeers.map((peer) => [peer.accountId, peer]));

  const missingAccountIds: number[] = [];
  const nextDek = generateDek();
  const rotatedWraps: Array<{
    accountId: number;
    wrappedHouseholdDek: Uint8Array;
    recipientKeyFingerprint: string;
  }> = [];

  for (const member of remaining) {
    if (member.accountId === vault.accountId) {
      rotatedWraps.push({
        accountId: member.accountId,
        wrappedHouseholdDek: await wrapHouseholdDekForRecipient({
          householdDek: nextDek,
          recipientPublicKeyRaw: own.publicKeyRaw,
        }),
        recipientKeyFingerprint: own.fingerprint,
      });
      continue;
    }
    const pinned = peerById.get(member.accountId);
    if (!pinned) {
      missingAccountIds.push(member.accountId);
      continue;
    }
    const peerPub = base64ToBytes(pinned.publicKeyRaw);
    const peerFp = await shareKeyFingerprint(peerPub);
    rotatedWraps.push({
      accountId: member.accountId,
      wrappedHouseholdDek: await wrapHouseholdDekForRecipient({
        householdDek: nextDek,
        recipientPublicKeyRaw: peerPub,
      }),
      recipientKeyFingerprint: peerFp,
    });
  }

  if (missingAccountIds.length > 0) {
    return { status: 'missing-member-keys', missingAccountIds };
  }

  const nextKeyVersion = household.keyVersion + 1;
  const rotatedCiphertext = await encryptHouseholdPayload({
    payload: { ...currentPayload, updatedAt: Date.now() },
    householdDek: nextDek,
    householdId: household.id,
    keyVersion: nextKeyVersion,
  });

  return vault.http.removeHouseholdMember({
    householdId: household.id,
    accountId: targetAccountId,
    rotatedWraps,
    envelopeVersion: ENVELOPE_VERSION,
    rotatedCiphertext,
  });
}

/** Transfers household ownership to another adult member. */
export async function transferHouseholdOwner({
  householdId,
  newOwnerAccountId,
}: {
  householdId: number;
  newOwnerAccountId: number;
}) {
  const vault = requireVault('transferHouseholdOwner');
  return vault.http.transferHouseholdOwnership({ householdId, newOwnerAccountId });
}

/** Dissolves the household (owner only) and clears the local allergy cache. */
export async function dissolveHouseholdVault(householdId: number): Promise<boolean> {
  const vault = requireVault('dissolveHouseholdVault');
  const dissolved = await vault.http.dissolveHousehold(householdId);
  if (dissolved) clearCachedHouseholdAllergies();
  return dissolved;
}
