/**
 * `/settings/account` — everything a signed-in person can do about their own
 * account, and nothing about how any of it works.
 *
 * It replaced `/settings/sync`, and the rename is the point rather than
 * cosmetic. That page was about a MECHANISM: it offered to create an account,
 * to sign in, to connect a server, and it wore the word Sync in its title on
 * an instance where syncing is not optional and not a feature anybody chose.
 * The five things left here are the five things a person comes looking for:
 * who am I, what am I called, change my password, sign out, delete me.
 *
 * ── What is NOT here, and where it went ──────────────────────────────────
 *
 *  - Creating an account. `/join` does that, from an invitation.
 *  - Signing in. `/sign-in` does that.
 *  - The recovery code. Escrowed with the service and never shown (M192).
 *  - The gateway connection. Deleted with the gateway.
 *
 * ── This route does not exist when there is no server ────────────────────
 *
 * The loader 404s when `CORE_URL` is unset. Rendering an explanatory
 * page would still be account UI on an instance whose operator chose to have
 * no accounts, and the requirement is literal: unset means nothing renders and
 * nothing is requested. On that instance this address really is not a page.
 *
 * Everything else is client-side. The loader returns one string; key
 * derivation, encryption and every request happen in the browser and never
 * touch this server (AGENTS.md, "Sync Architecture").
 */
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useLoaderData } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { MetaFunction } from 'react-router';
import { Figures } from '#app/components/figures';
import { BrandIcon } from '#app/components/brand-icons';

import { CONFIG } from '#app/config';
import { DeleteAccountNotes } from '#app/components/delete-account-notes';
import { Link } from '#app/components/link';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { ServerNoticeBanner } from '#app/components/sync-notice-banner';
import { OperatorVisibilityCard } from '#app/components/operator-visibility-card';
import { PageColumn } from '#app/components/page-frame';
import { PasswordFields } from '#app/components/password-fields';
import { SyncStatus, useSyncSession } from '#app/components/sync-status';
import { Button } from '#app/components/ui/button';
import {
  SETTINGS_ACTION_ROW_CLASS,
  SETTINGS_PART_CLASS,
  SettingsSection,
} from '#app/components/settings/settings-section';
import { TrialDaysLeftLine } from '#app/components/plans/trial-days-left-line';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '#app/components/ui/alert-dialog';
import { getFormProps, useForm } from '@conform-to/react';
import { parseWithZod } from '@conform-to/zod/v4';
import { useInstancePolicy } from '#app/hooks/use-public-config';
import { useServerInstanceRead } from '#app/hooks/use-server-instance';
import { resolveAllowanceDoor, type AllowanceDoor } from '#app/lib/ai/managed-ai-settings';
import { hasPlansDoor, PLAN_PAGE_HREF } from '#app/lib/plans/plans-door';
import { describeQuotaReset } from '#app/lib/plans/ai-quota';
import { hasFreeGrant, isPaidWindowLive, shownAllowance, type ShownAllowance } from '#app/lib/plans/free-grant';
import { bindingTrialScans, trialDaysLeft, type TrialScans } from '#app/lib/plans/trial-scans';
import type { Translate } from '#app/lib/sync/setup-flow';
import { canSendMemberInvites } from '#app/lib/sync/member-invites';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { trackAccountDeleted, trackPasswordChanged } from '#app/lib/matomo-events';
import { describeErrorForUser } from '#app/lib/sync/error-text';
import { consentPageHref } from '#app/lib/health-consent/consent-gate';
import { isConsentRequiredRefusal } from '#app/lib/health-consent/health-consent';
import { openSignOutDialog } from '#app/lib/sync/sign-out-progress';
import { makeSyncRecoverySchema } from '#app/lib/sync/recovery-schema';
import {
  changeSyncPassphrase,
  deleteSyncAccount,
  refreshSyncAccount,
  sendMemberInvite,
  setSyncDisplayName,
  syncNow,
} from '#app/lib/sync/sync-actions';
import { cn } from '#app/lib/utils';
import { formatNumericDate } from '#app/i18n/date-locale';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.account') }];

export const handle = {
  titleKey: 'account.title',
  title: 'Account',
  backTo: '/settings',
};

