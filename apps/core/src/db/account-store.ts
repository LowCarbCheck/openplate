/**
 * Drizzle implementation of `AccountStore` — the imperative shell under the
 * pure auth handlers.
 *
 * Three things here are load-bearing rather than incidental:
 *
 * 1. **`rotateCredential` and `recoverAndRotatePassphrase` are one transaction
 *    each.** Verifier swap, KDF-descriptor swap, key-record upsert, escrow
 *    re-seal, session revocation, and the caller's new tokens all commit
 *    together or not at all. A partial application is silent data loss: a new
 *    verifier without the re-wrapped DEK leaves an account that logs in fine
 *    and can never decrypt its own blob again, with nothing to tell the user
 *    until they try.
 * 2. **`redeemInviteAndCreateAccount` is one transaction over five writes.**
 *    Invite redemption, account, escrow and both key records. It is the only
 *    door onto this service, so every one of them or none.
 * 3. **Account deletion relies on `ON DELETE CASCADE`**, declared on the
 *    `sync_blobs`, `sync_key_records`, `password_resets` and `ai_usage_days`
 *    foreign keys. One DELETE removes the account and every byte of ciphertext
 *    it owns, inside Postgres, with no application-level cleanup that could be
 *    skipped or half-run. That is the self-serve erasure path.
 */
import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, not, or, sql } from 'drizzle-orm';
import type { InstanceLanguage } from '../protocol.js';
import { activeConsentSql } from './activity-mail-store.js';
import type {
  AccountRecord,
  AccountStore,
  ConsumedPasswordReset,
  CreatePasswordResetInput,
  GrantLapsedTrialInput,
  InviteAddressing,
  KeyRecordSubmission,
  LapsedDayTrialQuery,
  MemberInviteGrant,
  NewTokenInput,
  RecoverAndRotatePassphraseInput,
  RecoverAndRotatePassphraseResult,
  RedeemInviteAndCreateAccountInput,
  RedeemInviteResult,
  RevokeTokenResult,
  RotateCredentialInput,
  StoredToken,
  UpdateStandingInput,
} from '../accounts/account-store.js';
import type { AccountTokenKind } from '../lib/tokens.js';
import { SESSION_TOKEN_KINDS } from '../lib/tokens.js';
import { isUniqueViolation } from '../lib/storage-conflict.js';
import type { Database } from './client.js';
import {
  accountTokens,
  accounts,
  aiUsageDays,
  mcpTokens,
  passwordResets,
  signupInvites,
  syncKeyRecords,
  trialAddressHashes,
} from './schema.js';
import type { TrialAddressHasher } from '../accounts/trial-address.js';
import { healthConsentFromColumns, type HealthConsentRecord } from '../accounts/health-consent.js';
import { isAliasAddress } from '../lib/alias-domains.js';
import { lockTrialMailbox, mailboxHadTrial } from './trial-mailbox.js';
import { trialEndsAtFor } from '../accounts/scan-trial.js';

/** One day in milliseconds, for the one place this module does date arithmetic. */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Internal control signal for `redeemInviteAndCreateAccount`, never thrown out
 * of this module. A rollback can only be expressed as a throw, so the
 * duplicate-address outcome has to travel as one; this class is what lets the
 * catch tell it apart from a genuine database fault, which must still
 * propagate.
 */
class EmailTakenSignal extends Error {
  constructor() {
    super('email taken');
    this.name = 'EmailTakenSignal';
  }
}

/**
 * Refusal signal for `recoverAndRotatePassphrase`, never thrown out of this
 * module. A `return` from a transaction callback COMMITS what has already
 * been written — the exact half-application this method exists to prevent —
 * so a refusal has to travel as a throw. Same discipline as
 * `db/rotation-store.ts`'s `RotationRefused` and `EmailTakenSignal` above.
 */
class RecoveryRotationRefused extends Error {
  readonly result: RecoverAndRotatePassphraseResult;

  constructor(result: RecoverAndRotatePassphraseResult) {
    super('recovery rotation refused');
    this.name = 'RecoveryRotationRefused';
    this.result = result;
  }
}

/**
 * A transaction handle, as drizzle hands one to a `db.transaction` callback.
 * Named so the shared write helpers below can only be given one.
 */
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

type AccountRow = typeof accounts.$inferSelect;
type TokenRow = typeof accountTokens.$inferSelect;

function mapAccountRow(row: AccountRow): AccountRecord {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
    dailyAiLimit: row.dailyAiLimit,
    aiLimitPeriod: row.aiLimitPeriod,
    allowanceExpiresAt: row.allowanceExpiresAt,
    freeDailyAiLimit: row.freeDailyAiLimit,
    capabilities: row.capabilities,
    isPractitioner: row.isPractitioner,
    trialScans: row.trialScans,
    trialScansUsed: row.trialScansUsed,
    trialEndsAt: row.trialEndsAt,
    suspendedAt: row.suspendedAt,
    verifier: row.verifier,
    recoveryVerifier: row.recoveryVerifier,
    kdfDescriptor: row.kdfDescriptor,
    healthConsent: healthConsentFromColumns({ version: row.healthConsentVersion, at: row.healthConsentAt }),
    activityMail: {
      optInAt: row.activityMailOptInAt,
      optOutAt: row.activityMailOptOutAt,
      language: row.mailLanguage,
    },
    createdAt: row.createdAt,
  };
}

function mapTokenRow(row: TokenRow): StoredToken {
  return {
    id: row.id,
    accountId: row.accountId,
    kind: row.kind,
    familyId: row.familyId,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
  };
}

/** The mutable rows of a token insert, shared by the standalone and in-transaction paths. */
function tokenValues(tokens: NewTokenInput[]): (typeof accountTokens.$inferInsert)[] {
  return tokens.map((token) => ({
    accountId: token.accountId,
    kind: token.kind,
    tokenHash: token.tokenHash,
    familyId: token.familyId,
    expiresAt: token.expiresAt,
  }));
}

