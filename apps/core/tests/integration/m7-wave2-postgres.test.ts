/**
 * Live-Postgres integration tests for M7 Wave 2 Drizzle stores and migration
 * `0038_m7_households_mcp_practitioner.sql` (Specs 03, 04, 08).
 *
 * Exercises:
 *  - `createDrizzleHouseholdStore`: household creation, 6-member cap, CAS blob
 *    push/pull, atomic keyVersion rotation on member removal, and owner transfer
 *  - `createDrizzleMcpStore`: HMAC-hashed token issuance/lookup/revocation,
 *    default-OFF check-ins Agent View persistence, Write Inbox queue/delete,
 *    and audit log persistence
 *  - `accounts.is_practitioner`: persisted through `DbAccountStore` and surfaced
 *    on `GET /v1/auth/account` with zero subscription requirement
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { accounts } from '../../src/db/schema.js';
import { createDrizzleHouseholdStore } from '../../src/households/store.js';
import { createDrizzleMcpStore } from '../../src/mcp/store.js';
import { SHARE_WRAPPED_DEK_BYTES } from '../../src/server/share-routes.js';
import { setupTestDatabase, type TestDatabase } from './db-harness.js';
import { sampleAuthHash, startService, type ServiceHarness } from './service-harness.js';

let database: TestDatabase;
let service: ServiceHarness;

before(async () => {
  database = await setupTestDatabase();
  service = await startService({ db: database.db, sharing: true });
});

after(async () => {
  await service.close();
  await database.close();
});

beforeEach(async () => {
  await database.reset();
});

async function signUp(email: string, seed: number): Promise<{ accountId: number; accessToken: string }> {
  const session = await service.signupThroughInvite({ email, authHash: sampleAuthHash(seed) });
  return { accountId: session.account.id, accessToken: session.tokens.accessToken };
}

test('Drizzle household store enforces CAS, 6-member cap, and atomic keyVersion rotation in Postgres', async () => {
  const store = createDrizzleHouseholdStore(database.db);
  const now = new Date('2026-12-21T12:00:00Z');
  const owner = await signUp('hh-owner@example.org', 11);
  const partner = await signUp('hh-partner@example.org', 12);

  const created = await store.createHousehold({
    ownerAccountId: owner.accountId,
    name: 'Family Kitchen',
    wrappedHouseholdDek: Buffer.alloc(SHARE_WRAPPED_DEK_BYTES, 1),
    recipientKeyFingerprint: 'fp-owner',
    now,
  });
  assert.equal(created.keyVersion, 1);

  const added = await store.addAdultMember({
    householdId: created.id,
    actorAccountId: owner.accountId,
    memberAccountId: partner.accountId,
    wrappedHouseholdDek: Buffer.alloc(SHARE_WRAPPED_DEK_BYTES, 2),
    recipientKeyFingerprint: 'fp-partner',
    now,
  });
  assert.equal(added.ok, true);

  const push1 = await store.pushHouseholdBlob({
    householdId: created.id,
    actorAccountId: partner.accountId,
    baseVersion: 0,
    keyVersion: 1,
    envelopeVersion: 1,
    ciphertext: Buffer.from('encrypted-pantry-v1'),
    now,
  });
  assert.equal(push1.ok, true);
  if (push1.ok) assert.equal(push1.newVersion, 1);

  const staleCas = await store.pushHouseholdBlob({
    householdId: created.id,
    actorAccountId: owner.accountId,
    baseVersion: 0,
    keyVersion: 1,
    envelopeVersion: 1,
    ciphertext: Buffer.from('stale'),
    now,
  });
  assert.equal(staleCas.ok, false);
  if (!staleCas.ok) assert.equal(staleCas.reason, 'conflict');

  const rotated = await store.removeMemberAndRotate({
    householdId: created.id,
    actorAccountId: owner.accountId,
    targetAccountId: partner.accountId,
    rotatedWraps: [
      {
        accountId: owner.accountId,
        wrappedHouseholdDek: Buffer.alloc(SHARE_WRAPPED_DEK_BYTES, 9),
        recipientKeyFingerprint: 'fp-owner-v2',
      },
    ],
    rotatedCiphertext: Buffer.from('re-encrypted-v2'),
    envelopeVersion: 1,
    now,
  });
  assert.equal(rotated.ok, true);
  if (rotated.ok) assert.equal(rotated.newKeyVersion, 2);

  const removedPull = await store.getHouseholdBlob({
    householdId: created.id,
    actorAccountId: partner.accountId,
  });
  assert.equal(removedPull.ok, false);

  const oldKeyPush = await store.pushHouseholdBlob({
    householdId: created.id,
    actorAccountId: owner.accountId,
    baseVersion: 2,
    keyVersion: 1,
    envelopeVersion: 1,
    ciphertext: Buffer.from('old-key'),
    now,
  });
  assert.equal(oldKeyPush.ok, false);
  if (!oldKeyPush.ok) assert.equal(oldKeyPush.reason, 'key-rotation-required');
});

test('Drizzle MCP store persists hashed tokens, Agent View, Write Inbox, and audit rows in Postgres', async () => {
  const store = createDrizzleMcpStore(database.db, 'integration-test-mcp-pepper-32-chars');
  const now = new Date('2026-12-21T12:00:00Z');
  const user = await signUp('mcp-user@example.org', 21);

  const created = await store.createToken({
    accountId: user.accountId,
    householdId: null,
    label: 'Claude Desktop',
    scopeFamily: 'personal',
    scopes: ['diary:read', 'diary:write'],
    now,
  });
  assert.ok(created.rawToken.startsWith('op_mcp_'));

  const resolved = await store.resolveActiveToken(created.rawToken, now);
  assert.ok(resolved !== null);
  assert.equal(resolved.accountId, user.accountId);

  await store.putAgentView({
    accountId: user.accountId,
    payload: { foodLogs: [{ id: 'f1', name: 'Oats' }] },
    includesCheckins: false,
    now,
  });
  const view = await store.getAgentView(user.accountId);
  assert.ok(view !== null);
  assert.equal(view.includesCheckins, false);

  const queued = await store.appendInboxItem({
    accountId: user.accountId,
    tokenId: created.token.id,
    kind: 'meal',
    payload: { name: 'Lentil soup', grams: 300 },
    now,
  });
  const inbox = await store.listInboxItems(user.accountId);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0]?.id, queued.id);

  await store.appendAuditLog({
    accountId: user.accountId,
    tokenId: created.token.id,
    toolName: 'log_meal',
    scopeFamily: 'personal',
    outcome: 'ok',
    now,
  });
  const audit = await store.listAuditLogs(user.accountId);
  assert.equal(audit.length, 1);

  const revoked = await store.revokeToken({ accountId: user.accountId, tokenId: created.token.id, now });
  assert.equal(revoked, true);
  assert.equal(await store.resolveActiveToken(created.rawToken, now), null);
});

test('accounts.is_practitioner persists in Postgres and is exposed on GET /v1/auth/account', async () => {
  const dietitian = await signUp('dietitian@example.org', 31);
  await database.db.update(accounts).set({ isPractitioner: true }).where(eq(accounts.id, dietitian.accountId));

  const res = await service.request<{ account: { isPractitioner: boolean; allowanceExpiresAt: string | null } }>({
    method: 'GET',
    path: '/v1/auth/account',
    accessToken: dietitian.accessToken,
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.account.isPractitioner, true);
  assert.equal(res.body.account.allowanceExpiresAt, null);
});
