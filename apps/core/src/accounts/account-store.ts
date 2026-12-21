/**
 * The persistence contract the auth handler cores are written against —
 * the account-system counterpart to `contract-types.ts`'s
 * `SyncStorageAdapter`.
 *
 * Every method here is something the handlers need and nothing more. Keeping
 * it an interface rather than importing Drizzle directly is what lets
 * `auth-handlers.ts` stay pure and DB-free: the unit suite injects an
 * in-memory implementation and exercises signup, login, rotation, reuse
 * detection and revocation without a Postgres anywhere. The Drizzle
 * implementation lives in `db/account-store.ts`.
 *
 * `rotateCredential` is the one method whose ATOMICITY is a correctness
 * requirement rather than an implementation detail — see its doc.
 */
import type { AccountRole, AiLimitPeriod, InstanceLanguage, SyncKeyRecordKind } from '../protocol.js';
import type { ActivityMailConsent } from '../activity-mail/consent.js';
import type { JsonObject } from '../lib/json.js';
import type { AccountTokenKind } from '../lib/tokens.js';
import type { KdfDescriptor } from '../lib/kdf-descriptor.js';
import type { TrialPolicy } from './scan-trial.js';
import type { HealthConsentRecord } from './health-consent.js';

export interface AccountRecord {
  id: number;
  /** Always the normalized form (`lib/verifier.ts`'s `normalizeEmail`) — normalization happens before the store is called. */
  email: string;
  displayName: string | null;
  /** `'admin'` or `'member'`. Carried from the invite at signup; changed only by an operator. */
  role: AccountRole;
  /** The paid window's AI limit, counted per {@link AccountRecord.aiLimitPeriod}. `0` means none. */
  dailyAiLimit: number;
  /** The window `dailyAiLimit` counts in (2026-10-07). `'day'` for every account nothing moved. */
  aiLimitPeriod: AiLimitPeriod;
  /**
   * When this account's AI allowance ends, or `null` for no end at all.
   *
   * READ BY THE AI PROXY AND BY NOTHING ELSE. It is not an authentication
   * input and it does not close sync: see the schema column and
   * `server/bearer-auth.ts`'s `createEntitledUserResolver` for why.
   */
  allowanceExpiresAt: Date | null;
  /**
   * The standing free grant: AI requests per UTC day whenever no paid window
   * is live, with no end date and no scan gate. `0` is none. See
   * `accounts/ai-allowance.ts` for the order the proxy reads the grants in.
   */
  freeDailyAiLimit: number;
  /**
   * The capabilities this account's OWN record grants, or `null` for no record,
   * where the instance default decides (`lib/capabilities.ts`). Not the
   * effective value: that is the proxy's and the account view's to compute.
   */
  capabilities: string[] | null;
  /** Free Dietitian / Practitioner seat flag (M7 Spec 08). */
  isPractitioner?: boolean;
  /**
   * Non-`null` while the account is suspended. Every caller that authenticates
   * an account MUST check this — login, refresh, the bearer middleware and the
   * recovery paths all answer `403 account-suspended` for a non-`null` value.
   */
  /** Free scans granted, or `null` for no scan trial (M253). See `accounts/scan-trial.ts`. */
  trialScans: number | null;
  /** How many of them are used. Always `0` for an account with no scan trial. */
  trialScansUsed: number;
  /**
   * When the scan trial ends by the calendar (`TRIAL_DAYS`, M267), or `null`
   * for no end date: every account whose trial started before the setting,
   * or on an instance without it, and every account with no trial.
   */
  trialEndsAt: Date | null;
  suspendedAt: Date | null;
  verifier: string;
  /**
   * The recovery-code verifier — `HMAC(pepper, recoveryAuthHash)`, or `null`
   * for an account that has no second authenticator. See the schema column
   * for why its HKDF label is not the recovery-KEK label.
   */
  recoveryVerifier: string | null;
  kdfDescriptor: KdfDescriptor;
  /**
   * The account's consent to the processing of its health data, or `null`
   * when it has none on record (`accounts/health-consent.ts`). The two
   * columns behind it are both set or both `NULL`, by a check constraint.
   */
  healthConsent: HealthConsentRecord | null;
  /**
   * The activity reminder consent: the two instants (`activity-mail/consent.ts`
   * says when they mean "active") and the language the person chose, or `null`
   * for the instance's own.
   */
  activityMail: ActivityMailAccountRecord;
  createdAt: Date;
}