/**
 * Upserts the submitted re-wrapped DEKs, one row per `kind`.
 *
 * Shared by every rotation so they can never drift: `tx` is always a
 * TRANSACTION handle, never the pool, because a key-record write that lands
 * outside its rotation's transaction is exactly the half-state its callers
 * exist to prevent.
 *
 * Kinds NOT submitted are left untouched on purpose. A passphrase change
 * re-wraps only `passphrase`; the `recovery` record still wraps the SAME
 * (unchanged) DEK and stays valid, so touching it would destroy a working
 * recovery path for nothing.
 */
async function upsertKeyRecords(
  tx: Transaction,
  input: { accountId: number; keyRecords: KeyRecordSubmission[]; updatedAt: Date },
): Promise<void> {
  for (const record of input.keyRecords) {
    await tx
      .insert(syncKeyRecords)
      .values({
        accountId: input.accountId,
        kind: record.kind,
        kdfDescriptor: record.kdfDescriptor,
        wrappedDek: Buffer.from(record.wrappedDek),
      })
      .onConflictDoUpdate({
        target: [syncKeyRecords.accountId, syncKeyRecords.kind],
        set: {
          kdfDescriptor: record.kdfDescriptor,
          wrappedDek: Buffer.from(record.wrappedDek),
          updatedAt: input.updatedAt,
        },
      });
  }
}

/**
 * Revokes every live session and hosted MCP token for one account.
 * Transaction-scoped, for the same reason {@link upsertKeyRecords} is.
 */
async function revokeSessionsIn(tx: Transaction, input: { accountId: number; revokedAt: Date }): Promise<void> {
  await tx
    .update(accountTokens)
    .set({ revokedAt: input.revokedAt })
    .where(
      and(
        eq(accountTokens.accountId, input.accountId),
        inArray(accountTokens.kind, [...SESSION_TOKEN_KINDS]),
        isNull(accountTokens.revokedAt),
      ),
    );
  await tx
    .update(mcpTokens)
    .set({ revokedAt: input.revokedAt })
    .where(and(eq(mcpTokens.accountId, input.accountId), isNull(mcpTokens.revokedAt)));
}

/**
 * Stamps revoked every invitation the account sent that is still unspent,
 * inside the caller's transaction. Redeemed rows are the record of an account
 * that exists and are left alone.
 */
async function withdrawPendingInvitesSentBy(
  tx: Transaction,
  input: { accountId: number; revokedAt: Date },
): Promise<void> {
  await tx
    .update(signupInvites)
    .set({ revokedAt: input.revokedAt })
    .where(
      and(
        eq(signupInvites.invitedByAccountId, input.accountId),
        isNull(signupInvites.redeemedAt),
        isNull(signupInvites.revokedAt),
      ),
    );
}

/** The invite row redemption decides the account's standing from. */
type InviteRow = typeof signupInvites.$inferSelect;

/** What redemption writes onto the new account, beside the identity. */
interface RedeemedStanding {
  dailyAiLimit: number;
  /** The standing free grant (2026-09-30), `0` for none. Only case 4 writes one. */
  freeDailyAiLimit: number;
  allowanceExpiresAt: Date | null;
  trialScans: number | null;
  /** The trial's day limit, `null` for none (M267). What the row records and what `trialEndsAt` was made from. */
  trialDays: number | null;
  /** When the trial ends by the calendar, `null` for no end date (M267). */
  trialEndsAt: Date | null;
}

/**
 * Whether a MEMBER caused this invite row, whoever still exists.
 *
 * `invited_by_account_id` alone cannot say it: the key is `ON DELETE SET
 * NULL`, so a member row whose inviter deleted their account reads exactly
 * like an operator's mint. Since 2026-09-30 the member door also writes
 * `source = 'member'`, which survives that deletion. A row minted before then
 * with a deleted inviter still reads as the operator's; its letter lived at
 * most the invite lifetime past the change.
 */
function isMemberCaused(claimed: InviteRow): boolean {
  return claimed.invitedByAccountId !== null || claimed.source === 'member';
}

/** A redemption that grants no AI at all: `403 ai-not-allowed` until an operator gives some. */
const NO_AI_STANDING: RedeemedStanding = {
  dailyAiLimit: 0,
  freeDailyAiLimit: 0,
  allowanceExpiresAt: null,
  trialScans: null,
  trialDays: null,
  trialEndsAt: null,
};

/**
 * THE ROW DECIDES, NOT THE CONFIG (M212, M253). Four cases, in this order:
 *
 *  1. The row carries a scan trial: the account gets it, and no allowance
 *     date. Every trial door writes this at mint. Since M267 the row also
 *     carries the trial's day limit, and the trial ends at local midnight
 *     after that many days following THIS redemption's day
 *     (`trialEndsAtFor`); a row minted before that carries none, and its
 *     trial has no end date.
 *  2. A member caused it and the member door now grants the scan trial: the
 *     account gets the instance's trial, its day limit included. This closes
 *     the seven days in which a letter minted under the day pair can still be
 *     redeemed after the switch, so it is neither a date nor an unbounded
 *     grant.
 *  3. A member caused it under the day pair: `redeemedAt + days`, off the SAME
 *     instant the claim was stamped with. An allowance date, not the free
 *     tier, so it keeps its exact sum: the lapsed-trial grant finds unpaid
 *     day trials by that very sum.
 *
 * ONE FUNCTION FOR BOTH TRIAL CASES, `trialEndsAtFor`, with the day count each
 * case reads (the row's, or the member door's) and the instance's zone, so
 * case 1 and case 2 cannot end a trial at two different midnights.
 *
 *  4. Anything else is the operator's standing grant, and since 2026-09-30 it
 *     is written as one: the row's `daily_ai_limit` becomes the account's
 *     `free_daily_ai_limit`, with no date, no trial, and a paid limit of `0`.
 *     This is an operator's mint without a trial, and an open sign-up on an
 *     instance that runs no trial. It used to be written as a `daily_ai_limit`
 *     with no date, the shape the proxy no longer grants anything for, and
 *     the shape a paid period ending could never fall back to.
 *
 * A MEMBER ROW NEVER REACHES CASE 4 ({@link isMemberCaused}). With the member
 * door switched off since the letter went out, it is REDEEMED WITH NO AI: the
 * account exists and syncs, and the proxy answers `ai-not-allowed`. That is
 * the honest reading of "this instance no longer runs member invitations",
 * and it closes the hole through which such a letter used to become a free
 * grant for ever at the old member limit. A member row whose inviter deleted
 * their account takes cases 2 and 3 exactly as if the inviter were there.
 * The mailbox check for cases 1 and 2 is the caller's.
 */
