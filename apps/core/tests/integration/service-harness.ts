/**
 * Boots the REAL Express app (`createApp`) against a real Postgres on an
 * ephemeral loopback port, and hands back a small typed HTTP client.
 *
 * TWO dependencies are substituted, for reasons that are about determinism
 * rather than avoidance: the clock, so token expiry is assertable without
 * sleeping, and the mailer, so a suite can assert that a letter was ASKED for
 * without a relay. The store, the storage adapter, the router, the bearer
 * middleware, the CORS layer and the error handler are all production code,
 * and the schema is the committed migrations.
 *
 * `signupThroughInvite` is the only way to create an account here, and that is
 * the point rather than a convenience: since M192 there is no other door on
 * the service either, so a helper that reached around the invite would be
 * testing a path that does not exist.
 */
import { createFreeNetworkHasher } from '../../src/ai/free-bound.js';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/server/create-app.js';
import { createDrizzleAccountStore } from '../../src/db/account-store.js';
import { createDrizzleInviteStore as createInviteStore } from '../../src/db/invite-store.js';
import { createDrizzleStorageAdapter } from '../../src/db/storage-adapter.js';
import { createDrizzleAdminStore } from '../../src/db/admin-store.js';

import { createDrizzleShareStore } from '../../src/db/share-store.js';
import { createDrizzleHouseholdStore } from '../../src/households/store.js';
import { createDrizzleMcpStore } from '../../src/mcp/store.js';
import { createDrizzleRotationStore } from '../../src/db/rotation-store.js';
import { createDrizzlePulseStore } from '../../src/pulse/pulse-store.js';
import { createDrizzlePushStore } from '../../src/push/push-store.js';
import { createPushEndpointPolicy } from '../../src/push/endpoint-policy.js';
import { createDrizzleResearchStore } from '../../src/db/research-store.js';
import {
  createDrizzleAiCapacityReader,
  createDrizzleAiQuotaStore,
  type AiQuotaStore,
} from '../../src/ai/quota-store.js';
import { legacyModelTiers, type ModelTiers } from '../../src/ai/model-tiers.js';
import type { UpstreamBudgetSource } from '../../src/ai/upstream-budget.js';
import { createTrialNetworkHasher, type TrialNetworkShare } from '../../src/ai/trial-network.js';
import { createDrizzleFeedbackStore } from '../../src/feedback/feedback-store.js';
import { createDrizzleFeedbackAdminStore } from '../../src/feedback/feedback-admin-store.js';
import { createDrizzleFeedbackImageStore } from '../../src/feedback/feedback-image-store.js';
import { createSilentLogger, type Logger } from '../../src/logger.js';
import { createThrottleStore, type ThrottleConfig } from '../../src/lib/throttle.js';
import { generateFamilyId, generatePasswordResetToken, generateToken } from '../../src/lib/tokens.js';
import { deriveServerSecrets } from '../../src/lib/server-secrets.js';
import type { AuthContext, SessionResponse } from '../../src/accounts/auth-handlers.js';
import { DEFAULT_MEMBER_INVITE_LIFETIME_CAP, type MemberInvitePolicy } from '../../src/accounts/member-invites.js';
import { createTrialAddressHasher } from '../../src/accounts/trial-address.js';
import { instanceTrialOf, type TrialPolicy } from '../../src/accounts/scan-trial.js';
import { SIGNUP_LETTER_THROTTLE, type OpenSignupSurface } from '../../src/accounts/open-signup.js';
import type { CaptchaVerifier } from '../../src/accounts/captcha.js';
import type {
  Mailer,
  SendAccountNoticeInput,
  SendAiBudgetAlertInput,
  SendDeclarationOperatorAlertInput,
  SendDeclarationReceiptInput,
  SendInviteInput,
  SendResetInput,
  SendSignupAccountNoticeInput,
  SendSignupRequestInput,
  SendActivityReminderInput,
} from '../../src/mail/mailer.js';
import { isActivityMailOffered } from '../../src/activity-mail/settings.js';
import { createDrizzleActivityMailStore } from '../../src/db/activity-mail-store.js';
import { createDrizzleLegalDeclarationsStore } from '../../src/legal/legal-declarations-store.js';
import type { MailRecipientEraser } from '../../src/mail/recipient-eraser.js';
import { createPlansEraseNotifier } from '../../src/accounts/erase-notifier.js';
import type { SyncKeyRecordKind } from '../../src/protocol.js';
import type { Database } from '../../src/db/client.js';
import { SHARE_WRAPPED_DEK_BYTES } from '../../src/server/share-routes.js';
import { RESEARCH_BODY_MIN_BYTES } from '../../src/server/research-routes.js';
import { createDrizzleBlobRollbackStore } from '../../src/db/blob-rollback-store.js';
import { createDrizzleInstanceSettingsStore } from '../../src/db/settings-store.js';
import { startInstanceSettings, type InstanceSettings } from '../../src/instance/instance-settings.js';
import type { InstanceBootInfo, InstanceHealthConsent, NutrientReferenceBasis } from '../../src/protocol.js';
import { DEFAULT_AI_MAX_OUTPUT_TOKENS } from '../../src/ai/chat-body-policy.js';
import { parseRecoveryCode } from '../../src/accounts/auth-input.js';
import { deriveRecoveryAuthHash } from '../../src/lib/recovery-auth.js';
import { DEFAULT_CHAT_INPUT_POLICY, type ChatInputPolicy } from '../../src/ai/chat-input-bounds.js';
import type { InstanceStanding } from '../../src/accounts/instance-standing.js';

export interface HttpResponse<T> {
  status: number;
  body: T;
  headers: Headers;
}

export interface HttpRequestInput {
  method: string;
  path: string;
  body?: unknown;
  accessToken?: string;
  /** An admin bearer credential, for the `/v1/admin` routes. Mutually exclusive with `accessToken` in practice. */
  adminToken?: string;
  /**
   * Extra request headers, for a route whose contract is partly in one. The
   * pulse writes carry an `Idempotency-Key`, and a harness that could not send
   * it would force every pulse test to build its own `fetch` and lose the
   * typed body this returns.
   */
  headers?: Record<string, string>;
}