/** The activity reminder columns of one account. */
export interface ActivityMailAccountRecord extends ActivityMailConsent {
  language: InstanceLanguage | null;
}

/** A persisted token row, reduced to what a lifecycle decision needs. The digest itself never comes back out. */
export interface StoredToken {
  id: number;
  accountId: number;
  kind: AccountTokenKind;
  familyId: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface NewTokenInput {
  accountId: number;
  kind: AccountTokenKind;
  tokenHash: string;
  familyId: string | null;
  expiresAt: Date;
}

/**
 * The account material a signup submits. The EMAIL IS ABSENT ON PURPOSE: it
 * comes from the invite row, inside the same transaction, so a request body
 * cannot claim an address the operator did not invite. Same for `role` and
 * `dailyAiLimit` — an invite grants standing, and a signup body never asks
 * for any.
 */
export interface CreateAccountInput {
  displayName: string | null;
  verifier: string;
  /** The recovery-code verifier. Required since M192: a client that hides the code must leave a way back in. */
  recoveryVerifier: string;
  kdfDescriptor: KdfDescriptor;
  /** The sealed recovery code (`lib/escrow.ts`). Written in the same statement as the account. */
  recoveryCodeEscrow: Buffer;
  /** The DEK wrapped under the passphrase KEK and under the recovery KEK — exactly one record of each kind. */
  keyRecords: KeyRecordSubmission[];
  /**
   * The health-data consent to write on the new row, or `null` on an instance
   * that asks for none. REQUIRED rather than optional, so every caller names
   * it: the handler has already refused a body without it where the instance
   * asks, and the instant is the handler's injected clock.
   */
  healthConsent: HealthConsentRecord | null;
  /**
   * The activity reminder consent to write on the new row, or `null` for none:
   * the box was not ticked, or the instance offers no reminders. REQUIRED, like
   * `healthConsent`, so every caller names it. The instant is the redemption's.
   */
  activityMail: { optInAt: Date; language: InstanceLanguage } | null;
}

/**
 * The outcome of an invited signup. `invite-invalid` is ONE member covering
 * unknown, expired, revoked and already-redeemed tokens: the caller must not
 * be able to tell those apart, and a single member makes that a type-level
 * guarantee rather than four call sites remembering to say the same thing.
 *
 * `email-taken` is the separate `409`, and it must leave the invite spendable.
 */
export type RedeemInviteResult =
  { ok: true; account: AccountRecord } | { ok: false; reason: 'email-taken' | 'invite-invalid' };

export interface RedeemInviteAndCreateAccountInput {
  /** SHA-256 hex of the token the caller presented. The raw token never reaches the store. */
  inviteTokenHash: string;
  /** The caller's clock, injected. Expiry is judged against this, never the database's `now()` — see the method's doc. */
  now: Date;
  account: CreateAccountInput;
  /**
   * What a MEMBER-caused invite grants at redemption, or `null` on an
   * instance where members cannot invite anybody (M212). Since M253 either the
   * day allowance (`MEMBER_INVITE_ALLOWANCE_DAYS`) or the scan trial
   * (`MEMBER_INVITE_TRIAL`); a member-caused row minted before the switch, with
   * no `trial_scans`, gets the scan trial on an instance that now runs one.
   *
   * IT DECIDES NOTHING ON ITS OWN. The row does: an invite whose
   * `invited_by_account_id` is `NULL` was minted by the operator and gets no
   * expiry whatever this says, because an operator granting an allowance is
   * granting a standing one unless they set a date themselves. So the expiry
   * is written for exactly the invitations a member caused.
   *
   * INJECTED RATHER THAN READ, like every other instance setting that reaches
   * a store: this module knows no environment, and the arithmetic is
   * `redeemedAt + days` against the SAME injected instant the redemption is
   * stamped with, so the date a test asserts is the date the row carries.
   */
  memberInviteGrant: MemberInviteGrant | null;
}

/**
 * What a MEMBER-caused invite grants at redemption, from the instance's
 * member-invite policy (M212, M253). `days`: the allowance ends that many days
 * after redemption. `trial`: the scan trial, and since M267 its day limit,
 * `days: null` for none.
 */
export type MemberInviteGrant =
  { kind: 'days'; allowanceDays: number } | { kind: 'trial'; scans: number; dailyAiLimit: number; days: number | null };

/**
 * What `POST /v1/auth/invite-lookup` shows a person before they choose a
 * passphrase: the address the invitation was sent to, and the name the
 * operator typed. Nothing about the account it will create, and nothing that
 * would let a caller enumerate invites — every bad token is one `404`.
 */
export interface InviteAddressing {
  email: string;
  displayName: string | null;
  expiresAt: Date;
}

/** The one thing `POST /v1/auth/reset/open` returns, read out of the account the consumed token belonged to. */
export interface ConsumedPasswordReset {
  email: string;
  /** The sealed bytes, still sealed. Opening them is `lib/escrow.ts`'s job and the handler's decision. */
  recoveryCodeEscrow: Buffer;
}

/** A client-re-wrapped DEK submitted as part of a credential rotation. */
export interface KeyRecordSubmission {
  kind: SyncKeyRecordKind;
  kdfDescriptor: JsonObject | null;
  wrappedDek: Uint8Array;
}

export interface RotateCredentialInput {
  accountId: number;
  /** The new verifier — `HMAC(pepper, newAuthHash)`. */
  verifier: string;
  kdfDescriptor: KdfDescriptor;
  /**
   * Re-wrapped DEKs, upserted by `kind`. Kinds NOT submitted are left
   * untouched on purpose: a passphrase change re-wraps only `passphrase`,
   * and the `recovery` record still wraps the same (unchanged) DEK, so
   * deleting it would destroy a working recovery path for no reason.
   */
  keyRecords: KeyRecordSubmission[];
  /** Session tokens minted for the caller, inserted inside the same transaction so a rotation always leaves them logged in. */
  issue: NewTokenInput[];
  /** Instant stamped on every revocation this rotation performs. */
  revokedAt: Date;
}

/**
 * A recovery-code rotation: the whole move a user makes when they have lost
 * their passphrase and still hold their recovery code.
 *
 * `expectedRecoveryVerifier` makes the write a COMPARE-AND-SWAP rather than a
 * blind update. The handler has already checked the proof, so this is not the
 * authentication — it is the guard against two rotations racing. Without it,
 * a second recovery that started before the first committed would overwrite a
 * verifier the user has already been told is theirs, and would do it under a
 * recovery code that is no longer current.
 */
export interface RecoverAndRotatePassphraseInput {
  accountId: number;
  /** The recovery verifier the handler matched against, re-asserted inside the transaction. */
  expectedRecoveryVerifier: string;
  /** The new passphrase verifier — `HMAC(pepper, newAuthHash)`. */
  verifier: string;
  kdfDescriptor: KdfDescriptor;
  /**
   * The new recovery verifier when the user is also replacing their recovery
   * code, `null` to leave the existing one in place. A non-`null` value must
   * arrive with a `recovery` key record; the handler refuses the pair
   * half-supplied, because a rotated code whose record still wraps under the
   * old one authenticates and then unwraps nothing.
   */
  newRecoveryVerifier: string | null;
  /**
   * The re-sealed recovery code, or `null` to leave the escrow untouched.
   *
   * A FOURTH THING THAT MOVES WITH THE OTHER THREE. It arrives exactly when
   * {@link RecoverAndRotatePassphraseInput.newRecoveryVerifier} does, and it is
   * written inside the same transaction: an escrow that still holds the OLD
   * code after a rotation is a mailed reset that hands somebody a code the
   * account no longer accepts, discovered on the day they need it.
   */
  newRecoveryCodeEscrow: Buffer | null;
  /** Re-wrapped DEKs, upserted by `kind`, exactly as {@link RotateCredentialInput.keyRecords}. */
  keyRecords: KeyRecordSubmission[];
  /** Session tokens minted for the caller, inserted inside the same transaction. */
  issue: NewTokenInput[];
  /** Instant stamped on every revocation this rotation performs. */
  revokedAt: Date;
}

/**
 * `recovery-superseded` is the ONLY expected failure: the account's recovery
 * verifier changed between the handler's check and the transaction, so this
 * rotation is operating on a credential that no longer exists. The caller
 * reports it as the same generic failure a wrong code gets — a race must not
 * be distinguishable from a bad guess.
 */
export type RecoverAndRotatePassphraseResult = { ok: true } | { ok: false; reason: 'recovery-superseded' };

/** Whether {@link AccountStore.revokeToken} moved the token from live to revoked, or found it already revoked. */
export type RevokeTokenResult = 'revoked' | 'already-revoked';

export interface AccountStore {
  findAccountByEmail(email: string): Promise<AccountRecord | null>;
  findAccountById(accountId: number): Promise<AccountRecord | null>;
  /**
   * Cascades to `sync_blobs` and `sync_key_records` via the schema's FKs — the self-serve DSAR path.
   *
   * IN THE SAME TRANSACTION, the invitations the account sent that nobody has
   * redeemed are withdrawn (stamped revoked), so none of them can be redeemed
   * after their sender is gone.
   *
   * ON AN INSTANCE WITH `TRIAL_ADDRESS_PEPPER` (M253), in the same
   * transaction: the address and the name are scrubbed from every invite row
   * about this mailbox, and when the account held a trial, one keyed hash of
   * the mailbox is kept so the one trial per mailbox rule survives the
   * deletion. Nothing else about the person is kept.
   */
  deleteAccount(accountId: number): Promise<void>;

