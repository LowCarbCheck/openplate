/**
 * The live sync session: what the UI is allowed to see, and what it must not.
 *
 * ── The split this module enforces ────────────────────────────────────────
 *
 * `SyncSessionSnapshot` is the React-visible state — a handle, a timestamp, a
 * phase. The VAULT (the DEK, the tokens, the HTTP clients) lives in a
 * module-private variable that no snapshot ever references. React state is
 * copied into component closures, serialized by devtools, and captured in
 * error reports; key material must never take that path. Keeping the two in
 * one file rather than two makes the boundary visible: the only way to reach
 * the vault is `getSyncVault()`, and grepping it shows every call site.
 *
 * ── The vault is memory-only; a COPY of it may sit on this device ─────────
 *
 * Nothing in this module writes to disk. `session-cache.ts` does, and it is
 * the only thing that may: it keeps the tokens, the DEK and the compartment
 * key in a device-only IndexedDB database so a reload resumes instead of
 * ending the session (M192).
 *
 * The argument that used to stand here was that a persisted token buys
 * nothing because the DEK cannot be re-derived without the passphrase. THE NEW
 * RULE, and why it costs nothing: the local diary is already plaintext in
 * IndexedDB on this device and this origin. Anything that can read the cached
 * key can read the diary it opens, directly, without it — so a password prompt
 * on every reload was protecting the copy in the cloud from somebody who
 * already had the copy in front of them.
 *
 * The other thing that IS persisted is the EMAIL HINT: the address this device
 * last signed in with. It is not a credential, and having it means a returning
 * visitor sees a sign-in form with their address filled in rather than a blank
 * one that makes them wonder whether their data is gone.
 */
import { isPendingAccountView, type SyncAuthClient } from './engine/client/auth-client';
import type { SyncHttpClient } from './engine/client/http-client';
import type { PrivateStoreSession } from './private-store';
import type { StorageHealNotice } from './storage-heal';
import type { SyncStateStore, KeyValueStorage } from './sync-state';
import { assertDeviceMayOpen, browserStorage, releaseDeviceLockForOwner } from './sync-state';
import {
  decodeAiLimitPeriod,
  decodeAiQuota,
  withQuotaCount,
  type AiLimitPeriod,
  type AiQuota,
  type QuotaCount,
} from '#app/lib/plans/ai-quota';
import { decodeFreeDailyAiLimit } from '#app/lib/plans/free-grant';
import { decodeTrialEndsAt, decodeTrialScans, withScansLeft, type TrialScans } from '#app/lib/plans/trial-scans';
import { decodeHealthConsent, type HealthConsent } from '#app/lib/health-consent/health-consent';
import { decodeCapabilities } from '#app/lib/plans/capabilities';
import { decodeActivityMail } from '#app/lib/sync/activity-mail';
import { clearCachedHouseholdAllergies } from '#app/lib/sync/household-vault';

/**
 * The address this device last signed in with.
 *
 * A NEW KEY, not a rename of `openplate.sync.account-hint`. That one held a
 * HANDLE, which protocol 2 has no field for any more — reusing the key would
 * prefill a sign-in form with a value the service would answer `401` to, and
 * the person would be told their password was wrong.
 */
const EMAIL_HINT_KEY = 'openplate.sync.email-hint';

/** What sync is doing right now, for the status surface. */
export type SyncPhase = 'idle' | 'syncing';

