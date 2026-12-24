import { z } from 'zod';
import type { Route } from './+types/_personal';
import type { BaseHandle } from '#types/base';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  useLocation,
  useMatches,
  Outlet,
  isRouteErrorResponse,
  useLoaderData,
  useRevalidator,
  useRouteError,
  redirect,
  type ShouldRevalidateFunctionArgs,
} from 'react-router';
import { getLocalProfileGoals, hasEverHadData, listLocalFoodLogs, patchLocalProfileGoals } from '#app/lib/local-store';
import { isOnboardingGateExempt, resolveOnboardingGate, type OnboardingGateInput } from '#app/lib/onboarding-gate';
import { noteOnboardingGateRun, shouldAskOnboardingGateAt } from '#app/lib/onboarding-gate-facts';
import { writeHomeHint } from '#app/lib/home-entry';
import AppWrapper from '#app/components/app-wrapper';
import { AppLoading } from '#app/components/app-loading';
import { OutboxSyncController } from '#app/components/outbox-sync-controller';
import { SyncController } from '#app/components/sync-controller';
import { MicronutrientBackfillController } from '#app/components/micronutrient-backfill-controller';
import { ErrorFallback } from '#app/components/route-error-boundary';
import { useSyncSession } from '#app/components/sync-status';
import { getSyncSessionSnapshot } from '#app/lib/sync/sync-session';
import { isSignOutRunning } from '#app/lib/sync/sign-out-progress';
import { hasSyncBaselineEntities, isDeviceLocked } from '#app/lib/sync/sync-state';
import { resolveSignInDestination } from '#app/lib/sign-in-flow';
import { PublicShell } from '#app/components/public-shell';
import { StrangerNote, strangerNoteVariantForPath } from '#app/components/stranger-note';
import { useInstancePolicy } from '#app/hooks/use-public-config';
import { shellForGate } from '#app/lib/personal-shell';
import { useSettleAppNavigation } from '#app/hooks/use-app-navigate';
import { useLeaveWhenAnotherTabSignsOut } from '#app/hooks/use-leave-when-another-tab-signs-out';
import { recordPlanGateHold, shouldHoldStartForPlanGate } from '#app/lib/plans/plan-gate-hold';
import {
  getPlanGateFactsSnapshot,
  notePlanGateRenderedPath,
  planGateAt,
  refreshPlanGateFacts,
  requestPlanGateCheck,
  resolvePlanGateForNavigation,
  shouldCheckPlanGate,
  subscribePlanGateFacts,
} from '#app/lib/plans/plan-gate-facts';
import {
  consentGateAt,
  getConsentGateFactsSnapshot,
  refreshConsentGateFacts,
  rereadAfterConsentRefusal,
  resolveConsentGateForNavigation,
  subscribeConsentGateFacts,
  type ConsentGateFacts,
} from '#app/lib/health-consent/consent-gate-facts';
import { getConsentRefusalCount, subscribeConsentRefusals } from '#app/lib/health-consent/health-consent';

/**
 * The onboarding gate, which is purely local (M128 spec 03), after it the
 * consent to health data, and after that the paywall (both 2026-09-28), which
 * the comment above their branch below describes.
 * The account-scoped server → device migration gate that
 * used to sit in front of it is gone with the account system itself: there is
 * no `users` table, no session, and no server-side health data left to migrate,
 * so there is no server loader on this layout at all any more.
 *
 * A visitor who hasn't finished onboarding is sent to `/welcome` — unless
 * the local store already holds a food log (a device that pre-dates the local
 * `onboardingCompletedAt` stamp), in which case we self-heal by stamping local
 * completion so nobody is ever trapped in the flow. `/welcome`, not
 * `/onboarding`: the wizard is one of the two doors that screen offers, and
 * the other one is for the returning user whose profile has not arrived yet
 * (M183 spec 02).
 *
 * The third branch is `/recover` (M123 spec 01). An empty local store is NOT
 * proof of a fresh install: the load/autosave race documented in
 * `local-store/persist.ts` empties the tables partition while the values
 * partition survives, and the `firstDataAt` marker lives in that surviving
 * partition. So before the wizard, this gate asks the marker whether this
 * device has ever held data — and if it has, and the tables are now completely
 * empty, it blocks on the recovery screen instead of presenting a wipe as a
 * first run. The decision itself is pure and lives in `#app/lib/onboarding-gate`.
 *
 * Both passing branches also refresh the home hint (`#app/lib/home-entry`) —
 * the device-local cookie `/` reads to send a returning visitor straight into
 * the app. Writing it HERE, on every app visit, is what keeps it inside
 * WebKit's 7-day cap for anyone who actually uses openplate; the gate that
 * lets you through is by definition the moment "this device is in the app"
 * became true, which is why the two live in one place.
 *
 * Four routes are exempt. `/settings/preferences` is the documented way out of
 * the instance default language, so it has to be reachable before the wizard
 * rather than behind it. `/settings/sync` is where an emailed invite link
 * lands, and the redirect dropped the URL fragment that carried the invite
 * token. `/welcome` and `/sign-in` are this gate's own destinations. All four
 * are listed in `isOnboardingGateExempt`.
 *
 * @throws a redirect to `/recover` when this device has held data before but
 *   its tables are now empty, and to `/welcome` when onboarding is simply
 *   pending with no prior data to self-heal from.
 */