  /**
   * `PATCH /v1/auth/account` — the ONE field an account owner may change about
   * themselves here. `null` clears it.
   *
   * Everything else on the row is either authentication material, which moves
   * only through a rotation, or standing an operator granted, which an account
   * must not be able to raise for itself.
   */
  updateDisplayName(input: { accountId: number; displayName: string | null }): Promise<AccountRecord | null>;

  /**
   * `POST /v1/auth/account/health-consent`: records the account's consent to
   * `consent.version` at `consent.at`, and returns the row, or `null` when the
   * account is gone.
   *
   * IDEMPOTENT, AND THE FIRST INSTANT WINS. An account that already holds
   * this exact version keeps the instant it first agreed at; a second post is
   * a read. A different version, or none, is overwritten with both columns in
   * one statement. The instant says when the person agreed, and a retry from
   * a flaky connection must not move it.
   *
   * THE OWNER'S WRITE ONLY. Nothing on the operator's edit reaches these
   * columns, and nothing here can clear them: withdrawal is deletion.
   */
  recordHealthConsent(input: { accountId: number; consent: HealthConsentRecord }): Promise<AccountRecord | null>;

  /**
   * Turns activity reminders ON and returns the row, or `null` when the account
   * is gone. `language`, when given, becomes the reminders' language.
   *
   * A FRESH INSTANT ONLY FOR A FRESH CONSENT. While consent is already active
   * the first instant stands, so a retry does not move it. After an opt-out the
   * consent is new, and it gets `now`. The opt-out instant is never touched.
   */
  optInToActivityMail(input: {
    accountId: number;
    language: InstanceLanguage | null;
    now: Date;
  }): Promise<AccountRecord | null>;

