/**
 * HTTP and unit tests for Hosted MCP Agent View, Write Inbox, and hard
 * scope isolation (M7 Spec 04, ADR-0012).
 *
 * Verifies:
 *  - Dark by default when `mcp` is null (404 on `/v1/mcp/*` and `/mcp`)
 *  - Hard rejection (`400 scope-mix-forbidden`) whenever household scopes and
 *    personal scopes are combined in one token
 *  - Stool/urine/symptom check-ins OFF by default (stripped on publish and denied on call)
 *  - Agent writes land strictly in `mcp_write_inbox`, never mutating `sync_blobs`
 *  - Immediate token revocation and audit logging
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createApp } from '../../src/server/create-app.js';
import { createInMemoryMcpStore } from '../../src/mcp/store.js';
import { validateMcpScopes } from '../../src/mcp/scopes.js';
import { createThrottleStore } from '../../src/lib/throttle.js';
import { createSilentLogger } from '../../src/logger.js';
import { hashToken } from '../../src/lib/tokens.js';
import { createAuthFixture } from './auth-context-fixture.js';
import { createFakeStorageAdapter } from './fake-storage-adapter.js';
import { createFakeRotationStore } from './fake-rotation-store.js';
import { createFakePulseStore } from './fake-pulse-store.js';
import { createFakeLegalDeclarationsStore } from './fake-legal-declarations-store.js';
import { createFakeAdminStore } from './fake-admin-store.js';
import { createFakeInviteStore } from './fake-invite-store.js';
import { createFakeBlobRollbackStore } from './fake-blob-rollback-store.js';
import { asArray, asObject, asString, type JsonValue } from '../../src/lib/json.js';

async function startHarness(enabled: boolean) {
  const fixture = createAuthFixture();
  const storage = createFakeStorageAdapter();
  const mcp = enabled ? createInMemoryMcpStore() : null;
  const app = createApp({
    authContext: fixture.ctx,
    storage,
    rotation: createFakeRotationStore(),
    pulse: createFakePulseStore(),
    legal: { store: createFakeLegalDeclarationsStore() },
    throttle: createThrottleStore({ freeAttempts: 10_000, baseLockoutMs: 1, maxLockoutMs: 1, attemptResetMs: 1 }),
    logger: createSilentLogger(),
    trustProxy: false,
    mailer: fixture.mailer,
    now: fixture.now,
    admin: {
      blobs: createFakeBlobRollbackStore(),
      token: null,
      metadata: createFakeAdminStore(),
      invites: createFakeInviteStore(),
      links: null,
    },
    mcp,
  });

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  if (addr === null) throw new Error('expected TCP address');
  // SAFETY: `listen(0)` binds a TCP port.
  const { port } = addr as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function seedUser(email: string): Promise<{ accountId: number; accessToken: string }> {
    const account = await fixture.store.seedAccount({ email, now: fixture.now() });
    const accessToken = `acct-token-${account.id}`;
    await fixture.store.insertTokens([
      {
        accountId: account.id,
        kind: 'access',
        tokenHash: hashToken(accessToken),
        familyId: `fam-${account.id}`,
        expiresAt: new Date(fixture.now().getTime() + 3_600_000),
      },
    ]);
    return { accountId: account.id, accessToken };
  }

  async function request(input: { method: string; path: string; token?: string; body?: object }) {
    const headers: Record<string, string> = {};
    if (input.token !== undefined) headers.authorization = `Bearer ${input.token}`;
    if (input.body !== undefined) headers['content-type'] = 'application/json';
    return fetch(`${baseUrl}${input.path}`, {
      method: input.method,
      headers,
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
    });
  }

  async function close(): Promise<void> {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }

  return { storage, seedUser, request, close };
}

async function readJson(response: Response): Promise<JsonValue> {
  // SAFETY: HTTP test responses are valid JSON.
  return (await response.json()) as JsonValue;
}

describe('validateMcpScopes unit guard', () => {
  it('accepts pure personal or pure household scopes and hard-rejects any mixed token', () => {
    assert.deepEqual(validateMcpScopes(['diary:read', 'diary:write']), {
      ok: true,
      family: 'personal',
      scopes: ['diary:read', 'diary:write'],
    });
    assert.deepEqual(validateMcpScopes(['pantry:read', 'recipes:read', 'household:read']), {
      ok: true,
      family: 'household',
      scopes: ['pantry:read', 'recipes:read', 'household:read'],
    });
    assert.deepEqual(validateMcpScopes(['diary:read', 'pantry:read']), {
      ok: false,
      error: 'scope-mix-forbidden',
    });
    assert.deepEqual(validateMcpScopes(['checkins:read', 'recipes:read']), {
      ok: false,
      error: 'scope-mix-forbidden',
    });
  });
});

describe('hosted MCP dark-by-default gating', () => {
  it('returns 404 on /v1/mcp/* and /mcp when MCP_ENABLED is off', async () => {
    const harness = await startHarness(false);
    try {
      const user = await harness.seedUser('dark@example.test');
      assert.equal(
        (await harness.request({ method: 'GET', path: '/v1/mcp/tokens', token: user.accessToken })).status,
        404,
      );
      assert.equal(
        (await harness.request({ method: 'POST', path: '/mcp', body: { jsonrpc: '2.0', id: 1, method: 'ping' } }))
          .status,
        404,
      );
    } finally {
      await harness.close();
    }
  });
});

describe('hosted MCP Agent View, Write Inbox, check-ins privacy, and scope-mix rejection', () => {
  it('enforces scope isolation, default-OFF check-ins, Write Inbox isolation, revocation, and audit', async () => {
    const harness = await startHarness(true);
    try {
      const user = await harness.seedUser('alice@example.test');

      // 1. Mixed household + personal token MUST be rejected with 400 scope-mix-forbidden.
      const mixedRes = await harness.request({
        method: 'POST',
        path: '/v1/mcp/tokens',
        token: user.accessToken,
        body: { label: 'Bad mixed agent', scopes: ['diary:read', 'pantry:read'] },
      });
      assert.equal(mixedRes.status, 400);
      assert.equal(asString(asObject(await readJson(mixedRes))?.error), 'scope-mix-forbidden');

      // 2. Publish Agent View with check-ins OFF (default): bodyCheckins must be stripped!
      const pubOff = await harness.request({
        method: 'PUT',
        path: '/v1/mcp/agent-view',
        token: user.accessToken,
        body: {
          includesCheckins: false,
          payload: {
            foodLogs: [{ dayKey: '2026-12-21', name: 'Oatmeal', kcal: 280 }],
            bodyCheckins: [{ dayKey: '2026-12-21', bristolScale: 6 }],
          },
        },
      });
      assert.equal(pubOff.status, 200);

      // Mint a personal token carrying diary:read, diary:write, checkins:read.
      const mintRes = await harness.request({
        method: 'POST',
        path: '/v1/mcp/tokens',
        token: user.accessToken,
        body: { label: 'Claude Personal', scopes: ['diary:read', 'diary:write', 'checkins:read'] },
      });
      assert.equal(mintRes.status, 201);
      const minted = asObject(await readJson(mintRes));
      const mcpToken = asString(minted?.token);
      const tokenId = asString(minted?.id);
      assert.ok(mcpToken !== null && tokenId !== null);

      // Reading food log succeeds.
      const foodCall = await harness.request({
        method: 'POST',
        path: '/mcp',
        token: mcpToken,
        body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_food_log', arguments: {} } },
      });
      assert.equal(foodCall.status, 200);
      assert.ok(JSON.stringify(await readJson(foodCall)).includes('Oatmeal'));

      // Reading check-ins is DENIED while includesCheckins is false!
      const checkinsDenied = await harness.request({
        method: 'POST',
        path: '/mcp',
        token: mcpToken,
        body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_body_checkins', arguments: {} } },
      });
      const deniedStr = JSON.stringify(await readJson(checkinsDenied));
      assert.ok(deniedStr.includes('"isError":true'));
      assert.ok(!deniedStr.includes('bristolScale'));

      // Calling a household tool with a personal token is DENIED.
      const pantryDenied = await harness.request({
        method: 'POST',
        path: '/mcp',
        token: mcpToken,
        body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_pantry', arguments: {} } },
      });
      assert.ok(JSON.stringify(await readJson(pantryDenied)).includes('Scope denied'));

      // Writing via `log_meal` queues into Write Inbox and NEVER mutates personal `sync_blobs`.
      const writeCall = await harness.request({
        method: 'POST',
        path: '/mcp',
        token: mcpToken,
        body: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'log_meal', arguments: { dayKey: '2026-12-21', items: [{ name: 'Eggs', grams: 120 }] } },
        },
      });
      assert.equal(writeCall.status, 200);
      const personalBlobRes = await harness.request({
        method: 'GET',
        path: '/v1/sync/blob',
        token: user.accessToken,
      });
      assert.equal(personalBlobRes.status, 404);

      const inboxRes = await harness.request({ method: 'GET', path: '/v1/mcp/inbox', token: user.accessToken });
      assert.equal(inboxRes.status, 200);
      const inboxItems = asArray(asObject(await readJson(inboxRes))?.items) ?? [];
      assert.equal(inboxItems.length, 1);
      const inboxItemId = asString(asObject(inboxItems[0])?.id);
      assert.ok(inboxItemId !== null);

      // App acknowledges merged inbox item.
      const ackRes = await harness.request({
        method: 'DELETE',
        path: `/v1/mcp/inbox/${inboxItemId}`,
        token: user.accessToken,
      });
      assert.equal(ackRes.status, 204);

      // Audit log captured all 4 tool calls.
      const auditRes = await harness.request({ method: 'GET', path: '/v1/mcp/audit', token: user.accessToken });
      assert.equal(auditRes.status, 200);
      const auditEntries = asArray(asObject(await readJson(auditRes))?.entries) ?? [];
      assert.equal(auditEntries.length, 4);

      // Revoking token immediately blocks further `/mcp` calls with 401.
      const revokeRes = await harness.request({
        method: 'DELETE',
        path: `/v1/mcp/tokens/${tokenId}`,
        token: user.accessToken,
      });
      assert.equal(revokeRes.status, 204);
      const afterRevoke = await harness.request({
        method: 'POST',
        path: '/mcp',
        token: mcpToken,
        body: { jsonrpc: '2.0', id: 5, method: 'ping' },
      });
      assert.equal(afterRevoke.status, 401);
    } finally {
      await harness.close();
    }
  });
});