export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  // THE ROUTES THIS GATE NEVER REDIRECTS: `/settings/preferences`, the way out
  // of the instance's default language, `/settings/account` and
  // `/settings/sync`, where an emailed link lands, `/settings/about`, which the
  // landing footer links to, and the gate's own destinations. See
  // `isOnboardingGateExempt`.
  //
  // IT USED TO RETURN HERE (M204 spec 09). Returning early made every exempt
  // page wear the app shell, because the layout had no answer to render
  // anything else from. The path fact is now an INPUT instead, and the gate
  // answers `exempt` for a visitor with no diary on one of those pages; the
  // three kinds an exempt path can produce are all handled below without a
  // single redirect, exactly as the early return guaranteed.
  const isExemptPath = isOnboardingGateExempt(new URL(request.url).pathname);
  const profile = await getLocalProfileGoals();
  const hasProfile = profile !== null;
  const hasCompletedOnboarding = profile?.onboardingCompletedAt != null;
  // Listing the logs parses and sorts every row, and it is the only expensive
  // input here — but it cannot change the outcome once onboarding is stamped,
  // because the resolver's first branch returns before `logCount` is read. So
  // the hot path (every app boot of an onboarded device) skips it entirely.
  //
  // AN EXEMPT PATH SKIPS IT TOO (M204 spec 09), and that is the requirement
  // that no diary read runs for a stranger: the listing is the one read here
  // that asks the diary for its contents, and `resolveForExemptPath` cannot
  // reach a different answer from it than from the marker below, which any
  // written log has already set. What is left are two reads that no diary need
  // exist for, a profile row that is `null` on a fresh device and a boolean.
  const logCount = isExemptPath || (hasProfile && hasCompletedOnboarding) ? 0 : (await listLocalFoodLogs()).length;
  // THE SNAPSHOT, READ SYNCHRONOUSLY. On a cold boot it says `isResuming`,
  // because `SyncController` (which settles it) is rendered by this layout and
  // therefore has not mounted yet. That is not a race to paper over: it is the
  // honest state, and the gate answers `wait` for it.
  const session = getSyncSessionSnapshot();
  const gateInput: OnboardingGateInput = {
    hasProfile,
    hasCompletedOnboarding,
    logCount,
    hasEverHadData: await hasEverHadData(),
    // FROM `localStorage`, SYNCHRONOUSLY, and that is the point: it is the one
    // input here that an IndexedDB eviction cannot take (M224).
    hasSyncBaseline: session.account !== null && hasSyncBaselineEntities({ accountId: session.account.id }),
    hasSyncAccount: session.account !== null,
    isResumingSession: session.isResuming,
    // THE LOCK (M201 spec 02). Read synchronously from `localStorage`, which is
    // why it is a marker and not the instance policy: this layout has no server
    // loader, so it cannot learn its instance's mode before it has to decide,
    // and it must decide offline too. The marker is written at sign-out, where
    // the policy IS known.
    isDeviceLocked: isDeviceLocked(),
    isExemptPath,
  };
  const outcome = resolveOnboardingGate(gateInput);
  // WHAT THE NEXT PLAIN NAVIGATION NEEDS (M265/03). `shouldRevalidate` below
  // cannot read IndexedDB, so this run leaves behind whether the gated order
  // has let this device through. Until it has, a navigation out of an exempt
  // page runs this loader again, which is what sends a buyer from the return
  // screen to the questionnaire and not past it.
  noteOnboardingGateRun(gateInput);

  // NOT A REDIRECT. This layout renders the loading screen and mounts the
  // controller that reopens the session, then revalidates. A redirect here
  // would unmount the only thing that can settle the question.
  if (outcome.kind === 'wait') return { gateKind: 'wait' as const, isExemptPath };
  // A STRANGER ON A PAGE THAT IS OPEN TO THEM. No redirect, and no app shell
  // either: the component below draws the public chrome for this kind. Only an
  // exempt path can produce it, so no gated route can reach this line.
  if (outcome.kind === 'exempt') return { gateKind: 'exempt' as const, isExemptPath };
  if (outcome.kind === 'recover') throw redirect('/recover');
  // SIGNED IN WITH NO DIARY: the questionnaire, not the door. This is what a
  // freshly joined account hits on its first full navigation, and sending it
  // to `/welcome` asked somebody to sign in who just had (M192/06).
  if (outcome.kind === 'onboard') throw redirect(resolveSignInDestination({ gate: 'onboard' }));
  // NOT `/onboarding` any more (M183 spec 02). A device with no local profile
  // is not necessarily a new person: a returning user's profile row rides in
  // the encrypted sync snapshot and lands only after they sign in. `/welcome`
  // is where that question gets asked instead of assumed.
  if (outcome.kind === 'welcome') throw redirect('/welcome');
  if (outcome.kind === 'self-heal') await patchLocalProfileGoals({ onboardingCompletedAt: Date.now() });
  writeHomeHint();
  // THE PAYWALL, SECOND (2026-09-28). Only a device that the onboarding gate
  // lets into the app is asked, and only on an instance that sells plans. An
  // exempt page (the plan itself, the export, the account, the privacy
  // switches) is never asked, and a fact that cannot be read never locks: see
  // `#app/lib/plans/plan-gate` for the rule and `plan-gate-facts` for why
  // this waits for the network once per session and never again.
  //
  // ON A COLD BOOT THE SESSION IS STILL REOPENING here, exactly as the
  // snapshot comment above says, so there is no account yet and this answers
  // open. What happens next is the hold below: a device the paywall locked
  // last time waits on the splash for the session, and everybody else gets
  // the page at once while `PlanGateWatcher` asks again once the account and
  // the facts have arrived.
  //
  // ONLY A NAVIGATION IS DECIDED. A run for the page already on screen (an
  // action on it, a session settling) is left alone, or the last free scan's
  // own action would replace the review of that plate with the plan page. See
  // `shouldCheckPlanGate`.
  //
  // THE CONSENT TO HEALTH DATA, BEFORE THE PAYWALL (2026-09-28). On an
  // instance that asks every account for it, an account that never agreed to
  // the wording it asks for now is sent to `/consent` from every page but the
  // export, the account page and the consent screen itself, administrators
  // included. It comes first, so a locked account agrees first and meets the
  // plan page after; `/consent` is exempt from the paywall for the same
  // reason. Unknown never asks: see `#app/lib/health-consent/consent-gate`.
  //
  // ONE DECISION FOR BOTH DOORS. `shouldCheckPlanGate` spends the one-time
  // request the watchers below make, so it is asked once and its answer
  // covers both gates; `ConsentGateWatcher` asks through the same request.
  const url = new URL(request.url);
  const pathname = url.pathname;
  if (shouldCheckPlanGate(pathname)) {
    const consentGate = await resolveConsentGateForNavigation({ pathname, search: url.search });
    if (consentGate.kind === 'consent') throw redirect(consentGate.destination);
    const planGate = await resolvePlanGateForNavigation({ pathname });
    if (planGate.kind === 'paywall') throw redirect(planGate.destination);
  }
  // THE COLD START OF A DEVICE THE PAYWALL LOCKED LAST TIME (M265 spec 10).
  // The answer above was open only because the session has not reopened, and
  // drawing the page now is what showed a locked person the diary for about a
  // second before the plan page. So the page is not drawn: the layout keeps
  // the boot splash up, `PlanGateHold` asks both gates again once the session
  // has settled, and they answer with the account in hand. Only a device whose
  // marker says it may be locked is held, see `plan-gate-hold.ts`, so a
  // person with a working plan gets the diary exactly as soon as before.
  if (await shouldHoldStartForPlanGate({ pathname })) return { gateKind: 'plan-pending' as const, isExemptPath };
  return { gateKind: 'pass' as const, isExemptPath };
}
clientLoader.hydrate = true as const;