/** @throws a 404 Response on an instance with no server configured. */
export function loader() {
  const syncServerUrl = CONFIG.sync.syncServerUrl;
  if (syncServerUrl === null) throw new Response('Not Found', { status: 404 });
  return { syncServerUrl };
}

export default function SettingsAccount() {
  const { t } = useTranslation();
  const { syncServerUrl } = useLoaderData<typeof loader>();
  const session = useSyncSession();
  // The allowance card exists because the photo estimates are the instance's,
  // billed to this account. That is the question, not the mode name (M201/07).
  // `operatorSeesActivity` is the second question this page asks, and it is a
  // different one: an instance could in principle bill the photos without an
  // operator who reads per-person activity, and the sentence that tells
  // somebody what an administrator sees must be gated on the seeing.
  const { aiComesFromTheInstance, operatorSeesActivity } = useInstancePolicy();
  const account = session.account;
  // WHAT THIS INSTANCE OFFERS, from the instance itself rather than from the
  // mode. `memberInvites` is a per-deployment fact, not a consequence of being
  // managed, so it cannot be an `InstancePolicy` question: two managed
  // instances answer it differently. `false` while the handshake is in flight,
  // which draws no card and keeps the sentence that names an administrator.
  const instanceRead = useServerInstanceRead();
  const instance = instanceRead.instance;
  const memberInvites = instance?.memberInvites ?? false;
  // WHY the allowance is missing, in the words that are true here, resolved by
  // the same rule `/scan` and the composer's notice ask (M212 spec 04).
  const allowanceDoor = resolveAllowanceDoor({
    memberInvites,
    allowanceExpiresAt: account?.allowanceExpiresAt ?? null,
    now: new Date(),
  });
  // THE COUNT THAT BINDS, if any (M253/05): a scan trial with no date. A paid
  // or granted date lifts it, so the per-day numbers are the true ones then.
  const trialScans = bindingTrialScans({
    trialScans: account?.trialScans,
    allowanceExpiresAt: account?.allowanceExpiresAt ?? null,
    freeDailyAiLimit: account?.freeDailyAiLimit,
  });
  // THE LIMIT THE PROXY HOLDS THIS ACCOUNT TO, with its window, the count in
  // it and when it starts again (2026-10-07): the core's `aiQuota` when it
  // sent one, otherwise the paid window's limit while it runs and the standing
  // free grant's after (2026-09-30). `null` while the account view is not
  // read, like the raw limit.
  const now = new Date();
  const allowance = shownAllowance({
    dailyAiLimit: account?.dailyAiLimit ?? null,
    aiUsedToday: account?.aiUsedToday ?? null,
    aiLimitPeriod: account?.aiLimitPeriod,
    freeDailyAiLimit: account?.freeDailyAiLimit,
    freeAiLimitPeriod: account?.freeAiLimitPeriod,
    allowanceExpiresAt: account?.allowanceExpiresAt ?? null,
    aiQuota: account?.aiQuota,
    now,
  });
  // AND THE PAID WINDOW'S END ONLY WHILE IT BINDS. A plan that ended above a
  // free grant is not an allowance that ended: the free grant goes on, so the
  // card must not say "ended on" beside a working daily count.
  const isFreeAfterPaid =
    account !== null &&
    hasFreeGrant(account) &&
    !isPaidWindowLive({ allowanceExpiresAt: account.allowanceExpiresAt, now });
  const shownExpiresAt = isFreeAfterPaid ? null : (account?.allowanceExpiresAt ?? null);
  // AND ITS DAYS (owner decision 2026-09-30): the free tier ends after its
  // scans or its days, whichever comes first, so both are stated together.
  const daysLeft = trialDaysLeft({ trialScans, trialEndsAt: account?.trialEndsAt, now });
  // AND WHETHER THERE IS A PAGE THAT CHANGES IT (M213 spec 05). The same
  // handshake read, one line down: on an instance with a biller behind it the
  // allowance is a thing a person buys, so the card that explains the
  // allowance is where the link belongs. `false` while the read is in flight,
  // which draws no link and promises nothing.
  const plansAvailable = hasPlansDoor(instance);

  // ON OPEN, ONCE. The allowance and the count move on the SERVER while a tab
  // sits here, and this page is the one that shows them; the sign-in snapshot
  // would be a photograph of whatever they were that morning.
  useEffect(() => {
    void refreshSyncAccount();
  }, []);

  return (
    <PageColumn width="reading" className="space-y-5 md:space-y-8">
      {/* The operator's notice, above everything: it is the one message on
          this page that did not come from us, and it may be the only warning
          somebody gets that their instance is moving or closing. */}
      <ServerNoticeBanner serverUrl={syncServerUrl} />
      {account === null ?
        <SignedOutCard />
      : <>
          <IdentityCard
            email={account.email}
            displayName={account.displayName}
            // `null` on an open instance AND while the real numbers are still
            // in flight (0.10.1 walk defect 2): a session opened before the
            // `AccountView` read must never show a borrowed `0` as this
            // account's allowance. The `useEffect` above refreshes on open,
            // so this is a loading flicker, not a dead end.
            allowance={aiComesFromTheInstance ? allowance : null}
            trialScans={trialScans}
            trialDaysLeft={daysLeft}
          />
          {/* EVERYTHING BELOW WAITS FOR THE HANDSHAKE (M253/11 item 2). The
              handshake decides whether the invite card exists and what the
              allowance card links to, and a card that arrived between two
              sections pushed every section below it down (a layout shift of
              0.107 on a phone). Drawn only once `/health` has answered or
              failed, the whole lower page arrives at once under the identity
              card, where nothing sits below it to be pushed. */}
          {instanceRead.isSettled && (
            <>
              {aiComesFromTheInstance && allowance !== null && (
                <AllowanceCard
                  allowance={allowance}
                  expiresAt={shownExpiresAt}
                  door={allowanceDoor}
                  plansAvailable={plansAvailable}
                  trialScans={trialScans}
                  trialDaysLeft={daysLeft}
                />
              )}
              {/* TWO GATES, AND BOTH ARE THE SERVICE'S ANSWER (M212 spec 04). The
              instance says whether the route exists at all, and the account
              says whether this person has any left; `null` is "the cap is not
              about you", which is an administrator and an instance with the
              feature off, and it is also the unread moment after a reload. */}
              {canSendMemberInvites({ memberInvites, invitesLeft: account.invitesLeft }) && (
                <InviteCard
                  invitesLeft={account.invitesLeft ?? 0}
                  needsAPlan={account.invitesNeedAPlan === true}
                  plansAvailable={plansAvailable}
                />
              )}
              <SettingsSection label={t('account.devices.title')} description={t('account.devices.body')}>
                <SyncStatus onSyncNow={() => void syncNow().catch(() => undefined)} />
                <p className="border bg-muted/30 p-3 text-xs text-muted-foreground md:border-0 md:bg-transparent md:p-0 md:text-sm">
                  {t('account.devices.photosStayHere')}
                </p>
              </SettingsSection>
              {/* AFTER the devices card and before the password one, because it
              is a fact about this account rather than an action on it, and it
              answers the question the two cards above raise: this instance
              keeps a copy and reads photos for you, so who looks at that.
              Nothing renders on an open instance, which has no operator and
              nobody for the sentence to be about (M201/06). */}
              {operatorSeesActivity && <OperatorVisibilityCard />}
              <ChangePasswordCard />
              <DangerZoneCard accountEmail={account.email} plansAvailable={plansAvailable} />
            </>
          )}
        </>
      }
    </PageColumn>
  );
}