/** Why sync last stopped. Amber, never alarmist (DESIGN.md) — none of these lose data. */
export type SyncErrorReason =
  /** The session expired and could not be renewed. The user signs in again; nothing is lost. */
  | 'reauth-required'
  /**
   * An administrator suspended the account. Signing in again cannot help, so
   * this is NOT `reauth-required`: the screen says the account is suspended and
   * who to ask, never "sign in again".
   */
  | 'suspended'
  /** The service is unreachable, or the device is offline. Local editing continues normally. */
  | 'offline'
  /**
   * One side needs updating before it is safe to sync.
   *
   * NARROWED IN M225, not retired. It used to be what `describeSyncFailure`
   * returned for EVERY `invalid`, which meant an HTTP 400 as well, and a 400 is
   * a payload the service refused rather than a version disagreement; the
   * sentence this renders was false for the people who met the shrink guard.
   * Its real producer is `orchestrator.ts`'s `decryptWithSchemaProbe`: a pulled
   * blob that will not verify under any schema version this build knows is a
   * blob a newer app wrote, and that is this state exactly. The protocol
   * HANDSHAKE reports separately, through `auth-client.ts`'s own
   * `ProtocolCompatibility`, and never reaches this type.
   */
  | 'incompatible'
  /** Anything else. */
  | 'failed';

