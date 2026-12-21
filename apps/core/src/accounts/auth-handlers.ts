/**
 * Account handler cores — the `/v1/auth/*` policy, written against injected
 * dependencies (`AuthContext`) rather than a database, a clock or a mailer.
 *
 * Same discipline as the sync handler cores (`server/push-handler.ts` and
 * friends), for the same reason: everything interesting about authentication
 * is a decision, and decisions should be testable without standing up
 * Postgres. The Express glue lives in `register-auth-routes.ts`; the Drizzle
 * `AccountStore` in `db/account-store.ts`.
 *
 * Nothing here throws for an expected outcome. Every path returns a typed
 * `AuthOutcome`, which the glue maps 1:1 onto a status code.
 *
 * THE PROPERTY THAT MUST NOT BE BROKEN: nothing in this file ever sees, or
 * can derive, a value that decrypts a blob. The client's auth-hash is one
 * HKDF branch; the passphrase-KEK is another, with a different `info` label.
 * `wrappedDek` bytes pass through as opaque input to the store.
 *
 * WHAT M192 CHANGED ABOUT THAT SENTENCE, AND WHAT IT DID NOT. This file now
 * seals and opens the RECOVERY CODE (`lib/escrow.ts`, ADR-0005). A recovery
 * code is not a key: it becomes one only after the client runs HKDF over it,
 * and nothing on this server ever does. The operator's power is real and is
 * written down in ADR-0005 rather than hidden behind that distinction — but
 * the code path is unchanged, and no function here has ever held a DEK.
 */
import type {
  AccountRecord,
  AccountStore,
  KeyRecordSubmission,
  MemberInviteGrant,
  NewTokenInput,
  RedeemInviteResult,
  StoredToken,
} from './account-store.js';
import type { KdfDescriptor } from '../lib/kdf-descriptor.js';
import { deriveDummyKdfDescriptor } from '../lib/kdf-descriptor.js';
import { computeVerifier, verifierMatches } from '../lib/verifier.js';
import { openRecoveryCode, sealRecoveryCode } from '../lib/escrow.js';
import { utcDayKey } from '../lib/utc-day.js';
import {
  classifyToken,
  computeExpiry,
  isSignupInviteToken,
  hashToken,
  RESET_TOKEN_TTL_MS,
  TOKEN_TTL_MS,
  type GeneratedToken,
} from '../lib/tokens.js';
import type { Logger } from '../logger.js';
import type { Mailer } from '../mail/mailer.js';
import { DEFAULT_INVITE_TTL_MS, type InviteStore, type PendingInvite } from '../admin/invite-store.js';
import {
  MEMBER_INVITE_CAP_REACHED,
  MEMBER_INVITES_NEED_A_PLAN,
  memberInviteFields,
  type MemberInvitePolicy,
} from './member-invites.js';
import {
  asFields,
  parseAuthHashField,
  parseDisplayName,
  parseEmail,
  parseKdfDescriptorField,
  parseKeyRecordSubmissions,
  parseOptionalRecoveryAuthHash,
  parseRecoveryCode,
  parseTokenField,
} from './auth-input.js';
import { asString, type JsonObject, type JsonValue } from '../lib/json.js';
import type { AccountView, AiQuotaView, InstanceHealthConsent, InstanceLanguage } from '../protocol.js';
import { isActivityMailConsentActive } from '../activity-mail/consent.js';
import { parseActivityMailFields, type ActivityMailFields } from '../activity-mail/consent-input.js';
import type { AccountEraseNotifier } from './erase-notifier.js';
import type { MailRecipientEraser } from '../mail/recipient-eraser.js';
import { SIGNUP_REQUEST_REFUSALS, readSignupIntent, type OpenSignupSurface } from './open-signup.js';
import { isDisposableAddress } from './disposable-domains.js';
import { trialKeyFor } from './trial-key.js';
import { isUnpaidTrial, trialEndedBy, trialScansView } from './scan-trial.js';
import { HEALTH_CONSENT_REQUIRED, healthConsentView, matchesHealthConsent } from './health-consent.js';
import { PASSPHRASE_REJECTED } from './passphrase-gate.js';
import { aiAllowanceFor, effectiveFreeAiLimit, NO_FREE_AI_LIMIT, type AiLimitWindow } from './ai-allowance.js';
import { quotaWindowOf } from '../ai/quota-window.js';
import { effectiveCapabilities, toWireCapabilities } from '../lib/capabilities.js';
import type { InstanceStanding } from './instance-standing.js';

/** Everything the handlers need from the outside world. All of it injected — none of it imported. */
export interface AuthContext {
  store: AccountStore;
  /** `HMAC` key for verifiers, derived from `SERVER_SECRET` (`lib/server-secrets.ts`). */
  pepper: string;
  /** `HMAC` key behind deterministic dummy KDF descriptors. */
  enumerationSecret: string;
  /**
   * The 32-byte AES-256-GCM key that seals `accounts.recovery_code_escrow`,
   * derived from `SERVER_SECRET` under its own frozen label. It is the one
   * value in this context that DECRYPTS something; see `lib/escrow.ts`.
   */
  escrowKey: Buffer;
  /** The two letters this service sends. A no-op implementation on an instance with no mail configured. */
  mailer: Mailer;
  now(): Date;
  mintToken(): GeneratedToken;
  /**
   * Mints a password-reset token (`sr_`). SEPARATE from {@link AuthContext.mintToken}
   * because the prefix binds the token to one endpoint: a session token posted
   * to `/reset/open`, or a reset token sent as a bearer, is refused by shape
   * before anything is looked up.
   */
  mintResetToken(): GeneratedToken;
  mintFamilyId(): string;
  logger: Logger;
  /**
   * The member-invite surface, or `null`/absent on an instance where members
   * cannot invite anybody, which is the default and what every existing deployment
   * keeps (M212).
   *
   * `null` IS NOT "MOUNTED BUT REFUSING". `POST /v1/auth/invites` is not
   * registered at all then, and the path answers the ordinary unknown-path
   * 404, exactly as the admin, share, research and feedback trees do when
   * their flag is unset. Both handlers below still check it, which is
   * defence in depth rather than the mechanism.
   *
   * THE STORE IS THE OPERATOR'S `InviteStore`, deliberately the same one, and
   * this is the one place a user request may reach it. `admin/invite-store.ts`
   * argues at length that a minting method must not be one autocomplete away
   * from every auth handler; what M212 changes is that ONE handler mints, on
   * terms it takes from {@link MemberInvitePolicy} and never from the caller,
   * and no other handler in this file is given the surface.
   */
  memberInvites?: MemberInviteSurface | null;
  /**
   * The open sign-up door (M253), or `null`/absent on an instance without
   * `OPEN_SIGNUP=true`, which is the default and every invite-only instance.
   *
   * `null` IS NOT "MOUNTED BUT REFUSING", for the reason
   * {@link AuthContext.memberInvites} gives: `POST /v1/auth/signup-request` is
   * not registered then, and the path answers the ordinary unknown-path 404.
   * THE SECOND HANDLER HERE THAT MAY REACH THE OPERATOR'S `InviteStore`, and
   * the only unauthenticated one. It mints on the instance's terms from
   * {@link OpenSignupSurface.grant} and takes nothing from the body but an
   * address and a captcha token.
   */
  openSignup?: OpenSignupSurface | null;
  /**
   * The health-data consent this instance asks of every account
   * (`HEALTH_CONSENT_VERSION`), or `null`/absent on an instance that asks for
   * none, which is the self-hosted default.
   *
   * THE SAME BINDING `/health` PUBLISHES AS `instance.healthConsent`
   * (`main.ts`), so the version a client is shown and the version this
   * context demands cannot disagree.
   *
   * `null` IS NOT "MOUNTED BUT REFUSING", for the reason
   * {@link AuthContext.memberInvites} gives: `POST
   * /v1/auth/account/health-consent` is not registered then and answers the
   * ordinary unknown-path 404, and `POST /v1/auth/signup` ignores a
   * `healthConsent` field it was sent.
   *
   * SET, IT IS REQUIRED ON EVERY DATA ROUTE (2026-09-29), not only asked for
   * here. `create-app.ts` builds `requireHealthConsent` from this binding, and
   * the AI proxy reads the same one, so an account without the current
   * version is refused `403 health-consent-required` everywhere but the routes
   * it needs to agree, to leave and to read its own copy.
   */
  healthConsent?: InstanceHealthConsent | null;
  /**
   * What the instance grants an account with no record of its own
   * (`DEFAULT_FREE_DAILY_AI_LIMIT`), or `null`/absent for an instance that
   * configured none, which is the default and every self-hoster.
   *
   * READ BY THE ACCOUNT VIEW and handed on to the AI proxy by `create-app.ts`,
   * so the free limit a person is shown is the one the proxy enforces.
   */
  standing?: InstanceStanding | null;
  /**
   * Runs work AFTER the response is sent, without the response waiting for
   * it. Absent means `setImmediate`, which is what `main.ts` runs.
   *
   * WHAT USES IT: `POST /v1/auth/reset/request`, whose store write and letter
   * happen only for an address that exists. Awaited, they made a known
   * address measurably slower than an unknown one. The task catches and logs
   * its own failures; a scheduler must not expect a rejection.
   *
   * INJECTED so a test can wait for the work it scheduled (`settle` in the
   * fixtures) rather than sleeping.
   */
  afterResponse?: (task: () => Promise<void>) => void;
  /**
   * Tells the biller an account is about to be erased, or `null`/absent on an
   * instance no biller stands behind. Called by `handleDeleteAccount` before
   * the delete, and read off this context by the admin delete route too, so
   * both erasure paths share one binding. It never throws. See
   * `accounts/erase-notifier.ts`.
   */
  accountEraseNotifier?: AccountEraseNotifier | null;
  /**
   * Asks the mail service to erase every copy of a deleted account's address,
   * or `null`/absent when the mail API is not Pigeon (no mail, SMTP, another
   * HTTP API). Called by `handleDeleteAccount` AFTER the delete, and read off
   * this context by the admin delete route too. It never throws and waits at
   * most two seconds. See `mail/recipient-eraser.ts`.
   */
  mailRecipientEraser?: MailRecipientEraser | null;
  /**
   * The activity reminder offer, or `null`/absent for an instance that makes
   * none, which then ignores a ticked sign-up box. `isOffered` is THE SAME
   * BINDING `/health` publishes as `instance.activityMail` (`create-app.ts`
   * reads it off this context), so a client is never shown a box this
   * handler would ignore, or the reverse. It reads the process-local settings,
   * never the row.
   */
  activityMail?: ActivityMailOffer | null;
}

/** See {@link AuthContext.activityMail}. */
export interface ActivityMailOffer {
  /** A real mailer and at least one kind turned on, right now. */
  isOffered(): boolean;
  /** `INSTANCE_LANGUAGE`, the reminders' language when the client names none. */
  defaultLanguage: InstanceLanguage;
}

