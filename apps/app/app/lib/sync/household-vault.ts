/**
 * Wave 2 Shared Household Vault client contract (M7 Spec 03, ADR-0011).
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