export interface SyncSessionSnapshot {
  /**
   * `null` when no session is open. Carries NO credential material.
   *
   * `dailyAiLimit` is here because a screen decides whether AI is available
   * from it (`managed-ai-settings.ts`), and a screen may only read the
   * SNAPSHOT — the vault is off limits to React. `aiUsedToday` rides with it
   * so the same read answers "and how much is left".
   *
   * `role`, `dailyAiLimit`, `aiUsedToday`, `allowanceExpiresAt` and
   * `invitesLeft` are `null` UNTIL a real
   * `AccountView` has been read from the service — never a guessed default
   * (0.10.1 walk defect 2). Before M192/06 `openSyncSession` filled them with
   * `role: account?.role ?? 'member'` for whatever session opened the vault,
   * including `resumeSyncSession`'s `restoreSession` step, which hands it a
   * PLACEHOLDER account carrying only `id` and `email` while the real read is
   * still in flight. `?? 'member'` turned "not known yet" into "definitely
   * not an administrator", and `/admin` (which has no other source for the
   * role) believed it. `null` is the honest third answer: not yet a member,
   * not yet an admin, simply unread — and every reader below must treat it as
   * a LOADING state, not a refusal.
   */
  account: {
    id: number;
    email: string;
    displayName: string | null;
    role: 'admin' | 'member' | null;
    dailyAiLimit: number | null;
    aiUsedToday: number | null;
    /**
     * When this account's AI allowance ends, or `null`.
     *
     * `null` IS TWO THINGS HERE AND ONLY ONE OF THEM IS A DATE: an account with
     * no end date at all, which is what every self-hosted and every open
     * instance keeps, and an account whose real view has not been read yet.
     * NEITHER of them is "expired". A reader that drew an ended-allowance
     * banner for `null` would draw it for every open instance and for the first
     * moments after every reload.
     */
    allowanceExpiresAt: string | null;
    /**
     * The standing free grant per UTC day (2026-09-30), `0` for none, or
     * `null`/absent while the real view has not been read. A core older than
     * the field reads `0`. OPTIONAL for the reason `trialScans` below is.
     */
    freeDailyAiLimit?: number | null;
    /**
     * The window `dailyAiLimit` counts over, `'day'` or `'week'` (2026-10-07).
     * A core older than the field, and "not read yet", both read `'day'`,
     * which is what every limit counted over before. OPTIONAL for the reason
     * `trialScans` below is.
     */
    aiLimitPeriod?: AiLimitPeriod;
    /** The window `freeDailyAiLimit` counts over. Absent reads `'day'`. OPTIONAL like `aiLimitPeriod`. */
    freeAiLimitPeriod?: AiLimitPeriod;
    /**
     * What the proxy will hold the next request to: the limit, its window, the
     * count in it and the instant it starts again (2026-10-07).
     *
     * `null` IS THREE THINGS: the core's "the proxy would refuse", "not read
     * yet" and "a core older than the field". None of them is a number, and a
     * reader falls back to the limits above rather than inventing one. RENDER
     * IT, NEVER AUTHORIZE ON IT, and name no plan from it: see
     * `#app/lib/plans/ai-quota`. OPTIONAL like `aiLimitPeriod`.
     */
    aiQuota?: AiQuota | null;
    /**
     * How many invitations this account may still send, or `null`.
     *
     * `null` is "the cap is not about this account" (an administrator, or an
     * instance with no such route) AND "not read yet", and both mean the same
     * thing to a screen: draw no invite card. Only a number draws one.
     */
    invitesLeft: number | null;
    /**
     * Whether invitations wait for a paid plan (M253/11). `true` only when the
     * service said so; absent, `false` and "not read yet" all draw the card
     * `invitesLeft` alone decides. OPTIONAL, like `trialScans` below.
     */
    invitesNeedAPlan?: boolean;
    /**
     * The account's free AI scans, or `null`/absent for none (M253/05).
     *
     * `null` IS ALSO "not read yet" and "a core older than the field", and all
     * three draw today's day-based standing. Moved between account reads by
     * the proxy's `X-Trial-Scans-Left` header (`applyTrialScansLeft`), so the
     * count on screen follows a scan without a refetch. OPTIONAL for the reason
     * `createdAt` below is: every other snapshot fixture is right without it.
     */
    trialScans?: TrialScans | null;
    /**
     * When the free tier ends by the calendar, an ISO instant, or
     * `null`/absent for no end date (M267). `null` is also "not read yet" and
     * "a core older than the field", and none of the three locks anything.
     * OPTIONAL for the reason `trialScans` above is.
     */
    trialEndsAt?: string | null;
    /**
     * When the account was created, as an ISO instant, or `null`/absent.
     *
     * On a consumer instance the trial is the allowance an invitation writes
     * when it creates the account (M213/05), so this is where a trial starts,
     * and the trial recap counts from it (M250/05). Absent and `null` both
     * mean "not read yet", and a reader that needs the date draws nothing
     * without it. OPTIONAL, unlike its neighbours, because nothing but the
     * recap reads it and every other snapshot fixture is right without it.
     */
    createdAt?: string | null;
    /**
     * The account's explicit consent to health data, or `null`/absent for
     * none on record (2026-09-28). `null` IS ALSO "not read yet", which a
     * reader tells apart by `role === null`, and "a core older than the
     * field", which asks for no consent either. The consent gate compares
     * `version` with the instance's and asks once when they differ
     * (`#app/lib/health-consent/consent-gate`). OPTIONAL for the reason
     * `createdAt` is: every other snapshot fixture is right without it.
     */
    healthConsent?: HealthConsent | null;
    /**
     * The feature labels this account may use, the effective list, or
     * `null`/absent for "everything is allowed" (M2/03, ADR-0024).
     *
     * `null` IS THREE THINGS AND ALL THREE MEAN OPEN: an account the core
     * allows everything, "not read yet", and a core older than the field. A
     * reader that closed a door for `null` would close every feature on every
     * self-hosted instance and for the first moments after every reload.
     * Read through `canUseFeature` (`#app/lib/plans/capabilities`), never
     * directly. OPTIONAL for the reason `createdAt` above is.
     */
    capabilities?: string[] | null;
    /**
     * Whether the account asked for reminder emails (2026-11). Absent, `false`
     * and "not read yet" all read off, and a reader draws the settings switch
     * from the instance's own flag in that case. OPTIONAL for the reason
     * `createdAt` above is.
     */
    activityMail?: boolean;
  } | null;
  /**
   * True while this device may still be reopening a session it already had.
   *
   * `account === null` alone cannot be read as "nobody is signed in": it is
   * also what the first moments after a reload look like, before
   * `resumeSyncSession` has finished. A screen that treats the two as one
   * tells a signed-in person they are signed out, once per reload.
   *
   * OWNED BY `SyncController`, which is the only thing that ever resumes and
   * therefore the only thing that knows when the attempt is over. It settles
   * this to `false` on every path, including the instance where sync is off
   * and no resume is attempted at all.
   */
  isResuming: boolean;
  phase: SyncPhase;
  /** Epoch-ms of the last successful cycle on this device, or `null` if it has never completed one. */
  lastSyncedAt: number | null;
  /** True when this device holds changes the server has not seen. Drives the "waiting to sync" dot. */
  hasPendingChanges: boolean;
  error: { reason: SyncErrorReason; message: string } | null;
  /**
   * Whether this device lost its local copy and got it back from the account
   * (M224).
   *
   * NOT an `error`: the cycle succeeded, the diary is here, and nothing is
   * waiting. It is a separate field because the sentence is a different one,
   * the error line says "sync is behind", and this one says "your data is
   * back", and because a device that says nothing at all here is exactly how
   * a person lost a diary without noticing.
   */
  storageHealNotice: StorageHealNotice;
}

