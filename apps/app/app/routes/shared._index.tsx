/**
 * `/shared` — the clinician's list of the patients who have shared with her,
 * and her own share identity.
 *
 * ── NO LOADER, and that is the point ─────────────────────────────────────
 *
 * `app/routes/settings.data.tsx` states the house rule: the diary lives on the
 * device. This is the first screen in the app that renders SOMEBODY ELSE's
 * diary, and the rule does not bend for that. The share list, the wrap and the
 * blob are all fetched by the browser directly from the core server, and
 * decrypted here — no loader on this route fetches or holds a patient blob,
 * and none may be added.
 *
 * There is no server-side gate either, because there is nothing to gate: with
 * no unlocked session this page can read nothing at all, and on a deployment
 * with sharing off every share path answers the ordinary 404, which this
 * screen reports as one sentence rather than an error.
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetaFunction } from 'react-router';
import { BrandIcon } from '#app/components/brand-icons';

import { Link } from '#app/components/link';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { ShareIdentityCard } from '#app/components/share-identity-card';
import { ShareInviteLinkCard } from '#app/components/share-invite-link-card';
import { SettingsEmpty } from '#app/components/settings/settings-empty';
import { SettingsSplit } from '#app/components/settings/settings-split';
import { useSyncSession } from '#app/components/sync-status';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { trackShareIdentityCreated } from '#app/lib/matomo-events';
import { describeErrorForUser } from '#app/lib/sync/error-text';
import {
  dropSharedWithMe,
  ensureShareIdentity,
  loadSharedWithMe,
  readShareIdentity,
  type ShareIdentityView,
  type SharedWithMeView,
} from '#app/lib/sync/share-actions';
import { formatNumericDate } from '#app/i18n/date-locale';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.shared') }];

export const handle = {
  titleKey: 'sharing.clinician.title',
  title: 'Shared with you',
  backTo: '/settings',
};

type SharedState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'unavailable' }
  | { status: 'ready'; shares: SharedWithMeView[] };

export default function SharedIndex() {
  const { t, i18n } = useTranslation();
  const session = useSyncSession();
  const [state, setState] = useState<SharedState>({ status: 'loading' });
  const [identity, setIdentity] = useState<ShareIdentityView | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setIdentity(await readShareIdentity());
    if (session.account === null) {
      setState({ status: 'signed-out' });
      return;
    }
    const shares = await loadSharedWithMe();
    setState(shares.status === 'unavailable' ? { status: 'unavailable' } : { status: 'ready', shares: shares.value });
  }, [session.account]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleGenerate(): Promise<void> {
    setIsBusy(true);
    setError(null);
    try {
      // `ensureShareIdentity` hands an existing pair back untouched, so the
      // event is gated on there not having been one rather than on the call.
      const isFirstIdentity = identity === null;
      setIdentity(await ensureShareIdentity());
      if (isFirstIdentity) trackShareIdentityCreated();
    } catch (caught) {
      setError(describeErrorForUser(caught, t('sharing.identity.failed')));
    } finally {
      setIsBusy(false);
    }
  }

  async function handleDrop(grantorAccountId: number): Promise<void> {
    setIsBusy(true);
    try {
      await dropSharedWithMe(grantorAccountId);
      await refresh();
    } catch (caught) {
      setError(describeErrorForUser(caught, t('sharing.clinician.dropFailed')));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    // The diaries are what a clinician comes back for, so from `md` they are the
    // main part; the key that lets people share is made once and stands beside.
    <SettingsSplit
      phoneOrder="aside-first"
      className="gap-6 md:gap-8"
      aside={
        <div className="space-y-6 md:space-y-8">
          <ShareIdentityCard identity={identity} onGenerate={() => void handleGenerate()} isBusy={isBusy} />

          {/* The connect link (M160/08), shown only once there is a key to put in
          it and an account id to address it to. Built entirely on this device:
          no loader fetches it and no server ever holds it. */}
          {identity !== null && session.account !== null && (
            <ShareInviteLinkCard identity={identity} accountId={session.account.id} />
          )}
        </div>
      }
      main={
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 md:sr-only">
              <BrandIcon name="clinician" className="h-5 w-5" /> {t('sharing.clinician.title')}
            </CardTitle>
            <CardDescription>{t('sharing.clinician.description')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {error !== null && <p className="text-sm text-destructive-ink">{error}</p>}
            {state.status === 'loading' && <BrandIcon name="loader" className="h-5 w-5 animate-spin" />}
            {state.status === 'signed-out' && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">{t('sharing.needsSession')}</p>
                <Button asChild variant="outline">
                  <Link to="/settings/account">{t('sharing.needsSessionCta')}</Link>
                </Button>
              </div>
            )}
            {state.status === 'unavailable' && (
              <SettingsEmpty icon="server-off">{t('sharing.unavailable')}</SettingsEmpty>
            )}
            {state.status === 'ready' && state.shares.length === 0 && (
              <SettingsEmpty icon="clinician">{t('sharing.clinician.empty')}</SettingsEmpty>
            )}
            {state.status === 'ready' && state.shares.length > 0 && (
              <ul className="space-y-3 md:-mx-(--card-pad) md:space-y-0 md:border-t">
                {state.shares.map((share) => (
                  <li
                    key={share.grantorAccountId}
                    className="flex items-center justify-between gap-3 border bg-card p-4 md:border-0 md:border-b md:px-(--card-pad) md:last:border-b-0 md:last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {t('sharing.clinician.patientTitle', { accountId: share.grantorAccountId })}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t('sharing.clinician.sharedSince', { at: formatNumericDate(share.createdAt, i18n.language) })}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Button asChild size="sm">
                        <Link to={`/shared/${share.grantorAccountId}`}>{t('sharing.clinician.open')}</Link>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleDrop(share.grantorAccountId)}
                      >
                        {t('sharing.clinician.drop')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      }
    />
  );
}