/**
 * The app's boot screen.
 *
 * This layout has no server loader at all, so the initial hydration render
 * waits on the client one before any child route paints — and because this is
 * the OUTERMOST route in the tracker with a hydrating `clientLoader`, React
 * Router shows THIS fallback rather than any leaf route's, for every one of
 * `/diary`, `/scan`, `/add`, `/trends` and `/settings/*`. The leaf fallbacks
 * below it still exist and still matter (a leaf's own client loader can run
 * again later); this one is the first-paint screen, and only on first paint —
 * a client-side nav never re-renders a `HydrateFallback`.
 *
 * IT IS ONLY HALF OF THE NO-FLASH STORY, and the first version of M204 spec 09
 * claimed it was all of it. This fallback covers the frames before the client
 * loader RESOLVES, and it draws neither shell, which is correct. What it
 * cannot cover is the answer that loader gives on a cold boot: the session
 * snapshot reports `isResuming` before `SyncController` has mounted, so the
 * first answer for everybody, stranger included, is `wait`. A browser walk
 * measured about 240 ms of sidebar and device chip on `/settings/preferences`
 * because that `wait` was drawn as the app shell. The mapping in
 * `#app/lib/personal-shell` is what covers it, by giving `wait` on an exempt
 * path its own chrome: the same loading screen this fallback shows.
 */