/**
 * What one of this page's forms says after a submit: done, failed, or that
 * the consent to health data is needed first (M266).
 *
 * THE THIRD KIND EXISTS BECAUSE THIS PAGE IS EXEMPT FROM THE CONSENT GATE, on
 * purpose: deleting the account is how a person declines, and signing out
 * must always work. So somebody who has not agreed reaches it, and three of
 * its forms (the name, an invitation, the password) meet openplate-core's
 * `403 health-consent-required`. Read as an ordinary failure, the name and
 * password forms printed that machine code as their sentence.
 */
type FormMessage = { kind: 'ok' | 'error'; text: string } | { kind: 'consent' };

/** The message for a failed submit: the consent line for the core's consent refusal, `failure` for anything else. */
function failureMessage(input: { cause: unknown; failure: string }): FormMessage {
  if (isConsentRequiredRefusal(input.cause)) return { kind: 'consent' };
  return { kind: 'error', text: input.failure };
}

/**
 * One form's message line. The consent kind is a link to the consent screen,
 * which comes back here once the person has agreed.
 */
function FormMessageLine({ message }: { message: FormMessage }) {
  const { t } = useTranslation();
  if (message.kind === 'consent') {
    return (
      <p className="text-sm text-red-600 dark:text-red-400">
        <Link to={consentPageHref('/settings/account')} className="underline underline-offset-4">
          {t('healthConsent.requiredToContinue')}
        </Link>
      </p>
    );
  }
  return (
    <p className={message.kind === 'ok' ? 'text-sm text-primary' : 'text-sm text-red-600 dark:text-red-400'}>
      {message.text}
    </p>
  );
}

