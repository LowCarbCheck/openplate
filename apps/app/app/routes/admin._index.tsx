/**
 * `/admin` — the people tab: everybody here, filterable, one row each.
 *
 * ── The container half ───────────────────────────────────────────────────
 *
 * This file owns the admin client and the load. The list is a presentational
 * component that takes data and knows nothing about a session or a server,
 * which is what lets the render test put people on screen with no network at
 * all.
 *
 * ── ONE PERSON IS A ROUTE, and it used to be a state ─────────────────────
 *
 * The detail view was this page showing one person instead of the list, driven
 * by an id in state, and the argument for that was that the row was already in
 * hand so a route would re-read what was on screen a moment earlier. That
 * argument lost, for four reasons that are all about the person using this and
 * not about a round trip: the row is a link, so middle click and the back
 * button have to work; an operator wants to send a colleague the address of a
 * person; a reload has to land on the same person rather than back at the top
 * of the list; and the detail page now carries every action, so it is a place
 * somebody stays rather than glances at. `/admin/people/:id` re-reads the
 * account, which is one request and is also the fresher answer.
 *
 * ── The filter runs in the browser, and lives in the address ─────────────
 *
 * The whole list is already here: `AdminClient.listAccounts` follows the
 * service's paging itself, so nothing on this page knows about a page ceiling.
 * A request per keystroke against a list already in memory would buy nothing.
 * The view, sort, label and search are in the query string (`use-people-filter`)
 * so a reload and a shared address restore the list as it was.
 *
 * ── The strips are one request, and they are allowed to fail ─────────────
 *
 * `listActivity` reads a strip for everybody in one paged call, over the
 * window `people-table.tsx` names in its column header. A
 * service older than this client has no such endpoint and answers 404, so the
 * call throws and `activity` stays `null` and the rows are drawn WITHOUT
 * strips. A list of people must never be broken by an ornament on it.
 *
 * ── The AI budget card sits above the list (2026-09-30) ──────────────────
 *
 * It is read on its own, beside the list, and it is allowed to fail on its
 * own: a provider that does not answer is a sentence in the card, never the
 * retry card of the whole tab. It keeps its size from the first paint, so the
 * list under it does not move when its numbers land (`ai-budget-card.tsx`).
 *
 * ── A 403 replaces the page, it does not blank it ────────────────────────
 *
 * Being demoted, or suspended, mid-session is ordinary. `AdminClient` returns
 * that as a value rather than throwing, and the whole tab becomes the
 * not-an-administrator card.
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { AiBudgetCard } from '#app/components/admin/ai-budget-card';
import { NotAnAdministratorCard } from '#app/components/admin/not-an-administrator';
import { PeopleTable, ROW_STRIP_DAYS } from '#app/components/admin/people-table';
import { useSyncSession } from '#app/components/sync-status';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '#app/components/ui/card';
import { ADMIN_HANDLE } from '#app/lib/admin/admin-handle';
import { currentAdminClient } from '#app/lib/admin/admin-session';
import type { ActivityByAccount } from '#app/lib/admin/activity-strip';
import type { AiBudgetLoad } from '#app/lib/admin/ai-budget-view';
import type { AdminOutcome } from '#app/lib/admin/admin-client';
import type { AdminAccountView, AdminActivityDay, AdminActivityList } from '#app/lib/admin/admin-wire';
import { labelsOf } from '#app/lib/admin/people-filter';
import { usePeopleFilter } from '#app/hooks/use-people-filter';

/** What the tab is showing. One `kind`, so a loading spinner and an error can never be on screen together. */
type PeopleState =
  | { kind: 'loading' }
  | { kind: 'forbidden' }
  | { kind: 'failed' }
  | { kind: 'ready'; people: AdminAccountView[]; activity: ActivityByAccount | null };

export const handle = ADMIN_HANDLE;

