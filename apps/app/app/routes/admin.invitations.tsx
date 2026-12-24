/**
 * `/admin/invitations` — who has been invited and has not arrived yet.
 *
 * ── It used to be the bottom of the people tab ───────────────────────────
 *
 * Two lists on one page meant an operator scrolled past everybody to reach the
 * invitations, and the counts at the top already answered "how many are open".
 * It is a tab of its own now. The button that creates an invitation is not on
 * it: it sits beside the console's heading in `admin.tsx`, where every tab can
 * reach it, and where it no longer holds open an empty band above this list.
 *
 * ── The container half ───────────────────────────────────────────────────
 *
 * This file owns the admin client, the load and the reload after every change.
 * `InviteTable` is presentational. Which chip is pressed lives in the address
 * (`?status=expired`, pending being the default and never written), so a reload
 * and a shared address land on the same list. Every state is reachable behind a
 * chip, and pending is where the tab opens (operator, 2026-10-11).
 *
 * ── Every change re-reads the list ───────────────────────────────────────
 *
 * No optimistic update, deliberately. A resend mints a NEW link and the old
 * one stops working, so what matters is what the service stored, not what was
 * clicked.
 *
 * ── A resend answers like a new invitation ───────────────────────────────
 *
 * On an instance without mail the service hands the new link back, and it is
 * the only copy anywhere: the old link is dead. So a resend shows the card a
 * new invitation gets (`InviteResult`), with the link to copy and its origin
 * warning, or "sent" on an instance with mail, in place of the list. "Back to
 * the list" re-reads it. The card replaces the list, so nothing above it moves.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { NotAnAdministratorCard } from '#app/components/admin/not-an-administrator';
import { InviteResult } from '#app/components/admin/invite-result';
import { InviteTable } from '#app/components/admin/invite-table';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '#app/components/ui/card';
import { ADMIN_HANDLE } from '#app/lib/admin/admin-handle';
import { currentAdminClient } from '#app/lib/admin/admin-session';
import type { AdminClient } from '#app/lib/admin/admin-client';
import type { Delivery, InviteView } from '#app/lib/admin/admin-wire';
import { readInviteStatus, writeInviteStatus, type InviteStatusFilter } from '#app/lib/admin/invite-filter';

/** What the tab is showing. One `kind`, so a loading spinner and an error can never be on screen together. */
type InvitationsState =
  | { kind: 'loading' }
  | { kind: 'forbidden' }
  | { kind: 'failed' }
  | { kind: 'ready'; invites: InviteView[] }
  | { kind: 'resent'; email: string; delivery: Delivery };

export const handle = ADMIN_HANDLE;

export default function AdminInvitations() {
  const { t } = useTranslation();
  const [state, setState] = useState<InvitationsState>({ kind: 'loading' });
  // Read once, when the list is drawn: "expires in 2 days" does not tick over
  // while an operator reads it.
  const [now] = useState(() => new Date());
  const [searchParams, setSearchParams] = useSearchParams();
  const status = readInviteStatus(searchParams);
  // REPLACE: a chip is a correction to this list, not a step deeper.
  const setStatus = (next: InviteStatusFilter): void =>
    setSearchParams(writeInviteStatus(next), { replace: true, preventScrollReset: true });

  const load = useCallback(async (): Promise<void> => {
    const client = currentAdminClient();
    if (client === null) {
      setState({ kind: 'forbidden' });
      return;
    }
    try {
      const invites = await client.listInvites();
      if (invites.status === 'forbidden') {
        setState({ kind: 'forbidden' });
        return;
      }
      setState({ kind: 'ready', invites: invites.value.invites });
    } catch {
      setState({ kind: 'failed' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * One change, then a reload.
   *
   * RETHROWS, so the row that asked shows its own message beside itself rather
   * than replacing the page with an error. The one exception it turns into a
   * page-level state is `forbidden`, which is not a failed change but a changed
   * relationship with the instance.
   */
  const apply = useCallback(
    async (change: (client: AdminClient) => Promise<{ status: 'ok' | 'forbidden' }>): Promise<void> => {
      const client = currentAdminClient();
      if (client === null) {
        setState({ kind: 'forbidden' });
        return;
      }
      const outcome = await change(client);
      if (outcome.status === 'forbidden') {
        setState({ kind: 'forbidden' });
        return;
      }
      await load();
    },
    [load],
  );

  /**
   * A resend, and then its result in place of the list.
   *
   * RETHROWS a failed request, like `apply`, so the row shows its own message.
   * The address comes from the answer, which is the one the service stored.
   */
  const resend = useCallback(async ({ id }: { id: number }): Promise<void> => {
    const client = currentAdminClient();
    if (client === null) {
      setState({ kind: 'forbidden' });
      return;
    }
    const outcome = await client.resendInvite({ id });
    if (outcome.status === 'forbidden') {
      setState({ kind: 'forbidden' });
      return;
    }
    setState({
      kind: 'resent',
      email: outcome.value.invite.email,
      delivery: { emailed: outcome.value.emailed, link: outcome.value.link },
    });
  }, []);

  if (state.kind === 'forbidden') return <NotAnAdministratorCard />;

  if (state.kind === 'resent') {
    return (
      <InviteResult
        email={state.email}
        delivery={state.delivery}
        next={{ kind: 'back-to-list', onClick: () => void load() }}
      />
    );
  }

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
          <CardDescription>{t('admin.invites.loadFailed')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button type="button" variant="outline" onClick={() => void load()}>
            {t('admin.people.retry')}
          </Button>
        </CardContent>
      </Card>
    );
  }

  // NO CARD TITLE any more. It read "Open invitations" under a tab labelled
  // "Invitations", and the extra word carried a rule: only the pending ones are
  // here. That rule is gone (2026-10-11); the chips say which state is on
  // screen, and a title that repeats the tab says nothing.
  return (
    <Card>
      <CardContent className="pt-6">
        <InviteTable
          invites={state.invites}
          status={status}
          onStatusChange={setStatus}
          now={now}
          onResend={resend}
          onRevoke={({ id }) => apply((client) => client.revokeInvite({ id }))}
        />
      </CardContent>
    </Card>
  );
}
