/**
 * Wave 2 Shared Household Vault client contract & E2EE helpers
 * (M7 Spec 03, ADR-0011).
 *
 * Strictly bounds what enters the shared household encrypted blob:
 *   - shared pantry/fridge items
 *   - shared recipes
 *   - shared shopping list
 *   - household allergy & life-phase matrix (including parent-owned dependent
 *     child profiles, NEVER child login accounts or emails!)
 *
 * Personal food logs, weight entries, fasts, and daily stool/urine/symptom
 * check-ins NEVER appear in `HouseholdVaultPayload`.
 */
import { z } from 'zod';
import { ALLERGENS, type Allergen } from '#app/services/vision/schema';
import { PANTRY_CATEGORIES, PANTRY_UNITS } from '#app/services/vision';
import type { LocalPantryItem, ReproductiveStatus } from '#app/lib/local-store/schema';
import type { HouseholdAllergyProfile } from '#app/lib/label-check';
import { aesGcmDecrypt, aesGcmEncrypt, packIvAndCiphertext, splitIvAndCiphertext } from './engine/crypto/aes-gcm';
import { bytesToBase64 } from './engine/crypto/base64';
import { toBufferSource } from './engine/crypto/buffer-source';
import { unwrapDek, wrapDek } from './engine/crypto/dek-wrap';
import {
  deriveEciesRecipientKek,
  deriveEciesSenderKek,
  ECIES_PUBLIC_KEY_BYTES,
  importEciesPrivateKey,
} from './engine/crypto/ecies';
import { HKDF_INFO } from './engine/crypto/hkdf';
import { SHARE_WRAP_BYTES } from './engine/crypto/share-wrap';
import { browserStorage } from './sync-state';

export interface HouseholdRecipe {
  id: string;
  title: string;
  ingredients: string[];
  notes: string | null;
  updatedAt: number;
}

export interface HouseholdShoppingItem {
  id: string;
  name: string;
  checked: boolean;
  updatedAt: number;
}

/**
 * One member or parent-owned dependent child profile inside the household
 * allergy matrix. Children never receive accounts or email addresses.
 */
export interface HouseholdMemberAllergyProfile {
  id: string;
  label: string;
  isDependent: boolean;
  allergens: Allergen[];
  reproductiveStatus: ReproductiveStatus | null;
}

export interface HouseholdVaultPayload {
  schemaVersion: 1;
  pantryItems: LocalPantryItem[];
  recipes: HouseholdRecipe[];
  shoppingList: HouseholdShoppingItem[];
  allergyProfiles: HouseholdMemberAllergyProfile[];
  updatedAt: number;
}

const householdMemberAllergySchema = z
  .object({
    id: z.string().min(1),
    label: z.string().trim().min(1).max(60),
    isDependent: z.boolean(),
    allergens: z.array(z.enum(ALLERGENS)),
    reproductiveStatus: z.enum(['none', 'pregnant', 'lactating']).nullable(),
  })
  .strict();

export const householdVaultPayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    pantryItems: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        amount: z.number().nullable(),
        unit: z.enum(PANTRY_UNITS).nullable(),
        category: z.enum(PANTRY_CATEGORIES),
        source: z.enum(['photo', 'text', 'manual']),
        createdAt: z.number(),
        updatedAt: z.number(),
      }),
    ),
    recipes: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        ingredients: z.array(z.string()),
        notes: z.string().nullable(),
        updatedAt: z.number(),
      }),
    ),
    shoppingList: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        checked: z.boolean(),
        updatedAt: z.number(),
      }),
    ),
    allergyProfiles: z.array(householdMemberAllergySchema),
    updatedAt: z.number(),
  })
  .strict();

export function createEmptyHouseholdPayload(nowMs: number = Date.now()): HouseholdVaultPayload {
  return {
    schemaVersion: 1,
    pantryItems: [],
    recipes: [],
    shoppingList: [],
    allergyProfiles: [],
    updatedAt: nowMs,
  };
}

/** Converts the decrypted household allergy matrix into inputs for `evaluateLabelText`. */
export function buildHouseholdAllergyProfiles(vault: HouseholdVaultPayload): HouseholdAllergyProfile[] {
  return vault.allergyProfiles.map((profile) => ({
    label: profile.label,
    allergens: profile.allergens,
    reproductiveStatus: profile.reproductiveStatus,
  }));
}

/** Strict JSON parser rejecting unknown private keys (such as foodLogs or bodyCheckins) from entering the shared vault. */
export function parseHouseholdVaultJson(json: string): HouseholdVaultPayload {
  return householdVaultPayloadSchema.parse(JSON.parse(json));
}

// ---------------------------------------------------------------------------
// E2EE primitives for `H_DEK` wrapping and household blob encryption (ADR-0011)
// ---------------------------------------------------------------------------

async function buildHouseholdWrapAad(recipientPublicKeyRaw: Uint8Array): Promise<Uint8Array> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', toBufferSource(recipientPublicKeyRaw)));
  const fingerprintBase64 = bytesToBase64(digest);
  return new TextEncoder().encode(`{"kind":"household-dek","recipientKeyFingerprint":${JSON.stringify(fingerprintBase64)}}`);
}

function buildHouseholdBlobAad({ householdId, keyVersion }: { householdId: number; keyVersion: number }): Uint8Array {
  if (!Number.isSafeInteger(householdId) || !Number.isSafeInteger(keyVersion)) {
    throw new Error('householdId and keyVersion must be safe integers');
  }
  return new TextEncoder().encode(`{"householdId":${householdId},"keyVersion":${keyVersion},"schemaVersion":1}`);
}

/**
 * Wraps a 32-byte `H_DEK` to a household member's uncompressed P-256 public key.
 * Returns exactly 125 bytes (`ephPub(65) || iv(12) || ciphertext+tag(48)`).
 */