  /**
   * Turns activity reminders OFF and returns the row, or `null` when the
   * account is gone. Writes the opt-out instant only while consent is active,
   * so the first withdrawal is the one kept, and never clears the opt-in
   * instant: the pair is the record of what was agreed and when it ended.
   */
  optOutOfActivityMail(input: { accountId: number; now: Date }): Promise<AccountRecord | null>;

  /**
   * The operator's edit: role, allowance, when the allowance ends, and display
   * name, each optional and each meaning "leave it alone" when absent.
   *
   * SEPARATE FROM {@link AccountStore.updateDisplayName}, which is the OWNER's
   * edit and can change nothing else. Folding the two into one method would
   * leave the self-service handler one argument away from raising its own
   * allowance, which is exactly the reachability the split exists to remove.
   *
   * Suspension is NOT here: it has to revoke every session in the same effect,
   * so it is {@link AccountStore.suspendAccount}.
   */
  updateStanding(input: UpdateStandingInput): Promise<AccountRecord | null>;

  /**
   * Suspends an account AND revokes every one of its session tokens, in that
   * order and as one effect.
   *
   * BOTH HALVES OR THE SUSPENSION IS COSMETIC. `suspended_at` alone stops the
   * next login; it does not stop the access token already in a phone, which
   * stays valid for up to fifteen minutes and whose refresh token stays valid
   * for thirty days. An operator who suspends somebody means "now".
   */
  suspendAccount(input: { accountId: number; suspendedAt: Date }): Promise<AccountRecord | null>;

