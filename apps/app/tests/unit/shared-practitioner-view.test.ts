/**
 * Unit tests for the enhanced `/shared` practitioner view (M7 Spec 08),
 * Wave 2 Household Vault client contract (M7 Spec 03), and Hosted MCP
 * Agent View projection + Write Inbox undo (M7 Spec 04).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { withI18n } from './trends-i18n-harness';
import { SharedDiaryView } from '../../app/components/shared-diary-view';
import {
  buildHouseholdAllergyProfiles,
  parseHouseholdVaultJson,
  type HouseholdVaultPayload,
} from '../../app/lib/sync/household-vault';
import { evaluateLabelText } from '../../app/lib/label-check';
import {
  buildAgentViewProjection,
  mergeMcpWriteInbox,
  undoMcpInboxMerge,
} from '../../app/lib/sync/hosted-mcp-client';
import { partitionSnapshot } from '../../app/lib/sync/snapshot-partition';
import type { LocalStoreSnapshot } from '../../app/lib/local-store/schema';

function makeSnapshot(): LocalStoreSnapshot {
  return {
    foods: [],
    foodLogs: [
      {
        id: 'log-1',
        foodId: null,
        name: 'Greek yoghurt',
        quantityGrams: 200,
        macros: { carbs: 8, fiber: 0, sugars: 6, polyols: 0, protein: 20, fat: 10, kcal: 200 },
        carbBasis: 'available',
        mealType: 'breakfast',
        source: 'manual',
        aiEstimated: false,
        curatedSource: null,
        loggedAt: Date.parse('2026-12-20T08:00:00Z'),
        dayKey: '2026-12-20',
        logBatchId: null,
        createdAt: 1,
      },
    ],
    weightEntries: [],
    profile: null,
    fasts: [],
    fastingSettings: null,
    savedMeals: [],
    pantryItems: [],
    bodyCheckins: [
      {
        id: 'chk-1',
        dayKey: '2026-12-20',
        recordedAt: Date.parse('2026-12-20T18:00:00Z'),
        bristolScale: 4,
        stoolEase: 'normal',
        giTags: ['bloated'],
        urineColor: 'pale',
        urineSmell: 'normal',
        gutComfort: 4,
        symptoms: ['fatigue'],
        note: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    selfExperiments: [],
    activityMarks: [],
    awards: [],
    shareIdentity: { publicKeyRaw: 'pub', privateKeyPkcs8: 'SECRET_PRIVATE_KEY', createdAt: 1 },
    sharePeers: [],
    researchIdentity: { pseudonymRoot: 'SECRET_ROOT', createdAt: 1 },
    studyEnrolments: [],
  };
}

/** The view of {@link makeSnapshot}, as markup. */
function renderSharedDiary(language: 'en' | 'de'): string {
  const view = createElement(SharedDiaryView, {
    diary: {
      grantorAccountId: 42,
      blobVersion: 1,
      createdAt: '2026-12-20T19:00:00.000Z',
      snapshot: partitionSnapshot(makeSnapshot()).shareable,
    },
  });
  return renderToStaticMarkup(withI18n(view, language));
}

/** Every word of three letters and more that the markup shows, in lower case. */
function wordsOf(html: string): Set<string> {
  const text = html.replaceAll(/<[^>]*>/g, ' ').replaceAll('&#x27;', "'");
  return new Set(text.toLowerCase().match(/\p{L}{3,}/gu) ?? []);
}

describe('SharedDiaryView descriptive 30-day summary (M7 Spec 08)', () => {
  it('draws no English word in German', () => {
    const german = wordsOf(renderSharedDiary('de'));
    const shared = [...wordsOf(renderSharedDiary('en'))].filter((word) => german.has(word));
    // A word that both languages draw is a food's own name, a unit, or a word German has too ("Verdauungs-Tags"). A
    // fixed English word would stand in this list.
    assert.deepEqual(shared.toSorted(), ['bristol', 'check', 'greek', 'ins', 'kcal', 'protein', 'tags', 'yoghurt']);
  });

  it('writes a day as a date and never as a key', () => {
    for (const language of ['en', 'de'] as const) assert.doesNotMatch(renderSharedDiary(language), /\d{4}-\d{2}-\d{2}/);
  });

  it('renders descriptive 30-day meal and check-in counts with zero trigger or lag claims', () => {
    const html = renderSharedDiary('en');
    assert.ok(html.includes('shared-thirty-day-summary'));
    assert.ok(html.includes('Greek yoghurt'));
    assert.ok(html.includes('4 · Smooth (1)'));
    assert.ok(html.includes('Bloated (1)'));
    assert.ok(html.includes('Fatigue (1)'));
    assert.ok(!html.toLowerCase().includes('trigger'));
    assert.ok(!html.toLowerCase().includes('worth a personal test'));
  });
});

describe('HouseholdVaultPayload boundary and dependent child profiles (M7 Spec 03)', () => {
  it('feeds parent-owned dependent child allergens into Label Check and rejects private diary fields', () => {
    const vault: HouseholdVaultPayload = parseHouseholdVaultJson(
      JSON.stringify({
        schemaVersion: 1,
        pantryItems: [],
        recipes: [],
        shoppingList: [],
        allergyProfiles: [
          {
            id: 'child-1',
            label: 'Leo (child)',
            isDependent: true,
            allergens: ['peanuts'],
            reproductiveStatus: null,
          },
        ],
        updatedAt: 100,
      }),
    );

    const verdict = evaluateLabelText({
      ingredientsText: 'Roasted peanuts, sea salt',
      allergens: [],
      householdProfiles: buildHouseholdAllergyProfiles(vault),
    });
    assert.equal(verdict.kind, 'found');
    assert.ok(verdict.summary.includes('Leo (child)'));

    // Negative control: strict schema rejects personal foodLogs or bodyCheckins entering the shared vault.
    assert.throws(() =>
      parseHouseholdVaultJson(
        JSON.stringify({
          ...vault,
          bodyCheckins: [],
        }),
      ),
    );
  });
});

describe('Hosted MCP Agent View projection and Write Inbox merge + undo (M7 Spec 04)', () => {
  it('excludes bodyCheckins and private keys by default, and cleanly merges + undoes Write Inbox items', () => {
    const snapshot = makeSnapshot();
    const defaultView = buildAgentViewProjection({
      snapshot,
      fromDayKey: '2026-12-01',
    });
    assert.equal(defaultView.includesCheckins, false);
    assert.equal(defaultView.payload.bodyCheckins, undefined);
    assert.ok(!JSON.stringify(defaultView).includes('SECRET_PRIVATE_KEY'));
    assert.ok(!JSON.stringify(defaultView).includes('SECRET_ROOT'));

    const optInView = buildAgentViewProjection({
      snapshot,
      fromDayKey: '2026-12-01',
      includeCheckins: true,
    });
    assert.equal(optInView.payload.bodyCheckins?.length, 1);

    const merged = mergeMcpWriteInbox({
      snapshot,
      items: [
        {
          id: 'inbox-1',
          kind: 'meal',
          payload: { dayKey: '2026-12-21', items: [{ name: 'Avocado', grams: 100, kcal: 160, fat: 15 }] },
          createdAt: '2026-12-21T10:00:00.000Z',
        },
      ],
      nowMs: 2_000,
    });
    assert.equal(merged.nextSnapshot.foodLogs.length, 2);
    assert.equal(merged.appliedInboxIds.length, 1);

    const undone = undoMcpInboxMerge({ snapshot: merged.nextSnapshot, merged });
    assert.equal(undone.foodLogs.length, 1);
  });
});