/** Every letter the service asked for, in order. Substituted so a suite can assert a send without a relay. */
export interface RecordingMailer extends Mailer {
  invites: SendInviteInput[];
  resets: SendResetInput[];
  /** The M212 notes, so a suite can assert that an invited address which already has an account got one INSTEAD. */
  accountNotices: SendAccountNoticeInput[];
  /** M253: the open sign-up door's own letter and its note to an existing account. */
  signupRequests: SendSignupRequestInput[];
  signupAccountNotices: SendSignupAccountNoticeInput[];
  /** M214/09. One entry per address a receipt went to — up to two per declaration, see `mail/mailer.ts`. */
  declarationReceipts: SendDeclarationReceiptInput[];
  /** M214/09. One entry per declaration, matched or not. */
  declarationOperatorAlerts: SendDeclarationOperatorAlertInput[];
  /** The operator's low-budget letters (2026-09-30). */
  aiBudgetAlerts: SendAiBudgetAlertInput[];
  /** Every activity reminder ASKED for, failed ones included, in order. */
  activityReminders: SendActivityReminderInput[];
  /** Set to make every reminder send throw after it was recorded, the way a refusing mail API does. */
  activityRemindersFail: boolean;
}

function createRecordingMailer(): RecordingMailer {
  const invites: SendInviteInput[] = [];
  const resets: SendResetInput[] = [];
  const accountNotices: SendAccountNoticeInput[] = [];
  const signupRequests: SendSignupRequestInput[] = [];
  const signupAccountNotices: SendSignupAccountNoticeInput[] = [];
  const declarationReceipts: SendDeclarationReceiptInput[] = [];
  const declarationOperatorAlerts: SendDeclarationOperatorAlertInput[] = [];
  const aiBudgetAlerts: SendAiBudgetAlertInput[] = [];
  const activityReminders: SendActivityReminderInput[] = [];
  const mailer: RecordingMailer = {
    invites,
    resets,
    accountNotices,
    signupRequests,
    signupAccountNotices,
    declarationReceipts,
    declarationOperatorAlerts,
    aiBudgetAlerts,
    async sendInvite(input: SendInviteInput): Promise<void> {
      invites.push(input);
    },
    async sendReset(input: SendResetInput): Promise<void> {
      resets.push(input);
    },
    async sendAccountNotice(input: SendAccountNoticeInput): Promise<void> {
      accountNotices.push(input);
    },
    async sendSignupRequest(input: SendSignupRequestInput): Promise<void> {
      signupRequests.push(input);
    },
    async sendSignupAccountNotice(input: SendSignupAccountNoticeInput): Promise<void> {
      signupAccountNotices.push(input);
    },
    async sendDeclarationReceipt(input: SendDeclarationReceiptInput): Promise<void> {
      declarationReceipts.push(input);
    },
    async sendDeclarationOperatorAlert(input: SendDeclarationOperatorAlertInput): Promise<void> {
      declarationOperatorAlerts.push(input);
    },
    async sendAiBudgetAlert(input: SendAiBudgetAlertInput): Promise<void> {
      aiBudgetAlerts.push(input);
    },
    activityReminders,
    activityRemindersFail: false,
    async sendActivityReminder(input: SendActivityReminderInput): Promise<void> {
      activityReminders.push(input);
      if (mailer.activityRemindersFail) throw new Error('mail API responded 503');
    },
  };
  return mailer;
}

/** What a test asks for when it needs an account. Everything but the address has a default. */
export interface SignupThroughInviteInput {
  email: string;
  /**
   * The account that CAUSED this invitation, or absent for an operator mint,
   * which is what every fixture that is not about member invites wants (M212):
   * an operator's invite writes no allowance expiry at redemption.
   */
  invitedByAccountId?: number | null;
  displayName?: string | null;
  role?: 'admin' | 'member';
  dailyAiLimit?: number;
  /** The scan trial the invite carries (M253). Absent is none, a standing grant. */
  trialScans?: number | null;
  /**
   * The trial's day limit on the invite row (M267). Absent is none, which is
   * what every row minted before the column carries: a trial with no end date.
   */
  trialDays?: number | null;
  authHash?: string;
  recoveryAuthHash?: string;
  recoveryCode?: string;
}

/** What a test names when it needs an invite and nothing else. Everything but the address has a default. */
export type MintInviteInput = Pick<
  SignupThroughInviteInput,
  'email' | 'invitedByAccountId' | 'displayName' | 'role' | 'dailyAiLimit' | 'trialScans' | 'trialDays'
>;

export interface ServiceHarness {
  baseUrl: string;
  /** The process-local settings surface the app publishes from, so a test can read what `/health` will say. */
  settings: InstanceSettings;
  /** The key behind the unsubscribe token, derived from the suite's `SERVER_SECRET` as `main.ts` does. */
  unsubscribeKey: string;
  authContext: AuthContext;
  mailer: RecordingMailer;
  advance(ms: number): void;
  /** The fixture clock, in epoch milliseconds. What the app reads, so a test can name the UTC day it is asserting. */
  now(): number;
  request<T>(input: HttpRequestInput): Promise<HttpResponse<T>>;
  /**
   * Mints an invite through the REAL invite store and redeems it through the
   * REAL `POST /v1/auth/signup`.
   *
   * It goes through the store rather than through `POST /v1/admin/invites` so
   * a suite that is not about the admin API does not have to configure one;
   * everything after the mint is production code on the production path.
   */
  signupThroughInvite(input: SignupThroughInviteInput): Promise<SessionResponse>;
  /**
   * Mints an invite through the REAL invite store and returns the raw token,
   * for a suite that posts `POST /v1/auth/signup` itself: one invite, several
   * bodies, which is how "a refused signup leaves the invite redeemable" is
   * shown.
   */
  mintInvite(input: MintInviteInput): Promise<string>;
  /**
   * The CAS token a key record currently carries, read the way a real client
   * reads it: out of the LIST response, over the wire.
   *
   * EVERY KEY-RECORD PUT IS A ROTATION NOW. Since M192 signup writes both
   * records itself, so `expectedUpdatedAt: null`, the first-time assertion ,
   * is a genuine `409` on any account this harness created. A fixture that
   * wants to replace a wrap with a named one has to present the current token,
   * exactly as the client does.
   */
  currentKeyRecordToken(input: { accessToken: string; kind: SyncKeyRecordKind }): Promise<string | null>;
  close(): Promise<void>;
}