  /** Clears `suspended_at`. Deliberately does NOT restore any session: the person signs in again. */
  reactivateAccount(accountId: number): Promise<AccountRecord | null>;

  /**
   * Stamps `accounts.last_seen_at`. Operator diagnostics only: never a rate
   * limit, never an authorization input.
   *
   * THE CALLERS ARE ACTS OF A PERSON, listed here so a new one is a decision:
   * signup, login, recovery-code sign-in, a successful session refresh
   * (`accounts/auth-handlers.ts`) and a proxied completion (`ai/proxy.ts`).
   * The refresh is in because it is the only sign the app is still open: it
   * runs about once per fifteen minutes. It is NOT written from the bearer
   * middleware, which would mean one UPDATE on every authenticated request,
   * including every sync poll, to answer a question no code asks.
   */
  touchLastSeen(input: { accountId: number; seenAt: Date }): Promise<void>;

  /** How many AI requests this account has spent on the given UTC day (`lib/utc-day.ts`). Read-only here; spec 03 writes. */
  aiUsageOn(input: { accountId: number; day: string }): Promise<number>;
  /**
   * How many AI requests this account has spent from `fromDay` to `toDay`,
   * both UTC days and both included (2026-10-07). The account view's half of
   * the weekly sum the proxy reserves against (`ai/quota-window.ts`).
   */
  aiUsageBetween(input: { accountId: number; fromDay: string; toDay: string }): Promise<number>;

  insertTokens(tokens: NewTokenInput[]): Promise<void>;
  findToken(input: { kind: AccountTokenKind; tokenHash: string }): Promise<StoredToken | null>;
  /**
   * Stamps one token revoked, ONCE, and says whether this call was the one
   * that did it.
   *
   * `already-revoked` IS WHAT MAKES A REFRESH SINGLE USE UNDER A RACE. Two
   * requests carrying one refresh token both read it as valid; only one of
   * them can move `revoked_at` from `NULL`, and the other is told so here
   * rather than minting a second session from a spent token. `handleRefresh`
   * treats that answer as reuse (PROTOCOL.md §4.2).
   */
  revokeToken(input: { tokenId: number; revokedAt: Date }): Promise<RevokeTokenResult>;
  /**
   * `POST /v1/auth/refresh`: spends the presented refresh token and inserts
   * the new pair, in ONE transaction, or does neither.
   *
   * WHY THE INSERT RIDES WITH THE SPEND. The request that loses a race on one
   * refresh token answers as reuse and revokes the family. Were the spend and
   * the insert two statements, that revocation could land between them, and
   * the winner's new pair, inserted afterwards, would survive it: a thief who
   * won the race would keep a session reuse detection had just tried to end.
   * In one transaction the loser's spend waits on the winner's row lock until
   * the new pair is committed, so the family it then revokes includes it.
   *
   * `already-revoked` means nothing was written; see
   * {@link AccountStore.revokeToken}.
   */
  spendRefreshToken(input: { tokenId: number; revokedAt: Date; issue: NewTokenInput[] }): Promise<RevokeTokenResult>;
  /** Revokes one device's lineage — used by logout and by refresh-reuse detection. */
  revokeFamily(input: { accountId: number; familyId: string; revokedAt: Date }): Promise<void>;
  /** Revokes every `access`/`refresh` token for the account. */
  revokeSessions(input: { accountId: number; revokedAt: Date }): Promise<void>;

  /**
   * ATOMIC credential rotation: new verifier + new KDF descriptor + upserted
   * key records + revocation of every outstanding session + the caller's new
   * session, in ONE transaction.
   *
   * This is the seam a recovery-code rotation joins (M181 spec 02): the shape
   * is already "prove something, then move the verifier and the key records
   * together", and the proof is what differs.
   *
   * It has to be one transaction. A partial application is a data-loss bug,
   * not a retryable hiccup: a new verifier stored without the re-wrapped DEK
   * leaves an account that can log in but can never decrypt its own blob
   * again, and the user has no way to tell until they try.
   */
  rotateCredential(input: RotateCredentialInput): Promise<void>;