function standingFor(input: {
  claimed: InviteRow;
  grant: MemberInviteGrant | null;
  now: Date;
  timeZone: string;
}): RedeemedStanding {
  const { claimed, grant, now, timeZone } = input;
  if (claimed.trialScans !== null) {
    return {
      dailyAiLimit: claimed.dailyAiLimit,
      freeDailyAiLimit: 0,
      allowanceExpiresAt: null,
      trialScans: claimed.trialScans,
      trialDays: claimed.trialDays,
      trialEndsAt: trialEndsAtFor({ startedAt: now, days: claimed.trialDays, timeZone }),
    };
  }
  if (isMemberCaused(claimed)) return memberStandingFor({ claimed, grant, now, timeZone });
  return { ...NO_AI_STANDING, freeDailyAiLimit: claimed.dailyAiLimit };
}

/** Cases 2 and 3 of {@link standingFor}, and the member row with no member door left. */
function memberStandingFor(input: {
  claimed: InviteRow;
  grant: MemberInviteGrant | null;
  now: Date;
  timeZone: string;
}): RedeemedStanding {
  const { claimed, grant, now, timeZone } = input;
  if (grant === null) return NO_AI_STANDING;
  if (grant.kind === 'trial') {
    return {
      dailyAiLimit: grant.dailyAiLimit,
      freeDailyAiLimit: 0,
      allowanceExpiresAt: null,
      trialScans: grant.scans,
      trialDays: grant.days,
      trialEndsAt: trialEndsAtFor({ startedAt: now, days: grant.days, timeZone }),
    };
  }
  return {
    dailyAiLimit: claimed.dailyAiLimit,
    freeDailyAiLimit: 0,
    allowanceExpiresAt: new Date(now.getTime() + grant.allowanceDays * MS_PER_DAY),
    trialScans: null,
    trialDays: null,
    trialEndsAt: null,
  };
}

/** What the store needs beyond a database. */
export interface DrizzleAccountStoreOptions {
  /**
   * The keyed mailbox hash (`TRIAL_ADDRESS_PEPPER`, M253), or `null`/absent.
   * With it, redemption and the lapsed-trial grant apply the one mailbox, one
   * trial rule, and a deletion scrubs the address and keeps only the hash.
   */
  hashAddress?: TrialAddressHasher | null;
  /**
   * `TRIAL_TIME_ZONE`, the IANA zone whose midnight ends a trial's last day,
   * `UTC` unless the operator set one. REQUIRED, so every place that builds
   * this store names the zone its redemptions count in.
   *
   * INJECTED AND READ AT REDEMPTION, NOT WRITTEN ON THE INVITE ROW: the zone
   * decides where the boundary between two days falls, and never how many
   * days the offer is worth. See `accounts/scan-trial.ts`, `trialEndsAtFor`.
   */
  trialTimeZone: string;
  /**
   * Whether this instance still grants a scan trial. Absent is `true`, which
   * is every instance before the standing daily limit replaced the trial.
   *
   * With `false`, a deletion still scrubs the address from the invite rows but
   * KEEPS NO HASH: the hash exists only so a trial can be refused to a mailbox
   * that had one, and an instance that grants none has nothing to refuse. Keeping
   * it would hold a person's data for a rule that no longer runs.
   */
  grantsScanTrial?: boolean;
}

/**
 * The rows `findLapsedDayTrials` and its grant select: see the interface doc.
 * `allowance_expires_at = redeemed_at + trialDays` is the whole of "nobody
 * paid", because redemption writes exactly that and a payment only ever
 * writes a later date.
 */
function lapsedDayTrialPredicate(input: LapsedDayTrialQuery) {
  return and(
    isNull(accounts.trialScans),
    isNull(accounts.suspendedAt),
    eq(accounts.role, 'member'),
    isNotNull(accounts.allowanceExpiresAt),
    lte(accounts.allowanceExpiresAt, input.now),
    isNotNull(signupInvites.redeemedAt),
    sql`${accounts.allowanceExpiresAt} = ${signupInvites.redeemedAt} + make_interval(days => ${input.trialDays})`,
  );
}

