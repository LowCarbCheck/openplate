/**
 * Unit tests for Wave 2 Household Vault E2EE primitives (ADR-0011) and
 * Hosted MCP Write Inbox `body_checkin` merge + undo (ADR-0012).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { generateDek } from '../../app/lib/sync/engine/crypto/dek-wrap';
import {
  generateShareKeyPair,
  SHARE_WRAP_BYTES,
  unwrapDekAsRecipient,
} from '../../app/lib/sync/engine/crypto/share-wrap';
import {
  createEmptyHouseholdPayload,
  decryptHouseholdPayload,
  encryptHouseholdPayload,
  unwrapHouseholdDekAsRecipient,
  wrapHouseholdDekForRecipient,
  type HouseholdVaultPayload,
} from '../../app/lib/sync/household-vault';
import { mergeMcpWriteInbox, undoMcpInboxMerge } from '../../app/lib/sync/hosted-mcp-client';
import type { LocalStoreSnapshot } from '../../app/lib/local-store/schema';

describe('Household Vault E2EE key wrap and blob encryption (ADR-0011)', () => {
  it('wraps and unwraps a 32-byte H_DEK in 125 bytes and stays domain-separated from SHARE_KEK', async () => {
    const memberA = await generateShareKeyPair();
    const memberB = await generateShareKeyPair();
    const householdDek = generateDek();

    const wrap = await wrapHouseholdDekForRecipient({
      householdDek,
      recipientPublicKeyRaw: memberA.publicKeyRaw,
    });
    assert.equal(wrap.byteLength, SHARE_WRAP_BYTES);

    const unwrapped = await unwrapHouseholdDekAsRecipient({
      wrap,
      privateKeyPkcs8: memberA.privateKeyPkcs8,
      ownPublicKeyRaw: memberA.publicKeyRaw,
    });
    assert.deepEqual(unwrapped, householdDek);

    // Negative control 1: another member's private key cannot unwrap memberA's wrap.
    await assert.rejects(() =>
      unwrapHouseholdDekAsRecipient({
        wrap,
        privateKeyPkcs8: memberB.privateKeyPkcs8,
        ownPublicKeyRaw: memberB.publicKeyRaw,
      }),
    );

    // Negative control 2: SHARE_KEK clinician unwrap cannot open a HOUSEHOLD_KEK wrap.
    await assert.rejects(() =>
      unwrapDekAsRecipient({
        wrap,
        privateKeyPkcs8: memberA.privateKeyPkcs8,
        grantorAccountId: 1,
        ownPublicKeyRaw: memberA.publicKeyRaw,
      }),
    );
  });

  it('encrypts and decrypts a HouseholdVaultPayload bound to householdId and keyVersion AAD', async () => {
    const householdDek = generateDek();
    const payload: HouseholdVaultPayload = {
      ...createEmptyHouseholdPayload(1_000),
      pantryItems: [
        {
          id: 'p1',
          name: 'Eggs',
          amount: 6,
          unit: 'piece',
          category: 'dairy',
          source: 'manual',
          createdAt: 1_000,
          updatedAt: 1_000,
        },
      ],
      recipes: [{ id: 'r1', title: 'Omelette', ingredients: ['Eggs', 'Spinach'], notes: null, updatedAt: 1_000 }],
      shoppingList: [{ id: 's1', name: 'Olive oil', checked: false, updatedAt: 1_000 }],
      allergyProfiles: [
        { id: 'c1', label: 'Leo (child)', isDependent: true, allergens: ['peanuts'], reproductiveStatus: null },
      ],
    };

    const ciphertext = await encryptHouseholdPayload({
      payload,
      householdDek,
      householdId: 7,
      keyVersion: 2,
    });
    const decrypted = await decryptHouseholdPayload({
      ciphertext,
      householdDek,
      householdId: 7,
      keyVersion: 2,
    });
    assert.deepEqual(decrypted, payload);

    // Negative control: wrong keyVersion or householdId fails GCM AAD verification.
    await assert.rejects(() =>
      decryptHouseholdPayload({
        ciphertext,
        householdDek,
        householdId: 7,
        keyVersion: 1,
      }),
    );
    await assert.rejects(() =>
      decryptHouseholdPayload({
        ciphertext,
        householdDek,
        householdId: 8,
        keyVersion: 2,
      }),
    );
  });
});

describe('Hosted MCP Write Inbox body_checkin merge and undo (ADR-0012)', () => {
  it('merges a queued body_checkin entry and cleanly reverses it on undo', () => {
    const emptySnapshot: LocalStoreSnapshot = {
      foods: [],
      foodLogs: [],
      weightEntries: [],
      profile: null,
      fasts: [],
      fastingSettings: null,
      savedMeals: [],
      pantryItems: [],
      bodyCheckins: [],
      selfExperiments: [],
      activityMarks: [],
      awards: [],
      shareIdentity: null,
      sharePeers: [],
      researchIdentity: null,
      studyEnrolments: [],
    };

    const merged = mergeMcpWriteInbox({
      snapshot: emptySnapshot,
      items: [
        {
          id: 'inbox-chk-1',
          kind: 'body_checkin',
          payload: {
            dayKey: '2026-12-22',
            bristolScale: 4,
            stoolEase: 'effortless',
            urineColor: 'pale',
            urineSmell: 'normal',
            gutComfort: 5,
            giTags: [],
            symptoms: ['fatigue'],
          },
          createdAt: '2026-12-22T09:00:00.000Z',
        },
      ],
      nowMs: 5_000,
    });

    assert.equal(merged.appliedInboxIds.length, 1);
    assert.equal(merged.addedBodyCheckinIds.length, 1);
    assert.equal(merged.nextSnapshot.bodyCheckins?.length, 1);

    const undone = undoMcpInboxMerge({ snapshot: merged.nextSnapshot, merged });
    assert.equal(undone.bodyCheckins?.length, 0);
  });
});