export default function AdminPeople() {
  const session = useSyncSession();
  const [state, setState] = useState<PeopleState>({ kind: 'loading' });

  const load = useCallback(async (): Promise<void> => {
    const client = currentAdminClient();
    if (client === null) {
      setState({ kind: 'forbidden' });
      return;
    }
    try {
      // THE STRIPS ARE CAUGHT, THE LIST IS NOT. A failed activity read is a
      // missing ornament; a failed accounts read is a page that cannot do its
      // job. Keeping them in one `Promise.all` with one catch would have made
      // an instance without the batch endpoint render the retry card.
      const [accounts, activity] = await Promise.all([
        client.listAccounts(),
        client.listActivity({ days: ROW_STRIP_DAYS }).catch(() => null),
      ]);
      if (accounts.status === 'forbidden') {
        setState({ kind: 'forbidden' });
        return;
      }
      setState({ kind: 'ready', people: accounts.value.accounts, activity: stripsByAccount(activity) });
    } catch {
      setState({ kind: 'failed' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const budget = useAiBudgetLoad();

  if (state.kind === 'forbidden') return <NotAnAdministratorCard />;

  return (
    <div className="space-y-6">
      <AiBudgetCard load={budget} />
      <PeopleContent state={state} currentAccountId={session.account?.id ?? -1} onRetry={() => void load()} />
    </div>
  );
}

/**
 * The budget read, on its own. A 403 or a throw is `failed`: the list beside
 * it answers the 403 for the whole tab, and a failed budget read must not
 * take the list down with it.
 */
function useAiBudgetLoad(): AiBudgetLoad {
  const [budget, setBudget] = useState<AiBudgetLoad>({ kind: 'loading' });
  useEffect(() => {
    let isCurrent = true;
    const client = currentAdminClient();
    if (client === null) {
      setBudget({ kind: 'failed' });
      return;
    }
    void (async (): Promise<void> => {
      try {
        const outcome = await client.aiBudget();
        if (!isCurrent) return;
        setBudget(outcome.status === 'ok' ? { kind: 'ready', budget: outcome.value } : { kind: 'failed' });
      } catch {
        if (isCurrent) setBudget({ kind: 'failed' });
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, []);
  return budget;
}

/** The list half of the tab, in each of its three drawable states. */
function PeopleContent({
  state,
  currentAccountId,
  onRetry,
}: {
  state: Exclude<PeopleState, { kind: 'forbidden' }>;
  currentAccountId: number;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  if (state.kind === 'loading') {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <BrandIcon name="loader" className="h-4 w-4 animate-spin" />
        {t('admin.people.loading')}
      </p>
    );
  }

  if (state.kind === 'failed') {
    return (
      <Card>
        <CardHeader>
          <CardDescription>{t('admin.people.failed')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button type="button" variant="outline" onClick={onRetry}>
            {t('admin.people.retry')}
          </Button>
        </CardContent>
      </Card>
    );
  }

  // NO CARD TITLE. It read "People", directly under a tab labelled "People",
  // and a heading that repeats the thing above it is a line an operator has to
  // read to learn nothing. The activity tab keeps its title, because "Who is
  // still using it" says something its tab does not.
  return (
    <Card>
      <CardContent className="pt-6">
        <PeopleReady people={state.people} currentAccountId={currentAccountId} activity={state.activity} />
      </CardContent>
    </Card>
  );
}

/**
 * The list once there are people to show, and the filter that goes with it.
 *
 * A component of its own because the filter is a hook, and a hook cannot sit
 * below the loading and failed returns above. The filter lives in the address
 * (`usePeopleFilter`); the clock is read once, when the list is drawn, so
 * "3 days ago" does not change under an operator's eyes while they read.
 */
function PeopleReady({
  people,
  currentAccountId,
  activity,
}: {
  people: AdminAccountView[];
  currentAccountId: number;
  activity: ActivityByAccount | null;
}) {
  const [now] = useState(() => new Date());
  const [filter, setFilter] = usePeopleFilter(labelsOf(people));
  return (
    <PeopleTable
      people={people}
      currentAccountId={currentAccountId}
      activity={activity}
      filter={filter}
      onFilterChange={setFilter}
      now={now}
    />
  );
}

/**
 * The batch answer, keyed by account.
 *
 * `null` in, `null` out, deliberately: a read that never happened must not
 * become an empty map, which would draw everybody as though the service had
 * answered "nothing" for them.
 */
function stripsByAccount(outcome: AdminOutcome<AdminActivityList> | null): ActivityByAccount | null {
  if (outcome === null || outcome.status === 'forbidden') return null;
  return new Map(outcome.value.accounts.map((row): [number, readonly AdminActivityDay[]] => [row.accountId, row.days]));
}
