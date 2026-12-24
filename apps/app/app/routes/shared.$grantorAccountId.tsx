/**
 * `/shared/:grantorAccountId` — one patient's diary, read-only.
 *
 * ── NO LOADER. The decryption happens on this device ─────────────────────
 *
 * The share wrap is opened with this clinician's private key and the blob with
 * the DEK that comes out of it, both in this browser. A server loader that
 * fetched a patient blob would put ciphertext this app's server has no
 * business holding into a request it has no business making — and it still
 * could not decrypt it, so it would buy nothing and cost the house rule.
 *
 * ── Every absence is the same absence ────────────────────────────────────
 *
 * A revoked share, a patient who never pushed, an account that does not exist
 * and a deployment with sharing off all answer one 404 (ADR-0002: absence of a
 * share must not confirm that an account exists). This screen therefore says
 * one thing for all of them, and does not invent a distinction it cannot make.
 */
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { MetaFunction } from 'react-router';
import { BrandIcon } from '#app/components/brand-icons';

import { Link } from '#app/components/link';
import { PageColumn } from '#app/components/page-frame';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { SharedDiaryView } from '#app/components/shared-diary-view';
import { useSyncSession } from '#app/components/sync-status';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#app/components/ui/card';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { trackSharedDiaryOpened } from '#app/lib/matomo-events';
import { openSharedPatientDiary } from '#app/lib/sync/share-actions';
import type { OpenSharedDiaryResult } from '#app/lib/sync/sharing';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.shared') }];

export const handle = {
  titleKey: 'sharing.clinician.title',
  title: 'Shared with you',
  backTo: '/shared',
};

export default function SharedPatientDiary() {
  const { t } = useTranslation();
  const params = useParams();
  const session = useSyncSession();
  const [result, setResult] = useState<OpenSharedDiaryResult | null>(null);

  const grantorAccountId = Number.parseInt(params.grantorAccountId ?? '', 10);

  /**
   * The diary this screen has already counted, so one opening is one event.
   *
   * The effect below re-runs whenever the session object's identity changes,
   * which re-decrypts the same diary, and a second event would count one
   * consultation twice. The id lives in this ref and is NEVER passed to the
   * event: it is a per-person account id, which is exactly what the analytics
   * URL scrubber exists to keep out of Matomo.
   */
  const countedDiaryRef = useRef<number | null>(null);

  useEffect(() => {
    let isCancelled = false;
    void (async () => {
      if (session.account === null || !Number.isSafeInteger(grantorAccountId)) return;
      const opened = await openSharedPatientDiary(grantorAccountId);
      if (isCancelled) return;
      setResult(opened);
      if (opened.status === 'opened' && countedDiaryRef.current !== grantorAccountId) {
        countedDiaryRef.current = grantorAccountId;
        trackSharedDiaryOpened();
      }
    })();
    return () => {
      isCancelled = true;
    };
  }, [grantorAccountId, session.account]);

  return (
    <PageColumn width="full" className="space-y-6 md:space-y-8">
      {/* From `md` the frame above the page already draws the way back. */}
      <Button asChild variant="outline" size="sm" className="md:hidden">
        <Link to="/shared">{t('sharing.clinician.back')}</Link>
      </Button>

      {session.account === null && (
        <Card className="md:max-w-reading">
          <CardHeader>
            <CardTitle>{t('sharing.clinician.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{t('sharing.needsSession')}</p>
          </CardContent>
        </Card>
      )}

      {session.account !== null && result === null && <BrandIcon name="loader" className="h-5 w-5 animate-spin" />}

      {result !== null && result.status === 'unavailable' && (
        <p className="text-sm text-muted-foreground">{t('sharing.clinician.gone')}</p>
      )}
      {result !== null && result.status === 'undecryptable' && (
        <p className="text-sm text-destructive-ink">{result.message}</p>
      )}
      {result !== null && result.status === 'opened' && <SharedDiaryView diary={result.diary} />}
    </PageColumn>
  );
}