/** What `POST /v1/auth/invites` needs to exist: the invite table, and what an invitation is worth. */
export interface MemberInviteSurface {
  invites: InviteStore;
  policy: MemberInvitePolicy;
}

export interface SessionTokens {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface SessionResponse {
  account: AccountView;
  tokens: SessionTokens;
}

/** `POST /v1/auth/invite-lookup` — what a person is shown before they choose a passphrase. */
export interface InviteLookupResponse {
  email: string;
  displayName: string | null;
  expiresAt: string;
}

/** `POST /v1/auth/reset/open` — the escrowed code, handed over once. */
export interface ResetOpenResponse {
  email: string;
  recoveryCode: string;
}

/**
 * Every outcome an auth handler can produce, in HTTP-shaped terms so the glue
 * needs no policy of its own. `reason` strings are diagnostic; clients branch
 * on the status. The three machine-shaped reasons (`invite-invalid`,
 * `reset-invalid`, `account-suspended`) are the exception the contract fixes,
 * and they are constants below rather than literals at a call site.
 */
export type AuthOutcome<T> =
  | { status: 'ok'; body: T }
  | { status: 'created'; body: T }
  | { status: 'accepted'; body: T }
  | { status: 'no-content' }
  | { status: 'invalid'; reason: string }
  | { status: 'unauthorized'; reason: string }
  | { status: 'forbidden'; reason: string }
  | { status: 'not-found'; reason: string }
  | { status: 'conflict'; reason: string }
  | { status: 'unavailable'; reason: string };

/**
 * Compared against when no account exists, so an unknown address costs the same
 * constant-time comparison as a wrong auth-hash. 64 hex characters — the exact
 * width of a real verifier, because `verifierMatches` short-circuits on a
 * length mismatch.
 */
const ABSENT_ACCOUNT_VERIFIER = '0'.repeat(64);

/** A single generic message for every login failure — never "no such account" vs "wrong passphrase". */
const LOGIN_REJECTED = 'invalid email or passphrase';

/**
 * The ONE failure the recovery endpoints ever report. An unknown address, an
 * account that never set a recovery code, a wrong code, and a rotation that
 * lost a race all come back as this exact string with this exact status —
 * see `handleRecover` for why the list has to be that long.
 */
const RECOVERY_REJECTED = 'invalid email or recovery code';

/**
 * The contract's fixed reason for a suspended account, on every surface:
 * login, refresh, every bearer route, the recovery paths and the admin tree.
 * A machine-shaped string rather than a sentence, because a client renders its
 * own copy for this one and must be able to recognise it.
 */
export const ACCOUNT_SUSPENDED = 'account-suspended';

/**
 * The ONE failure every invite path reports — unknown, malformed, wrong
 * service, expired, revoked and already redeemed alike. Telling them apart
 * would let a caller probe which tokens exist and learn that a token had once
 * been real.
 */
export const INVITE_INVALID = 'invite-invalid';

/** The ONE failure `POST /v1/auth/reset/open` reports: unknown, spent and expired share it. */
export const RESET_INVALID = 'reset-invalid';

function invalid<T>(reason: string): AuthOutcome<T> {
  return { status: 'invalid', reason };
}

function suspended<T>(): AuthOutcome<T> {
  return { status: 'forbidden', reason: ACCOUNT_SUSPENDED };
}

/**
 * The allowance the proxy would apply to the account's next request, or
 * `null` when it would refuse it for want of a grant (2026-10-07).
 *
 * THE PROXY'S OWN LADDER AND WINDOW, called with the same inputs, so the
 * kind, the limit, the window and the reset instant here are the ones the
 * proxy holds the next request to. `used` is summed over the same days the
 * proxy sums. It reads no scan count: a spent trial is the proxy's refusal to
 * make and the view's `trialScans` to show.
 */
async function aiQuotaOf(input: {
  account: AccountRecord;
  freeAiLimit: AiLimitWindow;
  ctx: AuthContext;
  now: Date;
}): Promise<AiQuotaView | null> {
  const { account, freeAiLimit, ctx, now } = input;
  const allowance = aiAllowanceFor({
    dailyAiLimit: account.dailyAiLimit,
    aiLimitPeriod: account.aiLimitPeriod,
    freeAiLimit,
    allowanceExpiresAt: account.allowanceExpiresAt,
    trialScans: account.trialScans,
    now,
  });
  if (allowance.kind === 'refused') return null;
  // A trial whose scans or days have run out is refused by the proxy before
  // any count is read (`ai/proxy.ts`, 2c and 2d), so there is no quota to show.
  if (allowance.kind === 'trial') {
    const endedBy = trialEndedBy({
      trialScans: account.trialScans,
      trialScansUsed: account.trialScansUsed,
      trialEndsAt: account.trialEndsAt,
      allowanceExpiresAt: account.allowanceExpiresAt,
      freeDailyAiLimit: freeAiLimit.limit,
      now,
    });
    if (endedBy !== null) return null;
  }
  const window = quotaWindowOf({ period: allowance.period, now });
  const used = await ctx.store.aiUsageBetween({ accountId: account.id, fromDay: window.fromDay, toDay: window.day });
  return {
    kind: allowance.kind,
    limit: allowance.limit,
    period: allowance.period,
    used,
    resetsAt: window.resetsAt.toISOString(),
  };
}

/**
 * The ONE function that turns an account row into a response body, and it
 * names every field it emits.
 *
 * It is `async` because `aiUsedToday` is a second read, and that cost is
 * deliberate: a client that shows "3 of 200 used today" on the account screen
 * would otherwise need a second endpoint, and a second endpoint would drift
 * from this one about which day "today" is.
 */
async function toAccountView(account: AccountRecord, ctx: AuthContext): Promise<AccountView> {
  // ONE INSTANT for every field below, so `aiUsedToday` and `aiQuota` cannot
  // fall on two sides of a midnight.
  const now = ctx.now();
  const aiUsedToday = await ctx.store.aiUsageOn({ accountId: account.id, day: utcDayKey(now) });
  // THE FREE LIMIT THE PROXY ENFORCES, read once for the two fields that show it.
  const freeAiLimit = effectiveFreeAiLimit({
    own: account.freeDailyAiLimit,
    instanceDefault: ctx.standing?.defaultFreeAiLimit ?? NO_FREE_AI_LIMIT,
  });
  const aiQuota = await aiQuotaOf({ account, freeAiLimit, ctx, now });
  const memberInvites = ctx.memberInvites ?? null;
  // COUNTED ONLY WHERE THE COUNT MEANS SOMETHING. An admin and an instance
  // with the feature off both report `null` (see `member-invites.ts` for why
  // that is not `0`), and neither needs a query to say so: this is a third
  // read on the account screen, and one that would always be answered with
  // `null` is a round trip bought for nothing.
  const minted =
    memberInvites === null || account.role === 'admin'
      ? 0
      : await memberInvites.invites.countMintedBy({ accountId: account.id });
  return {
    id: account.id,
    email: account.email,
    displayName: account.displayName,
    role: account.role,
    isPractitioner: account.isPractitioner ?? false,
    dailyAiLimit: account.dailyAiLimit,
    aiLimitPeriod: account.aiLimitPeriod,
    aiUsedToday,
    aiQuota,
    allowanceExpiresAt: account.allowanceExpiresAt?.toISOString() ?? null,
    // THE LIMIT THE PROXY ENFORCES, not the bare column: an account with no free
    // limit of its own is held to the instance's standing default, and a client
    // that shows "N a day" or "N a week" must show that N, in that window. Equal
    // to the column, per day, on an instance with no default.
    freeDailyAiLimit: freeAiLimit.limit,
    freeAiLimitPeriod: freeAiLimit.period,
    // THE CAPABILITIES THE PROXY CHECKS, not the bare record: the account's
    // own list, else the instance default, else `null` for "no check".
    capabilities: toWireCapabilities(
      effectiveCapabilities({
        own: account.capabilities,
        instanceDefault: ctx.standing?.defaultCapabilities ?? null,
      }),
    ),
    trialScans: trialScansView({ granted: account.trialScans, used: account.trialScansUsed }),
    trialEndsAt: account.trialEndsAt?.toISOString() ?? null,
    suspendedAt: account.suspendedAt?.toISOString() ?? null,
    ...memberInviteFields({
      role: account.role,
      minted,
      policy: memberInvites?.policy ?? null,
      isUnpaidTrial: isUnpaidTrial({
        trialScans: account.trialScans,
        allowanceExpiresAt: account.allowanceExpiresAt,
        now,
      }),
    }),
    healthConsent: healthConsentView(account.healthConsent),
    activityMail: isActivityMailConsentActive(account.activityMail),
    createdAt: account.createdAt.toISOString(),
  };
}

interface MintedSession {
  tokens: SessionTokens;
  rows: NewTokenInput[];
}

/**
 * Mints one access/refresh pair sharing a family id. Returns both the raw
 * tokens (for the response) and the rows to persist (digests only) — the
 * caller decides whether they are inserted standalone or inside a rotation
 * transaction.
 */
function mintSession(ctx: AuthContext, input: { accountId: number; familyId: string }): MintedSession {
  const now = ctx.now();
  const access = ctx.mintToken();
  const refresh = ctx.mintToken();
  const accessExpiresAt = computeExpiry(now, TOKEN_TTL_MS.access);
  const refreshExpiresAt = computeExpiry(now, TOKEN_TTL_MS.refresh);

  return {
    tokens: {
      accessToken: access.raw,
      accessTokenExpiresAt: accessExpiresAt.toISOString(),
      refreshToken: refresh.raw,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    },
    rows: [
      {
        accountId: input.accountId,
        kind: 'access',
        tokenHash: access.hash,
        familyId: input.familyId,
        expiresAt: accessExpiresAt,
      },
      {
        accountId: input.accountId,
        kind: 'refresh',
        tokenHash: refresh.hash,
        familyId: input.familyId,
        expiresAt: refreshExpiresAt,
      },
    ],
  };
}

/** Signs the caller in: mints a pair, persists the digests, and builds the body. */
async function issueSession(account: AccountRecord, ctx: AuthContext): Promise<SessionResponse> {
  const session = mintSession(ctx, { accountId: account.id, familyId: ctx.mintFamilyId() });
  await ctx.store.insertTokens(session.rows);
  return { account: await toAccountView(account, ctx), tokens: session.tokens };
}

// ---------------------------------------------------------------------------
// Pre-login: KDF descriptor
// ---------------------------------------------------------------------------

/**
 * `POST /v1/auth/kdf` — the salt and cost parameters a new device needs BEFORE
 * it can authenticate.
 *
 * POST rather than GET, for a read: a GET would put the address in the request
 * line, and from there into access logs, proxy logs, `Referer` headers and
 * browser history. An endpoint whose entire purpose is not disclosing who has
 * an account should not scatter the identifier it was asked about. That
 * argument was already true for a handle; with an address back on the wire it
 * is the difference between a leak and a mailing list.
 *
 * Unknown addresses get a deterministic dummy (`lib/kdf-descriptor.ts`),
 * produced on this same code path with this same response shape, derived over
 * the CANONICAL email.
 *
 * BOTH BRANCHES DO IDENTICAL WORK, and that is deliberate. The dummy is
 * derived unconditionally — including for accounts that exist and will never
 * use it — so that a real lookup and a miss cost the same one query plus the
 * same one HMAC. Computing it lazily (`account?.kdfDescriptor ?? derive(...)`)
 * left a measurable timing delta: the *response* said nothing, but how long it
 * took to produce did. An oracle that answers in nanoseconds is still an
 * oracle. The wasted HMAC is a rounding error next to the database round-trip.
 *
 * Rate-limiting is the second half of this defence and lives in the route
 * (`register-auth-routes.ts`): a timing signal this small needs many samples
 * per address to rise above network noise, and the per-IP throttle is what
 * denies an attacker those samples.
 */
export async function handleGetKdfDescriptor(
  input: { email: JsonValue | undefined },
  ctx: AuthContext,
): Promise<AuthOutcome<{ kdfDescriptor: KdfDescriptor }>> {
  const email = parseEmail(input.email);
  if (!email.ok) return invalid(email.reason);

  const account = await ctx.store.findAccountByEmail(email.value);
  // Computed before the branch, never inside it — see the header. Derived over
  // the CANONICAL address, so two spellings of one unknown address cannot be
  // told apart by their descriptors.
  const dummy = deriveDummyKdfDescriptor({ identifier: email.value, enumerationSecret: ctx.enumerationSecret });
  const kdfDescriptor = account === null ? dummy : account.kdfDescriptor;

  return { status: 'ok', body: { kdfDescriptor } };
}

// ---------------------------------------------------------------------------
// Invite lookup
// ---------------------------------------------------------------------------

/**
 * `POST /v1/auth/invite-lookup` — who this invitation is for.
 *
 * The client calls it when a person opens the link in their mail, so the
 * signup form can show the address the letter went to instead of asking them
 * to type it. That is the whole point of an ADDRESSED invite: the person never
 * enters their own email, so they cannot mistype it into an account nobody can
 * reach.
 *
 * IT IS NOT AN ORACLE, and the shape of this function is why. Unknown, spent,
 * revoked, expired and wrong-service tokens all answer one `404` with one
 * message, and every one of them costs the same work: the token is hashed and
 * the table is queried on both branches. Returning early on a malformed token
 * would make the response time the thing that says which tokens are real.
 *
 * Throttled per IP in `register-auth-routes.ts`, which is what denies an
 * attacker the volume a residual timing signal would need.
 */
export async function handleInviteLookup(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<InviteLookupResponse>> {
  const fields = asFields(body);
  const inviteToken = parseTokenField(fields.inviteToken, 'inviteToken');
  // A missing or malformed token is hashed anyway — as the empty string — so
  // the query runs on every branch and the answer costs the same.
  const raw = inviteToken.ok ? inviteToken.value : '';
  const addressing = await ctx.store.findInviteAddressing({
    inviteTokenHash: hashToken(raw),
    now: ctx.now(),
  });

  // The shape gate is applied to the RESULT rather than before the lookup, for
  // the same reason: a `gi_` token from the retired gateway, or a session
  // token pasted here, must cost exactly what a wrong `si_` token costs.
  if (addressing === null || !isSignupInviteToken(raw)) {
    return { status: 'not-found', reason: INVITE_INVALID };
  }

  return {
    status: 'ok',
    body: {
      email: addressing.email,
      displayName: addressing.displayName,
      expiresAt: addressing.expiresAt.toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Signup
// ---------------------------------------------------------------------------

/** Everything a signup body carries, once every field has been decoded. */
interface SignupSubmission {
  inviteToken: string;
  authHash: string;
  kdfDescriptor: KdfDescriptor;
  displayName: string | null;
  recoveryAuthHash: string;
  recoveryCode: string;
  keyRecords: KeyRecordSubmission[];
  /** The reminder box and the client's language, each `undefined` when absent. */
  activityMail: ActivityMailFields;
}

type ParseSignupResult = { ok: true; value: SignupSubmission } | { ok: false; outcome: AuthOutcome<never> };

/**
 * Decodes a signup body, or says which status it fails with.
 *
 * THE INVITE IS PARSED FIRST AND ITS FAILURE IS A `403`, NOT A `400`. A caller
 * must not be able to learn what a well-formed invite looks like by watching
 * the status code change, so a missing, malformed or wrong-service token reads
 * exactly as a wrong one does. Every other field is an ordinary `400`.
 */
function parseSignup(fields: JsonObject): ParseSignupResult {
  const inviteToken = parseTokenField(fields.inviteToken, 'inviteToken');
  // THE SHAPE GATE, and it runs before anything else: a token minted by the
  // retired gateway (`gi_`) is refused here without ever being hashed against
  // this service's invite rows. Its answer is the SAME `invite-invalid` a
  // wrong, spent, revoked or expired token gets.
  if (!inviteToken.ok || !isSignupInviteToken(inviteToken.value)) {
    return { ok: false, outcome: { status: 'forbidden', reason: INVITE_INVALID } };
  }

  const authHash = parseAuthHashField(fields.authHash);
  if (!authHash.ok) return { ok: false, outcome: invalid(authHash.reason) };
  const kdfDescriptor = parseKdfDescriptorField(fields.kdfDescriptor);
  if (!kdfDescriptor.ok) return { ok: false, outcome: invalid(kdfDescriptor.reason) };
  const displayName = parseDisplayName(fields.displayName);
  if (!displayName.ok) return { ok: false, outcome: invalid(displayName.reason) };

  // REQUIRED SINCE M192, both of them. The client no longer SHOWS the recovery
  // code to the person, so an account created without one is an account whose
  // lost passphrase is terminal and whose owner was never warned. `null` used
  // to be a legitimate "this account has no second authenticator"; it is now a
  // `400`.
  const recoveryAuthHash = parseAuthHashField(fields.recoveryAuthHash, 'recoveryAuthHash');
  if (!recoveryAuthHash.ok) return { ok: false, outcome: invalid(recoveryAuthHash.reason) };
  const recoveryCode = parseRecoveryCode(fields.recoveryCode);
  if (!recoveryCode.ok) return { ok: false, outcome: invalid(recoveryCode.reason) };

  const keyRecords = parseKeyRecordSubmissions(fields.keyRecords);
  if (!keyRecords.ok) return { ok: false, outcome: invalid(keyRecords.reason) };
  const kinds = new Set(keyRecords.value.map((record) => record.kind));
  // BOTH RECORDS OR NEITHER ACCOUNT. A signup without the `passphrase` record
  // creates a login that decrypts nothing; one without the `recovery` record
  // creates an escrowed code that unwraps nothing, which is a mailed reset
  // that fails on the day it is needed.
  if (!kinds.has('passphrase') || !kinds.has('recovery')) {
    return {
      ok: false,
      outcome: invalid('keyRecords must contain exactly one passphrase record and one recovery record'),
    };
  }
  const activityMail = parseActivityMailFields({ activityMail: fields.activityMail, language: fields.language });
  if (!activityMail.ok) return { ok: false, outcome: invalid(activityMail.reason) };

  return {
    ok: true,
    value: {
      inviteToken: inviteToken.value,
      authHash: authHash.value,
      kdfDescriptor: kdfDescriptor.value,
      displayName: displayName.value,
      recoveryAuthHash: recoveryAuthHash.value,
      recoveryCode: recoveryCode.value,
      keyRecords: keyRecords.value,
      activityMail: activityMail.value,
    },
  };
}

/**
 * The reminder consent a new account starts with: the ticked box, at the
 * redemption instant, on an instance that offers reminders right now. Any
 * other answer, an unticked box included, is no consent.
 */
function signupActivityMailConsent(input: {
  fields: ActivityMailFields;
  offer: ActivityMailOffer | null;
  now: Date;
}): { optInAt: Date; language: InstanceLanguage } | null {
  if (input.fields.activityMail !== true) return null;
  if (input.offer === null || !input.offer.isOffered()) return null;
  return { optInAt: input.now, language: input.fields.language ?? input.offer.defaultLanguage };
}

/** What the instance's member-invite policy grants a member-caused invite at redemption (M212, M253). */
function memberInviteGrantFor(policy: MemberInvitePolicy | null): MemberInviteGrant | null {
  if (policy === null) return null;
  if (policy.kind === 'trial') {
    return { kind: 'trial', scans: policy.trialScans, dailyAiLimit: policy.dailyAiLimit, days: policy.trialDays };
  }
  return { kind: 'days', allowanceDays: policy.allowanceDays };
}

/**
 * `POST /v1/auth/signup` — redeem an addressed invite and become an account.
 *
 * THE EMAIL COMES FROM THE INVITE, NEVER FROM THE BODY, and that single fact
 * is what makes the invitation the address verification. A person who received
 * the letter at `anna@example.org` cannot sign up as `boss@example.org`, and
 * nobody has to click a second confirmation link to prove a mailbox they have
 * already demonstrably read.
 *
 * ONE TRANSACTION, FIVE WRITES: the invite redemption, the account, the sealed
 * recovery code, and both key records. See
 * `AccountStore.redeemInviteAndCreateAccount` for why a half-application of
 * any of them is a distinct disaster.
 *
 * THE HEALTH-DATA CONSENT IS CHECKED BEFORE THE STORE IS CALLED, on an
 * instance that asks for one (`ctx.healthConsent`). A body without the
 * matching `healthConsent` is a `400 health-consent-required` and nothing is
 * read or written, so the invite stays redeemable and the person can tick
 * the box and try again. It is checked AFTER every other field, so the
 * invite's shape gate still answers first. It is not an oracle about the
 * invite: the same `400` comes back for a real token and a made-up one, and
 * the instance's version is public on `/health`.
 */
export async function handleSignup(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<SessionResponse>> {
  const fields = asFields(body);
  const parsed = parseSignup(fields);
  if (!parsed.ok) return parsed.outcome;
  const submission = parsed.value;

  const consentPolicy = ctx.healthConsent ?? null;
  if (consentPolicy !== null && !matchesHealthConsent({ policy: consentPolicy, submitted: fields.healthConsent })) {
    return invalid(HEALTH_CONSENT_REQUIRED);
  }
  // ONE instant for the redemption and the consent, so the row says the
  // person agreed at the moment the account came into being.
  const now = ctx.now();

  const created: RedeemInviteResult = await ctx.store.redeemInviteAndCreateAccount({
    inviteTokenHash: hashToken(submission.inviteToken),
    now,
    // The instance's own number, never the caller's, and it is applied only to
    // an invite a MEMBER caused, and the store decides that from the row. See
    // `AccountStore.redeemInviteAndCreateAccount`.
    memberInviteGrant: memberInviteGrantFor(ctx.memberInvites?.policy ?? null),
    account: {
      displayName: submission.displayName,
      verifier: computeVerifier({ authHash: submission.authHash, pepper: ctx.pepper }),
      recoveryVerifier: computeVerifier({ authHash: submission.recoveryAuthHash, pepper: ctx.pepper }),
      kdfDescriptor: submission.kdfDescriptor,
      // The raw code exists in this function and inside `sealRecoveryCode`,
      // and nowhere else. It is never logged and never returned.
      recoveryCodeEscrow: sealRecoveryCode({ code: submission.recoveryCode, escrowKey: ctx.escrowKey }),
      keyRecords: submission.keyRecords,
      // The instance's version, never the caller's string, and the server's
      // instant. On an instance that asks for none, a submitted field is
      // ignored and nothing is recorded.
      healthConsent: consentPolicy === null ? null : { version: consentPolicy.version, at: now },
      // The UNTICKED box, ticked: the same instant as the redemption.
      activityMail: signupActivityMailConsent({
        fields: submission.activityMail,
        offer: ctx.activityMail ?? null,
        now,
      }),
    },
  });

  if (!created.ok && created.reason === 'invite-invalid') {
    // ONE message for unknown, expired, revoked and already-spent.
    return { status: 'forbidden', reason: INVITE_INVALID };
  }
  if (!created.ok) {
    // A DUPLICATE ADDRESS, AND THE ORACLE IS NOW ALMOST GONE. This 409 is
    // reachable only by somebody holding a live invite that was ADDRESSED to
    // the very address it reports as taken, so it confirms nothing the caller
    // did not already know: the operator wrote that address on the letter.
    // Before M192 an invite holder could probe arbitrary handles here; they
    // cannot now, because the address is not theirs to choose.
    //
    // It does NOT consume the invite (see
    // `AccountStore.redeemInviteAndCreateAccount`), so an operator who invited
    // somebody twice by mistake has not destroyed the live invitation.
    return { status: 'conflict', reason: 'an account already exists for this email' };
  }

  // Signing up is the first time the person is seen. Without this stamp a
  // person who signed up, onboarded and never signed in again (the app keeps
  // its session alive by refreshing) read as "Never" in the admin list. Same
  // instant as the redemption, so the two rows agree on when it happened.
  await ctx.store.touchLastSeen({ accountId: created.account.id, seenAt: now });
  const session = await issueSession(created.account, ctx);
  ctx.logger.info('Account created', { accountId: created.account.id });
  return { status: 'created', body: session };
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

export async function handleLogin(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<SessionResponse>> {
  const fields = asFields(body);
  const email = parseEmail(fields.email);
  if (!email.ok) return invalid(email.reason);
  const authHash = parseAuthHashField(fields.authHash);
  if (!authHash.ok) return invalid(authHash.reason);

  const account = await ctx.store.findAccountByEmail(email.value);
  // Computed and compared unconditionally: an unknown address must not return
  // faster than a wrong passphrase.
  const candidate = computeVerifier({ authHash: authHash.value, pepper: ctx.pepper });
  const matches = verifierMatches({ candidate, stored: account?.verifier ?? ABSENT_ACCOUNT_VERIFIER });

  if (account === null || !matches) {
    return { status: 'unauthorized', reason: LOGIN_REJECTED };
  }
  // AFTER the credential check, deliberately. A suspended account answers
  // differently from a live one, which is a disclosure — but only to somebody
  // who has just proved they own the account, and they are exactly the person
  // who needs to be told why they cannot get in.
  if (account.suspendedAt !== null) return suspended();

  // One of the writers of `accounts.last_seen_at`; the others are signup,
  // recovery, a successful refresh and a proxied completion (see the column's
  // comment in `db/schema.ts`). A sync poll is not one of them.
  await ctx.store.touchLastSeen({ accountId: account.id, seenAt: ctx.now() });
  return { status: 'ok', body: await issueSession(account, ctx) };
}

// ---------------------------------------------------------------------------
// Token lifecycle
// ---------------------------------------------------------------------------

/** What the bearer middleware gets back for a valid access token. */
export interface ResolvedSession {
  accountId: number;
  tokenId: number;
  familyId: string | null;
  /**
   * The health-data consent version on the account row, or `null` for none,
   * as read by the SAME query that checked the suspension.
   *
   * CARRIED HERE so `requireHealthConsent` (`server/bearer-auth.ts`) costs no
   * second round trip: the row is already in hand on every authenticated
   * request, and a copy read per request is as fresh as the suspension is. A
   * consent recorded on the prompt route is therefore seen by the next request
   * on the same access token.
   */
  healthConsentVersion: string | null;
}

/**
 * The three answers an access token can get.
 *
 * `suspended` IS ITS OWN MEMBER rather than folded into `invalid`, because the
 * two produce different status codes: an unusable token is a `401` that means
 * "sign in again", and a suspended account is a `403` that means "signing in
 * again will not help". A client that could not tell them apart would loop on
 * the refresh endpoint forever.
 */
export type AccessTokenResolution =
  { status: 'valid'; session: ResolvedSession } | { status: 'invalid' } | { status: 'suspended' };

/**
 * Resolves an `Authorization: Bearer` access token. `invalid` covers absent,
 * unknown, expired and revoked — the caller turns all four into one `401`,
 * because distinguishing them tells an attacker which guesses were close.
 *
 * IT READS THE ACCOUNT ROW, which is a second query on every authenticated
 * request. That cost buys the suspension guarantee: without it, an operator
 * who suspends somebody at 09:00 leaves their phone syncing until its access
 * token expires, and "suspended" would mean "in a quarter of an hour". The
 * same row answers the consent question too, see
 * {@link ResolvedSession.healthConsentVersion}.
 */
export async function resolveAccessToken(rawToken: string, ctx: AuthContext): Promise<AccessTokenResolution> {
  const stored = await ctx.store.findToken({ kind: 'access', tokenHash: hashToken(rawToken) });
  if (stored === null) return { status: 'invalid' };
  if (classifyToken(stored, ctx.now()) !== 'valid') return { status: 'invalid' };

  const account = await ctx.store.findAccountById(stored.accountId);
  // The account was deleted from another device while this token lived. Not
  // `suspended`: there is nothing to reactivate, and "sign in again" is the
  // honest instruction.
  if (account === null) return { status: 'invalid' };
  if (account.suspendedAt !== null) return { status: 'suspended' };

  return {
    status: 'valid',
    session: {
      accountId: stored.accountId,
      tokenId: stored.id,
      familyId: stored.familyId,
      healthConsentVersion: account.healthConsent?.version ?? null,
    },
  };
}

/**
 * `POST /v1/auth/refresh` — rotation, with reuse detection.
 *
 * A VALID refresh token is consumed (revoked) and replaced by a fresh pair
 * carrying the same family id. A token that is present but ALREADY REVOKED is
 * the interesting case: the legitimate client rotated it, so whoever is
 * presenting it now has a copy they should not have. The whole family is
 * revoked, which logs out both the attacker and the real user — the correct
 * response, because the alternative is leaving a thief with a working
 * session.
 *
 * Access tokens minted by earlier rotations are deliberately left alone; they
 * expire on their own within minutes, and revoking them here would break a
 * request that is legitimately in flight during the rotation.
 */
export async function handleRefresh(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<{ tokens: SessionTokens }>> {
  const fields = asFields(body);
  const refreshToken = parseTokenField(fields.refreshToken, 'refreshToken');
  if (!refreshToken.ok) return invalid(refreshToken.reason);

  const stored = await ctx.store.findToken({ kind: 'refresh', tokenHash: hashToken(refreshToken.value) });
  if (stored === null) return { status: 'unauthorized', reason: 'invalid refresh token' };

  const now = ctx.now();
  const state = classifyToken(stored, now);
  if (state === 'revoked') return await answerRefreshReuse(stored, { ctx, now });
  if (state === 'expired') {
    return { status: 'unauthorized', reason: 'refresh token has expired' };
  }

  const account = await ctx.store.findAccountById(stored.accountId);
  if (account === null) return { status: 'unauthorized', reason: 'invalid refresh token' };
  // A suspended account gets a `403` here rather than a `401`, so a client
  // sitting in a refresh loop learns that re-authenticating will not help.
  // The presented token is deliberately NOT spent: the suspension may be
  // lifted, and burning the refresh token would log the person out of a device
  // they will get back.
  if (account.suspendedAt !== null) return suspended();

  // THE SPEND IS THE CHECK THAT COUNTS. The read above says the token was
  // live a moment ago; only the conditional UPDATE inside `spendRefreshToken`
  // says it was still live when this request spent it. A concurrent refresh
  // with the same token that got there first leaves nothing to spend, and
  // that is reuse by definition: two holders presented one token. PROTOCOL.md
  // §4.2 answers reuse by revoking the family, so the loser does, rather than
  // minting a second session from a token that is already gone. The new pair
  // is inserted in the spend's transaction, so the loser's revocation cannot
  // land before it and miss it.
  const session = mintSession(ctx, {
    accountId: stored.accountId,
    familyId: stored.familyId ?? ctx.mintFamilyId(),
  });
  const spent = await ctx.store.spendRefreshToken({ tokenId: stored.id, revokedAt: now, issue: session.rows });
  if (spent === 'already-revoked') return await answerRefreshReuse(stored, { ctx, now });
  // AFTER A SUCCESSFUL SPEND ONLY, never on the reuse, expired or suspended
  // paths above: those are not a person using the app. The app refreshes about
  // once per fifteen minutes while it is open, so this is one UPDATE per
  // refresh, and it is what keeps a person who stays signed in from reading as
  // "Never" or "quiet" in the admin list.
  await ctx.store.touchLastSeen({ accountId: stored.accountId, seenAt: now });
  return { status: 'ok', body: { tokens: session.tokens } };
}

/**
 * A refresh token presented after it was spent: the whole family goes, and the
 * caller gets the same `401` an unknown token gets. Reached from the read
 * (the token was already revoked) and from the spend (a concurrent refresh
 * spent it first).
 */
async function answerRefreshReuse(
  stored: StoredToken,
  input: { ctx: AuthContext; now: Date },
): Promise<AuthOutcome<{ tokens: SessionTokens }>> {
  if (stored.familyId !== null) {
    await input.ctx.store.revokeFamily({
      accountId: stored.accountId,
      familyId: stored.familyId,
      revokedAt: input.now,
    });
  }
  input.ctx.logger.warn('Refresh token reuse detected; family revoked', { accountId: stored.accountId });
  return { status: 'unauthorized', reason: 'invalid refresh token' };
}

/** `POST /v1/auth/logout` — revokes the caller's whole family (this device), not just the presented access token. */
export async function handleLogout(session: ResolvedSession, ctx: AuthContext): Promise<AuthOutcome<never>> {
  const now = ctx.now();
  if (session.familyId === null) {
    await ctx.store.revokeToken({ tokenId: session.tokenId, revokedAt: now });
    return { status: 'no-content' };
  }
  await ctx.store.revokeFamily({ accountId: session.accountId, familyId: session.familyId, revokedAt: now });
  return { status: 'no-content' };
}

// ---------------------------------------------------------------------------
// Change-passphrase
// ---------------------------------------------------------------------------

interface RotationFields {
  authHash: string;
  kdfDescriptor: KdfDescriptor;
  keyRecords: KeyRecordSubmission[];
}

type ParseRotationResult = { ok: true; value: RotationFields } | { ok: false; reason: string };

/** The three fields every credential rotation carries. */
function parseRotationFields(fields: JsonObject, authHashField: string): ParseRotationResult {
  const authHash = parseAuthHashField(fields[authHashField], authHashField);
  if (!authHash.ok) return { ok: false, reason: authHash.reason };
  const kdfDescriptor = parseKdfDescriptorField(fields.kdfDescriptor);
  if (!kdfDescriptor.ok) return { ok: false, reason: kdfDescriptor.reason };
  const keyRecords = parseKeyRecordSubmissions(fields.keyRecords);
  if (!keyRecords.ok) return { ok: false, reason: keyRecords.reason };
  return {
    ok: true,
    value: { authHash: authHash.value, kdfDescriptor: kdfDescriptor.value, keyRecords: keyRecords.value },
  };
}

/**
 * `POST /v1/auth/change-passphrase` — rotation for a user who still knows
 * their current passphrase.
 *
 * The atomic verifier + re-wrapped-DEK submission below is the shape every
 * rotation on this service uses, which is why it shipped in v0.1.0 rather than
 * "later": adding it after the protocol froze would have meant two
 * incompatible shapes.
 *
 * It revokes every outstanding session for the account and hands
 * back a fresh pair for the caller — a passphrase change should log out the
 * other devices, which is precisely what a user changing it under suspicion
 * expects.
 */
export async function handleChangePassphrase(
  input: { accountId: number; body: JsonValue | undefined },
  ctx: AuthContext,
): Promise<AuthOutcome<{ tokens: SessionTokens }>> {
  const fields = asFields(input.body);
  const currentAuthHash = parseAuthHashField(fields.currentAuthHash, 'currentAuthHash');
  if (!currentAuthHash.ok) return invalid(currentAuthHash.reason);
  const rotation = parseRotationFields(fields, 'newAuthHash');
  if (!rotation.ok) return invalid(rotation.reason);

  const account = await ctx.store.findAccountById(input.accountId);
  if (account === null) return { status: 'unauthorized', reason: 'account no longer exists' };

  const candidate = computeVerifier({ authHash: currentAuthHash.value, pepper: ctx.pepper });
  if (!verifierMatches({ candidate, stored: account.verifier })) {
    return { status: 'unauthorized', reason: PASSPHRASE_REJECTED };
  }

  const now = ctx.now();
  const session = mintSession(ctx, { accountId: account.id, familyId: ctx.mintFamilyId() });
  await ctx.store.rotateCredential({
    accountId: account.id,
    verifier: computeVerifier({ authHash: rotation.value.authHash, pepper: ctx.pepper }),
    kdfDescriptor: rotation.value.kdfDescriptor,
    keyRecords: rotation.value.keyRecords,
    issue: session.rows,
    revokedAt: now,
  });

  ctx.logger.info('Passphrase changed', { accountId: account.id });
  return { status: 'ok', body: { tokens: session.tokens } };
}

// ---------------------------------------------------------------------------
// Recovery-code authentication
// ---------------------------------------------------------------------------

/**
 * Checks a recovery proof against an account, in constant time whatever the
 * account's state.
 *
 * THREE DIFFERENT "NO" ANSWERS COLLAPSE INTO ONE `null`, and all three cost
 * the same work: the address is unknown, the account exists but has no
 * recovery verifier, or the code is wrong. Each is compared against a
 * full-width stand-in, so the branch that returns is chosen after the HMAC
 * rather than instead of it — the same shape `handleLogin` and
 * `handleGetKdfDescriptor` use, and for the same reason (M128 security
 * review: a response that says nothing can still be an oracle in its timing).
 *
 * The returned `recoveryVerifier` is what the store then compare-and-swaps
 * on, so the value this function matched is the value the transaction
 * requires to still be there.
 */
async function authenticateRecoveryCode(
  input: { email: string; recoveryAuthHash: string },
  ctx: AuthContext,
): Promise<{ account: AccountRecord; recoveryVerifier: string } | null> {
  const account = await ctx.store.findAccountByEmail(input.email);
  const candidate = computeVerifier({ authHash: input.recoveryAuthHash, pepper: ctx.pepper });
  const matches = verifierMatches({ candidate, stored: account?.recoveryVerifier ?? ABSENT_ACCOUNT_VERIFIER });

  if (account === null || account.recoveryVerifier === null || !matches) return null;
  return { account, recoveryVerifier: account.recoveryVerifier };
}

/**
 * `POST /v1/auth/recover` — log in with the recovery code instead of the
 * passphrase.
 *
 * The recovery code is the SECOND authenticator, and since M192 it is also
 * what a mailed reset delivers (`handleResetOpen`). Its properties are
 * unchanged: unlike a mailed link, the code both authenticates AND unwraps,
 * because the client derives `KEK_r` from it. What changed is who else holds a
 * copy — the operator does, in escrow, and ADR-0005 says so plainly.
 *
 * What comes back is an ordinary session. It is deliberately NOT a
 * lesser one: the holder of the recovery code is the account owner by
 * construction, and a restricted "recovery mode" token would only add a
 * second authorization surface with no property the code does not already
 * carry.
 *
 * Throttled per IP and email in `register-auth-routes.ts`. That throttle is
 * not decoration: this endpoint accepts a guess at the ONE authenticator left
 * to a user who has lost their passphrase.
 */
export async function handleRecover(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<SessionResponse>> {
  const fields = asFields(body);
  const email = parseEmail(fields.email);
  if (!email.ok) return invalid(email.reason);
  const recoveryAuthHash = parseAuthHashField(fields.recoveryAuthHash, 'recoveryAuthHash');
  if (!recoveryAuthHash.ok) return invalid(recoveryAuthHash.reason);

  const proof = await authenticateRecoveryCode({ email: email.value, recoveryAuthHash: recoveryAuthHash.value }, ctx);
  if (proof === null) return { status: 'unauthorized', reason: RECOVERY_REJECTED };
  // After the proof, for the reason `handleLogin` gives: only somebody who has
  // demonstrated ownership is told why the door is shut.
  if (proof.account.suspendedAt !== null) return suspended();

  // Signing in with the recovery code is a sign-in, stamped as `handleLogin` does.
  await ctx.store.touchLastSeen({ accountId: proof.account.id, seenAt: ctx.now() });
  const session = await issueSession(proof.account, ctx);
  ctx.logger.info('Account recovered with a recovery code', { accountId: proof.account.id });
  return { status: 'ok', body: session };
}

/**
 * `POST /v1/auth/recover-rotate` — prove the recovery code, then set a new
 * passphrase.
 *
 * THE PROOF TRAVELS IN THIS REQUEST rather than in a session token minted by
 * `handleRecover`, so the code is checked in the same call that writes. A
 * two-step flow would let a session outlive the moment the user held the
 * code, and would make the store's compare-and-swap guard a check against
 * something read minutes ago.
 *
 * A `passphrase` KEY RECORD IS REQUIRED, unlike `handleChangePassphrase`
 * where an empty array is a legitimate "I am changing nothing". Here the
 * passphrase-KEK necessarily changed, so the DEK MUST be re-wrapped under the
 * new one. Accepting the rotation without it would mint an account that logs
 * in perfectly and decrypts nothing, with no way for the user to notice until
 * they open their diary — the brick `server/rotate-dek-handler.ts` refuses to
 * build, refused here too.
 *
 * ROTATING THE RECOVERY CODE IS ALL-OR-NOTHING, and since M192 it is a THREE
 * way all-or-nothing: the new recovery verifier, the re-wrapped `recovery` key
 * record, AND the re-sealed escrow. A new verifier without the record leaves a
 * code that authenticates and unwraps nothing; a record without the verifier
 * leaves a code that unwraps and cannot log in; and an escrow left holding the
 * OLD code turns the next mailed reset into a letter carrying a credential the
 * account no longer accepts. `recoveryCode` is therefore REQUIRED whenever
 * `newRecoveryAuthHash` is present, and forbidden-by-irrelevance when it is
 * not.
 */
export async function handleRecoverRotate(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<SessionResponse>> {
  const fields = asFields(body);
  const email = parseEmail(fields.email);
  if (!email.ok) return invalid(email.reason);
  const recoveryAuthHash = parseAuthHashField(fields.recoveryAuthHash, 'recoveryAuthHash');
  if (!recoveryAuthHash.ok) return invalid(recoveryAuthHash.reason);
  const rotation = parseRotationFields(fields, 'newAuthHash');
  if (!rotation.ok) return invalid(rotation.reason);
  const newRecoveryAuthHash = parseOptionalRecoveryAuthHash(fields.newRecoveryAuthHash, 'newRecoveryAuthHash');
  if (!newRecoveryAuthHash.ok) return invalid(newRecoveryAuthHash.reason);

  const submittedKinds = new Set(rotation.value.keyRecords.map((record) => record.kind));
  if (!submittedKinds.has('passphrase')) {
    return invalid('a passphrase key record is required: the new passphrase-KEK must re-wrap the DEK');
  }
  if ((newRecoveryAuthHash.value !== null) !== submittedKinds.has('recovery')) {
    return invalid('rotating the recovery code requires both newRecoveryAuthHash and a recovery key record');
  }

  // The third half of the same rule. Parsed here rather than in a shared
  // helper so the two branches stay visible: no new code when the recovery
  // code is not moving, and no rotation at all when it is moving without one.
  let newRecoveryCodeEscrow: Buffer | null = null;
  if (newRecoveryAuthHash.value !== null) {
    const recoveryCode = parseRecoveryCode(fields.recoveryCode);
    if (!recoveryCode.ok) {
      return invalid('rotating the recovery code requires recoveryCode, so the escrow can be replaced with it');
    }
    newRecoveryCodeEscrow = sealRecoveryCode({ code: recoveryCode.value, escrowKey: ctx.escrowKey });
  }

  const proof = await authenticateRecoveryCode({ email: email.value, recoveryAuthHash: recoveryAuthHash.value }, ctx);
  if (proof === null) return { status: 'unauthorized', reason: RECOVERY_REJECTED };
  if (proof.account.suspendedAt !== null) return suspended();

  const now = ctx.now();
  const session = mintSession(ctx, { accountId: proof.account.id, familyId: ctx.mintFamilyId() });
  // ONE call, because every piece below has to move together. The transaction
  // is the store's — see `AccountStore.recoverAndRotatePassphrase` for what
  // each half-state costs. No transaction appears in this file.
  const rotated = await ctx.store.recoverAndRotatePassphrase({
    accountId: proof.account.id,
    expectedRecoveryVerifier: proof.recoveryVerifier,
    verifier: computeVerifier({ authHash: rotation.value.authHash, pepper: ctx.pepper }),
    kdfDescriptor: rotation.value.kdfDescriptor,
    newRecoveryVerifier:
      newRecoveryAuthHash.value === null
        ? null
        : computeVerifier({ authHash: newRecoveryAuthHash.value, pepper: ctx.pepper }),
    newRecoveryCodeEscrow,
    keyRecords: rotation.value.keyRecords,
    issue: session.rows,
    revokedAt: now,
  });

  if (!rotated.ok) {
    // A lost race reports the SAME failure a wrong code does. It is a rare
    // outcome, and letting it be distinguishable would hand an attacker a
    // signal that a concurrent recovery just succeeded.
    return { status: 'unauthorized', reason: RECOVERY_REJECTED };
  }

  ctx.logger.info('Passphrase reset with a recovery code', { accountId: proof.account.id });
  return {
    status: 'ok',
    body: { account: await toAccountView(proof.account, ctx), tokens: session.tokens },
  };
}

// ---------------------------------------------------------------------------
// Mailed password reset
// ---------------------------------------------------------------------------

/**
 * `POST /v1/auth/reset/request` — "I forgot my password".
 *
 * `202` ALWAYS, AFTER THE SAME WORK. A known address and an unknown one both
 * look the address up, mint a token, hash it, and answer; that symmetry is the
 * whole anti-enumeration argument here, and it is the one PROTOCOL.md used to
 * record as MISSING (§5.13, before M181 deleted the endpoint): the old
 * `request-reset` did the expensive work only for addresses that existed, so
 * its timing said what its body did not.
 *
 * THE STORE WRITE AND THE LETTER RUN AFTER THE RESPONSE (2026-09), through
 * {@link AuthContext.afterResponse}, and nothing the response carries waits
 * for them. Until then this handler awaited one INSERT and one HTTP send on
 * the known branch only, and the difference was measurable. A failure in that
 * work is logged with the account id and never reaches the caller, who has
 * already been told `202`. The per (IP, email) throttle in
 * `register-auth-routes.ts` still counts every request.
 *
 * WHAT THE LETTER CARRIES IS NOT A NEW AUTHORITY. It carries a link to
 * `handleResetOpen`, which hands back the recovery code the operator already
 * holds in escrow. Nothing on this path writes to the account.
 */
export async function handleResetRequest(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<Record<string, never>>> {
  const fields = asFields(body);
  const email = parseEmail(fields.email);
  // Even a malformed address is a `202`. A `400` here would be a free oracle
  // for the SHAPE of addresses this instance holds, and there is nothing a
  // caller could usefully do with the distinction anyway.
  if (!email.ok) return { status: 'accepted', body: {} };

  const account = await ctx.store.findAccountByEmail(email.value);
  const now = ctx.now();
  // Minted and digested on BOTH branches — see the header. The unknown branch
  // throws the token away, having paid for it.
  const token = ctx.mintResetToken();
  const expiresAt = computeExpiry(now, RESET_TOKEN_TTL_MS);

  if (account === null) return { status: 'accepted', body: {} };
  // A suspended account is not told anything different, deliberately: this
  // endpoint answers `202` to everybody, and a suspended person who resets
  // their password still meets the `403` at the door.
  const afterResponse = ctx.afterResponse ?? runOnNextTurn;
  afterResponse(() => recordAndMailReset({ account, token, expiresAt, now }, ctx));
  return { status: 'accepted', body: {} };
}

/** The default {@link AuthContext.afterResponse}: the next turn of the event loop, after the response is written. */
function runOnNextTurn(task: () => Promise<void>): void {
  setImmediate(() => {
    void task();
  });
}

/**
 * The known-address half of `reset/request`: store the token's digest, which
 * supersedes every older live one, then send the letter. Never throws: it runs
 * after the caller was answered, so a failure has nowhere to go but the log.
 * The error itself is not logged, because a mail API echoes the recipient and
 * the link back in its error body.
 */
async function recordAndMailReset(
  input: { account: AccountRecord; token: GeneratedToken; expiresAt: Date; now: Date },
  ctx: AuthContext,
): Promise<void> {
  try {
    await ctx.store.createPasswordReset({
      accountId: input.account.id,
      tokenHash: input.token.hash,
      expiresAt: input.expiresAt,
      now: input.now,
    });
    await ctx.mailer.sendReset({
      email: input.account.email,
      resetToken: input.token.raw,
      expiresAt: input.expiresAt.toISOString(),
    });
    // The account id, never the address and never the token.
    ctx.logger.info('Password reset requested', { accountId: input.account.id });
  } catch {
    ctx.logger.error('A password reset could not be recorded or mailed', { accountId: input.account.id });
  }
}

/**
 * `POST /v1/auth/reset/open` — spend the mailed token and be told the account's
 * recovery code, once.
 *
 * THE TOKEN IS CONSUMED IN THE SAME STATEMENT THAT READS IT
 * (`AccountStore.consumePasswordReset`), so two requests carrying one token
 * cannot both be answered. A read-then-write would make the single use a
 * matter of timing.
 *
 * WHAT THE CALLER DOES NEXT is the ordinary recovery ceremony: derive
 * `recoveryAuthHash` and `KEK_r` from the code, unwrap the DEK from the
 * `recovery` key record, and POST `/v1/auth/recover-rotate` with a new
 * passphrase, a re-wrapped `passphrase` record, a new code and its re-sealed
 * escrow. This endpoint writes nothing to the account and grants nothing on
 * its own; without the key records it hands over a string.
 *
 * Unknown, spent and expired share one `404` after identical work: the token
 * is hashed and the statement runs on every branch.
 */
export async function handleResetOpen(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<ResetOpenResponse>> {
  const fields = asFields(body);
  const resetToken = parseTokenField(fields.resetToken, 'resetToken');
  const raw = resetToken.ok ? resetToken.value : '';

  const consumed = await ctx.store.consumePasswordReset({ tokenHash: hashToken(raw), now: ctx.now() });
  if (consumed === null) return { status: 'not-found', reason: RESET_INVALID };

  // A throw here is a `500`, and correctly so: the bytes are ours, sealed with
  // our own key, so a tag failure means `SERVER_SECRET` was rotated (which has
  // already broken every verifier on the instance) rather than anything the
  // caller did. See `lib/escrow.ts`.
  const recoveryCode = openRecoveryCode({ sealed: consumed.recoveryCodeEscrow, escrowKey: ctx.escrowKey });
  // No account id, no address, and above all no code.
  ctx.logger.info('Password reset opened');
  return { status: 'ok', body: { email: consumed.email, recoveryCode } };
}

// ---------------------------------------------------------------------------
// Account read and edit
// ---------------------------------------------------------------------------

/**
 * `GET /v1/auth/account` — the caller's own view of itself. The client needs
 * it to show which account a device is signed in as, and what its AI allowance
 * has left today.
 *
 * `unauthorized` rather than `not-found` when the row is gone: the token
 * outlived the account (deleted from another device), and "log in again" is
 * the honest instruction.
 */
export async function handleGetAccount(
  input: { accountId: number },
  ctx: AuthContext,
): Promise<AuthOutcome<{ account: AccountView }>> {
  const account = await ctx.store.findAccountById(input.accountId);
  if (account === null) return { status: 'unauthorized', reason: 'account no longer exists' };
  return { status: 'ok', body: { account: await toAccountView(account, ctx) } };
}

/**
 * The reminder choice of a PATCH, written, or `undefined` when the body made
 * none. `null` is an account that is gone.
 */
async function applyActivityMailChoice(input: {
  accountId: number;
  fields: ActivityMailFields;
  ctx: AuthContext;
}): Promise<AccountRecord | null | undefined> {
  const { accountId, fields, ctx } = input;
  if (fields.activityMail === undefined) return undefined;
  if (!fields.activityMail) return ctx.store.optOutOfActivityMail({ accountId, now: ctx.now() });
  return ctx.store.optInToActivityMail({ accountId, language: fields.language ?? null, now: ctx.now() });
}

/**
 * `PATCH /v1/auth/account`: what an account owner may change about
 * themselves without a rotation: the display name, and the activity reminders.
 *
 * A PATCH MUST NAME `displayName` OR `activityMail`. An empty body is a `400`,
 * the same rule `keyRecords` and `expectedUpdatedAt` follow: silence must never
 * be read as consent, and a PATCH that quietly did nothing because a field name
 * was misspelled is a change the client believes it made. `displayName: null`
 * still clears the name; an absent `displayName` beside `activityMail` leaves
 * it as it is.
 *
 * `activityMail: true` turns reminders on (a fresh instant only for a fresh
 * consent), `false` turns them off. Turning them off ALWAYS works, also on an
 * instance that offers no reminders, because withdrawing must never need the
 * feature to be on. `language` goes with `activityMail: true` only.
 *
 * There is deliberately nothing else here. `email` is the identity and moves
 * only through an operator; `role` and `dailyAiLimit` are standing an account
 * must not be able to raise for itself; everything authentication-shaped moves
 * through a rotation.
 */
export async function handleUpdateAccount(
  input: { accountId: number; body: JsonValue | undefined },
  ctx: AuthContext,
): Promise<AuthOutcome<{ account: AccountView }>> {
  const fields = asFields(input.body);
  if (fields.displayName === undefined && fields.activityMail === undefined) {
    return invalid('displayName is required (send null to clear it), or name activityMail');
  }
  const activityMail = parseActivityMailFields({ activityMail: fields.activityMail, language: fields.language });
  if (!activityMail.ok) return invalid(activityMail.reason);
  if (activityMail.value.language !== undefined && activityMail.value.activityMail !== true) {
    return invalid('language is set together with activityMail: true');
  }
  const displayName = fields.displayName === undefined ? null : parseDisplayName(fields.displayName);
  if (displayName !== null && !displayName.ok) return invalid(displayName.reason);

  const named =
    displayName === null
      ? undefined
      : await ctx.store.updateDisplayName({ accountId: input.accountId, displayName: displayName.value });
  const chosen = await applyActivityMailChoice({ accountId: input.accountId, fields: activityMail.value, ctx });
  // The last write is the newest row; the guard above means at least one ran.
  const updated = chosen ?? named ?? null;
  if (updated === null) return { status: 'unauthorized', reason: 'account no longer exists' };
  return { status: 'ok', body: { account: await toAccountView(updated, ctx) } };
}

/**
 * `POST /v1/auth/account/health-consent`: the signed-in account agrees to the
 * instance's health-data consent wording.
 *
 * WHO CALLS IT. An account created before the instance asked, and every
 * account once the operator changes `HEALTH_CONSENT_VERSION`. The app sees
 * `account.healthConsent` missing or older than `instance.healthConsent`, or
 * meets `403 health-consent-required` on a data route, and asks once; the
 * account on `/join` never needs it, because signup records the consent in
 * the same statement as the account. It stays open to exactly the accounts
 * the data routes refuse, which is the point of it.
 *
 * THE BODY IS `{"version": "<v>"}` AND ONLY THE INSTANCE'S VERSION PASSES.
 * Anything else is `400 health-consent-required`, the refusal signup gives,
 * so a client has one error to recognise. The stored version is the
 * instance's, never the caller's string, and the instant is the server's.
 *
 * IDEMPOTENT. A second post of the version already on record changes nothing
 * and answers the same `200`; the first instant stands. See
 * `AccountStore.recordHealthConsent`.
 */
export async function handleRecordHealthConsent(
  input: { accountId: number; body: JsonValue | undefined },
  ctx: AuthContext,
): Promise<AuthOutcome<{ account: AccountView }>> {
  const policy = ctx.healthConsent ?? null;
  // DEFENCE IN DEPTH, NOT THE MECHANISM: the route is not registered at all
  // on an instance that asks for no consent.
  if (policy === null) return { status: 'not-found', reason: 'not found' };
  if (!matchesHealthConsent({ policy, submitted: input.body })) return invalid(HEALTH_CONSENT_REQUIRED);

  const updated = await ctx.store.recordHealthConsent({
    accountId: input.accountId,
    consent: { version: policy.version, at: ctx.now() },
  });
  if (updated === null) return { status: 'unauthorized', reason: 'account no longer exists' };
  // The account id and the version, which is public on `/health`. Never the address.
  ctx.logger.info('Health consent on record', { accountId: updated.id, version: policy.version });
  return { status: 'ok', body: { account: await toAccountView(updated, ctx) } };
}

// ---------------------------------------------------------------------------
// Member invites (M212)
// ---------------------------------------------------------------------------

/**
 * The ONE response `POST /v1/auth/invites` gives when it accepts the request,
 * and every accepting branch returns THIS value.
 *
 * ONE CONSTANT RATHER THAN THREE `{ status: 'accepted', body: {} }` LITERALS.
 * The property the endpoint promises is that a new address, an address with a
 * pending invitation and an address that already holds an account are
 * indistinguishable in the response. Three literals would satisfy that today
 * and drift the first time somebody added a helpful field to one of them; one
 * frozen constant makes them the same bytes by construction.
 */
const MEMBER_INVITE_ACCEPTED: AuthOutcome<Record<string, never>> = { status: 'accepted', body: {} };

/**
 * Whether a pending letter is the calling member's own, which they may re-send.
 *
 * TWO MARKS, ONE ANSWER. The row names its inviter, and the member door
 * writes `source = 'member'` since 2026-09-30 (the free grant needed a mark
 * that survives the inviter's deletion). A member letter minted before that
 * carries `null`. Both are the caller's when the inviter is the caller; an
 * `'open-signup'` row never is, whoever it names.
 */
function isOwnMemberLetter(input: { pending: PendingInvite; accountId: number }): boolean {
  if (input.pending.invitedByAccountId !== input.accountId) return false;
  return input.pending.source === null || input.pending.source === 'member';
}

/**
 * `POST /v1/auth/invites`, the route a member invites somebody through.
 *
 * IT IS THE ONLY ROUTE IN THIS SERVICE WHERE AN ORDINARY MEMBER CAUSES THE
 * OPERATOR TO SPEND MONEY. Three properties follow, and none of them is
 * negotiable.
 *
 * THE TERMS ARE THE INSTANCE'S, NEVER THE CALLER'S. The admin mint takes
 * `role`, `dailyAiLimit` and `expiresInDays` from its body. This one takes an
 * address and nothing else: the role is `member`, the allowance is
 * `MEMBER_INVITE_DAILY_AI_LIMIT`, the lifetime is the shared default, and the
 * redeemed account's expiry is redemption plus `MEMBER_INVITE_ALLOWANCE_DAYS`.
 * A `dailyAiLimit` in the body is not rejected, it is simply not read, which
 * is the same answer for a client sending a stale shape and for one probing.
 *
 * THE RESPONSE IS THE SAME WHATEVER IS TRUE. `202` with
 * {@link MEMBER_INVITE_ACCEPTED} for a new address, for one that already has a
 * pending invitation, and for one that already holds an account. A member who
 * types their colleague's address must not be able to learn from a status
 * code or a body that the colleague is already here. `POST
 * /v1/admin/invites` answers `409` for that case and is exempt because it is
 * behind the operator's own credential, which its own comment says.
 *
 * IT CARRIES NO TOKEN AND NO LINK, unlike the admin mint. The caller is not
 * the operator: handing them the capability would let a member create the
 * account themselves, or keep a live invitation for an address they typed by
 * mistake.
 *
 * THE ONE THING IT MAY SAY ABOUT THE CALLER is that their own allowance of
 * invitations is spent, which is a fact about their account and not about
 * anybody else's.
 */
export async function handleMintMemberInvite(
  input: { accountId: number; body: JsonValue | undefined },
  ctx: AuthContext,
): Promise<AuthOutcome<Record<string, never>>> {
  const surface = ctx.memberInvites ?? null;
  // DEFENCE IN DEPTH, NOT THE MECHANISM. `register-auth-routes.ts` does not
  // register this route at all on an instance with the feature off, and the
  // path answers the ordinary unknown-path 404 there.
  if (surface === null) return { status: 'not-found', reason: 'not found' };

  const fields = asFields(input.body);
  const email = parseEmail(fields.email);
  // A `400` HERE IS NOT AN ORACLE, unlike the one `POST
  // /v1/auth/reset/request` refuses to give. That endpoint is
  // unauthenticated and its refusal would describe the SHAPE of addresses
  // this instance holds; this one is behind a session and the only thing it
  // reports is that the string the caller typed is not an address, which
  // their own client could have told them.
  if (!email.ok) return invalid(email.reason);

  const account = await ctx.store.findAccountById(input.accountId);
  if (account === null) return { status: 'unauthorized', reason: 'account no longer exists' };

  // AN ADMIN IS EXEMPT FROM BOTH RULES, WHICHEVER DOOR THEY USE, and that is
  // what `AccountView.invitesLeft: null` means for them. Re-inviting somebody
  // who left and came back is the case the exemption exists for, and an
  // operator who had it on one route and not the other would have a cap that
  // depends on which screen they were looking at.
  if (account.role !== 'admin') {
    const minted = await surface.invites.countMintedBy({ accountId: account.id });
    if (minted >= surface.policy.lifetimeCap) {
      return { status: 'forbidden', reason: MEMBER_INVITE_CAP_REACHED };
    }

    // A SCAN TRIAL NOBODY HAS PAID FOR INVITES NOBODY (M253/11). Each member
    // invitation is a new trial, so without this one free account mints more.
    // Asked after the cap, because paying does not help a spent allowance,
    // and before the re-invite rule, which answers `202` and would hide it.
    if (
      isUnpaidTrial({ trialScans: account.trialScans, allowanceExpiresAt: account.allowanceExpiresAt, now: ctx.now() })
    ) {
      return { status: 'forbidden', reason: MEMBER_INVITES_NEED_A_PLAN };
    }

    // THE RE-INVITE RULE, AND IT STANDS ON `ON DELETE SET NULL`. An address
    // that already redeemed a member-caused invitation gets no second one, so
    // a self-delete followed by a friend's re-invite is not a fresh trial. The
    // caller is told nothing: this is a `202` like every other branch.
    if (await surface.invites.hasRedeemedMemberInvite({ email: email.value })) {
      // The caller's account id, never the address they typed.
      ctx.logger.info('Member invite withheld: that address already spent one', { accountId: account.id });
      return MEMBER_INVITE_ACCEPTED;
    }

    // A PENDING LETTER FROM ANOTHER DOOR IS LEFT ALONE, as the open sign-up
    // door leaves it (`handleSignupRequest`). A mint supersedes the address's
    // pending invite, so without this a member could withdraw the letter an
    // operator or another member had just sent, and put their own door's
    // terms in its place. The member's own pending letter may be re-sent.
    // THE ANSWER IS THE SAME `202`, and not a named refusal: this route
    // promises that an address with a pending invitation is indistinguishable
    // from a new one, and a refusal naming it would tell the caller that
    // somebody else already invited their colleague.
    const pending = await surface.invites.findPendingInvite({ email: email.value, now: ctx.now() });
    if (pending !== null && !isOwnMemberLetter({ pending, accountId: account.id })) {
      ctx.logger.info('Member invite withheld: that address holds a pending letter from another door', {
        accountId: account.id,
      });
      return MEMBER_INVITE_ACCEPTED;
    }
  }

  const now = ctx.now();
  const minted = await surface.invites.mint({
    email: email.value,
    // NOTHING THE CALLER TYPED BUT THE ADDRESS. An operator names the person
    // because they know them; a member naming their colleague would put a
    // string of their choosing into somebody else's account row.
    displayName: null,
    // ALWAYS `member`. A member cannot mint an administrator, and the literal
    // is here rather than defaulted so that reading this call answers it.
    role: 'member',
    dailyAiLimit: surface.policy.dailyAiLimit,
    // THE SCAN TRIAL, when the member door grants it (M253); the store writes
    // `0` for a mailbox that already had one. The day door writes none, and
    // redemption turns the row into a date.
    trialScans: surface.policy.kind === 'trial' ? surface.policy.trialScans : null,
    // And its day limit (M267), which redemption turns into an end date.
    trialDays: surface.policy.kind === 'trial' ? surface.policy.trialDays : null,
    expiresAt: new Date(now.getTime() + DEFAULT_INVITE_TTL_MS),
    now,
    // What makes this invitation count against the caller's five, and what
    // the re-invite rule reads afterwards.
    invitedByAccountId: account.id,
    // What keeps it a member's invitation at redemption after the inviter
    // deleted their account (`db/account-store.ts`, `standingFor`).
    source: 'member',
  });

  if (!minted.ok) {
    // THE ADDRESS ALREADY HOLDS AN ACCOUNT, AND THE CALLER NEVER LEARNS IT.
    // The store's refusal is typed, so this branch cannot leak by accident;
    // what it does instead is mail THAT PERSON a note with no link in it, so
    // an invitation to somebody already here does not silently vanish for
    // both of them. See `mail/account-notice-message.ts`.
    await trySend(ctx, { accountId: account.id, send: () => ctx.mailer.sendAccountNotice({ email: email.value }) });
    ctx.logger.info('Member invite answered with the account notice', { accountId: account.id });
    return MEMBER_INVITE_ACCEPTED;
  }

  await trySend(ctx, {
    accountId: account.id,
    send: () =>
      ctx.mailer.sendInvite({
        email: email.value,
        displayName: null,
        inviteToken: minted.minted.token,
        expiresAt: minted.minted.invite.expiresAt.toISOString(),
      }),
  });
  // The caller's id and the invite's id. Never the address, and never the
  // token, which this handler holds for exactly as long as one send takes.
  ctx.logger.info('Member invite minted', { accountId: account.id, inviteId: minted.minted.invite.id });
  return MEMBER_INVITE_ACCEPTED;
}

// ---------------------------------------------------------------------------
// Open sign-up (M253)
// ---------------------------------------------------------------------------

/**
 * The ONE response `POST /v1/auth/signup-request` gives when it accepts an
 * address, and every accepting branch returns THIS value, for the reason
 * {@link MEMBER_INVITE_ACCEPTED} is one constant: a new address, a pending
 * one, an address that holds an account and a mailbox that already got its
 * letter today must be the same bytes by construction.
 */
const SIGNUP_REQUEST_ACCEPTED: AuthOutcome<Record<string, never>> = { status: 'accepted', body: {} };

/**
 * `POST /v1/auth/signup-request`, a person asking for an account with their
 * own address (M253).
 *
 * IT MINTS AN ORDINARY INVITE AND MAILS IT, with the operator's mint code, on
 * the instance's terms ({@link OpenSignupSurface.grant}), `member`, the
 * default lifetime, no inviter, and `source = 'open-signup'`. Nothing else
 * about signup changes: the letter is the address check.
 *
 * WHAT IT REFUSES, AND WHY THESE ARE NOT ORACLES. A malformed address, a
 * throwaway domain and a failed captcha are each a `400` with a code, and an
 * unreachable captcha is a `503`. Each one describes the REQUEST, which the
 * caller wrote, and never what this instance holds: a domain says nothing
 * about an account.
 *
 * WHAT IT NEVER SAYS. Every other branch is the same `202` with the same body
 * ({@link SIGNUP_REQUEST_ACCEPTED}): a new address gets the sign-up letter, an
 * address with an account gets the sign-up note with no link (both in
 * `mail/signup-message.ts`, never the letters that say somebody invited them), an address with
 * a letter from an operator or a member gets nothing new, and a mailbox that
 * already got a letter today gets nothing either.
 *
 * WHAT THE PERSON PICKED REACHES THE LETTERS ONLY. `plan`, `tier` and `locale`
 * are read by `readSignupIntent`, which drops an unknown value silently. All
 * three ride in the letter's link, and `locale` also picks the words of the
 * letter and of the note. None reaches a row, a log line or a status code.
 *
 * A PENDING INVITE FROM ANOTHER DOOR IS LEFT ALONE. A mint supersedes the
 * address's pending invite, which is right when an operator re-sends and
 * wrong here: a stranger posting somebody's address would otherwise withdraw
 * the letter an operator just sent them, and replace a standing grant with
 * this door's terms. The person already holds a working letter.
 *
 * NO ADDRESS IS LOGGED ON ANY BRANCH, and neither is the token.
 */
export async function handleSignupRequest(
  body: JsonValue | undefined,
  ctx: AuthContext,
): Promise<AuthOutcome<Record<string, never>>> {
  const surface = ctx.openSignup ?? null;
  // DEFENCE IN DEPTH, NOT THE MECHANISM: the route is not registered at all
  // on an instance without the door.
  if (surface === null) return { status: 'not-found', reason: 'not found' };

  const fields = asFields(body);
  const email = parseEmail(fields.email);
  if (!email.ok) return invalid(SIGNUP_REQUEST_REFUSALS.emailInvalid);
  if (isDisposableAddress(email.value)) return invalid(SIGNUP_REQUEST_REFUSALS.domainRefused);
  // Never a refusal: an unknown plan, tier or language is simply absent from the link.
  const intent = readSignupIntent(fields);

  // AFTER the two local checks, so a request refused for its address costs no
  // call to Turnstile, and BEFORE anything is read or written.
  if (surface.captcha !== null) {
    const verdict = await surface.captcha.verify({ token: asString(fields.captchaToken) });
    if (verdict === 'unavailable') return { status: 'unavailable', reason: SIGNUP_REQUEST_REFUSALS.captchaUnavailable };
    if (verdict === 'failed') return invalid(SIGNUP_REQUEST_REFUSALS.captchaFailed);
  }

  // ONE LETTER PER MAILBOX PER DAY, keyed on the trial key so `a.nna@` and
  // `anna+x@` share it. Checked on every accepting branch alike, so the
  // letter bound cannot tell a caller which kind of address it hit.
  // On the injected clock, like every instant in this file.
  const now = ctx.now();
  const letterKey = trialKeyFor(email.value);
  if (surface.letters.check(letterKey, now.getTime()).locked) {
    ctx.logger.info('Sign-up request answered without a letter: this mailbox had one today');
    return SIGNUP_REQUEST_ACCEPTED;
  }
  surface.letters.recordFailure(letterKey, now.getTime());

  if ((await ctx.store.findAccountByEmail(email.value)) !== null) {
    await trySignupLetter(ctx, () =>
      ctx.mailer.sendSignupAccountNotice({ email: email.value, language: intent.locale }),
    );
    ctx.logger.info('Sign-up request answered with the account notice');
    return SIGNUP_REQUEST_ACCEPTED;
  }

  const pending = await surface.invites.findPendingInvite({ email: email.value, now });
  if (pending !== null && pending.source !== 'open-signup') {
    ctx.logger.info('Sign-up request left a pending invitation from another door alone');
    return SIGNUP_REQUEST_ACCEPTED;
  }

  const minted = await surface.invites.mint({
    email: email.value,
    displayName: null,
    role: 'member',
    dailyAiLimit: surface.grant.dailyAiLimit,
    // The instance's scan trial, or `null` on an open instance that runs none,
    // and its day limit (M267).
    trialScans: surface.grant.trialScans,
    trialDays: surface.grant.trialDays,
    expiresAt: new Date(now.getTime() + DEFAULT_INVITE_TTL_MS),
    now,
    // NOBODY INVITED THIS PERSON, so nobody's member cap is spent and the
    // member re-invite rule does not read this row.
    invitedByAccountId: null,
    source: 'open-signup',
  });
  if (!minted.ok) {
    // An account appeared between the read above and the mint's own check.
    await trySignupLetter(ctx, () =>
      ctx.mailer.sendSignupAccountNotice({ email: email.value, language: intent.locale }),
    );
    ctx.logger.info('Sign-up request answered with the account notice');
    return SIGNUP_REQUEST_ACCEPTED;
  }

  // THE DOOR'S OWN LETTER, never the invitation: nobody invited this person.
  await trySignupLetter(ctx, () =>
    ctx.mailer.sendSignupRequest({
      email: email.value,
      displayName: null,
      inviteToken: minted.minted.token,
      expiresAt: minted.minted.invite.expiresAt.toISOString(),
      intent,
    }),
  );
  // The invite's id. Never the address and never the token.
  ctx.logger.info('Sign-up request minted an invite', { inviteId: minted.minted.invite.id });
  return SIGNUP_REQUEST_ACCEPTED;
}

/**
 * Sends one sign-up letter and swallows a transport failure, for the reason
 * {@link trySend} gives: the status code must not depend on the send, and the
 * error may echo the address or the link, so it is not logged.
 */
async function trySignupLetter(ctx: AuthContext, send: () => Promise<void>): Promise<void> {
  try {
    await send();
  } catch {
    ctx.logger.warn('A sign-up letter could not be sent');
  }
}

/**
 * Sends one letter and swallows a transport failure.
 *
 * THE STATUS CODE MUST NOT DEPEND ON THE SEND. `createHttpMailer` throws when
 * the mail API answers badly, and an unguarded `await` would turn this route's
 * fixed `202` into a `500`, for the existing-account branch and the new
 * branch alike, which makes the failure rate of a third party into exactly the
 * oracle the fixed body exists to close.
 *
 * THE ERROR IS NOT LOGGED, only the fact and the caller's account id. Both
 * Resend and pigeon echo the request back inside an error body, so the
 * exception in scope here may carry the recipient's address and, on the invite
 * branch, the link that contains the token.
 */
async function trySend(ctx: AuthContext, input: { accountId: number; send: () => Promise<void> }): Promise<void> {
  try {
    await input.send();
  } catch {
    ctx.logger.warn('A member-invite letter could not be sent', { accountId: input.accountId });
  }
}

// ---------------------------------------------------------------------------
// Account deletion (self-serve DSAR)
// ---------------------------------------------------------------------------

/**
 * `POST /v1/auth/delete` — removes the account and, by foreign-key cascade,
 * every blob, key record, reset token and usage row it owns. This is the
 * self-serve erasure path that closed the M118 privacy blocker: no support
 * ticket, no cleanup job, no window in which orphaned ciphertext outlives its
 * owner.
 *
 * Re-authentication is required even though the caller already holds a valid
 * access token: a token left behind on a shared device must not be enough to
 * destroy someone's data irreversibly.
 */
export async function handleDeleteAccount(
  input: { accountId: number; body: JsonValue | undefined },
  ctx: AuthContext,
): Promise<AuthOutcome<never>> {
  const fields = asFields(input.body);
  const authHash = parseAuthHashField(fields.authHash);
  if (!authHash.ok) return invalid(authHash.reason);

  const account = await ctx.store.findAccountById(input.accountId);
  if (account === null) return { status: 'unauthorized', reason: 'account no longer exists' };

  const candidate = computeVerifier({ authHash: authHash.value, pepper: ctx.pepper });
  if (!verifierMatches({ candidate, stored: account.verifier })) {
    return { status: 'unauthorized', reason: 'passphrase is incorrect' };
  }

  await ctx.accountEraseNotifier?.({ accountId: account.id });
  await ctx.store.deleteAccount(account.id);
  ctx.logger.info('Account deleted with all sync data', { accountId: account.id });
  // LAST, after the delete and after any letter this flow itself sends (it
  // sends none): a letter sent afterwards would be a new copy of the address.
  // The address was read off the row before the row went.
  await ctx.mailRecipientEraser?.({ email: account.email });
  return { status: 'no-content' };
}