export function HydrateFallback() {
  const { t } = useTranslation();
  return <AppLoading label={t('chrome.loading')} />;
}

// Onboarding-gate data only flips via an action (the onboarding form, or this
// loader's own self-heal on first entry into the layout — never a revalidation
// of an already-mounted route). A plain GET nav's parent `.data` fetch fails
// unhandled offline, so skip it; keep default revalidation after a submission.
// The one plain navigation that does run it is the way out of an exempt page
// for a device the gate has not let through yet, see the second branch.
export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs): boolean {
  // THE GATE RE-ASKING ITSELF. When the loader answered `wait`, the layout
  // revalidates once the session has settled, and a revalidation keeps the
  // same url. That cannot be the plain GET nav the rule below suppresses,
  // which is by definition a nav to a DIFFERENT url — so this branch buys the
  // second look without giving back the offline failure it was added to avoid.
  if (currentUrl.href === nextUrl.href) return true;
  // THE WAY OUT OF AN EXEMPT PAGE, BEFORE ONBOARDING (M265/03). A buyer who
  // chose a plan first enters this layout at the order page, which is exempt,
  // and the return screen's link walked them into the diary without the gate
  // being asked, so they never met the questionnaire. Until a run of the
  // loader has let this device through, every navigation to a guarded page
  // runs it again, and the gate answers. It is asked before the consent and
  // the paywall below, in the order the loader asks all three, and it costs
  // no request of its own: the onboarding gate reads only the device.
  if (shouldAskOnboardingGateAt({ pathname: nextUrl.pathname })) return true;
  // A TAP ONTO A LOCKED PAGE runs the loader, so the paywall above can send it
  // to the plan page. Decided from the facts already held, synchronously and
  // without the network, which is why every other plain navigation keeps
  // skipping the loader as before. The same holds for a page the consent
  // gate would ask on, from the export or the account page.
  if (consentGateAt({ pathname: nextUrl.pathname, search: nextUrl.search }).kind === 'consent') return true;
  if (planGateAt({ pathname: nextUrl.pathname }).kind === 'paywall') return true;
  return formMethod ? defaultShouldRevalidate : false;
}

