/**
 * Hosted MCP token suspension and revocation tests against real Postgres and
 * the committed migrations.
 *
 * Verifies that `op_mcp_` bearer tokens cannot outlive:
 *  - Account suspension (`PATCH /v1/admin/accounts/:id`), including defense in
 *    depth when `accounts.suspended_at` is set on an account whose token row
 *    still has `revoked_at IS NULL`
 *  - Passphrase change (`POST /v1/auth/change-passphrase`)
 *  - Account recovery (`POST /v1/auth/recover-rotate`)
 *  - Emergency DEK rotation (`POST /v1/sync/rotate-dek`)
 *  - Removal from a shared household (revokes household-scoped tokens for that
 *    household only, leaving personal tokens intact)
 *
 * Also verifies scoping: revoking one account's MCP tokens never affects an
 * unrelated bystander account.
 */
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { accounts, mcpTokens } from '../../src/db/schema.js';
import { createDrizzleHouseholdStore } from '../../src/households/store.js';
import { SHARE_WRAPPED_DEK_BYTES } from '../../src/server/share-routes.js';
import { setupTestDatabase, type TestDatabase } from './db-harness.js';
import {
  recoveryAuthHashFor,
  sampleAuthHash,
  sampleCiphertext,
  sampleKdfDescriptor,
  sampleRecoveryCode,
  sampleWrappedDek,
  startService,
  type ServiceHarness,
} from './service-harness.js';

const ADMIN_TOKEN = 'mcp-revocation-admin-token-0123456789';

let database: TestDatabase;
let service: ServiceHarness;

before(async () => {
  database = await setupTestDatabase();
  service = await startService({
    db: database.db,
    adminToken: ADMIN_TOKEN,
    households: true,
    mcp: true,
  });
});

after(async () => {
  await service.close();
  await database.close();
});

beforeEach(async () => {
  await database.reset();
});

interface ProvisionedUser {
  accountId: number;
  email: string;
  authHash: string;
  recoveryAuthHash: string;
  accessToken: string;
  mcpToken: string;
  mcpTokenId: string;
}

async function provisionWithMcpToken(input: {
  email: string;
  seed: number;
  recoverySeed?: number;
}): Promise<ProvisionedUser> {
  const authHash = sampleAuthHash(input.seed);
  const recoveryCode = sampleRecoveryCode(input.recoverySeed ?? input.seed % 10);
  const recoveryAuthHash = recoveryAuthHashFor(recoveryCode);
  const session = await service.signupThroughInvite({
    email: input.email,
    authHash,
    recoveryAuthHash,
    recoveryCode,
  });

  const publish = await service.request({
    method: 'PUT',
    path: '/v1/mcp/agent-view',
    accessToken: session.tokens.accessToken,
    body: {
      includesCheckins: false,
      payload: {
        foodLogs: [{ id: 'log-1', name: 'Greek yoghurt', netCarbsG: 4.2 }],
      },
    },
  });
  assert.equal(publish.status, 200);

  const minted = await service.request<{ token: string; id: string }>({
    method: 'POST',
    path: '/v1/mcp/tokens',
    accessToken: session.tokens.accessToken,
    body: {
      label: 'Claude Desktop',
      scopes: ['diary:read', 'diary:write'],
    },
  });
  assert.equal(minted.status, 201);

  return {
    accountId: session.account.id,
    email: input.email,
    authHash,
    recoveryAuthHash,
    accessToken: session.tokens.accessToken,
    mcpToken: minted.body.token,
    mcpTokenId: minted.body.id,
  };
}

async function callMcpRead(rawToken: string) {
  return service.request<{ result?: { content?: { text: string }[] }; error?: string }>({
    method: 'POST',
    path: '/mcp',
    headers: { authorization: `Bearer ${rawToken}` },
    body: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_food_log', arguments: {} },
    },
  });
}

async function callMcpWrite(rawToken: string) {
  return service.request<{ result?: { structuredContent?: { inboxId: string } }; error?: string }>({
    method: 'POST',
    path: '/mcp',
    headers: { authorization: `Bearer ${rawToken}` },
    body: {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'log_meal', arguments: { name: 'Lentil soup', grams: 250 } },
    },
  });
}