/** Secrets and clients. NEVER referenced from a snapshot, never logged, never serialized. */
export interface SyncVault {
  authClient: SyncAuthClient;
  http: SyncHttpClient;
  /** The unwrapped data-encryption key for this session. */
  dek: Uint8Array;
  /**
   * The owner-private compartment's session state (`private-store.ts`) — the
   * compartment data key, its two wraps, and `K_pp`.
   *
   * MUTABLE and shared by reference: a first pull adopts a CDK into it and a
   * passphrase change rewrites its wraps, and every later push must see those
   * writes or it re-emits a stale wrap. Belongs in the vault rather than the
   * snapshot for the same reason the DEK does — key material must never reach
   * React state, devtools or an error report.
   */
  privateStore: PrivateStoreSession;
  accountId: number;
  email: string;
  deviceId: string;
  state: SyncStateStore;
  serverUrl: string;
}

/** Signed out, and SETTLED: the resume either finished with nothing or was never attempted. */
const SIGNED_OUT: SyncSessionSnapshot = {
  account: null,
  isResuming: false,
  phase: 'idle',
  lastSyncedAt: null,
  hasPendingChanges: false,
  error: null,
  storageHealNotice: { kind: 'none' },
};

/**
 * Where every browser starts: nobody is signed in YET, and this device has not
 * looked in its cache. The only state in which `isResuming` is true.
 */
const BOOTING: SyncSessionSnapshot = { ...SIGNED_OUT, isResuming: true };

let snapshot: SyncSessionSnapshot = BOOTING;
let vault: SyncVault | null = null;
const listeners = new Set<() => void>();

/** `useSyncExternalStore` subscribe. */
export function subscribeSyncSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** `useSyncExternalStore` getSnapshot. Identity is stable between updates, as that hook requires. */
export function getSyncSessionSnapshot(): SyncSessionSnapshot {
  return snapshot;
}

/**
 * The server snapshot for `useSyncExternalStore`.
 *
 * A CONSTANT, deliberately: during SSR there is never a session, and returning
 * the mutable `snapshot` would let a value that only exists in the browser
 * leak into rendered HTML — and a differing server/client value is a hydration
 * mismatch, which in this app means a blank screen.
 */
export function getServerSyncSessionSnapshot(): SyncSessionSnapshot {
  return SIGNED_OUT;
}

