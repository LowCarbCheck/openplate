/**
 * `/admin` — the layout, and the one decision it makes.
 *
 * ── The role is read BEFORE anything is fetched ──────────────────────────
 *
 * Not because the server would leak anything (it answers `403` to everybody
 * else), but because a page that asks first and renders the refusal afterwards
 * shows a loading state, then an error, to the many people who are simply not
 * administrators. The session already carries `role`. Reading it costs nothing
 * and gets the right screen first time.
 *
 * ── `account === null` is not yet an answer ──────────────────────────────
 *
 * It is also what a reload looks like for the half second the cached session
 * takes to reopen. Deciding "not an administrator" from it would say something
 * false, on every reload, to the one person it is most alarming to. The
 * snapshot's `isResuming` is what tells the two apart, and it is settled by
 * `SyncController` on every path — including the offline one, where the cache
 * is kept and the session still does not open.
 *
 * ── Neither is `role === null` ────────────────────────────────────────────
 *
 * A signed-in session (`account !== null`) can still have a `role` of `null`:
 * `openSyncSession` (`sync-session.ts`) publishes that whenever the auth
 * client is still carrying its PENDING placeholder rather than a real
 * `AccountView` — "not read yet", never a guessed `'member'` (0.10.1 walk
 * defect 2: an administrator was shown this card, with no `/v1/admin/*`
 * request at all, because a stale build's fallback invented that answer).
 * This is the THIRD loading state, distinct from `isResuming`: the vault is
 * open and the session is real, only the role has not arrived. It refreshes
 * once and renders the same loading copy `isResuming` does; the deny card
 * below is reached only once `role` is the known `'member'`.
 *
 * ── The frame: the heading and its one action, the counts, then the tabs ─
 *
 * Once the role is granted, this layout draws the instance's four counts and a
 * bar of up to five tabs (`admin-tabs.tsx`). The counts sit ABOVE the
 * tabs because they describe the instance rather than whichever list is open,
 * and they are read here once rather than once per tab.
 *
 * "Invite someone" sits beside the heading rather than on a tab. It was on two
 * of them, alone in a wide empty band that pushed the list down, and inviting
 * somebody is a thing an operator does from wherever they happen to be, not a
 * property of whichever list is open.
 *
 * ── Nothing in the frame moves once it is drawn ──────────────────────────
 *
 * Two answers arrive after the session does: the instance descriptor, which
 * says whether the reports tab exists, and the counts. The frame used to draw
 * without either and then take both in, so a fifth tab appeared and pushed its
 * neighbour along or onto a new row, and the counts appeared and pushed the
 * tabs and the list down. Now the frame waits for the descriptor behind the
 * same loading line the role check shows, and the counts keep their box from
 * the first paint (`stats-row.tsx`). The descriptor is one cached read per
 * tab, usually answered before the session is.
 *
 * ── Client-only past the loader ──────────────────────────────────────────
 *
 * The loader answers one question, "does this instance have a server at all",
 * and 404s when it does not. Everything else happens in the browser against
 * that server: this app's own server never sees an administrator's token and
 * has no admin endpoints of its own.
 */
import { useCallback, useEffect, useState } from 'react';
import { Outlet, useLoaderData, useLocation } from 'react-router';
import type { ShouldRevalidateFunctionArgs } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';
import type { MetaFunction } from 'react-router';

import { CONFIG } from '#app/config';
import { AdminTabs } from '#app/components/admin/admin-tabs';
import { Link } from '#app/components/link';
import { Button } from '#app/components/ui/button';
import { NotAnAdministratorCard } from '#app/components/admin/not-an-administrator';
import { StatsRow } from '#app/components/admin/stats-row';
import { PageColumn } from '#app/components/page-frame';
import { ADMIN_HANDLE } from '#app/lib/admin/admin-handle';
import { currentAdminClient } from '#app/lib/admin/admin-session';
import { hasFeedbackConsole } from '#app/lib/admin/feedback-console';
import { useServerInstanceRead } from '#app/hooks/use-server-instance';
import type { AdminStats } from '#app/lib/admin/admin-wire';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { useSyncSession } from '#app/components/sync-status';
import { refreshSyncAccount } from '#app/lib/sync/sync-actions';
import type { SyncSessionSnapshot } from '#app/lib/sync/sync-session';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.admin') }];