/** A person who reached this page signed out. One sentence and the door. */
function SignedOutCard() {
  const { t } = useTranslation();
  return (
    <SettingsSection label={t('account.signedOut.title')} description={t('account.signedOut.body')}>
      <Link
        to="/sign-in"
        // The one thing to do here, so from `md` it is the page's button.
        className="text-sm text-primary underline-offset-4 hover:underline md:inline-flex md:h-9 md:items-center md:bg-primary md:px-4 md:font-medium md:text-primary-foreground md:hover:bg-primary/90 md:hover:no-underline"
      >
        {t('account.signedOut.signIn')}
      </Link>
    </SettingsSection>
  );
}

/**
 * Who this account is, and the one thing about it a person may edit.
 *
 * THE ADDRESS IS NOT EDITABLE, and that is a decision rather than an omission:
 * it is the identity, an admin issued the invitation that carries it, and
 * changing it would silently move an account away from the person the
 * organization invited.
 */
function IdentityCard({
  email,
  displayName,
  allowance,
  trialScans,
  trialDaysLeft: daysLeft,
}: {
  email: string;
  displayName: string | null;
  /** `null` on an open instance, where there is no allowance to have, and while the account is not read. */
  allowance: ShownAllowance | null;
  /** The scan trial that binds this account, or `null`. Replaces the per-day line (M253/05). */
  trialScans: TrialScans | null;
  /** That trial's days left (`trialDaysLeft`), or `null` for no day line. */
  trialDaysLeft: number | null;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(displayName ?? '');
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<FormMessage | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setIsBusy(true);
    setMessage(null);
    try {
      // TRIMMED, and an empty name is `null` rather than `''`: "no name" is
      // one state, and two spellings of it would render differently wherever a
      // name is shown beside an address.
      await setSyncDisplayName({ displayName: name.trim() === '' ? null : name.trim() });
      setMessage({ kind: 'ok', text: t('account.name.saved') });
    } catch (caught) {
      setMessage(failureMessage({ cause: caught, failure: describeErrorForUser(caught, t('account.name.failed')) }));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <SettingsSection label={t('account.title')} description={email} repeatsPageTitle>
      {/* STILL UNDER THE ADDRESS, because it is the second fact about this
          account and the first one somebody comes looking for when a scan stops
          working. `AllowanceCard` below explains it; this line is the
          number (M192/06). It sits inside the box now rather than beside the
          heading: a section carries ONE description, and the address is it. */}
      {allowance !== null && allowance.limit > 0 && (trialScans !== null || allowance.used !== null) && (
        <p className="text-sm text-muted-foreground">
          {trialScans === null ?
            t(allowance.period === 'week' ? 'account.allowance.thisWeek' : 'account.allowance.today', {
              used: allowance.used ?? 0,
              limit: allowance.limit,
            })
          : t('account.allowance.trialScans', { left: trialScans.left, granted: trialScans.granted })}
          {/* THE DAYS, INSIDE THE SAME LINE'S BOX, reserved with the scans:
              a date that arrives after the first paint moves nothing below. */}
          {trialScans !== null && <TrialDaysLeftLine daysLeft={daysLeft} />}
        </p>
      )}
      <form className="space-y-3" onSubmit={(event) => void handleSubmit(event)}>
        <div className="space-y-2">
          <Label htmlFor="account-display-name">{t('account.name.label')}</Label>
          <Input
            id="account-display-name"
            type="text"
            autoComplete="name"
            maxLength={64}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="md:max-w-80"
          />
          <p className="text-xs text-muted-foreground">{t('account.name.hint')}</p>
        </div>
        {message !== null && <FormMessageLine message={message} />}
        <Button type="submit" className="w-full sm:w-auto" disabled={isBusy}>
          {isBusy && <BrandIcon name="loader" className="h-4 w-4 animate-spin" />}
          {t('account.name.save')}
        </Button>
      </form>
    </SettingsSection>
  );
}

/**
 * The allowance card's one line: none, a scan trial's count, the count in the
 * window, or the limit alone when this device cannot know the count (a weekly
 * limit read without an `aiQuota`).
 */
function describeAllowance({
  allowance,
  trialScans,
  t,
}: {
  allowance: ShownAllowance;
  trialScans: TrialScans | null;
  t: Translate;
}): string {
  if (allowance.limit === 0) return t('account.allowance.none');
  if (trialScans !== null) {
    return t('account.allowance.trialScans', { left: trialScans.left, granted: trialScans.granted });
  }
  if (allowance.used === null) return t('account.allowance.limitWeek', { count: allowance.limit });
  return t(allowance.period === 'week' ? 'account.allowance.bodyWeek' : 'account.allowance.body', {
    used: allowance.used,
    limit: allowance.limit,
  });
}

/**
 * The photo allowance, on a managed instance only.
 *
 * A person cannot change it, and the card says who can. Showing a number
 * nobody can act on would be worse than showing nothing if it were not for the
 * one question it answers: "why did my scan stop working today".
 */
function AllowanceCard({
  allowance,
  expiresAt,
  door,
  plansAvailable,
  trialScans,
  trialDaysLeft: daysLeft,
}: {
  /** The limit the proxy holds this account to, its window, the count in it and the reset (`shownAllowance`). */
  allowance: ShownAllowance;
  /** The scan trial that binds this account, or `null`. Its count replaces the per-window line (M253/05). */
  trialScans: TrialScans | null;
  /** That trial's days left (`trialDaysLeft`), or `null` for no day line. */
  trialDaysLeft: number | null;
  /**
   * When the allowance ends, or `null`.
   *
   * `null` IS NOT A PASSED DATE. It is an allowance with no end at all, which
   * is what every self-hosted instance keeps, and it is also the moment before
   * the account view has been read. Neither may draw an ended line.
   */
  expiresAt: string | null;
  /** Why the allowance is missing, when it is. See `resolveAllowanceDoor`. */
  door: AllowanceDoor;
  /**
   * Whether this instance sells a plan, from the handshake (M213 spec 05).
   *
   * The link goes HERE and on no other card, because this is the card that
   * states the allowance, and the plan is the thing that buys one. A row in
   * the settings hub would advertise a purchase to somebody who opened
   * settings to change the theme.
   */
  plansAvailable: boolean;
}) {
  const { t, i18n } = useTranslation();
  const resetLine = describeQuotaReset({
    period: allowance.period,
    resetsAt: allowance.resetsAt,
    language: i18n.resolvedLanguage ?? i18n.language,
    t,
  });
  return (
    <SettingsSection
      label={t('account.allowance.title')}
      description={describeAllowance({ allowance, trialScans, t })}
    >
      {/* THE DAYS, NEXT TO THE SCANS the description states (owner decision
          2026-09-30). A child line and not a second description: a section
          carries one. Its box is reserved with the scans the description
          states, so a date that arrives later moves nothing. */}
      {allowance.limit > 0 && trialScans !== null && (
        <p className="text-sm text-muted-foreground">
          <TrialDaysLeftLine daysLeft={daysLeft} />
        </p>
      )}
      {/* WHEN THE COUNT STARTS AGAIN, beside the count it bounds. A weekday and a
          time in the reader's own zone, because the core resets at Monday 00:00
          UTC, which is Sunday evening in some zones. Drawn from the first
          paint of the card, which waits for the handshake and arrives with the
          snapshot's quota already in it, so nothing below it moves. A scan
          trial has no window to restart, so it draws none. */}
      {allowance.limit > 0 && trialScans === null && resetLine !== null && (
        <p className="text-sm text-muted-foreground"><Figures text={resetLine} /></p>
      )}
      {/* THE DATE, BESIDE THE NUMBER IT BOUNDS. A DATE and not a phrase: "in
          3 days" is a sentence baked in one language and computed against
          the reader's clock, and this is the one fact somebody checks when a
          scan stops working. The ended form is chosen by the door, so this
          line and the sentence below cannot disagree about the same date. */}
      {expiresAt !== null && (
        <p className="text-sm text-muted-foreground">
          {door.kind === 'allowance-ended' ?
            <Figures text={t('account.allowance.expired', { date: formatNumericDate(expiresAt, i18n.language) })} />
          : <Figures text={t('account.allowance.expires', { date: formatNumericDate(expiresAt, i18n.language) })} />}
        </p>
      )}
      {/* THE SENTENCE THAT USED TO NAME A PERSON WHO MAY NOT EXIST. On an
          instance whose accounts invite each other there is no
          administrator, so the card stops at the description above, which
          already says photo estimates are not switched on for this account.
          The ended case has something true left to say, and it is the
          date. */}
      {door.kind === 'ask-admin' && <p className="text-xs text-muted-foreground">{t('account.allowance.askAdmin')}</p>}
      {/* THE PAGE THAT CHANGES IT, where there is one. Drawn whatever the
          door says, because a person with a working allowance also has to
          be able to reach the page that cancels it. The section spaces its
          own children, so this line carries no margin of its own any more. */}
      {plansAvailable && (
        <p className="text-xs">
          <Link to={PLAN_PAGE_HREF} className="text-primary underline-offset-4 hover:underline">
            {t('account.allowance.planLink')}
          </Link>
        </p>
      )}
    </SettingsSection>
  );
}

/**
 * INVITE SOMEBODY, on an instance that hands its accounts invitations.
 *
 * ── The one sentence, whatever happened ──────────────────────────────────
 *
 * The service answers one fixed `202` with an empty body for a new address,
 * for an address that already holds an invitation and for an address that
 * already holds an account (`PROTOCOL.md` §5.21). That is deliberate: a person
 * who types a colleague's address must not learn from this screen that the
 * colleague is already here. So there is ONE confirmation, it is neutral, and
 * it says so, and a refusal shows the same neutral failure sentence rather
 * than the reason.
 *
 * `refreshSyncAccount` runs after a submit because the count moved on the
 * server, and this screen is the only one that draws it.
 */
function InviteCard({
  invitesLeft,
  needsAPlan,
  plansAvailable,
}: {
  invitesLeft: number;
  /**
   * The account is a scan trial nobody has paid for, so the service refuses
   * every invitation until a plan is bought (M253/11, owner decision). The card
   * then says why and where the plans are, instead of "all used", and offers
   * no field: a person must not type an address into a form that cannot send.
   */
  needsAPlan: boolean;
  /** Whether this instance sells a plan, so the sentence has a page to link to. */
  plansAvailable: boolean;
}) {
  if (needsAPlan) return <InviteNeedsAPlanCard plansAvailable={plansAvailable} />;
  return <InviteFormCard invitesLeft={invitesLeft} />;
}

/** The invite card of a free trial: one sentence and the door to the plans. */
function InviteNeedsAPlanCard({ plansAvailable }: { plansAvailable: boolean }) {
  const { t } = useTranslation();
  return (
    <SettingsSection label={t('account.invites.title')} description={t('account.invites.body')}>
      <p className="text-sm text-muted-foreground">{t('account.invites.needsPlan')}</p>
      {plansAvailable && (
        <p className="text-sm">
          <Link to={PLAN_PAGE_HREF} className="text-primary underline-offset-4 hover:underline">
            {t('account.invites.needsPlanLink')}
          </Link>
        </p>
      )}
    </SettingsSection>
  );
}

/** The invite card with its address field, for an account the service lets invite. */
function InviteFormCard({ invitesLeft }: { invitesLeft: number }) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<FormMessage | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setIsBusy(true);
    setMessage(null);
    try {
      await sendMemberInvite({ email: email.trim() });
      setMessage({ kind: 'ok', text: t('account.invites.sent') });
      setEmail('');
    } catch (caught) {
      // NOT `describeErrorForUser`, and that is the point rather than laziness:
      // a transport failure and a refusal from the cap are one sentence here,
      // because the refused ones are the cases whose reason would say
      // something about the address. The consent refusal is the exception: it
      // says nothing about the address and everything about what to do next.
      setMessage(failureMessage({ cause: caught, failure: t('account.invites.failed') }));
    } finally {
      setIsBusy(false);
      await refreshSyncAccount();
    }
  }

  return (
    <SettingsSection label={t('account.invites.title')} description={t('account.invites.body')}>
      {/* The count is the second line the header used to carry, and a section
          takes one description, so it opens the box instead. */}
      <p className="text-sm text-muted-foreground">
        {invitesLeft === 0 ? t('account.invites.none') : <Figures text={t('account.invites.left', { left: invitesLeft })} />}
      </p>
      <form className="space-y-3" onSubmit={(event) => void handleSubmit(event)}>
        <div className="space-y-2">
          <Label htmlFor="account-invite-email">{t('account.invites.label')}</Label>
          <Input
            id="account-invite-email"
            type="email"
            autoComplete="off"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="md:max-w-80"
          />
        </div>
        {message !== null && <FormMessageLine message={message} />}
        {/* DISABLED AT ZERO, and still refused by the service if a client
            believed otherwise: `invitesLeft` is drawn, never trusted. */}
        <Button type="submit" className="w-full sm:w-auto" disabled={isBusy || invitesLeft === 0}>
          {isBusy && <BrandIcon name="loader" className="h-4 w-4 animate-spin" />}
          {t('account.invites.send')}
        </Button>
      </form>
    </SettingsSection>
  );
}