/** The slice of a leaf route's loader data that carries its own dynamic `backTo`. */
const leafBackToSchema = z.object({ backTo: z.string() });

/**
 * Layout for the food-tracker routes (/diary, /scan, /add, /settings/*): the
 * app chrome plus device-local boot housekeeping. The tracker belongs to
 * whoever holds the device (M128 spec 03); the one lock is the paywall, and
 * only on an instance that sells plans (see `clientLoader`).
 */
export default function PersonalLayout() {
  const { t } = useTranslation();
  const { gateKind, isExemptPath } = useLoaderData<typeof clientLoader>();
  const { strangerSeesThePublicShell } = useInstancePolicy();
  const { pathname } = useLocation();
  // THE HISTORY STACK, MOUNTED ONCE. Records what pathname sits at each history
  // index and settles a pop that landed on the right screen with the wrong
  // query. This is what makes the Back gesture in the installed app mean "up"
  // rather than "replay every step", see `#app/hooks/use-app-navigate` for the
  // rules and the four worked walks. It sits ABOVE every early return below so
  // the note is kept even while the gate is still deciding, and it is here
  // rather than in the root because the public shell keeps "earlier" as the
  // right meaning of Back.
  useSettleAppNavigation();
  useRevalidateWhenTheSessionEnds();
  useLeaveWhenAnotherTabSignsOut();
  useNoteRenderedPathForThePaywall(pathname);
  const matches = useMatches();
  const leafMatch = matches[matches.length - 1];
  // SAFETY: every route under this layout declares a `handle` matching
  // `BaseHandle` (all of its fields are optional), and React Router types
  // `handle` as `unknown` because it cannot see those declarations.
  const handle = leafMatch?.handle as BaseHandle;
  // A leaf route's loader can return its own `backTo` (e.g. the entry detail
  // page routing back to the day its entry belongs to) — that takes
  // precedence over the route's static `handle.backTo`.
  const backTo = leafBackToSchema.safeParse(leafMatch?.loaderData).data?.backTo ?? handle?.backTo;
  // `titleKey` wins where a route has been through string extraction (M129/05);
  // `title` remains the English fallback for the ones that haven't.
  const title = handle?.titleKey ? t(handle.titleKey) : handle?.title;

  // THE KIND-TO-SHELL MAPPING. The rules and their order live in
  // `#app/lib/personal-shell`, where a test can reach them; this is the only
  // place that turns the answer into elements. `isExemptPath` comes from the
  // LOADER, so the mapping reads the same path fact the gate read rather than
  // a second reading of the URL.
  const shell = shellForGate({ gateKind, isExemptPath, strangerSeesThePublicShell });

  if (shell === 'public') {
    return (
      <PublicShell title={title}>
        {/* `pathname` and not the loader's path fact, because this picks a
            SENTENCE per page rather than deciding the chrome. */}
        <StrangerNote variant={strangerNoteVariantForPath(pathname)} />
        <Outlet />
      </PublicShell>
    );
  }

  // NEITHER SHELL WHILE THE ANSWER IS STILL COMING. The screen is the same one
  // `HydrateFallback` shows, deliberately: a cold boot goes fallback, then
  // this, then the answer, and a person sees one loading screen throughout.
  // The app shell is not allowed around it on an exempt path because the
  // cold-boot `wait` is what every stranger gets first, and drawing the
  // sidebar for it is the 240 ms flash this branch exists to remove.
  //
  // BOTH CHILDREN ARE LOAD-BEARING. `SyncController` is what ends the wait,
  // and unmounting it here would leave the wait for ever; `SessionResumeGate`
  // is what revalidates once the session has settled, and `PlanGateHold` is
  // the same screen for a cold start the paywall holds, which also asks the
  // gates to decide when it revalidates.
  if (shell === 'loading') {
    return (
      <>
        <SyncController />
        {gateKind === 'plan-pending' ?
          <PlanGateHold />
        : <SessionResumeGate />}
      </>
    );
  }

  return (
    <AppWrapper title={title} backTo={backTo} isWideColumn={handle?.isWideColumn}>
      {/* Flushes queued offline writes on app start / reconnect / focus; renders nothing. */}
      <OutboxSyncController />
      {/* Drives E2EE sync on boot / reconnect / after local writes; renders
          nothing, and attaches nothing at all unless `CORE_URL` is set.
          MOUNTED EVEN WHILE WAITING, because it is what ends the wait. */}
      <SyncController />
      {/* Asks LowCarbCheck once, in the background, for the vitamins of old
          entries whose food had none when they were logged; renders nothing. */}
      <MicronutrientBackfillController />
      {/* Asks the consent gate again once the account and the instance's
          consent version arrive; renders nothing. */}
      <ConsentGateWatcher />
      {/* Asks the paywall again once the account and its plan facts arrive;
          renders nothing. */}
      <PlanGateWatcher />
      {gateKind === 'wait' ?
        <SessionResumeGate />
      : <Outlet />}
    </AppWrapper>
  );
}