export const handle = ADMIN_HANDLE;

/**
 * A change of the SEARCH on a page under here (the people list's view, sort,
 * label and query, the invitations' status) is not a reason to ask the server
 * anything. The loader below answers one constant question, and declining here
 * is what keeps a keystroke in the people search from becoming a request, and
 * from lighting the progress bar for the length of one.
 */
export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs): boolean {
  if (formMethod) return defaultShouldRevalidate;
  if (currentUrl.pathname === nextUrl.pathname) return false;
  return defaultShouldRevalidate;
}

/** @throws a 404 Response on an instance with no server configured, where nobody has an account to administer. */
export function loader() {
  const syncServerUrl = CONFIG.sync.syncServerUrl;
  if (syncServerUrl === null) throw new Response('Not Found', { status: 404 });
  return { syncServerUrl };
}

/**
 * What this layout puts on screen, for a given snapshot. Pure, and exported
 * so the four branches are a unit test each rather than a rendered page each
 * (`useSyncSession`'s `getServerSnapshot` is a hardcoded constant by design —
 * see `sync-session.ts` — so a full render can never exercise anything BUT
 * the signed-out state; the decision has to live somewhere a test can reach
 * it directly).
 *
 * THREE LOADING STATES, ONE DENIAL:
 *  - `'resuming'`: `SyncController` may still be reopening a cached session.
 *  - `'unknown-role'`: a real, signed-in session whose `role` has not been
 *    read yet (`null` — never a guessed `'member'`, per `openSyncSession`).
 *    This is the state the 0.10.1 walk defect 2 collapsed into `'denied'`.
 *  - `'denied'`: reached ONLY once `role` is the known `'member'`, or there
 *    is genuinely no session.
 *  - `'granted'`: the known `'admin'`.
 */
export function resolveAdminViewState(
  session: Pick<SyncSessionSnapshot, 'isResuming' | 'account'>,
): 'resuming' | 'unknown-role' | 'denied' | 'granted' {
  if (session.isResuming) return 'resuming';
  const account = session.account;
  if (account !== null && account.role === null) return 'unknown-role';
  if (account === null || account.role !== 'admin') return 'denied';
  return 'granted';
}

export default function AdminLayout() {
  // Read for its side effect on the loader: this route does not exist unless
  // the instance has a server, and the loader is what enforces that.
  useLoaderData<typeof loader>();
  const session = useSyncSession();
  const view = resolveAdminViewState(session);

  // Signed in, role not read yet — ask once. A no-op without a vault, and
  // idempotent once `role` lands (the dependency below stops firing).
  useEffect(() => {
    if (view === 'unknown-role') void refreshSyncAccount();
  }, [view]);

  // The two loading states share one screen: `isResuming` and an unread role
  // on an already-open session are the same fact from the person's side —
  // "wait, this is not settled yet" — and neither may fall through to the
  // deny card below (0.10.1 walk defect 2).
  if (view === 'resuming' || view === 'unknown-role') return <ConsoleLoading />;

  if (view === 'denied') {
    return (
      <PageColumn width="reading">
        <NotAnAdministratorCard />
      </PageColumn>
    );
  }

  return <AdminChrome />;
}