/**
 * Every request in a test file arrives from 127.0.0.1, so the production
 * throttle would lock the suite out of `/v1/auth/signup` after five accounts.
 * Suites that are not ABOUT abuse control therefore run with a permissive
 * config; `abuse-controls.test.ts` opts back in to the real defaults and
 * asserts the lockout deliberately.
 */
/** The production default (`AI_MAX_REQUEST_BYTES`), so a fixture exercises the real bound. */
export const DEFAULT_AI_MAX_REQUEST_BYTES = 8_000_000;

/** The production default (`FEEDBACK_MAX_REQUEST_BYTES`), so a fixture exercises the real bound. */
export const DEFAULT_FEEDBACK_MAX_REQUEST_BYTES = 8_000_000;

export const PERMISSIVE_THROTTLE: ThrottleConfig = {
  freeAttempts: 10_000,
  baseLockoutMs: 1,
  maxLockoutMs: 1,
  attemptResetMs: 1,
};

export interface StartServiceOptions {
  db: Database;
  throttleConfig?: ThrottleConfig;
  /**
   * The login bucket per account. Absent is permissive, like
   * {@link StartServiceOptions.throttleConfig}; `abuse-controls.test.ts`
   * passes `LOGIN_ACCOUNT_THROTTLE` to assert the real ceiling.
   */
  loginAccountThrottleConfig?: ThrottleConfig;
  /**
   * Absent (the default) boots the service the way every deployment boots
   * today: no static break-glass credential, and `/v1/admin/*` answering the
   * ordinary unknown-path 404 to everybody who is not an admin account.
   * `admin-api.test.ts` opts in.
   */
  adminToken?: string | null;
  /** Where a join link points. Absent means this instance builds none. */
  links?: { clientBaseUrl: string; serverPublicUrl: string } | null;
  /**
   * Absent (the default) boots the service the way every deployment boots
   * today: `SYNC_SHARING` unset, and both share subtrees answering the
   * ordinary unknown-path 404. `sharing.test.ts` opts in.
   */
  sharing?: boolean;
  /**
   * Absent (the default) boots the service the way every deployment boots
   * today: `SYNC_RESEARCH` unset, and both contribution subtrees answering
   * the ordinary unknown-path 404. `research.test.ts` opts in. Independent of
   * `sharing`, neither implies the other.
   */
  research?: boolean;
  /**
   * Absent (the default) leaves `SYNC_HOUSEHOLDS` off so `/v1/households/*`
   * answers 404. Suites covering shared household vaults opt in.
   */
  households?: boolean;
  /**
   * Absent (the default) leaves `MCP_ENABLED` off so `/v1/mcp/*` and `POST /mcp`
   * answer 404. Suites covering hosted MCP opt in.
   */
  mcp?: boolean;
  /**
   * Absent (the default) boots the service with NO provider key configured,
   * which is every deployment that has not bought one: `POST
   * /v1/chat/completions` answers the ordinary unknown-path 404 to everybody,
   * signed in or not. `ai-proxy.test.ts` opts in and points it at a fake
   * upstream on an ephemeral port.
   */
  ai?: {
    baseUrl: string;
    apiKey: string;
    timeoutMs?: number;
    perMinute?: number;
    /**
     * `AI_ADVERTISED_MODEL`. Absent publishes no model and lets the caller's
     * model through, exactly as `main.ts` wires the same binding (M256).
     */
    advertisedModel?: string;
    /**
     * The model tiers, for a suite about tiers. Absent builds the one legacy
     * tier from `advertisedModel`, as `main.ts` does with no `AI_TIERS_FILE`.
     */
    tiers?: ModelTiers;
    maxRequestBytes?: number;
    /** `AI_MAX_OUTPUT_TOKENS`. Absent is the production default. */
    maxOutputTokens?: number;
    /**
     * The whole instance's ceiling in requests per UTC day
     * (`AI_INSTANCE_DAILY_LIMIT`). Absent means NO ceiling, which is what
     * every deployment that has not opted in runs on, and what makes the
     * unconfigured path testable: no row is written in `ai_instance_days` at
     * all. `ai-proxy.test.ts` opts in with a small number deliberately.
     */
    instanceDailyLimit?: number | null;
    /** `AI_TRIAL_INSTANCE_DAILY_LIMIT` (M253). Absent is no sub-ceiling. */
    trialInstanceDailyLimit?: number | null;
    /**
     * `AI_TRIAL_NETWORK_DAILY_LIMIT` (M270 spec 12), keyed under the suite's
     * `trialAddressPepper`, as `main.ts` keys it under `TRIAL_ADDRESS_PEPPER`.
     * Absent is no per-network share, NOT the production default of a tenth
     * of the trial ceiling: a suite that is not about the share must not trip
     * it, and every request here arrives from one loopback address.
     */
    trialNetworkDailyLimit?: number | null;
    /** `AI_FREE_INSTANCE_DAILY_LIMIT` (2026-10-07). Absent is no free ceiling, the production default. */
    freeInstanceDailyLimit?: number | null;
    /**
     * `AI_FREE_NETWORK_DAILY_LIMIT` (2026-10-07), keyed under the suite's
     * server secret, as `main.ts` keys it. Absent is no free network bound.
     */
    freeNetworkDailyLimit?: number | null;
    /** The input bounds and the unit size (2026-09-30), over the production defaults. */
    inputPolicy?: Partial<ChatInputPolicy>;
    /**
     * Wraps the real quota store, so a suite can make one statement fail
     * where only a broken database would. Absent is the real store alone.
     */
    wrapQuota?: (quota: AiQuotaStore) => AiQuotaStore;
    /** The provider key read behind `GET /v1/admin/ai/budget`. Absent is `null`, a non-OpenRouter upstream. */
    budgetUpstream?: UpstreamBudgetSource | null;
  } | null;
  /**
   * Absent (the default) boots the service the way every deployment boots
   * today: `SYNC_FEEDBACK` unset, and the whole `/v1/feedback` subtree
   * answering the ordinary unknown-path 404. `feedback.test.ts` opts in.
   *
   * The two bounds default HIGH and PRODUCTION-SIZED respectively, for the
   * reason `PERMISSIVE_THROTTLE` exists: a suite that is not ABOUT the limits
   * must not trip them, and `feedback-limits.test.ts` opts back in to small
   * ones deliberately.
   */
  feedback?: { dailyLimit?: number; maxRequestBytes?: number } | null;
  /**
   * Absent means the silent logger, which is what every suite that is not
   * ABOUT a log line wants. `admin-feedback.test.ts` passes a recording one:
   * the audit line for a read of somebody's photograph is a REQUIREMENT, and a
   * requirement that is only ever asserted by reading stdout by hand is not
   * tested. It is the real `Logger` interface, so what the test sees is what
   * production writes.
   */
  logger?: Logger;
  /**
   * Absent (the default) boots the service the way every deployment boots
   * today: neither `MEMBER_INVITE_DAILY_AI_LIMIT` nor
   * `MEMBER_INVITE_ALLOWANCE_DAYS` set, and `POST /v1/auth/invites` answering
   * the ordinary unknown-path 404 to every signed-in caller.
   * `signup-invites.test.ts` opts in.
   *
   * Both numbers are small on purpose: the cap is what the suite is about, and
   * an allowance window a test can assert as a DATE has to be a number the
   * test names.
   */
  memberInvites?: { dailyAiLimit?: number; allowanceDays?: number; lifetimeCap?: number; trial?: boolean } | null;
  /**
   * `TRIAL_SCANS` and `TRIAL_DAILY_AI_LIMIT` (M253), `TRIAL_DAYS` as
   * `days` (M267, absent or `null` for no end date), and `TRIAL_TIME_ZONE` as
   * `timeZone` (absent for UTC, the config's default). Absent is every instance
   * that runs no scan trial: no `instance.trial` on `/health`, and `"trial":
   * true` on an admin mint is a 400.
   */
  trial?: { scans: number; dailyAiLimit: number; days?: number | null; timeZone?: string } | null;
  /**
   * The fixture clock's first instant, in epoch milliseconds, or absent for
   * the real time at boot. A suite that asserts a calendar instant, such as a
   * trial's last midnight, pins it here so the expected value is a literal.
   */
  clockStartsAt?: number;
  /** `TRIAL_ADDRESS_PEPPER` (M253). Absent is no keyed mailbox hash, which `main.ts` refuses beside a trial. */
  trialAddressPepper?: string | null;
  /**
   * Whether the instance still grants a scan trial, as `main.ts` reads it from
   * `config.trial !== null` (ADR-0010). Absent is `true`, which keeps the hash
   * a deletion writes for an account that held a trial.
   */
  grantsScanTrial?: boolean;
  /**
   * Absent (the default) boots the service the way every deployment boots
   * today: no `VAPID_*` variables, and the whole `/v1/push` subtree answering
   * the ordinary unknown-path 404. `push-routes.test.ts` opts in.
   *
   * A KEY IS ALL IT TAKES, because nothing in this harness sends: the minute
   * tick lives in `main.ts` and is unit tested against a fake sender, and what
   * the routes need is a store and a string to hand a browser.
   */
  push?: { publicKey?: string } | null;
  /**
   * `NUTRIENT_REFERENCE_BASIS`, the boot default the settings surface falls
   * back to (M234). Absent means `dge`, which is what every instance that says
   * nothing runs on.
   *
   * THE REAL DRIZZLE STORE IS ALWAYS WIRED, with no flag beside it, exactly as
   * the pulse is: every instance has a basis, and a harness that could turn the
   * surface off would let a `create-app` that forgot to publish it pass a
   * suite.
   */
  nutrientReferenceBasis?: NutrientReferenceBasis;
  /**
   * Injected so `settings.test.ts` does not wait a minute for the replica
   * refresh. Absent is the production interval.
   */
  settingsRefreshIntervalMs?: number;
  /**
   * `PLANS_UPSTREAM_URL`/`PLANS_UPSTREAM_SECRET`. Absent (the default) is
   * what every instance without a biller runs on: the `/v1/plans` proxy is a
   * 404, and `POST /v1/legal/declarations` (M214/09) still answers `202` and
   * persists, with every row stamped `forward_error: 'plans-not-configured'`.
   * Set it to point BOTH at a real listening upstream — `legal-declarations.test.ts`
   * opts in; `plans-harness.ts` remains the harness for the authenticated
   * proxy itself, which this file does not mount a fake account session for.
   */
  plans?: { baseUrl: string; secret: string; timeoutMs?: number } | null;
  /**
   * What asks the mail service to erase a deleted account's address
   * (`mail/recipient-eraser.ts`), as `main.ts` binds it. Absent (the default) is
   * an instance whose mail API is not Pigeon: a delete calls nobody. A suite
   * about the erasure builds the real eraser with
   * `createPigeonRecipientEraser` against its own fake Pigeon.
   */
  mailRecipientEraser?: MailRecipientEraser | null;
  /**
   * M214/09's rate limit. Absent means a HIGH ceiling (10,000/minute), so a
   * suite that is not ABOUT the limiter never trips it — exactly the
   * `PERMISSIVE_THROTTLE` argument, applied to this route's own limiter.
   * `legal-declarations.test.ts` opts in to a small number deliberately.
   *
   * The two receipt ceilings (M270/11) are absent by default, which is the
   * production defaults: no other suite files declarations, and the ones here
   * that are not about a ceiling stay well under it.
   */
  legal?: { rateLimitPerMinute?: number; receiptsPerNetworkPerDay?: number; receiptsPerDay?: number };
  /**
   * `OPEN_SIGNUP=true` (M253). Absent (the default) is every invite-only
   * instance: `POST /v1/auth/signup-request` answers the ordinary
   * unknown-path 404 and `/health` says `openSignup: false`.
   *
   * THE PER-SOURCE BOUND DEFAULTS PERMISSIVE, for the reason
   * `PERMISSIVE_THROTTLE` exists; the suite about it passes the production
   * config. The one-letter-per-mailbox bound runs on its production config,
   * because it is part of what every accepting branch does.
   */
  openSignup?: {
    dailyAiLimit?: number;
    /** Absent is no captcha. A suite passes a stub; nothing here reaches Cloudflare. */
    captcha?: CaptchaVerifier | null;
    /** What `/health` publishes as the site key when `captcha` is set. */
    captchaSiteKey?: string;
    ipThrottleConfig?: ThrottleConfig;
  } | null;
  /**
   * Express `trust proxy`. Absent is `false`, what every suite that is not
   * about client addresses wants. The open sign-up suite sets `1` so a request
   * can name its source in `X-Forwarded-For`, which is the only way two
   * sources exist on one loopback socket.
   */
  trustProxy?: boolean | number;
  /**
   * The logger the AUTH HANDLERS write to. Absent is silent. Separate from
   * {@link StartServiceOptions.logger}, which the routes use, so a suite that
   * reads the admin routes' lines is not handed every sign-in as well; the
   * open sign-up suite passes one to prove no address reaches a log line.
   */
  authLogger?: Logger;
  /**
   * `HEALTH_CONSENT_VERSION`. Absent (the default) is every instance that asks
   * for no consent: `instance.healthConsent: null` on `/health`, signup
   * ignores the field, and `POST /v1/auth/account/health-consent` answers the
   * ordinary unknown-path 404. `health-consent.test.ts` opts in.
   *
   * ONE BINDING FOR THE AUTH CONTEXT AND `/health`, as `main.ts` builds it, so
   * a `create-app` or a handler that forgot either half fails a suite. On an
   * instance that asks, {@link ServiceHarness.signupThroughInvite} sends the
   * matching consent, as the app does from the ticked box.
   */
  healthConsent?: InstanceHealthConsent | null;
  /**
   * `SERVER_SECRET`, the root of the verifier pepper, the dummy-descriptor key
   * and the escrow key. Absent is the one fixed test secret every other suite
   * shares. `move-accounts.test.ts` boots two instances under two secrets, and
   * then the target again under the source's, which is the whole switch.
   */
  serverSecret?: string;
  /**
   * What the instance grants an account with no record of its own
   * (`DEFAULT_FREE_DAILY_AI_LIMIT`), as `main.ts` builds it. Absent is every
   * instance that set none of the variables, which is every instance before
   * 2026-10-05: no default free limit.
   */
  standing?: InstanceStanding | null;
  /**
   * Whether the instance has a REAL mailer, as `main.ts` decides from the mail
   * config. Absent is `false`, every suite before the activity reminders: the
   * handshake then says `activityMail: false` whatever the settings say, and
   * the admin test send answers 409. The letters are recorded either way.
   */
  mailConfigured?: boolean;
}