/**
 * Asks the gate again the moment a session ENDS under the app's feet.
 *
 * WHY IT IS NEEDED (0.10.3). A session the SERVER ends, a revoked token
 * family, a suspension, used to change nothing on screen: the diary carries
 * on rendering from the local store, because it is device data and does not
 * need a session. On a managed instance that is precisely wrong. `sync-actions`
 * now locks the device on that refusal (`endSessionRefused`), and this is what
 * makes the lock take effect without a reload: `clientLoader` above reads the
 * marker synchronously and its `isDeviceLocked && !hasSyncAccount` branch sends
 * the person to `/welcome`, which is the screen with the door.
 *
 * ON THE TRANSITION ONLY, not on `account === null`. That is also the state of
 * every device that has never signed in, and revalidating for it would re-run
 * the gate on every boot of an open instance for nothing.
 */
function useRevalidateWhenTheSessionEnds(): void {
  const session = useSyncSession();
  const revalidator = useRevalidator();
  const hadAccount = useRef(session.account !== null);

  useEffect(() => {
    const hasAccount = session.account !== null;
    const ended = hadAccount.current && !hasAccount;
    hadAccount.current = hasAccount;
    if (!ended) return;
    // A sign-out the person asked for ends the session as its first step, and
    // it finishes with a hard navigation. Asking the gate now would race the
    // lock and could flash `/welcome` before that navigation.
    if (isSignOutRunning()) return;
    if (revalidator.state !== 'idle') return;
    void revalidator.revalidate();
  }, [session.account, revalidator]);
}

/**
 * Tells the paywall which page this layout has on screen, and that it has
 * none once it unmounts. The loader decides navigations and leaves this page
 * alone (`shouldCheckPlanGate`).
 */
function useNoteRenderedPathForThePaywall(pathname: string): void {
  useEffect(() => {
    notePlanGateRenderedPath(pathname);
  }, [pathname]);
  useEffect(() => () => notePlanGateRenderedPath(null), []);
}

/** The server snapshot of the plan facts: none, ever, so a server render can never lock anything. */
function getServerPlanGateFacts(): null {
  return null;
}

/**
 * Keeps the paywall's facts read, and asks the gate again the moment the first
 * facts for an account arrive.
 *
 * WHY IT IS NEEDED. On a document load the session is still reopening when
 * `clientLoader` runs, so the loader has no account to ask about and answers
 * open (see the snapshot comment there). The page is drawn, the session
 * reopens, and only then can the facts be read. This is what reads them,
 * keyed on the ACCOUNT ID and never on a value fixed at mount (the pulse
 * tile's defect, 2026-09-12), and what revalidates when they say the page on
 * screen is locked: the loader then answers with the redirect.
 *
 * ONCE PER ACCOUNT, not on every change. A later change is picked up at the
 * next navigation instead, by `shouldRevalidate`. That is deliberate: the
 * last free scan is spent on the review screen, and sending the person away
 * from the plate they just scanned would lose it.
 *
 * It also refreshes stale facts in the background on every navigation and
 * when the tab is shown again, so a lapse or a purchase elsewhere is seen at
 * the next tap without a wait.
 */