function publish(next: SyncSessionSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

/** Merges a patch into the snapshot and notifies subscribers. */
export function updateSyncSession(patch: Partial<SyncSessionSnapshot>): void {
  publish({ ...snapshot, ...patch });
}

/**
 * Moves the scan count on screen to what the proxy just said (M253/05).
 *
 * The managed adapter calls this with every `X-Trial-Scans-Left` it reads, so
 * the header countdown follows a scan without an account refetch. A snapshot
 * with no account, or an account the app believes has no scan trial, is left
 * alone: the next account read brings the whole view.
 */
export function applyTrialScansLeft(left: number): void {
  const account = snapshot.account;
  if (account === null) return;
  const trialScans = withScansLeft({ trial: account.trialScans ?? null, left });
  if (trialScans === null || trialScans.left === account.trialScans?.left) return;
  publish({ ...snapshot, account: { ...account, trialScans } });
}

/**
 * Moves the AI count on screen to what the proxy just said (2026-11-02).
 *
 * The managed adapter calls this with every `X-Quota-Used` it reads. Without it
 * `aiQuota.used` moved only at an account read, so a person who just spent their
 * last scan would still read as having one left, and the limit line in the header
 * would come a resume too late. A snapshot with no account or no quota is left
 * alone: the next account read brings the whole view.
 */
export function applyQuotaCount(count: QuotaCount): void {
  const account = snapshot.account;
  if (account === null || account.aiQuota === null || account.aiQuota === undefined) return;
  const aiQuota = withQuotaCount({ quota: account.aiQuota, count, now: new Date() });
  if (aiQuota.used === account.aiQuota.used) return;
  publish({ ...snapshot, account: { ...account, aiQuota } });
}

/**
 * Opens a session. Called once a passphrase (or a resumed cache) has produced
 * a DEK and the service has issued tokens.
 *
 * The account fields come from the vault's auth client rather than from
 * arguments: the client already holds the `AccountView` the service returned,
 * and copying it through a second set of parameters is how the snapshot ends
 * up describing a different account than the one the vault is talking to.
 *
 * `role`, `dailyAiLimit` and `aiUsedToday` are `null` whenever the auth client
 * is still carrying its PENDING placeholder (`isPendingAccountView`) rather
 * than a real `AccountView` (0.10.1 walk defect 2). Every production caller
 * awaits `getAccount()` before opening a vault, so this is a belt on top of
 * that braces rather than the everyday case — but a fake `'member'` shown to
 * a genuine administrator is exactly the failure a defensive default here
 * would reintroduce, so there is no `?? 'member'` / `?? 0` left to write one.
 */
export function openSyncSession(next: SyncVault, initial: { lastSyncedAt: number | null }): void {
  // THE GUARD, AGAIN, AND FIRST (ADR-0023). `openSyncVault` asks it before it
  // builds anything; it is asked here too because this is where the lock is
  // lifted, and a lock must never lift for an account it does not name. A
  // refusal throws before the vault below is set or a snapshot is published.
  assertDeviceMayOpen({ accountId: next.accountId });
  vault = next;
  // THE OWNER'S WAY OUT OF THE DEVICE LOCK (M201 spec 02). Signing out on a
  // managed instance leaves a marker that closes the diary to `_personal`'s
  // gate; signing back in as the account it names has to lift it, and it is
  // lifted HERE rather than in each of the four flows that open a session so
  // that none of them can forget. A resumed session counts: this device held
  // one all along. Any other account never gets this far (the guard above),
  // and the one other way out is an erase (`account-switch.ts`).
  releaseDeviceLockForOwner({ accountId: next.accountId });
  const account = next.authClient.getSession()?.account ?? null;
  const knownAccount = account !== null && !isPendingAccountView(account) ? account : null;
  publish({
    // CARRIED ACROSS THE OPEN, not reset, AND ONLY FOR ITS OWN ACCOUNT. A
    // sign-in that follows an eviction is the likeliest moment for this notice
    // to exist, and opening the session is what happens next; clearing it here
    // would be the app forgetting the one thing it had to say.
    //
    // The account test is not belt and braces. `openSyncVault` opens OVER a
    // live vault without closing it, so signing in as somebody else on a
    // shared device never publishes `SIGNED_OUT` and never clears anything;
    // without this line the second person read the first person's restore
    // count as a statement about their own diary.
    storageHealNotice: noticeForAccount(snapshot.storageHealNotice, next.accountId),
    account: {
      id: next.accountId,
      email: next.email,
      displayName: knownAccount?.displayName ?? null,
      role: knownAccount?.role ?? null,
      dailyAiLimit: knownAccount?.dailyAiLimit ?? null,
      aiUsedToday: knownAccount?.aiUsedToday ?? null,
      // `?? null` DOES TWO JOBS on these two. It answers the pending
      // placeholder, like the three above it, and it also answers a service
      // older than the fields, which sends no key at all and would otherwise
      // put `undefined` where every reader tests for `null`.
      allowanceExpiresAt: knownAccount?.allowanceExpiresAt ?? null,
      freeDailyAiLimit: knownAccount === null ? null : decodeFreeDailyAiLimit(knownAccount.freeDailyAiLimit),
      aiLimitPeriod: decodeAiLimitPeriod(knownAccount?.aiLimitPeriod),
      freeAiLimitPeriod: decodeAiLimitPeriod(knownAccount?.freeAiLimitPeriod),
      aiQuota: decodeAiQuota(knownAccount?.aiQuota),
      invitesLeft: knownAccount?.invitesLeft ?? null,
      invitesNeedAPlan: knownAccount?.invitesNeedAPlan === true,
      trialScans: decodeTrialScans(knownAccount?.trialScans),
      trialEndsAt: decodeTrialEndsAt(knownAccount?.trialEndsAt),
      createdAt: knownAccount?.createdAt ?? null,
      healthConsent: decodeHealthConsent(knownAccount?.healthConsent),
      capabilities: decodeCapabilities(knownAccount?.capabilities),
      activityMail: decodeActivityMail(knownAccount?.activityMail),
    },
    isResuming: false,
    phase: 'idle',
    lastSyncedAt: initial.lastSyncedAt,
    hasPendingChanges: false,
    error: null,
  });
}

/**
 * The notice, but only when it is about the account that is opening.
 *
 * A notice names one account (`storage-heal.ts`), and the sentence it renders
 * is "this device lost YOUR copy and YOUR account put it back". Handing it to
 * the next person to sign in is a claim about their diary that nothing ever
 * measured.
 */
function noticeForAccount(notice: StorageHealNotice, accountId: number): StorageHealNotice {
  if (notice.kind === 'none') return notice;
  return notice.accountId === accountId ? notice : { kind: 'none' };
}

/**
 * Closes the session and drops every secret it held.
 *
 * `dek.fill(0)` is best-effort hygiene, not a guarantee — JavaScript engines
 * copy and move buffers freely and nothing here can promise the bytes are gone
 * from memory. It costs one line and removes the one copy we do control.
 */
export function closeSyncSession(): void {
  vault?.dek.fill(0);
  vault = null;
  clearCachedHouseholdAllergies();
  publish(SIGNED_OUT);
}

/** The vault, or `null` when no session is open. The single door to key material. */
export function getSyncVault(): SyncVault | null {
  return vault;
}

// ---------------------------------------------------------------------------
// Email hint (non-secret, persisted)
// ---------------------------------------------------------------------------

/** The address this device last signed in with. A name, not a credential. */
export function readAccountHint(storage: KeyValueStorage | null = browserStorage()): string | null {
  const value = storage?.getItem(EMAIL_HINT_KEY) ?? null;
  return value === '' ? null : value;
}

export function writeAccountHint(email: string, storage: KeyValueStorage | null = browserStorage()): void {
  storage?.setItem(EMAIL_HINT_KEY, email);
}

/**
 * Cleared on account deletion and by the explicit "Not you?" link (M183
 * spec 04) — NOT on sign-out. An address is not a credential, and keeping it
 * across sign-out is what turns a returning visitor's next visit into a
 * sign-in instead of a dead end. The shared-device concern this used to
 * answer with a side effect is answered better by a control the person can
 * see and press.
 */
export function clearAccountHint(storage: KeyValueStorage | null = browserStorage()): void {
  storage?.removeItem(EMAIL_HINT_KEY);
}