/** The root secret every suite runs under unless it names another. */
export const DEFAULT_TEST_SERVER_SECRET = 'integration-test-root-secret-long-enough';

/** The application server key the harness advertises when a suite opts in. Public by definition, and not a real one. */
export const TEST_VAPID_PUBLIC_KEY = 'BHarnessPublicKeyForIntegrationTestsOnly';

/**
 * The member-invite policy a suite asked for: the day pair by default, or the
 * scan trial under `trial: true`, which needs `StartServiceOptions.trial`
 * exactly as `MEMBER_INVITE_TRIAL=true` needs the trial pair.
 */
function memberInvitePolicyFor(options: StartServiceOptions): MemberInvitePolicy {
  const member = options.memberInvites;
  // The default `parseMemberInvites` applies when `MEMBER_INVITE_LIFETIME_CAP`
  // is unset, so a suite that names nothing exercises what every instance runs on.
  const lifetimeCap = member?.lifetimeCap ?? DEFAULT_MEMBER_INVITE_LIFETIME_CAP;
  if (member?.trial === true) {
    if (options.trial == null)
      throw new Error('memberInvites.trial needs StartServiceOptions.trial, as the config does');
    return {
      kind: 'trial',
      dailyAiLimit: options.trial.dailyAiLimit,
      trialScans: options.trial.scans,
      trialDays: options.trial.days ?? null,
      lifetimeCap,
    };
  }
  return {
    dailyAiLimit: member?.dailyAiLimit ?? 25,
    allowanceDays: member?.allowanceDays ?? 14,
    lifetimeCap,
  };
}

