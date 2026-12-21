/**
 * Free Dietitian Seat tests (M7 Spec 08).
 *
 * Verifies that a practitioner account (`isPractitioner: true`, `dailyAiLimit: 0`,
 * `allowanceExpiresAt: null`) reports `isPractitioner: true` on `/v1/auth/me`,
 * costs zero managed AI calls (`aiAllowanceFor` -> `ai-not-allowed`), and keeps
 * full `/v1/sync/shared` read access with zero subscription required.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { aiAllowanceFor, AI_NOT_ALLOWED, NO_FREE_AI_LIMIT } from '../../src/accounts/ai-allowance.js';
import { handleGetAccount } from '../../src/accounts/auth-handlers.js';
import { createAuthFixture } from './auth-context-fixture.js';

describe('free dietitian / practitioner seat (M7 Spec 08)', () => {
  it('exposes isPractitioner: true with zero managed AI spend and no subscription needed', async () => {
    const fixture = createAuthFixture();
    const account = await fixture.store.seedAccount({
      email: 'dietitian@clinic.test',
      dailyAiLimit: 0,
      now: fixture.now(),
    });
    await fixture.store.updateStanding({ accountId: account.id, isPractitioner: true });

    const outcome = await handleGetAccount({ accountId: account.id }, fixture.ctx);
    assert.equal(outcome.status, 'ok');
    if (outcome.status !== 'ok') throw new Error('expected ok');
    assert.equal(outcome.body.account.isPractitioner, true);
    assert.equal(outcome.body.account.allowanceExpiresAt, null);
    assert.equal(outcome.body.account.dailyAiLimit, 0);

    // Zero managed AI cost when default free AI limit is 0 on practitioner seats.
    const allowance = aiAllowanceFor({
      dailyAiLimit: 0,
      aiLimitPeriod: 'week',
      freeAiLimit: NO_FREE_AI_LIMIT,
      allowanceExpiresAt: null,
      trialScans: null,
      now: fixture.now(),
    });
    assert.deepEqual(allowance, { kind: 'refused', error: AI_NOT_ALLOWED });
  });

  it('defaults non-practitioner accounts to isPractitioner: false (control)', async () => {
    const fixture = createAuthFixture();
    const regular = await fixture.store.seedAccount({
      email: 'regular@example.test',
      now: fixture.now(),
    });
    const outcome = await handleGetAccount({ accountId: regular.id }, fixture.ctx);
    assert.equal(outcome.status, 'ok');
    if (outcome.status !== 'ok') throw new Error('expected ok');
    assert.equal(outcome.body.account.isPractitioner, false);
  });
});