/**
 * Change the password.
 *
 * The CURRENT one is asked for, and it has to be: the service checks it, and
 * the DEK is re-wrapped under the new key in the same client moment, which
 * cannot happen without the key the old password derives. That is the whole
 * difference between this and `/reset`, where the person does not have it.
 */
function ChangePasswordCard() {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<FormMessage | null>(null);

  const [form, fields] = useForm({
    id: 'account-change-password',
    onValidate({ formData }) {
      // The RESET schema: the same two fields under the same floor. A third
      // copy of "a new password, twice" is how the three drift.
      return parseWithZod(formData, { schema: makeSyncRecoverySchema(t) });
    },
    shouldRevalidate: 'onInput',
    onSubmit(event, { submission }) {
      event.preventDefault();
      if (submission?.status !== 'success') return;
      void change(submission.value.passphrase);
    },
  });

  async function change(next: string): Promise<void> {
    setIsBusy(true);
    setMessage(null);
    try {
      await changeSyncPassphrase({ currentPassphrase: current, newPassphrase: next });
      trackPasswordChanged();
      setCurrent('');
      setIsOpen(false);
      setMessage({ kind: 'ok', text: t('account.password.done') });
    } catch (error) {
      setMessage(failureMessage({ cause: error, failure: describeErrorForUser(error, t('account.password.failed')) }));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <SettingsSection
      label={t('account.password.title')}
      description={t('account.password.body')}
      contentClassName="space-y-3"
    >
      {message !== null && <FormMessageLine message={message} />}
      {!isOpen ?
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setIsOpen(true)}>
          <BrandIcon name="key" className="h-4 w-4" /> {t('account.password.open')}
        </Button>
      : <form {...getFormProps(form)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="account-current-password">{t('account.password.currentLabel')}</Label>
            <Input
              id="account-current-password"
              type="password"
              required
              autoComplete="current-password"
              value={current}
              onChange={(event) => setCurrent(event.target.value)}
              className="md:max-w-80"
            />
          </div>
          <PasswordFields
            passphrase={fields.passphrase}
            confirmPassphrase={fields.confirmPassphrase}
            passwordLabel={t('account.password.newLabel')}
          />
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" disabled={isBusy}>
              {isBusy && <BrandIcon name="loader" className="h-4 w-4 animate-spin" />}
              {t('account.password.submit')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setIsOpen(false)}>
              {t('sync.cancel')}
            </Button>
          </div>
        </form>
      }
    </SettingsSection>
  );
}

/**
 * Sign out and delete, together, because they are the two things a worried
 * person comes to this page looking for.
 *
 * Deletion re-asks for the password — required by the protocol, and right: a
 * session left open on a shared device must not be enough to destroy an
 * account. The dialog is the established `ConfirmAction` shape (AlertDialog,
 * destructive confirm), built inline rather than reused because that component
 * submits to a route action and this page has none.
 */
/** The words of one row: under the button on a phone, left of it from `md`. */
const DANGER_NOTE_CLASS = 'text-xs text-muted-foreground md:col-start-1 md:row-start-1 md:text-sm';

function DangerZoneCard({ accountEmail, plansAvailable }: { accountEmail: string; plansAvailable: boolean }) {
  const { t } = useTranslation();
  const { signOutClosesTheDiary } = useInstancePolicy();
  const [passphrase, setPassphrase] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete(): Promise<void> {
    setIsBusy(true);
    setError(null);
    try {
      await deleteSyncAccount({ passphrase });
      trackAccountDeleted();
    } catch (caught) {
      setError(describeErrorForUser(caught, t('account.delete.failed')));
    } finally {
      setIsBusy(false);
      setPassphrase('');
    }
  }

  return (
    <SettingsSection
      label={t('account.danger.title')}
      description={t('account.danger.body')}
      contentClassName="space-y-3 md:space-y-6"
    >
      {/* THE OLD DOOR, KEPT (M201 spec 02). The header menu is where sign-out
          belongs and now is, and this one stays: a person who has learned to
          look here must not find the control gone. What changed is that both
          open the SAME dialog, so the erase choice and the confirmation
          cannot mean one thing in the chrome and another on this page.
          Signing out still revokes this device's token family server-side.
          It ends this device's session only. A session left open on a lost
          phone ends when its tokens expire or when the account is deleted:
          other devices keep theirs, and only deleting the account ends them
          all, which is what the section's sentence and the button's label say.
          THE NOTE UNDER IT IS CHOSEN BY THE POLICY QUESTION, not by the mode:
          where signing out closes the diary the diary is locked and hidden
          until the next sign-in, so "stays on this device" would read as
          visible. `data-diary` names which of the two sentences is on screen,
          so a browser check can tell them apart without pinning wording. */}
      <div className={cn(SETTINGS_ACTION_ROW_CLASS, 'space-y-3')}>
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto md:col-start-2"
          onClick={() => openSignOutDialog()}
        >
          <BrandIcon name="log-out" className="h-4 w-4" /> {t('account.signOut.cta')}
        </Button>
        <p className={DANGER_NOTE_CLASS} data-diary={signOutClosesTheDiary ? 'account' : 'device'}>
          {signOutClosesTheDiary ? t('account.signOut.noteManaged') : t('account.signOut.note')}
        </p>
      </div>

      <div className={cn(SETTINGS_PART_CLASS, SETTINGS_ACTION_ROW_CLASS, 'space-y-3 max-md:border-0 max-md:pt-0')}>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="destructive-outline" className="w-full sm:w-auto md:col-start-2">
              <BrandIcon name="trash" className="h-4 w-4" /> {t('account.delete.cta')}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('account.delete.confirmTitle')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('account.delete.confirmBody', { email: accountEmail })}
              </AlertDialogDescription>
              <DeleteAccountNotes plansAvailable={plansAvailable} />
            </AlertDialogHeader>
            <div className="space-y-2">
              <Label htmlFor="account-delete-password">{t('account.delete.passwordLabel')}</Label>
              <Input
                id="account-delete-password"
                type="password"
                autoComplete="current-password"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
              />
              {error !== null && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isBusy}>{t('sync.cancel')}</AlertDialogCancel>
              <Button variant="destructive" disabled={isBusy || passphrase === ''} onClick={() => void handleDelete()}>
                {isBusy && <BrandIcon name="loader" className="h-4 w-4 animate-spin" />}
                {t('account.delete.confirmCta')}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <p className={DANGER_NOTE_CLASS}>{t('account.delete.note')}</p>
      </div>
    </SettingsSection>
  );
}