  /**
   * ATOMIC recovery-code rotation: the new passphrase verifier, the new KDF
   * descriptor, an optionally-new recovery verifier, the re-wrapped key
   * records, the revocation of every outstanding session and the caller's new
   * session — in ONE transaction.
   *
   * EVERY HALF-STATE HERE IS A DISTINCT DISASTER, which is why this is one
   * method rather than a handler calling four:
   *
   *  - verifier moved, `passphrase` key record not: the user logs in with the
   *    new passphrase and decrypts nothing. That is the exact brick
   *    `server/rotate-dek-handler.ts` already refuses to create.
   *  - key record moved, verifier not: the user cannot log in at all, and the
   *    old passphrase they no longer have is the only key to a DEK that has
   *    just been re-wrapped away from it.
   *  - recovery verifier moved, `recovery` key record not: the code that
   *    authenticates no longer unwraps.
   *
   * None of these is a retryable hiccup and none of them is visible until the
   * user tries. Postgres is where the guarantee lives; the integration suite
   * injects a failure part-way through and asserts the account is untouched.
   */
  recoverAndRotatePassphrase(input: RecoverAndRotatePassphraseInput): Promise<RecoverAndRotatePassphraseResult>;

  /**
   * ATOMIC invited signup: consume one addressed invite and create the account
   * it paid for, in ONE transaction (M166, widened in M192).
   *
   * THIS METHOD EXISTS SO THE HANDLERS STAY PURE. `handleSignup` is policy over
   * an injected context and owns no transaction — that is what lets every auth
   * outcome be unit-tested with no database. Since M192 it commits FIVE things
   * together: the invite redemption, the account (with the invite's email, role
   * and allowance), the sealed recovery code, and both key records. Every one
   * of them is useless without the others.
   *
   * IT NEEDS BOTH GUARDS, NOT EITHER:
   *
   *  - A conditional `UPDATE ... WHERE redeemed_at IS NULL AND revoked_at IS
   *    NULL AND expires_at > now` closes the double-redeem race. Two concurrent
   *    redemptions of one invite: exactly one of them updates a row, because
   *    the second finds the predicate false.
   *  - The surrounding TRANSACTION is what gives the invite back when the
   *    account insert then hits the unique violation on `email`. Without it, a
   *    signup for an address that already has an account would destroy a
   *    capability the person still needs. A `409` must cost the invite nothing.
   *
   * Expiry is compared against `input.now`, never the database clock. A rule
   * judged by `now()` inside SQL cannot be exercised by the pure test rig that
   * every other expiry rule in this service is tested through.
   */
  redeemInviteAndCreateAccount(input: RedeemInviteAndCreateAccountInput): Promise<RedeemInviteResult>;

  /**
   * `POST /v1/auth/invite-lookup` — who an invite is addressed to, or `null`.
   *
   * ONE `null` FOR FOUR CAUSES, exactly as {@link RedeemInviteResult}'s
   * `invite-invalid` covers four: unknown, expired, revoked and already
   * redeemed. The endpoint above it answers `404` for all of them after
   * identical work, so holding a spent invite tells a caller nothing a
   * fictional one would not.
   */
  findInviteAddressing(input: { inviteTokenHash: string; now: Date }): Promise<InviteAddressing | null>;

  /**
   * Records a password-reset token, superseding every older live one for the
   * same account, in ONE transaction.
   *
   * SUPERSEDING IS PART OF THE WRITE, not a separate call. Two letters in a
   * mailbox, both live, is a second copy of a credential that hands over a
   * recovery code — and the person who asked twice is exactly the person who
   * would redeem the older one by scrolling up.
   */
  createPasswordReset(input: CreatePasswordResetInput): Promise<void>;

  /**
   * `POST /v1/auth/reset/open` — spends a reset token and returns what it was
   * worth, or `null`.
   *
   * ONE STATEMENT, and it must stay one: `UPDATE ... WHERE consumed_at IS NULL
   * AND expires_at > now RETURNING`. A read-then-write would let two requests
   * both pass the read and both be told the recovery code, which is the one
   * thing a single-use token exists to prevent.
   *
   * `null` covers unknown, spent and expired alike — the caller answers `404
   * reset-invalid` to all three.
   */
  consumePasswordReset(input: { tokenHash: string; now: Date }): Promise<ConsumedPasswordReset | null>;

