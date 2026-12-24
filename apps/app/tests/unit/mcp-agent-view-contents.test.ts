import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * The agent view is a copy the server can read, so the page has to name what is
 * in it. These checks tie the words on `/settings/mcp` to the fields that
 * `buildPublishedPayload` sends, so a new field cannot leave the device unnamed.
 */
const CHOICE_SOURCE = readFileSync(new URL('../../app/lib/mcp/agent-view-choice.ts', import.meta.url), 'utf8');

const AGENT_VIEW_SCHEMA = z.object({
  mcpSettings: z.object({
    agentView: z.object({
      contents: z.record(z.string(), z.string()),
      includeProfilesHint: z.string(),
      includeSharedHint: z.string(),
      includeCheckinsHint: z.string(),
    }),
  }),
});

/** Each field of a published family profile, and the word on the page that stands for it. */
const PROFILE_FIELD_WORDS = new Map([
  ['label', 'names'],
  ['isDependent', 'child'],
  ['allergens', 'allergies'],
  ['reproductiveStatus', 'pregnancy'],
]);

/** The same for a shared recipe. Its id is a random string that says nothing about anybody. */
const RECIPE_FIELD_WORDS = new Map([
  ['id', 'recipes'],
  ['title', 'recipes'],
  ['ingredients', 'ingredients'],
  ['notes', 'notes'],
]);

/** The field names of one `.map((name) => ({ ... }))` in the payload builder. */
function publishedFields(source: string, itemName: string): string[] {
  const block = new RegExp(`${source}\\.map\\(\\(${itemName}\\) => \\(\\{([\\s\\S]*?)\\}\\)\\)`, 'u').exec(CHOICE_SOURCE)?.[1];
  assert.ok(block, `the projection of ${source} was not found, so this test reads nothing`);
  return [...block.matchAll(/^\s*(\w+):/gmu)].map((match) => match[1] ?? '').toSorted();
}

describe('what the agent view page says it holds', () => {
  const { agentView } = AGENT_VIEW_SCHEMA.parse(
    JSON.parse(readFileSync(new URL('../../app/i18n/locales/en/common.json', import.meta.url), 'utf8')),
  ).mcpSettings;

  it('names every field of a family profile beside the switch that publishes it', () => {
    assert.deepEqual(publishedFields('allergyProfiles', 'profile'), [...PROFILE_FIELD_WORDS.keys()].toSorted());
    for (const [field, word] of PROFILE_FIELD_WORDS) {
      assert.ok(agentView.includeProfilesHint.includes(word), `the switch does not name ${field}: expected "${word}"`);
    }
  });

  it('names every field of a shared recipe beside the switch that publishes it', () => {
    assert.deepEqual(publishedFields('recipes', 'recipe'), [...RECIPE_FIELD_WORDS.keys()].toSorted());
    for (const [field, word] of RECIPE_FIELD_WORDS) {
      assert.ok(agentView.includeSharedHint.includes(word), `the switch does not name ${field}: expected "${word}"`);
    }
  });

  it('says of each switch that it is off by default', () => {
    for (const hint of [agentView.includeCheckinsHint, agentView.includeProfilesHint, agentView.includeSharedHint]) {
      assert.match(hint, /^Off by default\./u);
    }
  });

  it('has a line for meals, the pantry and experiments, and one for who reads what', () => {
    assert.deepEqual(Object.keys(agentView.contents).toSorted(), [
      'experiments',
      'meals',
      'pantry',
      'readers',
      'sharedPantry',
      'title',
    ]);
  });
});