export async function wrapHouseholdDekForRecipient({
  householdDek,
  recipientPublicKeyRaw,
}: {
  householdDek: Uint8Array;
  recipientPublicKeyRaw: Uint8Array;
}): Promise<Uint8Array> {
  const { kek, ephemeralPublicKeyRaw } = await deriveEciesSenderKek({
    recipientPublicKeyRaw,
    info: HKDF_INFO.HOUSEHOLD_KEK,
  });
  const additionalData = await buildHouseholdWrapAad(recipientPublicKeyRaw);
  const packed = await wrapDek({ dek: householdDek, kek, additionalData });
  const wrap = new Uint8Array(ephemeralPublicKeyRaw.byteLength + packed.byteLength);
  wrap.set(ephemeralPublicKeyRaw, 0);
  wrap.set(packed, ephemeralPublicKeyRaw.byteLength);
  return wrap;
}

/** Unwraps a 125-byte household DEK wrap addressed to this member's share key pair. */
export async function unwrapHouseholdDekAsRecipient({
  wrap,
  privateKeyPkcs8,
  ownPublicKeyRaw,
}: {
  wrap: Uint8Array;
  privateKeyPkcs8: Uint8Array;
  ownPublicKeyRaw: Uint8Array;
}): Promise<Uint8Array> {
  if (wrap.byteLength !== SHARE_WRAP_BYTES) {
    throw new Error(`household wrap must be exactly ${SHARE_WRAP_BYTES} bytes, got ${wrap.byteLength}`);
  }
  const ephemeralPublicKeyRaw = wrap.slice(0, ECIES_PUBLIC_KEY_BYTES);
  const packedDek = wrap.slice(ECIES_PUBLIC_KEY_BYTES);
  const privateKey = await importEciesPrivateKey(privateKeyPkcs8);
  const kek = await deriveEciesRecipientKek({
    ephemeralPublicKeyRaw,
    privateKey,
    info: HKDF_INFO.HOUSEHOLD_KEK,
  });
  const additionalData = await buildHouseholdWrapAad(ownPublicKeyRaw);
  return unwrapDek({ wrappedDek: packedDek, kek, additionalData });
}

async function importHouseholdAesKey(householdDek: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', toBufferSource(householdDek), { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/** Encrypts a validated `HouseholdVaultPayload` under `H_DEK` bound to `(householdId, keyVersion)`. */
export async function encryptHouseholdPayload({
  payload,
  householdDek,
  householdId,
  keyVersion,
}: {
  payload: HouseholdVaultPayload;
  householdDek: Uint8Array;
  householdId: number;
  keyVersion: number;
}): Promise<Uint8Array> {
  // Validate before encrypting so personal diary fields can never slip into the household blob.
  const validated = householdVaultPayloadSchema.parse(payload);
  const key = await importHouseholdAesKey(householdDek);
  const plaintext = new TextEncoder().encode(JSON.stringify(validated));
  const additionalData = buildHouseholdBlobAad({ householdId, keyVersion });
  const { iv, ciphertext } = await aesGcmEncrypt({ key, plaintext, additionalData });
  return packIvAndCiphertext(iv, ciphertext);
}

/** Decrypts and strictly validates a `HouseholdVaultPayload` under `H_DEK`. */
export async function decryptHouseholdPayload({
  ciphertext,
  householdDek,
  householdId,
  keyVersion,
}: {
  ciphertext: Uint8Array;
  householdDek: Uint8Array;
  householdId: number;
  keyVersion: number;
}): Promise<HouseholdVaultPayload> {
  const key = await importHouseholdAesKey(householdDek);
  const { iv, ciphertext: rawCipher } = splitIvAndCiphertext(ciphertext);
  const additionalData = buildHouseholdBlobAad({ householdId, keyVersion });
  const plaintext = await aesGcmDecrypt({ key, iv, ciphertext: rawCipher, additionalData });
  return parseHouseholdVaultJson(new TextDecoder().decode(plaintext));
}

// ---------------------------------------------------------------------------
// Device-local household allergy cache (feeds `/label-check`, cleared on sign-out)
// ---------------------------------------------------------------------------

const HOUSEHOLD_ALLERGY_CACHE_KEY = 'openplate.household.allergies.v1';

export interface CachedHouseholdAllergies {
  householdId: number;
  householdName: string;
  profiles: HouseholdAllergyProfile[];
  updatedAt: number;
}

const cachedHouseholdAllergiesSchema = z.object({
  householdId: z.number().int().positive(),
  householdName: z.string(),
  profiles: z.array(
    z.object({
      label: z.string().min(1),
      allergens: z.array(z.enum(ALLERGENS)),
      reproductiveStatus: z.enum(['none', 'pregnant', 'lactating']).nullable(),
    }),
  ),
  updatedAt: z.number(),
});

export function readCachedHouseholdAllergies(): CachedHouseholdAllergies | null {
  const storage = browserStorage();
  if (storage === null) return null;
  try {
    const raw = storage.getItem(HOUSEHOLD_ALLERGY_CACHE_KEY);
    if (!raw) return null;
    const parsed = cachedHouseholdAllergiesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeCachedHouseholdAllergies(entry: CachedHouseholdAllergies): void {
  const storage = browserStorage();
  if (storage === null) return;
  try {
    storage.setItem(HOUSEHOLD_ALLERGY_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Best-effort device cache; ignore quota/storage errors.
  }
}

export function clearCachedHouseholdAllergies(): void {
  const storage = browserStorage();
  if (storage === null) return;
  try {
    storage.removeItem(HOUSEHOLD_ALLERGY_CACHE_KEY);
  } catch {
    // Ignore.
  }
}