function PlanGateWatcher(): null {
  const session = useSyncSession();
  const accountId = session.account?.id ?? null;
  // `null` until a real account view has been read. Deciding on the
  // placeholder would settle the question on facts nobody has read yet.
  const hasReadAccount = session.account !== null && session.account.dailyAiLimit !== null;
  const facts = useSyncExternalStore(subscribePlanGateFacts, getPlanGateFactsSnapshot, getServerPlanGateFacts);
  const { pathname } = useLocation();
  const revalidator = useRevalidator();
  const settledFor = useRef<number | null>(null);

  useEffect(() => {
    if (accountId === null) return;
    void refreshPlanGateFacts();
  }, [accountId, pathname]);

  // THE MARKER THE NEXT COLD START READS (M265 spec 10), kept in step with
  // every standing this watcher sees: a new read, and every change to the
  // account, such as the last free scan the AI proxy counted down to zero.
  useEffect(() => {
    if (session.account === null) return;
    recordPlanGateHold({ account: session.account, held: facts, now: new Date() });
  }, [session.account, facts]);

  useEffect(() => {
    if (accountId === null) return;
    const refreshWhenShown = (): void => {
      if (document.visibilityState === 'visible') void refreshPlanGateFacts();
    };
    document.addEventListener('visibilitychange', refreshWhenShown);
    return () => document.removeEventListener('visibilitychange', refreshWhenShown);
  }, [accountId]);

  useEffect(() => {
    if (accountId === null || !hasReadAccount) return;
    if (facts === null || facts.accountId !== accountId) return;
    if (settledFor.current === accountId) return;
    if (planGateAt({ pathname }).kind === 'open') {
      settledFor.current = accountId;
      return;
    }
    // A revalidation already running will run the loader anyway; this effect
    // runs again when it settles.
    if (revalidator.state !== 'idle') return;
    settledFor.current = accountId;
    // The loader leaves the page on screen alone unless asked, and this is
    // the one time it is asked.
    requestPlanGateCheck();
    void revalidator.revalidate();
  }, [accountId, hasReadAccount, facts, pathname, revalidator]);

  return null;
}

/** The server snapshot of the consent facts: none, ever, so a server render can never ask anything. */
function getServerConsentGateFacts(): ConsentGateFacts | null {
  return null;
}

/** The server snapshot of the refusal count: none, so a server render never reacts to one. */
function getServerConsentRefusalCount(): number {
  return 0;
}

/**
 * Keeps the consent gate's facts read, and asks the gate again the moment the
 * first facts for an account arrive.
 *
 * WHY IT IS NEEDED, and why it is `PlanGateWatcher`'s twin. On a document load
 * the session is still reopening when `clientLoader` runs, so the loader has
 * no account to ask about and answers open. The page is drawn, the session
 * reopens, and only then can the instance's consent version be read. This is
 * what reads it, keyed on the ACCOUNT ID, and what revalidates when the page
 * on screen is one the gate would ask on: the loader then answers with the
 * redirect to `/consent`.
 *
 * ONCE PER ACCOUNT, AND ONCE MORE PER REFUSAL. A wording that changes later is
 * asked at the next navigation, by `shouldRevalidate`, never in the middle of
 * a page, with one exception: the core refusing a data route for want of the
 * consent (`403 health-consent-required`, 2026-09-29). A sync cycle or a scan
 * that meets it has already been stopped, so there is nothing on the page left
 * to protect, and the facts the gate holds are the ones the service has just
 * called wrong. Each refusal reads both facts again and lets the decision below
 * run once more; on an exempt page (the export, the account page, the consent
 * screen) it answers open and nothing moves.
 */
