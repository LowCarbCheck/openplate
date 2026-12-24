import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPublishedPayload,
  hasSameContents,
  readPublishedContents,
  startingChoice,
  type AgentViewChoice,
} from '#app/lib/mcp/agent-view-choice';
import type { AgentViewProjection } from '#app/lib/sync/hosted-mcp-client';
import { createEmptyHouseholdPayload, type HouseholdVaultPayload } from '#app/lib/sync/household-vault';

/**
 * The agent view is a copy the server can read, so nothing of a family vault may
 * reach it unless the person turned that part on. These tests read the payload
 * itself, not the switches.
 */
const PROJECTION: AgentViewProjection['payload'] = {
  foodLogs: [],
  pantryItems: [{ name: 'My own oats', amount: 500, unit: 'g' }],
  selfExperiments: [],
};

const VAULT: HouseholdVaultPayload = {
  ...createEmptyHouseholdPayload(0),
  pantryItems: [
    {
      id: 'p1',
      name: 'Shared yoghurt',
      amount: 400,
      unit: 'g',
      category: 'dairy',
      source: 'manual',
      createdAt: 0,
      updatedAt: 0,
    },
  ],
  recipes: [{ id: 'r1', title: 'Salmon', ingredients: ['salmon'], notes: 'Hot oven', updatedAt: 0 }],
  shoppingList: [{ id: 's1', name: 'Olive oil', checked: false, updatedAt: 0 }],
  allergyProfiles: [
    { id: 'a1', label: 'Leo', isDependent: true, allergens: ['peanuts'], reproductiveStatus: null },
  ],
};

const OFF: AgentViewChoice = {
  includesCheckins: false,
  includesFamilyProfiles: false,
  includesSharedPantry: false,
  householdId: 7,
};

const HOUSEHOLD = { id: 7, vault: VAULT };

describe('what of a family vault reaches the agent view', () => {
  it('is nothing while both switches are off, even with the vault open', () => {
    const payload = buildPublishedPayload({ projection: PROJECTION, choice: OFF, household: HOUSEHOLD });
    assert.deepEqual(payload, PROJECTION);
  });

  it('is the profiles alone with only that switch on, and the pantry stays the person\'s own', () => {
    const choice = { ...OFF, includesFamilyProfiles: true };
    const payload = buildPublishedPayload({ projection: PROJECTION, choice, household: HOUSEHOLD });
    assert.deepEqual(payload.householdAllergies, [
      { label: 'Leo', isDependent: true, allergens: ['peanuts'], reproductiveStatus: null },
    ]);
    assert.equal(payload.recipes, undefined);
    assert.deepEqual(payload.pantryItems, PROJECTION.pantryItems);
    assert.equal(payload.householdId, 7);
  });

  it('is the shared pantry in place of the own one, and the recipes, with only that switch on', () => {
    const choice = { ...OFF, includesSharedPantry: true };
    const payload = buildPublishedPayload({ projection: PROJECTION, choice, household: HOUSEHOLD });
    assert.deepEqual(payload.pantryItems, [{ name: 'Shared yoghurt', amount: 400, unit: 'g' }]);
    assert.deepEqual(payload.recipes, [{ id: 'r1', title: 'Salmon', ingredients: ['salmon'], notes: 'Hot oven' }]);
    assert.equal(payload.householdAllergies, undefined);
  });

  it('is never the shopping list, which no switch names', () => {
    const choice = { ...OFF, includesFamilyProfiles: true, includesSharedPantry: true };
    const payload = buildPublishedPayload({ projection: PROJECTION, choice, household: HOUSEHOLD });
    assert.doesNotMatch(JSON.stringify(payload), /Olive oil/u);
  });
});

describe('where the switches start', () => {
  it('is off for a person with no copy, on the first family vault they are in', () => {
    assert.deepEqual(startingChoice({ published: null, householdIds: [7, 9] }), OFF);
    assert.equal(startingChoice({ published: null, householdIds: [] }).householdId, null);
  });

  it('is what the copy holds, read back from its payload', () => {
    const choice = { ...OFF, includesFamilyProfiles: true, includesSharedPantry: true, householdId: 9 };
    const payload = buildPublishedPayload({
      projection: PROJECTION,
      choice,
      household: { id: 9, vault: createEmptyHouseholdPayload(0) },
    });
    const published = readPublishedContents({ includesCheckins: false, payload });
    // An empty vault still counts: the choice was made, there is only nothing in it yet.
    assert.deepEqual(startingChoice({ published, householdIds: [7, 9] }), choice);
    assert.equal(hasSameContents(published, choice), true);
  });

  it('is off for an old copy that took the profiles without asking, and the page is told it differs', () => {
    const published = readPublishedContents({
      includesCheckins: true,
      payload: { ...PROJECTION, householdAllergies: [{ label: 'Leo' }] },
    });
    const starting = startingChoice({ published, householdIds: [7] });
    assert.deepEqual(starting, { ...OFF, includesCheckins: true });
    assert.equal(hasSameContents(published, starting), false);
  });

  it('is off for a copy from a family vault this person has left, and the page is told it differs', () => {
    const published: AgentViewChoice = { ...OFF, includesSharedPantry: true, householdId: 3 };
    const starting = startingChoice({ published, householdIds: [7] });
    assert.deepEqual(starting, OFF);
    assert.equal(hasSameContents(published, starting), false);
  });
});

describe('whether the copy differs from the switches', () => {
  it('does not look at which vault is picked while nothing is taken from one', () => {
    assert.equal(hasSameContents({ ...OFF, householdId: null }, OFF), true);
  });

  it('does once something is', () => {
    const published = { ...OFF, includesSharedPantry: true };
    assert.equal(hasSameContents(published, { ...published, householdId: 9 }), false);
  });
});