test('suspending an account revokes its MCP tokens and blocks POST /mcp even across reactivation', async () => {
  const target = await provisionWithMcpToken({ email: 'suspended@example.org', seed: 11 });
  const bystander = await provisionWithMcpToken({ email: 'bystander-suspend@example.org', seed: 12 });

  assert.equal((await callMcpRead(target.mcpToken)).status, 200);
  assert.equal((await callMcpWrite(target.mcpToken)).status, 200);

  const suspended = await service.request({
    method: 'PATCH',
    path: `/v1/admin/accounts/${target.accountId}`,
    adminToken: ADMIN_TOKEN,
    body: { suspended: true },
  });
  assert.equal(suspended.status, 200);

  // Suspended account's MCP token fails on both read and write.
  assert.equal((await callMcpRead(target.mcpToken)).status, 401);
  assert.equal((await callMcpWrite(target.mcpToken)).status, 401);

  // The token row itself was stamped revoked in Postgres.
  const [tokenRow] = await database.db.select().from(mcpTokens).where(eq(mcpTokens.id, target.mcpTokenId));
  assert.ok(tokenRow?.revokedAt !== null);

  // Reactivating does not resurrect the revoked MCP token.
  const reactivated = await service.request({
    method: 'PATCH',
    path: `/v1/admin/accounts/${target.accountId}`,
    adminToken: ADMIN_TOKEN,
    body: { suspended: false },
  });
  assert.equal(reactivated.status, 200);
  assert.equal((await callMcpRead(target.mcpToken)).status, 401);

  // Bystander remains unaffected.
  assert.equal((await callMcpRead(bystander.mcpToken)).status, 200);
});

test('resolveActiveToken rejects a pre-existing unrevoked token whose account has suspended_at set', async () => {
  const target = await provisionWithMcpToken({ email: 'legacy-suspended@example.org', seed: 15 });
  assert.equal((await callMcpRead(target.mcpToken)).status, 200);

  // Simulate an account suspended before revocation was wired to mcp_tokens.
  await database.db
    .update(accounts)
    .set({ suspendedAt: new Date('2026-12-23T12:00:00Z') })
    .where(eq(accounts.id, target.accountId));

  const [tokenRow] = await database.db.select().from(mcpTokens).where(eq(mcpTokens.id, target.mcpTokenId));
  assert.equal(tokenRow?.revokedAt, null);

  assert.equal((await callMcpRead(target.mcpToken)).status, 401);
  assert.equal((await callMcpWrite(target.mcpToken)).status, 401);
});

test('changing passphrase revokes all active MCP tokens for that account only', async () => {
  const target = await provisionWithMcpToken({ email: 'passphrase@example.org', seed: 21 });
  const bystander = await provisionWithMcpToken({ email: 'bystander-passphrase@example.org', seed: 22 });

  assert.equal((await callMcpRead(target.mcpToken)).status, 200);

  const changed = await service.request({
    method: 'POST',
    path: '/v1/auth/change-passphrase',
    accessToken: target.accessToken,
    body: {
      currentAuthHash: target.authHash,
      newAuthHash: sampleAuthHash(29),
      kdfDescriptor: sampleKdfDescriptor(29),
      keyRecords: [
        {
          kind: 'passphrase',
          kdfDescriptor: sampleKdfDescriptor(29),
          wrappedDek: sampleWrappedDek(29),
        },
      ],
    },
  });
  assert.equal(changed.status, 200);

  assert.equal((await callMcpRead(target.mcpToken)).status, 401);
  assert.equal((await callMcpWrite(target.mcpToken)).status, 401);
  assert.equal((await callMcpRead(bystander.mcpToken)).status, 200);
});

test('account recovery via recover-rotate revokes all active MCP tokens for that account only', async () => {
  const target = await provisionWithMcpToken({ email: 'recover@example.org', seed: 31, recoverySeed: 1 });
  const bystander = await provisionWithMcpToken({ email: 'bystander-recover@example.org', seed: 32, recoverySeed: 2 });

  assert.equal((await callMcpRead(target.mcpToken)).status, 200);

  const recovered = await service.request({
    method: 'POST',
    path: '/v1/auth/recover-rotate',
    body: {
      email: target.email,
      recoveryAuthHash: target.recoveryAuthHash,
      newAuthHash: sampleAuthHash(39),
      kdfDescriptor: sampleKdfDescriptor(39),
      keyRecords: [
        {
          kind: 'passphrase',
          kdfDescriptor: sampleKdfDescriptor(39),
          wrappedDek: sampleWrappedDek(39),
        },
      ],
    },
  });
  assert.equal(recovered.status, 200);

  assert.equal((await callMcpRead(target.mcpToken)).status, 401);
  assert.equal((await callMcpWrite(target.mcpToken)).status, 401);
  assert.equal((await callMcpRead(bystander.mcpToken)).status, 200);
});

