/**
 * HTTP and store tests for the Shared Household Vault (M7 Spec 03, ADR-0011).
 *
 * Verifies:
 *  - Dark by default when `households` is null (404 to anonymous and bearer callers alike)
 *  - Household creation, adult invite up to 6 members, hard cap rejecting 7th adult
 *  - Encrypted household blob CAS push/pull
 *  - Mandatory keyVersion rotation on member removal, immediate 404 for removed member,
 *    and 409 key-rotation-required on stale keyVersion pushes
 *  - Strict isolation from personal `/v1/sync/blob` (negative control)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createApp } from '../../src/server/create-app.js';
import { createInMemoryHouseholdStore } from '../../src/households/store.js';
import { SHARE_WRAPPED_DEK_BYTES } from '../../src/server/share-routes.js';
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
import { asArray, asNumber, asObject, asString, type JsonValue } from '../../src/lib/json.js';

function fakeWrap(seedByte: number): string {
  return Buffer.alloc(SHARE_WRAPPED_DEK_BYTES, seedByte).toString('base64');
}

async function startHarness(enabled: boolean) {
  const fixture = createAuthFixture();
  const storage = createFakeStorageAdapter();
  const households = enabled ? createInMemoryHouseholdStore() : null;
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
    households,
  });

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  if (addr === null) throw new Error('expected TCP address');
  // SAFETY: `listen(0)` binds an ephemeral TCP port, never a Unix domain socket.
  const { port } = addr as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function seedUserWithToken(email: string): Promise<{ accountId: number; token: string }> {
    const account = await fixture.store.seedAccount({ email, now: fixture.now() });
    const rawToken = `access-${account.id}-${email}`;
    await fixture.store.insertTokens([
      {
        accountId: account.id,
        kind: 'access',
        tokenHash: hashToken(rawToken),
        familyId: `fam-${account.id}`,
        expiresAt: new Date(fixture.now().getTime() + 3_600_000),
      },
    ]);
    return { accountId: account.id, token: rawToken };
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

  return { fixture, storage, seedUserWithToken, request, close };
}

async function readJson(response: Response): Promise<JsonValue> {
  // SAFETY: server JSON responses conform to JSON grammar.
  return (await response.json()) as JsonValue;
}

describe('household vault dark-by-default gating', () => {
  it('returns 404 to anonymous and authenticated callers when SYNC_HOUSEHOLDS is off', async () => {
    const harness = await startHarness(false);
    try {
      const alice = await harness.seedUserWithToken('alice@example.test');
      const anonRes = await harness.request({ method: 'GET', path: '/v1/households' });
      assert.equal(anonRes.status, 404);
      const authRes = await harness.request({ method: 'GET', path: '/v1/households', token: alice.token });
      assert.equal(authRes.status, 404);
    } finally {
      await harness.close();
    }
  });
});

describe('household vault lifecycle, 6-member cap, key rotation, and isolation', () => {
  it('enforces 6-member cap, CAS blob sync, key rotation on removal, and personal diary isolation', async () => {
    const harness = await startHarness(true);
    try {
      const owner = await harness.seedUserWithToken('owner@example.test');
      const partner = await harness.seedUserWithToken('partner@example.test');
      const outsider = await harness.seedUserWithToken('outsider@example.test');

      // Owner pushes a private diary blob to `/v1/sync/blob`.
      const personalPush = await harness.request({
        method: 'POST',
        path: '/v1/sync/blob',
        token: owner.token,
        body: {
          baseVersion: 0,
          envelopeVersion: 1,
          ciphertext: Buffer.from('owners-private-stool-and-diary').toString('base64'),
        },
      });
      assert.equal(personalPush.status, 200);

      // Owner creates household.
      const createRes = await harness.request({
        method: 'POST',
        path: '/v1/households',
        token: owner.token,
        body: {
          name: 'Kitchen Vault',
          wrappedHouseholdDek: fakeWrap(1),
          recipientKeyFingerprint: 'fp-owner',
        },
      });
      assert.equal(createRes.status, 201);
      const createdObj = asObject(await readJson(createRes));
      const householdId = asNumber(createdObj?.id);
      assert.ok(householdId !== null && householdId > 0);

      // Owner adds partner.
      const addPartner = await harness.request({
        method: 'POST',
        path: `/v1/households/${householdId}/members`,
        token: owner.token,
        body: {
          accountId: partner.accountId,
          wrappedHouseholdDek: fakeWrap(2),
          recipientKeyFingerprint: 'fp-partner',
        },
      });
      assert.equal(addPartner.status, 201);

      // Negative control: partner's personal `/v1/sync/blob` is empty (cannot see owner's diary!).
      const partnerPersonalPull = await harness.request({
        method: 'GET',
        path: '/v1/sync/blob',
        token: partner.token,
      });
      assert.equal(partnerPersonalPull.status, 404);

      // Outsider cannot read household blob (404, never leaks existence).
      const outsiderPull = await harness.request({
        method: 'GET',
        path: `/v1/households/${householdId}/blob`,
        token: outsider.token,
      });
      assert.equal(outsiderPull.status, 404);

      // Partner pushes shared pantry/allergy ciphertext.
      const push1 = await harness.request({
        method: 'POST',
        path: `/v1/households/${householdId}/blob`,
        token: partner.token,
        body: {
          baseVersion: 0,
          keyVersion: 1,
          envelopeVersion: 1,
          ciphertext: Buffer.from('encrypted-pantry-and-child-allergies-v1').toString('base64'),
        },
      });
      assert.equal(push1.status, 200);

      // CAS conflict when owner pushes stale baseVersion 0.
      const staleBase = await harness.request({
        method: 'POST',
        path: `/v1/households/${householdId}/blob`,
        token: owner.token,
        body: {
          baseVersion: 0,
          keyVersion: 1,
          envelopeVersion: 1,
          ciphertext: Buffer.from('stale').toString('base64'),
        },
      });
      assert.equal(staleBase.status, 409);

      // Fill remaining 4 seats to reach 6 total members, then verify 7th is refused.
      for (let i = 3; i <= 6; i += 1) {
        const extra = await harness.seedUserWithToken(`adult${i}@example.test`);
        const addExtra = await harness.request({
          method: 'POST',
          path: `/v1/households/${householdId}/members`,
          token: owner.token,
          body: {
            accountId: extra.accountId,
            wrappedHouseholdDek: fakeWrap(i),
            recipientKeyFingerprint: `fp-${i}`,
          },
        });
        assert.equal(addExtra.status, 201);
      }
      const seventh = await harness.seedUserWithToken('adult7@example.test');
      const addSeventh = await harness.request({
        method: 'POST',
        path: `/v1/households/${householdId}/members`,
        token: owner.token,
        body: {
          accountId: seventh.accountId,
          wrappedHouseholdDek: fakeWrap(7),
          recipientKeyFingerprint: 'fp-7',
        },
      });
      assert.equal(addSeventh.status, 409);

      // List remaining members so owner can rotate H_DEK when removing partner.
      const listRes = await harness.request({
        method: 'GET',
        path: '/v1/households',
        token: owner.token,
      });
      const listBody = asObject(await readJson(listRes));
      const householdsList = asArray(listBody?.households) ?? [];
      const firstHousehold = asObject(householdsList[0]);
      const members = asArray(firstHousehold?.members) ?? [];
      const survivingWraps = members
        .map((m) => asNumber(asObject(m)?.accountId))
        .filter((id): id is number => id !== null && id !== partner.accountId)
        .map((accountId) => ({
          accountId,
          wrappedHouseholdDek: fakeWrap(99),
          recipientKeyFingerprint: `fp-rot-${accountId}`,
        }));

      const removePartner = await harness.request({
        method: 'DELETE',
        path: `/v1/households/${householdId}/members/${partner.accountId}`,
        token: owner.token,
        body: {
          rotatedWraps: survivingWraps,
          rotatedCiphertext: Buffer.from('re-encrypted-under-key-version-2').toString('base64'),
          envelopeVersion: 1,
        },
      });
      assert.equal(removePartner.status, 200);
      const removedJson = asObject(await readJson(removePartner));
      assert.equal(asNumber(removedJson?.newKeyVersion), 2);

      // Removed partner immediately loses access (404 on pull and push).
      const partnerAfterRemoval = await harness.request({
        method: 'GET',
        path: `/v1/households/${householdId}/blob`,
        token: partner.token,
      });
      assert.equal(partnerAfterRemoval.status, 404);

      // Remaining member pushing with old keyVersion 1 gets 409 key-rotation-required.
      const staleKeyPush = await harness.request({
        method: 'POST',
        path: `/v1/households/${householdId}/blob`,
        token: owner.token,
        body: {
          baseVersion: 2,
          keyVersion: 1,
          envelopeVersion: 1,
          ciphertext: Buffer.from('old-key').toString('base64'),
        },
      });
      assert.equal(staleKeyPush.status, 409);
      const staleKeyBody = asObject(await readJson(staleKeyPush));
      assert.equal(asString(staleKeyBody?.error), 'key-rotation-required');
    } finally {
      await harness.close();
    }
  });
});
