/**
 * WHAT A PERSON PUTS INTO THE AGENT VIEW, beyond their own meals, experiments
 * and pantry (`/settings/mcp`).
 *
 * The agent view is a copy the server can read. Three parts of it are therefore
 * a choice, and each one is off until the person turns it on: the check-ins,
 * the family profiles (health data, also of children), and the shared pantry
 * and recipes (which other adults wrote too).
 *
 * THE COPY IS THE MEMORY. The switches are read back from what is published, so
 * two devices show the same thing and nothing is stored beside it.
 *
 * AN OLD COPY DOES NOT COUNT AS A YES. Version 0.74.0 put the profiles in
 * without a question. Such a copy carries no `householdId`, so its switches
 * start off, and `hasSameContents` tells the page that the copy differs.
 */
import { z } from 'zod';

import type { AgentViewProjection } from '#app/lib/sync/hosted-mcp-client';
import type { HouseholdVaultPayload } from '#app/lib/sync/household-vault';

export interface AgentViewChoice {
  includesCheckins: boolean;
  includesFamilyProfiles: boolean;
  includesSharedPantry: boolean;
  /** The one family vault the copy takes from, or null when the person is in none. */
  householdId: number | null;
}

/** The parts of a published payload that say what was chosen. Any other field is left alone. */
const publishedPartsSchema = z.object({
  householdId: z.number().int().positive().nullable().catch(null).default(null),
  householdAllergies: z.unknown().optional(),
  recipes: z.unknown().optional(),
});

/** What the published copy holds, whoever chose it. */
export function readPublishedContents(view: { includesCheckins: boolean; payload: object }): AgentViewChoice {
  const parts = publishedPartsSchema.parse(view.payload);
  return {
    includesCheckins: view.includesCheckins,
    includesFamilyProfiles: parts.householdAllergies !== undefined,
    includesSharedPantry: parts.recipes !== undefined,
    householdId: parts.householdId,
  };
}

/**
 * Where the switches start. A family part is on only when the copy names a
 * family vault this person is still in.
 *
 * @param input.published - what the copy holds, or null when there is no copy.
 * @param input.householdIds - the family vaults this account is in, in the order the page lists them.
 */
export function startingChoice({
  published,
  householdIds,
}: {
  published: AgentViewChoice | null;
  householdIds: readonly number[];
}): AgentViewChoice {
  const firstId = householdIds[0] ?? null;
  const includesCheckins = published?.includesCheckins ?? false;
  const publishedId = published?.householdId ?? null;
  if (published === null || publishedId === null || !householdIds.includes(publishedId)) {
    return { includesCheckins, includesFamilyProfiles: false, includesSharedPantry: false, householdId: firstId };
  }
  return { ...published };
}

/** Whether the choice takes anything from a family vault. */
export function takesFromHousehold(choice: AgentViewChoice): boolean {
  return choice.includesFamilyProfiles || choice.includesSharedPantry;
}

/** Whether publishing this choice again would leave the same parts in the copy. */
export function hasSameContents(published: AgentViewChoice, choice: AgentViewChoice): boolean {
  if (published.includesCheckins !== choice.includesCheckins) return false;
  if (published.includesFamilyProfiles !== choice.includesFamilyProfiles) return false;
  if (published.includesSharedPantry !== choice.includesSharedPantry) return false;
  // Which vault it is matters only when something comes from it.
  return !takesFromHousehold(choice) || published.householdId === choice.householdId;
}

export type PublishedAgentViewPayload = AgentViewProjection['payload'] & {
  householdId?: number;
  householdAllergies?: Array<
    Pick<HouseholdVaultPayload['allergyProfiles'][number], 'label' | 'isDependent' | 'allergens' | 'reproductiveStatus'>
  >;
  recipes?: Array<Pick<HouseholdVaultPayload['recipes'][number], 'id' | 'title' | 'ingredients' | 'notes'>>;
};

/**
 * The payload that leaves the device: the personal projection, and from the
 * opened family vault only the parts the person turned on.
 *
 * The shared pantry REPLACES the person's own. An agent reads one pantry, and
 * two lists under one name would have it count the same yoghurt twice.
 */
export function buildPublishedPayload({
  projection,
  choice,
  household,
}: {
  projection: AgentViewProjection['payload'];
  choice: AgentViewChoice;
  household: { id: number; vault: HouseholdVaultPayload } | null;
}): PublishedAgentViewPayload {
  if (household === null || !takesFromHousehold(choice)) return { ...projection };
  const payload: PublishedAgentViewPayload = { ...projection, householdId: household.id };
  if (choice.includesFamilyProfiles) {
    payload.householdAllergies = household.vault.allergyProfiles.map((profile) => ({
      label: profile.label,
      isDependent: profile.isDependent,
      allergens: profile.allergens,
      reproductiveStatus: profile.reproductiveStatus,
    }));
  }
  if (choice.includesSharedPantry) {
    payload.pantryItems = household.vault.pantryItems.map((item) => ({
      name: item.name,
      amount: item.amount,
      unit: item.unit,
    }));
    payload.recipes = household.vault.recipes.map((recipe) => ({
      id: recipe.id,
      title: recipe.title,
      ingredients: recipe.ingredients,
      notes: recipe.notes,
    }));
  }
  return payload;
}