function ConsentGateWatcher(): null {
  const session = useSyncSession();
  const accountId = session.account?.id ?? null;
  // `role === null` is the placeholder before the account view is read, which
  // says nothing about a consent.
  const hasReadAccount = session.account !== null && session.account.role !== null;
  const facts = useSyncExternalStore(subscribeConsentGateFacts, getConsentGateFactsSnapshot, getServerConsentGateFacts);
  const refusals = useSyncExternalStore(subscribeConsentRefusals, getConsentRefusalCount, getServerConsentRefusalCount);
  const { pathname, search } = useLocation();
  const revalidator = useRevalidator();
  const settledFor = useRef<number | null>(null);
  // FROM ZERO, so a refusal met while this layout showed its loading screen
  // (which mounts the sync controller and not this watcher) is still answered
  // once the watcher mounts. A spare read at worst.
  const answeredRefusals = useRef(0);

  useEffect(() => {
    if (accountId === null || !hasReadAccount) return;
    void refreshConsentGateFacts();
  }, [accountId, hasReadAccount, pathname]);

  // THE CORE SAID NO. Forget the verdict this account settled on, then read
  // the account and the handshake again; the facts arriving run the decision
  // below, which now has a verdict to reach.
  useEffect(() => {
    if (accountId === null || refusals === answeredRefusals.current) return;
    answeredRefusals.current = refusals;
    settledFor.current = null;
    void rereadAfterConsentRefusal();
  }, [accountId, refusals]);

  useEffect(() => {
    if (accountId === null || !hasReadAccount || facts === null) return;
    if (settledFor.current === accountId) return;
    if (consentGateAt({ pathname, search }).kind === 'open') {
      settledFor.current = accountId;
      return;
    }
    // A revalidation already running will run the loader anyway; this effect
    // runs again when it settles.
    if (revalidator.state !== 'idle') return;
    settledFor.current = accountId;
    // The loader leaves the page on screen alone unless asked, and this is
    // the one time it is asked. The request is the plan gate's, shared: the
    // loader decides both gates on it, consent first.
    requestPlanGateCheck();
    void revalidator.revalidate();
  }, [accountId, hasReadAccount, facts, pathname, search, revalidator]);

  return null;
}

/**
 * The screen a returning device sees for the moment its session takes to
 * reopen, and the one thing it does when that moment ends.
 *
 * WHY A SCREEN AND NOT A REDIRECT (M192/06). A cached session survives a
 * reload now, but it is reopened asynchronously, and until it has been the
 * device looks exactly like one that has never signed in. Deciding then sent a
 * person who had joined minutes earlier to `/welcome`, where they were offered
 * a sign-in for the account they were already signed into.
 *
 * It revalidates rather than navigating, so the gate above answers a second
 * time with the settled facts and every branch of it stays in one place. The
 * effect fires once: after the revalidation the loader no longer answers
 * `wait`, so this component unmounts.
 */
function SessionResumeGate() {
  const { t } = useTranslation();
  const session = useSyncSession();
  const revalidator = useRevalidator();

  useEffect(() => {
    if (session.isResuming) return;
    if (revalidator.state !== 'idle') return;
    void revalidator.revalidate();
  }, [session.isResuming, revalidator]);

  return <AppLoading label={t('chrome.loading')} />;
}

/**
 * The boot splash a cold start sees while the paywall holds it, and the one
 * thing it does when the session has settled (M265 spec 10).
 *
 * THE SAME SCREEN as `HydrateFallback` and `SessionResumeGate`, so a held start
 * is one splash from the first paint to the plan page, with no page drawn
 * under it. That is the whole point: the diary is not mounted until the gates
 * have answered with the account in hand.
 *
 * IT ASKS THE GATES, where `SessionResumeGate` only revalidates. The layout
 * notes this address as the page on screen, and the loader leaves the page on
 * screen alone unless asked (`shouldCheckPlanGate`). So this asks first
 * (`requestPlanGateCheck`), and the revalidation decides both gates in their
 * order: the consent first, then the paywall, which waits for its first read
 * for at most `PLAN_GATE_READ_TIMEOUT_MS` and opens when that read fails.
 * Afterwards the loader no longer answers `plan-pending`, because the session
 * is no longer reopening, so this unmounts.
 */
function PlanGateHold() {
  const { t } = useTranslation();
  const session = useSyncSession();
  const revalidator = useRevalidator();

  useEffect(() => {
    if (session.isResuming) return;
    if (revalidator.state !== 'idle') return;
    requestPlanGateCheck();
    void revalidator.revalidate();
  }, [session.isResuming, revalidator]);

  return <AppLoading label={t('chrome.loading')} />;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const title = isRouteErrorResponse(error) && error.status === 404 ? t('errors.notFoundTitle') : t('errors.title');
  return (
    <AppWrapper title={title}>
      <ErrorFallback error={error} homeTo="/diary" homeLabel={t('errors.backToDiary')} boundary="personal-layout" />
    </AppWrapper>
  );
}