export function createDrizzleAccountStore(db: Database, options: DrizzleAccountStoreOptions): AccountStore {
  const hashAddress = options.hashAddress ?? null;
  const trialTimeZone = options.trialTimeZone;
  const grantsScanTrial = options.grantsScanTrial ?? true;

  /**
   * Deletes an account on an instance with a pepper, keeping ONLY a keyed hash
   * of its mailbox when it held a trial (M253, the owner's rule).
   *
   * ONE TRANSACTION, THREE WRITES:
   *  1. the hash, when the account held a trial: a scan trial of any size, or
   *     an invite a member caused (a day trial), whose row may have lost its
   *     inviter to an earlier deletion but not its `trial_scans`. NOT on an
   *     instance that no longer grants a scan trial (`grantsScanTrial`), and
   *     deleted by the hourly sweep after `TRIAL_HASH_RETENTION_DAYS`;
   *  2. every invite row about this mailbox loses its address, its name and
   *     its hash: rows at the account's own address and rows at any other
   *     spelling that hashes the same. The row itself stays, because a
   *     member's lifetime cap counts rows and a deletion must not refund it;
   *  3. the account, with everything that cascades from it.
   */
  async function deleteKeepingOnlyTheHash(accountId: number, hash: TrialAddressHasher): Promise<void> {
    await db.transaction(async (tx): Promise<void> => {
      const [account] = await tx
        .select({ email: accounts.email, trialScans: accounts.trialScans })
        .from(accounts)
        .where(eq(accounts.id, accountId))
        .limit(1);
      if (!account) return;
      const mailbox = hash(account.email);

      await withdrawPendingInvitesSentBy(tx, { accountId, revokedAt: new Date() });

      const [memberCaused] = await tx
        .select({ id: signupInvites.id })
        .from(signupInvites)
        .where(
          and(
            eq(signupInvites.redeemedAccountId, accountId),
            or(isNotNull(signupInvites.invitedByAccountId), isNotNull(signupInvites.trialScans)),
          ),
        )
        .limit(1);
      if (grantsScanTrial && (account.trialScans !== null || memberCaused !== undefined)) {
        await tx.insert(trialAddressHashes).values({ hash: mailbox }).onConflictDoNothing();
      }

      await tx
        .update(signupInvites)
        .set({ email: '', displayName: null, trialKey: null })
        .where(or(eq(signupInvites.email, account.email), eq(signupInvites.trialKey, mailbox)));

      await tx.delete(accounts).where(eq(accounts.id, accountId));
    });
  }

  return {
    async findAccountByEmail(email: string): Promise<AccountRecord | null> {
      const [row] = await db.select().from(accounts).where(eq(accounts.email, email)).limit(1);
      return row ? mapAccountRow(row) : null;
    },

    async findAccountById(accountId: number): Promise<AccountRecord | null> {
      const [row] = await db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1);
      return row ? mapAccountRow(row) : null;
    },

    async updateDisplayName(input: { accountId: number; displayName: string | null }): Promise<AccountRecord | null> {
      const [row] = await db
        .update(accounts)
        .set({ displayName: input.displayName })
        .where(eq(accounts.id, input.accountId))
        .returning();
      return row ? mapAccountRow(row) : null;
    },

    async recordHealthConsent(input: {
      accountId: number;
      consent: HealthConsentRecord;
    }): Promise<AccountRecord | null> {
      // ONE conditional UPDATE, then a read only when it changed nothing. The
      // predicate is the idempotence: a row that already holds this version
      // is left alone, so its first instant survives a retry. Two concurrent
      // posts serialise on the row lock, and the second re-evaluates the
      // predicate against the first's committed row and updates nothing.
      const [updated] = await db
        .update(accounts)
        .set({ healthConsentVersion: input.consent.version, healthConsentAt: input.consent.at })
        .where(
          and(
            eq(accounts.id, input.accountId),
            or(isNull(accounts.healthConsentVersion), ne(accounts.healthConsentVersion, input.consent.version)),
          ),
        )
        .returning();
      if (updated) return mapAccountRow(updated);

      // Either the account already agreed to this version, or it is gone.
      const [existing] = await db.select().from(accounts).where(eq(accounts.id, input.accountId)).limit(1);
      return existing ? mapAccountRow(existing) : null;
    },

    async optInToActivityMail(input: {
      accountId: number;
      language: InstanceLanguage | null;
      now: Date;
    }): Promise<AccountRecord | null> {
      // A FRESH CONSENT gets `now`; an active one keeps its first instant. The
      // first UPDATE matches only a row whose consent is NOT active, so a
      // retry against an active row changes nothing there, and the opt-out
      // instant is never in either SET list.
      const languageChange = input.language === null ? {} : { mailLanguage: input.language };
      const [fresh] = await db
        .update(accounts)
        .set({ activityMailOptInAt: input.now, ...languageChange })
        .where(and(eq(accounts.id, input.accountId), not(activeConsentSql)))
        .returning();
      if (fresh) return mapAccountRow(fresh);
      if (input.language !== null) {
        const [renamed] = await db
          .update(accounts)
          .set(languageChange)
          .where(eq(accounts.id, input.accountId))
          .returning();
        return renamed ? mapAccountRow(renamed) : null;
      }
      const [existing] = await db.select().from(accounts).where(eq(accounts.id, input.accountId)).limit(1);
      return existing ? mapAccountRow(existing) : null;
    },

    async optOutOfActivityMail(input: { accountId: number; now: Date }): Promise<AccountRecord | null> {
      // ONLY WHILE ACTIVE: a second opt-out keeps the first instant, and the
      // opt-in instant is never touched.
      const [withdrawn] = await db
        .update(accounts)
        .set({ activityMailOptOutAt: input.now })
        .where(and(eq(accounts.id, input.accountId), activeConsentSql))
        .returning();
      if (withdrawn) return mapAccountRow(withdrawn);
      const [existing] = await db.select().from(accounts).where(eq(accounts.id, input.accountId)).limit(1);
      return existing ? mapAccountRow(existing) : null;
    },

    async updateStanding(input: UpdateStandingInput): Promise<AccountRecord | null> {
      // `undefined` omits a column from the SET list, which is how "leave it
      // alone" is expressed. `displayName: null` is a real value here — it
      // CLEARS the name — which is why it is spread conditionally on the key's
      // presence rather than on the value's nullness.
      const changes: Partial<typeof accounts.$inferInsert> = {};
      if (input.role !== undefined) changes.role = input.role;
      if (input.dailyAiLimit !== undefined) changes.dailyAiLimit = input.dailyAiLimit;
      if (input.aiLimitPeriod !== undefined) changes.aiLimitPeriod = input.aiLimitPeriod;
      if (input.allowanceExpiresAt !== undefined) changes.allowanceExpiresAt = input.allowanceExpiresAt;
      if (input.freeDailyAiLimit !== undefined) changes.freeDailyAiLimit = input.freeDailyAiLimit;
      if (input.capabilities !== undefined) changes.capabilities = input.capabilities;
      if (input.isPractitioner !== undefined) changes.isPractitioner = input.isPractitioner;
      if (input.trialScans !== undefined) changes.trialScans = input.trialScans;
      if (input.displayName !== undefined) changes.displayName = input.displayName;
      if (input.label !== undefined) changes.label = input.label;

      // An empty patch is refused by the route, so this is unreachable; reading
      // the row back rather than issuing `SET` with nothing in it keeps the
      // method total instead of letting Drizzle build invalid SQL.
      if (Object.keys(changes).length === 0) {
        const [existing] = await db.select().from(accounts).where(eq(accounts.id, input.accountId)).limit(1);
        return existing ? mapAccountRow(existing) : null;
      }

      const [row] = await db.update(accounts).set(changes).where(eq(accounts.id, input.accountId)).returning();
      return row ? mapAccountRow(row) : null;
    },

    async suspendAccount(input: { accountId: number; suspendedAt: Date }): Promise<AccountRecord | null> {
      // ONE transaction, because the two halves are one act: a `suspended_at`
      // without the revocation leaves the person's phone syncing for another
      // quarter of an hour, and an operator who suspends somebody means now.
      return await db.transaction(async (tx): Promise<AccountRecord | null> => {
        const [row] = await tx
          .update(accounts)
          // `isNull` guard: a second suspension keeps the instant of the first,
          // which is the one an operator would look for in an audit.
          .set({ suspendedAt: input.suspendedAt })
          .where(and(eq(accounts.id, input.accountId), isNull(accounts.suspendedAt)))
          .returning();

        if (!row) {
          // Either no such account, or it was already suspended. Read it back
          // so an idempotent re-suspend still reports the account rather than
          // reading as "no such account".
          const [existing] = await tx.select().from(accounts).where(eq(accounts.id, input.accountId)).limit(1);
          return existing ? mapAccountRow(existing) : null;
        }

        await revokeSessionsIn(tx, { accountId: input.accountId, revokedAt: input.suspendedAt });
        return mapAccountRow(row);
      });
    },

    async reactivateAccount(accountId: number): Promise<AccountRecord | null> {
      const [row] = await db.update(accounts).set({ suspendedAt: null }).where(eq(accounts.id, accountId)).returning();
      return row ? mapAccountRow(row) : null;
    },

    async touchLastSeen(input: { accountId: number; seenAt: Date }): Promise<void> {
      await db.update(accounts).set({ lastSeenAt: input.seenAt }).where(eq(accounts.id, input.accountId));
    },

    async aiUsageOn(input: { accountId: number; day: string }): Promise<number> {
      const [row] = await db
        .select({ count: aiUsageDays.count })
        .from(aiUsageDays)
        .where(and(eq(aiUsageDays.accountId, input.accountId), eq(aiUsageDays.day, input.day)))
        .limit(1);
      // No row means no request today, which is zero rather than an absence
      // the caller has to interpret.
      return row?.count ?? 0;
    },

    async aiUsageBetween(input: { accountId: number; fromDay: string; toDay: string }): Promise<number> {
      const [row] = await db
        .select({ total: sql<number>`coalesce(sum(${aiUsageDays.count}), 0)::int` })
        .from(aiUsageDays)
        .where(
          and(
            eq(aiUsageDays.accountId, input.accountId),
            gte(aiUsageDays.day, input.fromDay),
            lte(aiUsageDays.day, input.toDay),
          ),
        );
      return row?.total ?? 0;
    },

    async redeemInviteAndCreateAccount(input: RedeemInviteAndCreateAccountInput): Promise<RedeemInviteResult> {
      // ONE transaction, because a consumed invite with no account is a
      // capability destroyed for nothing, and an account with an unconsumed
      // invite is a capability that can be spent twice.
      //
      // The taken-address case is signalled by THROWING rather than returning,
      // and the reason is explicitness rather than necessity. Postgres has
      // already aborted the transaction by the time the unique violation
      // surfaces, so a plain `return` would issue a COMMIT that the server
      // treats as a ROLLBACK and the invite would survive either way. Relying
      // on that would make the guarantee depend on a subtlety no reader of this
      // method can see. The throw states the intent in the code, and is caught
      // immediately below so nothing outside this method sees an exception.
      //
      // What is genuinely load-bearing is the TRANSACTION itself: with the
      // statements run outside one, the claim commits on its own and a
      // duplicate-address signup burns the invite. `tests/integration/
      // signup-invites.test.ts` fails on exactly that change.
      try {
        return await db.transaction(async (tx): Promise<RedeemInviteResult> => {
          // The conditional UPDATE is the race guard. Two concurrent redemptions
          // of the same invite both reach this statement; the row-level lock
          // serialises them, and the second one finds `redeemed_at` no longer
          // NULL and updates nothing. Never a SELECT-then-UPDATE, which would
          // let both readers see it unredeemed.
          //
          // Expiry is compared against the INJECTED clock, not `now()`, so the
          // rule stays exercisable from a test that controls time.
          const [claimed] = await tx
            .update(signupInvites)
            .set({ redeemedAt: input.now })
            .where(
              and(
                eq(signupInvites.tokenHash, input.inviteTokenHash),
                isNull(signupInvites.redeemedAt),
                isNull(signupInvites.revokedAt),
                gt(signupInvites.expiresAt, input.now),
              ),
            )
            .returning();

          // Unknown, expired, revoked and already-spent all land here,
          // indistinguishably.
          if (!claimed) return { ok: false, reason: 'invite-invalid' };

          // THE ROW DECIDES, see `standingFor`, and then the ONE MAILBOX, ONE
          // TRIAL RULE at redemption (M253): a trial for a mailbox that
          // already redeemed one, under any spelling or before a deletion,
          // becomes `0`. The mint checked too, but a letter minted before the
          // other spelling was redeemed would slip past it.
          //
          // UNDER THE MAILBOX LOCK (M256/02), so two spellings redeemed at the
          // same moment grant one trial: the second waits here until the
          // first commits, and its read below then sees the first's row.
          const standing = standingFor({
            claimed,
            grant: input.memberInviteGrant,
            now: input.now,
            timeZone: trialTimeZone,
          });
          const trialKey = hashAddress === null ? null : hashAddress(claimed.email);
          // AN ALIAS OR FORWARDING DOMAIN GETS NO TRIAL ON SELF SIGN-UP,
          // WHATEVER THE ROW SAYS (M270, spec 04). The mint already wrote `0`
          // for it, but a letter from before this rule still carries scans.
          // The account is made as one whose trial is used up, and this does
          // not need a pepper. Only the open sign-up door: an invite an
          // operator minted by hand (`source` is `null`) keeps its scans.
          if (
            standing.trialScans !== null &&
            standing.trialScans > 0 &&
            claimed.source === 'open-signup' &&
            isAliasAddress(claimed.email)
          ) {
            standing.trialScans = 0;
          }
          if (standing.trialScans !== null && standing.trialScans > 0 && trialKey !== null) {
            await lockTrialMailbox(tx, { hash: trialKey });
            if (await mailboxHadTrial(tx, { hash: trialKey, exceptInviteId: claimed.id })) standing.trialScans = 0;
          }

          let account: AccountRow | undefined;
          try {
            [account] = await tx
              .insert(accounts)
              .values({
                // THE ADDRESS COMES FROM THE INVITE ROW. This line is what
                // makes the invitation the address verification: a signup body
                // cannot name a mailbox the operator did not write to.
                email: claimed.email,
                displayName: input.account.displayName,
                role: claimed.role,
                dailyAiLimit: standing.dailyAiLimit,
                freeDailyAiLimit: standing.freeDailyAiLimit,
                allowanceExpiresAt: standing.allowanceExpiresAt,
                trialScans: standing.trialScans,
                trialEndsAt: standing.trialEndsAt,
                verifier: input.account.verifier,
                recoveryVerifier: input.account.recoveryVerifier,
                kdfDescriptor: input.account.kdfDescriptor,
                recoveryCodeEscrow: input.account.recoveryCodeEscrow,
                // The consent the handler checked, in the SAME statement as
                // the account, so an account on an instance that asks can
                // never exist without it. Both `null` where it asks for none.
                healthConsentVersion: input.account.healthConsent?.version ?? null,
                healthConsentAt: input.account.healthConsent?.at ?? null,
                // The box at sign-up, ticked on an instance that offers
                // reminders, at the redemption's instant. `null` otherwise.
                activityMailOptInAt: input.account.activityMail?.optInAt ?? null,
                mailLanguage: input.account.activityMail?.language ?? null,
              })
              .returning();
          } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            // THE INVITE MUST SURVIVE THIS. The address already has an account,
            // which is the operator's mistake and not a reason to burn a
            // capability somebody still needs. Unwinding the transaction
            // un-claims the invite by undoing the UPDATE above — precisely why
            // the transaction is here and the conditional UPDATE alone would
            // not be enough.
            throw new EmailTakenSignal();
          }
          if (!account) throw new Error('Failed to insert account');

          // Both key records, in the same transaction. An account without them
          // logs in and decrypts nothing, and the client has already thrown the
          // passphrase away by the time it would find out.
          await upsertKeyRecords(tx, {
            accountId: account.id,
            keyRecords: input.account.keyRecords,
            updatedAt: input.now,
          });

          // The row becomes the RECORD of what was granted (M253): the scans the
          // account actually got, and the mailbox hash for a row minted before
          // either existed, so the next mint and redemption can find it.
          await tx
            .update(signupInvites)
            .set({
              redeemedAccountId: account.id,
              trialScans: standing.trialScans,
              trialDays: standing.trialDays,
              trialKey: trialKey ?? claimed.trialKey,
            })
            .where(eq(signupInvites.id, claimed.id));

          return { ok: true, account: mapAccountRow(account) };
        });
      } catch (error) {
        if (error instanceof EmailTakenSignal) return { ok: false, reason: 'email-taken' };
        throw error;
      }
    },

    async findInviteAddressing(input: { inviteTokenHash: string; now: Date }): Promise<InviteAddressing | null> {
      // The predicate is the SAME one the redemption applies, so a token that
      // looks up here is a token that would redeem. `token_hash` is matched but
      // never selected.
      const [row] = await db
        .select({
          email: signupInvites.email,
          displayName: signupInvites.displayName,
          expiresAt: signupInvites.expiresAt,
        })
        .from(signupInvites)
        .where(
          and(
            eq(signupInvites.tokenHash, input.inviteTokenHash),
            isNull(signupInvites.redeemedAt),
            isNull(signupInvites.revokedAt),
            gt(signupInvites.expiresAt, input.now),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async createPasswordReset(input: CreatePasswordResetInput): Promise<void> {
      await db.transaction(async (tx) => {
        // ONE REQUEST AT A TIME PER ACCOUNT. Two of these transactions running
        // side by side each insert a row the other cannot see yet, so each
        // supersedes nothing and both letters stay live. The account row lock
        // queues the second behind the first, whose row it then supersedes.
        // Since reset/request answers before this runs, two requests in quick
        // succession are exactly the case that would otherwise overlap.
        await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, input.accountId)).for('update');
        const [row] = await tx
          .insert(passwordResets)
          .values({
            accountId: input.accountId,
            tokenHash: input.tokenHash,
            expiresAt: input.expiresAt,
          })
          .returning({ id: passwordResets.id });
        if (!row) throw new Error('Failed to insert password reset');

        // SUPERSEDE EVERY OLDER LIVE TOKEN, in the same transaction and after
        // the insert so the new row's own id can be excluded by `ne`. Two live
        // letters in one mailbox is a second copy of a credential that hands
        // over a recovery code.
        await tx
          .update(passwordResets)
          .set({ consumedAt: input.now })
          .where(
            and(
              eq(passwordResets.accountId, input.accountId),
              ne(passwordResets.id, row.id),
              isNull(passwordResets.consumedAt),
            ),
          );
      });
    },

    async consumePasswordReset(input: { tokenHash: string; now: Date }): Promise<ConsumedPasswordReset | null> {
      // ONE statement for the spend, so two requests carrying one token cannot
      // both pass a read. The account is read afterwards, by the id the UPDATE
      // returned: a join would need the same row lock and would not make the
      // spend any more atomic than it already is.
      const [claimed] = await db
        .update(passwordResets)
        .set({ consumedAt: input.now })
        .where(
          and(
            eq(passwordResets.tokenHash, input.tokenHash),
            isNull(passwordResets.consumedAt),
            gt(passwordResets.expiresAt, input.now),
          ),
        )
        .returning({ accountId: passwordResets.accountId });

      // Unknown, spent and expired all land here, indistinguishably.
      if (!claimed) return null;

      const [account] = await db
        .select({ email: accounts.email, recoveryCodeEscrow: accounts.recoveryCodeEscrow })
        .from(accounts)
        .where(eq(accounts.id, claimed.accountId))
        .limit(1);
      // The cascade means a deleted account takes its reset rows with it, so
      // this is unreachable in practice; `null` rather than a throw keeps the
      // handler's one answer for every miss.
      if (!account || account.recoveryCodeEscrow === null) return null;

      return { email: account.email, recoveryCodeEscrow: account.recoveryCodeEscrow };
    },

    async deleteAccount(accountId: number): Promise<void> {
      // ONE STATEMENT, WHICH IS ALSO ONE TRANSACTION. Everything attached goes
      // with it through `ON DELETE CASCADE`: tokens, blobs, key records,
      // invites, feedback rows, and the AI usage counters. There is no window
      // in which the row is gone and its dependents are not, and no cleanup job
      // to forget to run.
      //
      // THE ACTIVITY METADATA IS COVERED BY THAT AND CHECKED IN A TEST (M201).
      // `last_seen_at` is a column ON this row, so it cannot outlive it, and
      // `ai_usage_days.account_id` cascades. Both are properties of the schema
      // rather than of this line, which is exactly why
      // `tests/integration/ai-usage-retention.test.ts` COUNTS the usage rows
      // for the id afterwards instead of trusting a 204.
      //
      // THE INVITATIONS THIS ACCOUNT SENT AND NOBODY HAS REDEEMED go in the
      // same transaction, withdrawn rather than deleted, and BEFORE the row:
      // `invited_by_account_id` is `ON DELETE SET NULL`, and afterwards a
      // member's pending letter would look like the operator's. Left pending,
      // a letter could still be redeemed after its sender left, and a day-trial
      // letter's allowance only starts at redemption.
      //
      // WITHOUT A PEPPER THE ADDRESS IS STILL SCRUBBED (2026-10-05). Only the
      // keyed hash needs the pepper, and with no pepper nothing is kept in its
      // place: the redeemed invite row for this mailbox loses its address, its
      // name and its key like every other, and the row stays for the lifetime
      // cap. The price, stated: the re-invite rule (`hasRedeemedMemberInvite`)
      // answers from that row's address on such an instance, so it no longer
      // recognises a deleted member-invited address.
      if (hashAddress === null) {
        await db.transaction(async (tx): Promise<void> => {
          const [account] = await tx
            .select({ email: accounts.email })
            .from(accounts)
            .where(eq(accounts.id, accountId))
            .limit(1);
          if (!account) return;
          await withdrawPendingInvitesSentBy(tx, { accountId, revokedAt: new Date() });
          await tx
            .update(signupInvites)
            .set({ email: '', displayName: null, trialKey: null })
            .where(or(eq(signupInvites.email, account.email), eq(signupInvites.redeemedAccountId, accountId)));
          await tx.delete(accounts).where(eq(accounts.id, accountId));
        });
        return;
      }
      await deleteKeepingOnlyTheHash(accountId, hashAddress);
    },

    async findLapsedDayTrials(input: LapsedDayTrialQuery): Promise<number[]> {
      const rows = await db
        .select({ id: accounts.id, email: accounts.email })
        .from(accounts)
        .innerJoin(signupInvites, eq(signupInvites.redeemedAccountId, accounts.id))
        .where(lapsedDayTrialPredicate(input))
        .orderBy(accounts.id);
      const found: number[] = [];
      for (const row of rows) {
        // THE MAILBOX RULE, per account: a lapsed day trial whose mailbox
        // already had a scan trial through another spelling gets no second.
        if (hashAddress !== null && (await mailboxHadTrial(db, { hash: hashAddress(row.email) }))) continue;
        // AND AN ALIAS ADDRESS GETS NO MAKE-GOOD TRIAL EITHER (M270, spec 04).
        if (isAliasAddress(row.email)) continue;
        found.push(row.id);
      }
      return found;
    },

    async grantScanTrialToLapsedDayTrial(input: GrantLapsedTrialInput): Promise<boolean> {
      return await db.transaction(async (tx): Promise<boolean> => {
        const [match] = await tx
          .select({ id: accounts.id, email: accounts.email, inviteId: signupInvites.id })
          .from(accounts)
          .innerJoin(signupInvites, eq(signupInvites.redeemedAccountId, accounts.id))
          .where(and(eq(accounts.id, input.accountId), lapsedDayTrialPredicate(input)))
          .limit(1);
        if (!match) return false;
        // The same refusal as `findLapsedDayTrials`, for a caller that names the id (M270, spec 04).
        if (isAliasAddress(match.email)) return false;
        const trialKey = hashAddress === null ? null : hashAddress(match.email);
        // Under the mailbox lock, for the reason the redemption takes it
        // (M256/02): a redemption of another spelling must not grant a second
        // trial between this read and this commit.
        if (trialKey !== null) await lockTrialMailbox(tx, { hash: trialKey });
        if (trialKey !== null && (await mailboxHadTrial(tx, { hash: trialKey }))) return false;

        // THE COUNT ALONE, NO END DATE, EVEN WITH `TRIAL_DAYS` SET (M267).
        // This grant is the owner's M253 make-good for day trials that never
        // bought, and it was promised as scans with no time limit; the day
        // limit belongs to trials that start at a redemption.
        await tx
          .update(accounts)
          .set({
            trialScans: input.trial.scans,
            trialScansUsed: 0,
            trialEndsAt: null,
            allowanceExpiresAt: null,
            dailyAiLimit: input.trial.dailyAiLimit,
          })
          .where(eq(accounts.id, input.accountId));
        // The invite row records the trial, exactly as a redemption would.
        await tx
          .update(signupInvites)
          .set({ trialScans: input.trial.scans, trialKey })
          .where(eq(signupInvites.id, match.inviteId));
        return true;
      });
    },

    async insertTokens(tokens: NewTokenInput[]): Promise<void> {
      if (tokens.length === 0) return;
      await db.insert(accountTokens).values(tokenValues(tokens));
    },

    async findToken(input: { kind: AccountTokenKind; tokenHash: string }): Promise<StoredToken | null> {
      const [row] = await db
        .select()
        .from(accountTokens)
        .where(and(eq(accountTokens.tokenHash, input.tokenHash), eq(accountTokens.kind, input.kind)))
        .limit(1);
      return row ? mapTokenRow(row) : null;
    },

    async revokeToken(input: { tokenId: number; revokedAt: Date }): Promise<RevokeTokenResult> {
      // `isNull` guard: revocation is stamped once, so a re-revoked token keeps
      // the instant it was actually invalidated. The guard is also the race
      // arbiter for a refresh: of two concurrent statements on one row, the
      // second re-evaluates the predicate after the first commits, matches
      // nothing, and returns no row.
      const changed = await db
        .update(accountTokens)
        .set({ revokedAt: input.revokedAt })
        .where(and(eq(accountTokens.id, input.tokenId), isNull(accountTokens.revokedAt)))
        .returning({ id: accountTokens.id });
      return changed.length === 0 ? 'already-revoked' : 'revoked';
    },

    async spendRefreshToken(input: {
      tokenId: number;
      revokedAt: Date;
      issue: NewTokenInput[];
    }): Promise<RevokeTokenResult> {
      return await db.transaction(async (tx): Promise<RevokeTokenResult> => {
        // The same guarded UPDATE `revokeToken` runs. Its row lock is held to
        // commit, so a concurrent spend of this token waits here and then
        // matches nothing, after the pair below is already visible.
        const spent = await tx
          .update(accountTokens)
          .set({ revokedAt: input.revokedAt })
          .where(and(eq(accountTokens.id, input.tokenId), isNull(accountTokens.revokedAt)))
          .returning({ id: accountTokens.id });
        if (spent.length === 0) return 'already-revoked';
        if (input.issue.length > 0) await tx.insert(accountTokens).values(tokenValues(input.issue));
        return 'revoked';
      });
    },

    async revokeFamily(input: { accountId: number; familyId: string; revokedAt: Date }): Promise<void> {
      await db
        .update(accountTokens)
        .set({ revokedAt: input.revokedAt })
        .where(
          and(
            eq(accountTokens.accountId, input.accountId),
            eq(accountTokens.familyId, input.familyId),
            isNull(accountTokens.revokedAt),
          ),
        );
    },

    async revokeSessions(input: { accountId: number; revokedAt: Date }): Promise<void> {
      await db
        .update(accountTokens)
        .set({ revokedAt: input.revokedAt })
        .where(
          and(
            eq(accountTokens.accountId, input.accountId),
            inArray(accountTokens.kind, [...SESSION_TOKEN_KINDS]),
            isNull(accountTokens.revokedAt),
          ),
        );
    },

    async rotateCredential(input: RotateCredentialInput): Promise<void> {
      await db.transaction(async (tx) => {
        await tx
          .update(accounts)
          .set({ verifier: input.verifier, kdfDescriptor: input.kdfDescriptor })
          .where(eq(accounts.id, input.accountId));

        await upsertKeyRecords(tx, {
          accountId: input.accountId,
          keyRecords: input.keyRecords,
          updatedAt: input.revokedAt,
        });

        // Every other device is logged out. A user changing their passphrase
        // under suspicion expects exactly this.
        await revokeSessionsIn(tx, { accountId: input.accountId, revokedAt: input.revokedAt });

        if (input.issue.length > 0) {
          await tx.insert(accountTokens).values(tokenValues(input.issue));
        }
      });
    },

    async recoverAndRotatePassphrase(
      input: RecoverAndRotatePassphraseInput,
    ): Promise<RecoverAndRotatePassphraseResult> {
      // ONE transaction, and the writes below are the whole reason this
      // method exists rather than a handler calling the store four times. See
      // `AccountStore.recoverAndRotatePassphrase` for what each half-state
      // costs the user; none of them is recoverable and none is visible until
      // they try to read their own diary.
      try {
        return await db.transaction(async (tx): Promise<RecoverAndRotatePassphraseResult> => {
          // (1) to (3): the passphrase verifier and, when the user is also
          // replacing their code, the recovery verifier AND the re-sealed
          // escrow — in one UPDATE, guarded by the recovery verifier the
          // handler matched. Zero rows means another rotation committed in
          // between, so this one is operating on a credential that no longer
          // exists and must not proceed.
          const [updated] = await tx
            .update(accounts)
            .set({
              verifier: input.verifier,
              kdfDescriptor: input.kdfDescriptor,
              // `undefined` omits the column from the SET list, which is how a
              // rotation that keeps the existing code leaves it alone. `null`
              // would CLEAR it and silently destroy the second authenticator.
              recoveryVerifier: input.newRecoveryVerifier ?? undefined,
              // Same rule, same reason: an escrow cleared here is a mailed
              // reset that can never be answered again.
              recoveryCodeEscrow: input.newRecoveryCodeEscrow ?? undefined,
            })
            .where(and(eq(accounts.id, input.accountId), eq(accounts.recoveryVerifier, input.expectedRecoveryVerifier)))
            .returning({ id: accounts.id });

          if (!updated) throw new RecoveryRotationRefused({ ok: false, reason: 'recovery-superseded' });

          // (4) and (5): the re-wrapped `passphrase` record, and the `recovery`
          // record when the code itself moved. Same statement as an ordinary
          // change-passphrase, inside this transaction.
          await upsertKeyRecords(tx, {
            accountId: input.accountId,
            keyRecords: input.keyRecords,
            updatedAt: input.revokedAt,
          });

          // A recovery is a stronger event than a passphrase change: whoever
          // held the old passphrase is, by construction, not the person doing
          // this. Every outstanding session goes.
          await revokeSessionsIn(tx, { accountId: input.accountId, revokedAt: input.revokedAt });

          if (input.issue.length > 0) {
            await tx.insert(accountTokens).values(tokenValues(input.issue));
          }

          return { ok: true };
        });
      } catch (error) {
        if (error instanceof RecoveryRotationRefused) return error.result;
        throw error;
      }
    },

    async purgeExpiredTokens(input: { before: Date }): Promise<number> {
      const rows = await db
        .delete(accountTokens)
        .where(lt(accountTokens.expiresAt, input.before))
        .returning({ id: accountTokens.id });
      return rows.length;
    },
  };
}