  /** Housekeeping: drops rows whose `expiresAt` is far enough in the past to be useless even for reuse detection. */
  purgeExpiredTokens(input: { before: Date }): Promise<number>;

  /**
   * The accounts whose DAY trial ran out and was never moved (M253, the
   * owner's decision on the three day trials that never bought).
   *
   * "NEVER MOVED" IS HOW THIS SERVICE KNOWS NOBODY PAID. Redemption writes the
   * date as `redeemed_at + trialDays` to the millisecond, off one injected
   * instant. The biller only ever writes a LATER date, and an operator's hand
   * writes a different one, so an account whose date still equals that sum
   * exactly was never extended by a payment or a person. Any other date is
   * left alone, which errs toward the paying side.
   *
   * ALSO REQUIRED: the date has passed at `now`, the account has no scan trial
   * yet (so a second run finds nothing, which makes the grant idempotent), it
   * is a member, it is not suspended, and its mailbox has not had a scan trial
   * through another spelling or a deleted account.
   */
  findLapsedDayTrials(input: LapsedDayTrialQuery): Promise<number[]>;

  /**
   * Gives one lapsed day-trial account the instance's scan trial: `trial_scans`
   * set, `trial_scans_used` zeroed, the date cleared, the daily limit set to
   * `TRIAL_DAILY_AI_LIMIT` (M253). `false` when the account no longer matches
   * (a concurrent grant, a payment in between), so a repeat is a no-op.
   */
  grantScanTrialToLapsedDayTrial(input: GrantLapsedTrialInput): Promise<boolean>;
}

export interface UpdateStandingInput {
  accountId: number;
  /** The scans granted (M253), or `null` to take the scan trial away. Absent leaves it alone. */
  trialScans?: number | null;
  role?: AccountRole;
  dailyAiLimit?: number;
  /** The window `dailyAiLimit` counts in. Absent leaves it alone. Written by an operator and by the biller's credential. */
  aiLimitPeriod?: AiLimitPeriod;
  /**
   * The new end of the AI allowance. Absent leaves it alone; `null` is a real
   * value that CLEARS it, exactly as `displayName: null` clears the name.
   */
  allowanceExpiresAt?: Date | null;
  /** The standing free grant, `0` to take it away. Absent leaves it alone. An operator's field only. */
  freeDailyAiLimit?: number;
  /**
   * The account's own capability record, already validated and normalized
   * (`lib/capabilities.ts`). `null` removes the record, so the instance default
   * decides again; `[]` is a record that grants nothing. Absent leaves it alone.
   * Written by an operator and by the biller's credential.
   */
  capabilities?: string[] | null;
  isPractitioner?: boolean;
  displayName?: string | null;
  /**
   * The operator's label (`admin/account-label.ts`), already trimmed and
   * bounded, or `null` to clear it. Absent leaves it alone.
   *
   * WRITTEN HERE AND NEVER READ BACK THROUGH THIS STORE. `AccountRecord` has
   * no label on purpose: the auth handlers build the account's own view from
   * that record, and a label is an operator fact the account is not shown. The
   * admin metadata store is the only reader.
   */
  label?: string | null;
}

export interface CreatePasswordResetInput {
  accountId: number;
  /** SHA-256 hex of the raw `sr_` token. The raw value exists only in the mail. */
  tokenHash: string;
  expiresAt: Date;
  /** Stamped on the rows this request supersedes. Injected, like every other instant in this contract. */
  now: Date;
}

/** See {@link AccountStore.findLapsedDayTrials}. */
export interface LapsedDayTrialQuery {
  /** The day trial's length the redemption wrote, `MEMBER_INVITE_ALLOWANCE_DAYS` at the time. */
  trialDays: number;
  now: Date;
}

/** See {@link AccountStore.grantScanTrialToLapsedDayTrial}. */
export interface GrantLapsedTrialInput extends LapsedDayTrialQuery {
  accountId: number;
  trial: TrialPolicy;
}