/**
 * The console around the tabs: the title, the counts, the tab bar, and
 * whichever tab is open.
 *
 * ── The counts live HERE, above the tabs ─────────────────────────────────
 *
 * They describe the instance, not a list, so they belong to the frame rather
 * than to the people tab, and reading them once in the layout is also one
 * request instead of one per tab an operator opens.
 *
 * ── They still cannot break the page ─────────────────────────────────────
 *
 * A failed `/stats` leaves `stats` at `null`, and the row keeps its box with
 * nothing drawn in it. The page survived a failed read when this lived on the
 * people tab, and it has to here, where a throw would take every tab down
 * instead of one.
 *
 * ── It stays contained, as a local guard ─────────────────────────────────
 *
 * The shell's `main` (`SidebarInset`) now carries its own `min-w-0`, so it no
 * longer grows to the widest unbreakable line inside it: a 51 character
 * address in the people list once held `main` at 558 px beside the 256 px
 * sidebar, and a 768 px tablet scrolled sideways by 46 px in every language,
 * before that fix. The console keeps its own inline-size containment anyway:
 * it reports no width of its own, takes the width it is given, and the long
 * line truncates inside it, as it was written to. Harmless belt and braces,
 * not a second copy of the shell's own fix.
 *
 * ── It waits for the instance, so the tab bar is drawn once ──────────────
 *
 * Until the descriptor has answered, this draws the loading line and nothing
 * else. Drawing the bar first and adding the reports tab later moved the tabs
 * after them, and on a phone, where the bar wraps, it could add a row and push
 * the whole list down. The counts start loading at once all the same; they do
 * not wait for the descriptor.
 *
 * It is a component of its own rather than a branch inside `AdminLayout`
 * because the hooks below must not run for the three states above, where there
 * is no session to read anything with.
 */
function AdminChrome() {
  const { t } = useTranslation();
  const location = useLocation();
  const [stats, setStats] = useState<AdminStats | null>(null);
  // WHICH TABS EXIST IS THE INSTANCE'S ANSWER, not this build's. A server that
  // accepts no reported estimates advertises no retention window and answers
  // 404 on that whole subtree, so the tab is not drawn rather than drawn and
  // dead. The read is cached per tab (`use-server-instance`), so this costs no
  // request the app was not already making.
  const { isSettled, instance } = useServerInstanceRead();

  const loadStats = useCallback(async (): Promise<void> => {
    const client = currentAdminClient();
    if (client === null) return;
    const outcome = await client.stats().catch(() => null);
    setStats(outcome !== null && outcome.status === 'ok' ? outcome.value : null);
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  if (!isSettled) return <ConsoleLoading />;

  return (
    // `[contain:inline-size]`: nothing inside can make the console wider than
    // the room it is given. See "It stays contained" above; the shell itself
    // no longer needs this, but the console keeps it as its own local guard.
    <PageColumn width="full" className="space-y-6 [contain:inline-size]">
      <header className="flex flex-wrap items-start justify-between gap-3 md:min-h-9 md:flex-nowrap md:items-center">
        <div className="min-w-0 space-y-1">
          {/* The header above says it from `md`, as on every desktop page. */}
          <h1 className="text-2xl font-semibold md:hidden">{t('admin.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('admin.subtitle')}</p>
        </div>
        {/* Everywhere but on the form itself: a call to action that leads to
            the page already on screen is one more thing to read and dismiss.
            EXACT, not a prefix: `/admin/invitations` starts with this path. */}
        {location.pathname !== '/admin/invite' && (
          <Button asChild className="shrink-0">
            <Link to="/admin/invite">
              <BrandIcon name="user-plus" className="h-4 w-4" /> {t('admin.invite.cta')}
            </Link>
          </Button>
        )}
      </header>
      <StatsRow stats={stats} />
      <AdminTabs pathname={location.pathname} hasFeedback={hasFeedbackConsole(instance)} />
      <Outlet />
    </PageColumn>
  );
}

/**
 * The one loading line, for every state in which the console cannot be drawn
 * yet: the session reopening, the role unread, and the instance descriptor
 * unanswered. One component, so the three are the same box and the line does
 * not jump when one of them hands over to the next.
 */
function ConsoleLoading() {
  const { t } = useTranslation();
  return (
    <PageColumn width="full">
      <p className="text-sm text-muted-foreground">{t('admin.people.loading')}</p>
    </PageColumn>
  );
}