/** The suite's trial as `config.ts` parses it: `days` is `null`, never absent (M267). */
function trialPolicyOf(options: StartServiceOptions): TrialPolicy | null {
  if (options.trial == null) return null;
  return {
    scans: options.trial.scans,
    dailyAiLimit: options.trial.dailyAiLimit,
    days: options.trial.days ?? null,
    timeZone: options.trial.timeZone ?? 'UTC',
  };
}

/**
 * The per-network trial share (M270 spec 12), or `null`. A share with no
 * pepper is refused here, as `config.ts` refuses a trial without one.
 */
function trialNetworkOf(options: StartServiceOptions): TrialNetworkShare | null {
  const dailyLimit = options.ai?.trialNetworkDailyLimit ?? null;
  if (dailyLimit === null) return null;
  if (options.trialAddressPepper == null) throw new Error('trialNetworkDailyLimit needs trialAddressPepper');
  return { dailyLimit, hashNetwork: createTrialNetworkHasher(options.trialAddressPepper) };
}

export async function startService(options: StartServiceOptions): Promise<ServiceHarness> {
  let clock = options.clockStartsAt ?? Date.now();
  const trial = trialPolicyOf(options);
  const secrets = deriveServerSecrets(options.serverSecret ?? DEFAULT_TEST_SERVER_SECRET);
  const mailer = createRecordingMailer();
  // The keyed mailbox hash (M253), on when a suite names a pepper, as
  // `main.ts` builds it from `TRIAL_ADDRESS_PEPPER`.
  const hashAddress = options.trialAddressPepper == null ? null : createTrialAddressHasher(options.trialAddressPepper);
  const inviteStore = createInviteStore(options.db, { hashAddress });

  const memberInviteSurface =
    options.memberInvites == null
      ? null
      : {
          invites: inviteStore,
          policy: memberInvitePolicyFor(options),
        };

  const openSignupSurface: OpenSignupSurface | null =
    options.openSignup == null
      ? null
      : {
          invites: inviteStore,
          // The instance's trial when the suite sets one, as `main.ts` does.
          grant:
            trial === null
              ? { dailyAiLimit: options.openSignup.dailyAiLimit ?? 0, trialScans: null, trialDays: null }
              : { dailyAiLimit: trial.dailyAiLimit, trialScans: trial.scans, trialDays: trial.days },
          captcha: options.openSignup.captcha ?? null,
          letters: createThrottleStore(SIGNUP_LETTER_THROTTLE),
        };

  // `HEALTH_CONSENT_VERSION`, one binding for the context and `/health`.
  const healthConsent = options.healthConsent ?? null;

  // Work a handler scheduled for after its response (`AuthContext.afterResponse`),
  // remembered so `request` can wait for it once the response has arrived: a
  // suite reads the mailer or the table right after a `202`, and must see the
  // letter the request caused, without the response ever having waited for it.
  const pendingAfterResponse: Array<Promise<void>> = [];
  const settleAfterResponse = async (): Promise<void> => {
    while (pendingAfterResponse.length > 0) {
      await Promise.all(pendingAfterResponse.splice(0));
    }
  };

  // The REAL store against the real table, always: see
  // `StartServiceOptions.nutrientReferenceBasis`.
  const settings = await startInstanceSettings({
    store: createDrizzleInstanceSettingsStore(options.db),
    fallback: options.nutrientReferenceBasis ?? 'dge',
    logger: options.logger ?? createSilentLogger(),
    now: () => new Date(clock),
    refreshIntervalMs: options.settingsRefreshIntervalMs,
  });

  const isMailConfigured = options.mailConfigured ?? false;

  const authContext: AuthContext = {
    // The zone the trial's last midnight falls in, as `main.ts` reads it from
    // `TRIAL_TIME_ZONE`: UTC unless the suite names one.
    store: createDrizzleAccountStore(options.db, {
      hashAddress,
      trialTimeZone: trial?.timeZone ?? 'UTC',
      grantsScanTrial: options.grantsScanTrial,
    }),
    pepper: secrets.verifierPepper,
    enumerationSecret: secrets.enumerationSecret,
    escrowKey: secrets.escrowKey,
    mailer,
    now: () => new Date(clock),
    mintToken: generateToken,
    mintResetToken: generatePasswordResetToken,
    mintFamilyId: generateFamilyId,
    logger: options.authLogger ?? createSilentLogger(),
    // `null` by default, which is what takes the route away, see
    // `StartServiceOptions.memberInvites`.
    memberInvites: memberInviteSurface,
    // `null` by default, which takes the route away, see
    // `StartServiceOptions.openSignup`.
    openSignup: openSignupSurface,
    // `null` by default, see `StartServiceOptions.healthConsent`.
    healthConsent,
    // `null` by default, see `StartServiceOptions.standing`.
    standing: options.standing ?? null,
    afterResponse: (task) => {
      pendingAfterResponse.push(
        new Promise<void>((resolve) => {
          setImmediate(() => {
            void task().then(resolve);
          });
        }),
      );
    },
    // As `main.ts` builds it: both erasure paths tell the biller first when
    // the suite stands one up, and nothing is called otherwise.
    accountEraseNotifier:
      options.plans == null
        ? null
        : createPlansEraseNotifier({
            upstream: options.plans,
            logger: options.authLogger ?? createSilentLogger(),
            timeoutMs: options.plans.timeoutMs,
          }),
    mailRecipientEraser: options.mailRecipientEraser ?? null,
    // As `main.ts` builds it: a real mailer and a kind turned on, from memory.
    activityMail: {
      isOffered: () => isActivityMailOffered({ isMailConfigured, settings: settings.activityMail() }),
      defaultLanguage: 'en',
    },
  };

  const aiSurface =
    options.ai == null
      ? null
      : {
          upstream: {
            baseUrl: options.ai.baseUrl,
            apiKey: options.ai.apiKey,
            timeoutMs: options.ai.timeoutMs ?? 5_000,
          },
          quota: (options.ai.wrapQuota ?? ((quota: AiQuotaStore): AiQuotaStore => quota))(
            createDrizzleAiQuotaStore(options.db),
          ),
          // High by default: a suite that is not ABOUT the minute limiter must
          // not trip it, exactly as `PERMISSIVE_THROTTLE` does for the signup
          // lockout.
          perMinute: options.ai.perMinute ?? 10_000,
          maxRequestBytes: options.ai.maxRequestBytes ?? DEFAULT_AI_MAX_REQUEST_BYTES,
          // `null` by default, NOT a high number: "no ceiling" and "a ceiling
          // nobody reaches" are different states, and only the first one is
          // what an existing deployment upgrades into. A default of, say,
          // 10_000 would write a row on every proxied request and no test
          // could tell the unconfigured path from the configured one.
          instanceDailyLimit: options.ai.instanceDailyLimit ?? null,
          // `null` by default for the reason `instanceDailyLimit` is (M253).
          trialInstanceDailyLimit: options.ai.trialInstanceDailyLimit ?? null,
          trialNetwork: trialNetworkOf(options),
          freeBound: {
            instanceDailyLimit: options.ai.freeInstanceDailyLimit ?? null,
            network:
              options.ai.freeNetworkDailyLimit == null
                ? null
                : {
                    dailyLimit: options.ai.freeNetworkDailyLimit,
                    hashNetwork: createFreeNetworkHasher(options.serverSecret ?? DEFAULT_TEST_SERVER_SECRET),
                  },
          },
          // The budget read (2026-09-30), as `main.ts` builds it: the real
          // counters always, and the key read only for an OpenRouter upstream,
          // which a fake upstream on a loopback port never is.
          budget: {
            capacity: createDrizzleAiCapacityReader(options.db),
            upstream: options.ai.budgetUpstream ?? null,
          },
          // ONE BINDING FOR `/health` AND THE PROXY, as in `main.ts` (M256).
          tiers: options.ai.tiers ?? legacyModelTiers({ AI_ADVERTISED_MODEL: options.ai.advertisedModel }),
          maxOutputTokens: options.ai.maxOutputTokens ?? DEFAULT_AI_MAX_OUTPUT_TOKENS,
          // THE PRODUCTION DEFAULTS, so every suite runs against the real
          // bounds, and a suite about one of them overrides only that one.
          inputPolicy: { ...DEFAULT_CHAT_INPUT_POLICY, ...options.ai.inputPolicy },
        };

  const feedbackSurface =
    options.feedback == null
      ? null
      : {
          reports: createDrizzleFeedbackStore(options.db),
          review: createDrizzleFeedbackAdminStore(options.db),
          images: createDrizzleFeedbackImageStore(options.db),
          dailyLimit: options.feedback.dailyLimit ?? 10_000,
          maxRequestBytes: options.feedback.maxRequestBytes ?? DEFAULT_FEEDBACK_MAX_REQUEST_BYTES,
        };

  const pushSurface =
    options.push == null
      ? null
      : {
          store: createDrizzlePushStore(options.db),
          publicKey: options.push.publicKey ?? TEST_VAPID_PUBLIC_KEY,
          // The browsers' push services, plus the host every fixture
          // endpoint names, added as an operator adds one.
          endpointPolicy: createPushEndpointPolicy({ extraHosts: ['push.example.org'] }),
        };

  const instance: InstanceBootInfo = {
    name: 'integration',
    language: 'en',
    mail: false,
    // Reported from the SAME surface the route is mounted on, as `main.ts`
    // does it, so a `create-app` that forgot to report it fails a suite.
    memberInvites: memberInviteSurface !== null,
    // From the SAME surface the route is mounted on, as `main.ts` does it.
    openSignup: openSignupSurface !== null,
    ai: aiSurface === null ? null : { model: options.ai?.advertisedModel ?? null },
    // Reported from the SAME binding the subtree is mounted on, so a suite
    // that opts in to `StartServiceOptions.plans` sees `true` here too.
    // `tests/unit` owns both halves of the unconfigured case, see
    // `plans-404-when-unset.test.ts`.
    plans: options.plans != null,
    // Reported from the SAME surface the routes are mounted on, as `main.ts`
    // does it, so a `create-app` that forgot to report it fails a suite.
    push: pushSurface !== null,
    // From the SAME standing the proxy checks, as `main.ts` does it.
    defaultCapabilities: options.standing?.defaultCapabilities?.slice() ?? null,
    // The SAME binding the auth context enforces, as `main.ts` does it.
    healthConsent: healthConsent === null ? null : { version: healthConsent.version },
  };
  // THE SCAN TRIAL, A PROMISE AND THEREFORE ABSENT WHEN OFF, as `main.ts` does it.
  if (trial !== null) instance.trial = instanceTrialOf(trial);
  // THE CAPTCHA, ABSENT unless the door is open with one, as `main.ts` does it.
  if (openSignupSurface?.captcha != null) {
    instance.signupCaptcha = { provider: 'turnstile', siteKey: options.openSignup?.captchaSiteKey ?? 'test-site-key' };
  }

  const app = createApp({
    authContext,
    storage: createDrizzleStorageAdapter(options.db),
    rotation: createDrizzleRotationStore(options.db),
    // Required on every app: the pulse has no operator flag, because the opt in
    // is on the device. See ADR-0007.
    pulse: createDrizzlePulseStore(options.db),
    throttle: createThrottleStore(options.throttleConfig ?? PERMISSIVE_THROTTLE),
    signupRequestThrottle: createThrottleStore(options.openSignup?.ipThrottleConfig ?? PERMISSIVE_THROTTLE),
    loginAccountThrottle: createThrottleStore(options.loginAccountThrottleConfig ?? PERMISSIVE_THROTTLE),
    logger: options.logger ?? createSilentLogger(),
    trustProxy: options.trustProxy ?? false,
    mailer,
    mailConfigured: isMailConfigured,
    now: () => new Date(clock),
    admin: {
      // The REAL store, against the real table: the rollback this service
      // offers deletes rows, and a fake here would prove nothing about that.
      blobs: createDrizzleBlobRollbackStore(options.db),
      token: options.adminToken ?? null,
      metadata: createDrizzleAdminStore(options.db),
      invites: inviteStore,
      links: options.links ?? null,
    },
    shares: options.sharing === true ? createDrizzleShareStore(options.db) : null,
    households: options.households === true ? createDrizzleHouseholdStore(options.db) : null,
    mcp: options.mcp === true ? createDrizzleMcpStore(options.db, secrets.mcpTokenPepper) : null,
    research: options.research === true ? createDrizzleResearchStore(options.db) : null,
    feedback: feedbackSurface,
    ai: aiSurface,
    // `null` by default, which takes the whole `/v1/push` subtree away, see
    // `StartServiceOptions.push`.
    push: pushSurface,
    // `null` by default, which is a 404 on `/v1/plans` and `forward_error:
    // 'plans-not-configured'` on every declaration. See `StartServiceOptions.plans`.
    plans: options.plans ?? null,
    // ALWAYS BUILT, no flag beside it, exactly as `pulse` is: the two
    // statutory buttons exist on every instance. See `create-app.ts`.
    trial,
    legal: {
      store: createDrizzleLegalDeclarationsStore(options.db),
      rateLimitPerMinute: options.legal?.rateLimitPerMinute ?? 10_000,
      receiptsPerNetworkPerDay: options.legal?.receiptsPerNetworkPerDay,
      receiptsPerDay: options.legal?.receiptsPerDay,
    },
    // `main.ts` wires this the same way: one surface, read by `/health` and
    // written by `PATCH /v1/admin/settings`.
    settings,
    // ALWAYS BUILT, as in `main.ts`.
    activityMail: {
      store: createDrizzleActivityMailStore(options.db),
      unsubscribeKey: secrets.activityMailUnsubscribeKey,
      defaultLanguage: 'en',
    },
    // `main.ts` builds this the same way, and the harness mirrors it rather
    // than omitting it: `/health` is the ONLY way a client learns whether this
    // instance can scan a plate at all, so a fixture that left it off would
    // let a `create-app` that forgot to report `ai` pass every suite.
    instance,
  });

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (address === null) throw new Error('expected a listening server');
  // SAFETY: `listen(0)` binds a TCP port, and Node only returns the string
  // form of an address for a Unix domain socket, which this never opens.
  const { port } = address as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  const harness: ServiceHarness = {
    baseUrl,
    settings,
    unsubscribeKey: secrets.activityMailUnsubscribeKey,
    authContext,
    mailer,
    advance(ms: number) {
      clock += ms;
    },
    now: () => clock,
    async mintInvite(input: MintInviteInput): Promise<string> {
      const minted = await inviteStore.mint({
        email: input.email,
        displayName: input.displayName ?? null,
        role: input.role ?? 'member',
        dailyAiLimit: input.dailyAiLimit ?? 0,
        expiresAt: new Date(clock + 7 * 24 * 60 * 60 * 1000),
        now: new Date(clock),
        invitedByAccountId: input.invitedByAccountId ?? null,
        source: null,
        trialScans: input.trialScans ?? null,
        trialDays: input.trialDays ?? null,
      });
      if (!minted.ok) throw new Error(`could not mint an invite for ${input.email}: ${minted.reason}`);
      return minted.minted.token;
    },
    async signupThroughInvite(input: SignupThroughInviteInput): Promise<SessionResponse> {
      const inviteToken = await harness.mintInvite(input);

      const response = await harness.request<SessionResponse>({
        method: 'POST',
        path: '/v1/auth/signup',
        body: {
          ...sampleSignupBody({
            inviteToken,
            displayName: input.displayName ?? null,
            authHash: input.authHash,
            recoveryAuthHash: input.recoveryAuthHash,
            recoveryCode: input.recoveryCode,
          }),
          // The box the app shows on `/join`, ticked, on an instance that asks.
          // `undefined` leaves the key out of the JSON, which is the body an
          // app sends where `/health` asked for nothing.
          healthConsent: healthConsent === null ? undefined : { version: healthConsent.version },
        },
      });
      if (response.status !== 201) {
        throw new Error(`signup for ${input.email} answered ${response.status}: ${JSON.stringify(response.body)}`);
      }
      return response.body;
    },
    async currentKeyRecordToken(input: { accessToken: string; kind: SyncKeyRecordKind }): Promise<string | null> {
      const listed = await harness.request<{ records: { kind: string; updatedAt: string }[] }>({
        method: 'GET',
        path: '/v1/sync/key-records',
        accessToken: input.accessToken,
      });
      if (listed.status !== 200) throw new Error(`could not list key records: ${listed.status}`);
      // `null` is the honest answer for a kind that does not exist, and it is
      // also the correct `expectedUpdatedAt` for creating one.
      return listed.body.records.find((record) => record.kind === input.kind)?.updatedAt ?? null;
    },

    async request<T>(input: HttpRequestInput): Promise<HttpResponse<T>> {
      const headers: Record<string, string> = {};
      if (input.body !== undefined) headers['content-type'] = 'application/json';
      if (input.accessToken) headers.authorization = `Bearer ${input.accessToken}`;
      if (input.adminToken) headers.authorization = `Bearer ${input.adminToken}`;
      // Last, so a caller can override what this built when a test is about a
      // header rather than about a body.
      Object.assign(headers, input.headers ?? {});

      const response = await fetch(`${baseUrl}${input.path}`, {
        method: input.method,
        headers,
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
      });

      // 204 has no body; everything else in this service is JSON by contract.
      // SAFETY: the caller names the response type it is asserting against ,
      // this harness cannot know it, and a wrong `T` fails the assertion that
      // follows, which is the point of the test.
      const body = (response.status === 204 ? undefined : await response.json()) as T;
      // After the response is in hand, never before: see `pendingAfterResponse`.
      await settleAfterResponse();
      return { status: response.status, body, headers: response.headers };
    },
    async close() {
      settings.stop();
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
  return harness;
}

/**
 * The body `POST /v1/auth/signup` takes for one minted invite, WITHOUT a
 * `healthConsent` field: a suite about consent adds the one it is testing.
 * Everything but the token has a default.
 */
export function sampleSignupBody(input: {
  inviteToken: string;
  displayName?: string | null;
  authHash?: string;
  recoveryAuthHash?: string;
  recoveryCode?: string;
}) {
  return {
    inviteToken: input.inviteToken,
    authHash: input.authHash ?? sampleAuthHash(),
    kdfDescriptor: sampleKdfDescriptor(),
    displayName: input.displayName ?? null,
    recoveryAuthHash: input.recoveryAuthHash ?? sampleAuthHash(31),
    recoveryCode: input.recoveryCode ?? sampleRecoveryCode(),
    keyRecords: [
      { kind: 'passphrase', kdfDescriptor: sampleKdfDescriptor(), wrappedDek: sampleWrappedDek() },
      { kind: 'recovery', kdfDescriptor: null, wrappedDek: sampleWrappedDek(41) },
    ],
  };
}

/** A structurally valid Argon2id descriptor for request bodies. */
export function sampleKdfDescriptor(saltByte = 1) {
  return {
    salt: Buffer.alloc(16, saltByte).toString('base64'),
    params: { memorySizeKib: 65536, iterations: 3, parallelism: 1 },
  };
}

export function sampleAuthHash(seed = 7): string {
  return Buffer.alloc(32, seed).toString('base64');
}

export function sampleWrappedDek(seed = 9): string {
  return Buffer.alloc(60, seed).toString('base64');
}

/**
 * A structurally valid recovery code: 32 Crockford base32 characters, which is
 * the 160 bits PROTOCOL.md §3.1 specifies. Rendered in the grouped form a
 * person reads, so the canonicaliser is exercised by every signup here.
 */
export function sampleRecoveryCode(seed = 0): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const characters = Array.from({ length: 32 }, (_unused, index) => alphabet[(index * 7 + seed) % alphabet.length]);
  return (characters.join('').match(/.{1,5}/g) ?? []).join('-');
}

/**
 * The recovery proof a client derives from `code`, grouped or not: the value
 * `newRecoveryAuthHash` must carry, since rotate-dek derives the same proof
 * itself and refuses one that disagrees (PROTOCOL.md §5.17).
 */
export function recoveryAuthHashFor(code: string): string {
  const canonical = parseRecoveryCode(code);
  if (!canonical.ok) throw new Error(canonical.reason);
  return deriveRecoveryAuthHash(canonical.value);
}

export function sampleCiphertext(seed = 3, bytes = 256): string {
  return Buffer.alloc(bytes, seed).toString('base64');
}

/**
 * A structurally valid share wrap: ADR-0002's frozen 125 bytes
 * (`ephPub(65) ‖ iv(12) ‖ AES-256-GCM(...)`). The service never looks inside
 * it, but it does check the length, so a test wrap has to be the right size.
 */
export function sampleShareWrap(seed = 5): string {
  return Buffer.alloc(SHARE_WRAPPED_DEK_BYTES, seed).toString('base64');
}

/**
 * A structurally plausible research envelope: ADR-0003's
 * `ephPub(65) ‖ iv(12) ‖ AES-256-GCM(payload)`, which has no fixed size ,
 * unlike the share wrap, because the payload is a window of days. The
 * service checks only the floor.
 */
export function sampleContributionBody(seed = 11, bytes = RESEARCH_BODY_MIN_BYTES + 64): string {
  return Buffer.alloc(bytes, seed).toString('base64');
}