test('DEK rotation via POST /v1/sync/rotate-dek revokes all active MCP tokens for that account only', async () => {
  const target = await provisionWithMcpToken({ email: 'rotate@example.org', seed: 41, recoverySeed: 3 });
  const bystander = await provisionWithMcpToken({ email: 'bystander-rotate@example.org', seed: 42, recoverySeed: 4 });

  const pushed = await service.request({
    method: 'POST',
    path: '/v1/sync/blob',
    accessToken: target.accessToken,
    body: { baseVersion: 0, envelopeVersion: 1, ciphertext: sampleCiphertext(41, 256) },
  });
  assert.equal(pushed.status, 200);
  assert.equal((await callMcpRead(target.mcpToken)).status, 200);

  const nextRecoveryCode = sampleRecoveryCode(6);
  const rotated = await service.request({
    method: 'POST',
    path: '/v1/sync/rotate-dek',
    accessToken: target.accessToken,
    body: {
      blob: { baseVersion: 1, envelopeVersion: 1, ciphertext: sampleCiphertext(49, 256) },
      keyRecords: [
        { kind: 'passphrase', kdfDescriptor: sampleKdfDescriptor(49), wrappedDek: sampleWrappedDek(49) },
        { kind: 'recovery', kdfDescriptor: null, wrappedDek: sampleWrappedDek(50) },
      ],
      newRecoveryAuthHash: recoveryAuthHashFor(nextRecoveryCode),
      recoveryCode: nextRecoveryCode,
      currentAuthHash: target.authHash,
      shares: [],
    },
  });
  assert.equal(rotated.status, 200);

  // Rotating device session stays active, while hosted MCP tokens are revoked.
  const stillSignedIn = await service.request({
    method: 'GET',
    path: '/v1/auth/account',
    accessToken: target.accessToken,
  });
  assert.equal(stillSignedIn.status, 200);

  assert.equal((await callMcpRead(target.mcpToken)).status, 401);
  assert.equal((await callMcpWrite(target.mcpToken)).status, 401);
  assert.equal((await callMcpRead(bystander.mcpToken)).status, 200);
});

test('removing a household member revokes their household-scoped MCP token while keeping personal and owner tokens', async () => {
  const owner = await provisionWithMcpToken({ email: 'hh-owner-mcp@example.org', seed: 51 });
  const member = await provisionWithMcpToken({ email: 'hh-member-mcp@example.org', seed: 52 });
  const householdStore = createDrizzleHouseholdStore(database.db);
  const now = new Date('2026-12-23T12:00:00Z');

  const household = await householdStore.createHousehold({
    ownerAccountId: owner.accountId,
    name: 'Family Kitchen',
    wrappedHouseholdDek: Buffer.alloc(SHARE_WRAPPED_DEK_BYTES, 1),
    recipientKeyFingerprint: 'fp-owner',
    now,
  });
  const added = await householdStore.addAdultMember({
    householdId: household.id,
    actorAccountId: owner.accountId,
    memberAccountId: member.accountId,
    wrappedHouseholdDek: Buffer.alloc(SHARE_WRAPPED_DEK_BYTES, 2),
    recipientKeyFingerprint: 'fp-member',
    now,
  });
  assert.equal(added.ok, true);

  const memberHouseholdToken = await service.request<{ token: string }>({
    method: 'POST',
    path: '/v1/mcp/tokens',
    accessToken: member.accessToken,
    body: {
      label: 'Member Kitchen Agent',
      householdId: household.id,
      scopes: ['pantry:read', 'household:read'],
    },
  });
  assert.equal(memberHouseholdToken.status, 201);

  const ownerHouseholdToken = await service.request<{ token: string }>({
    method: 'POST',
    path: '/v1/mcp/tokens',
    accessToken: owner.accessToken,
    body: {
      label: 'Owner Kitchen Agent',
      householdId: household.id,
      scopes: ['pantry:read', 'household:read'],
    },
  });
  assert.equal(ownerHouseholdToken.status, 201);

  const callPantry = (rawToken: string) =>
    service.request({
      method: 'POST',
      path: '/mcp',
      headers: { authorization: `Bearer ${rawToken}` },
      body: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'get_pantry', arguments: {} },
      },
    });

  assert.equal((await callPantry(memberHouseholdToken.body.token)).status, 200);

  const removed = await householdStore.removeMemberAndRotate({
    householdId: household.id,
    actorAccountId: owner.accountId,
    targetAccountId: member.accountId,
    rotatedWraps: [
      {
        accountId: owner.accountId,
        wrappedHouseholdDek: Buffer.alloc(SHARE_WRAPPED_DEK_BYTES, 9),
        recipientKeyFingerprint: 'fp-owner-v2',
      },
    ],
    rotatedCiphertext: null,
    envelopeVersion: 1,
    now,
  });
  assert.equal(removed.ok, true);

  // Member's household token is revoked, while their personal diary token and
  // the owner's household token remain valid.
  assert.equal((await callPantry(memberHouseholdToken.body.token)).status, 401);
  assert.equal((await callMcpRead(member.mcpToken)).status, 200);
  assert.equal((await callPantry(ownerHouseholdToken.body.token)).status, 200);
});
