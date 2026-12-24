/**
 * `/recover` — the blocking screen a device lands on when its local diary is
 * gone (M123 spec 01).
 *
 * WHY THIS EXISTS. openplate keeps everything on the device. The load/autosave
 * race documented in `app/lib/local-store/persist.ts` can empty the primary
 * store's TABLES partition while the VALUES partition survives, and until this
 * route existed the `_personal` gate read the result — no profile, no logs —
 * as a brand-new install and opened the first-run wizard. Someone who had
 * logged for weeks was shown a welcome screen. That is the single worst thing
 * this app can do with a data-loss event: present it as a fresh start.
 *
 * So the gate (`app/lib/onboarding-gate.ts`) now consults the `firstDataAt`
 * marker in the surviving partition and sends that device HERE instead. This
 * page says only what is actually known — this device has held data, the local
 * copy is not readable — offers the one real remedy (restore a backup file),
 * and does not promise recovery openplate cannot deliver. Where
 * `serverHoldsTheDiary` is false there is no server copy to fetch, and saying
 * so plainly is part of the job.
 *
 * ON A MANAGED INSTANCE THAT IS THE OPPOSITE OF THE TRUTH (M196/02). The
 * account keeps an end-to-end-encrypted copy on the operator's server, so a
 * screen telling that person nothing was ever sent anywhere gives them the
 * wrong advice at the worst moment. There, the lead says the copy exists and
 * the page offers the door that fetches it, a sign-in link above the backup
 * section. Restoring from a file stays available in both modes, because a
 * person who has one should not have to sign in first.
 *
 * CLIENT-ONLY and TOP-LEVEL, deliberately. It exports no loader, action or
 * `clientLoader`: the backup file is read in the browser and restored straight
 * into IndexedDB, and its contents (a whole diary) must never reach this
 * server. It is registered outside `_personal` because that layout's gate is
 * exactly what redirects here — nesting it there would loop.
 */
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Figures } from '#app/components/figures';
import { BrandIcon } from '#app/components/brand-icons';

import type { Route } from './+types/recover';
import { DOOR_CARD_CLASS, DOOR_TITLE_CLASS, DoorShell } from '#app/components/door-shell';
import { Link } from '#app/components/link';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { dateLabelLocale } from '#app/i18n/date-locale';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { getFirstDataAt, restoreBackup } from '#app/lib/local-store';
import { useInstancePolicy } from '#app/hooks/use-public-config';
import { trackBackupImported } from '#app/lib/matomo-events';
import { reportError } from '#app/lib/report-error';
import { cn } from '#app/lib/utils';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.recover') }];

/** Where a successful restore lands. A full page load, not a client nav — see `handleFileChange`. */
const AFTER_RESTORE_PATH = '/diary';

/** What the restore control is doing. `failed` keeps the button usable for a second attempt. */
type RestoreStatus = 'idle' | 'restoring' | 'failed';

/**
 * The one fact this page can state about the missing data: when this device
 * first held any. Read on mount rather than in a loader — the marker lives in
 * IndexedDB, which exists only in the browser, and a missing or malformed
 * marker simply renders nothing extra.
 */
function useFirstDataLabel(): string | null {
  const { i18n } = useTranslation();
  const [firstDataAt, setFirstDataAt] = useState<number | null>(null);

  useEffect(() => {
    let isMounted = true;
    async function readMarker(): Promise<void> {
      const value = await getFirstDataAt();
      if (isMounted) setFirstDataAt(value);
    }
    void readMarker();
    return () => {
      isMounted = false;
    };
  }, []);

  if (firstDataAt === null) return null;
  return new Intl.DateTimeFormat(dateLabelLocale(i18n.language), { dateStyle: 'long' }).format(new Date(firstDataAt));
}

/**
 * Restores an exported openplate backup onto this device.
 *
 * `restoreBackup` upserts, so this is safe to run into whatever is left of the
 * store. On success the page does a FULL navigation rather than a client-side
 * one: the store and its persister were just rewritten wholesale, and a fresh
 * document is the one way to be sure every route re-reads them from scratch.
 *
 * @param isMainAction - whether the file is the page's own next step, and so its one filled button.
 */
function RestoreFromBackup({ isMainAction }: { isMainAction: boolean }) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<RestoreStatus>('idle');

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = ''; // let the same file be picked again after a failure
    if (!file) return;

    setStatus('restoring');
    try {
      await restoreBackup(await file.text());
    } catch (error) {
      reportError(error, { boundary: 'recover-restore' });
      setStatus('failed');
      return;
    }
    // The same act as an import from settings, on a device whose store was
    // wiped, so it reuses that event rather than inventing a second one.
    trackBackupImported();
    window.location.assign(AFTER_RESTORE_PATH);
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t('recover.restoreBody')}</p>
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void handleFileChange(event)}
      />
      <Button
        type="button"
        variant={isMainAction ? 'default' : 'outline'}
        className={cn('h-11 w-full justify-center sm:w-auto', isMainAction && 'md:h-10')}
        disabled={status === 'restoring'}
        onClick={() => fileInputRef.current?.click()}
      >
        <BrandIcon name="upload" />
        {status === 'restoring' ? t('recover.restoring') : t('recover.restoreButton')}
      </Button>
      {status === 'failed' && (
        <p role="alert" className="text-sm text-destructive-ink">
          {t('recover.restoreError')}
        </p>
      )}
    </div>
  );
}

/**
 * The recovery screen itself: what is known, what can be done about it, and —
 * last, and understated — the way out for someone who has no backup at all.
 * That escape exists so nobody is permanently stuck on this page; it is a
 * choice the user makes, never something the gate decides for them.
 */
export default function Recover() {
  const { t } = useTranslation();
  const firstDataLabel = useFirstDataLabel();
  // The question is what this page can honestly say and offer, not the mode
  // name: a copy of the diary on the operator's server is the whole reason the
  // lead changes and the reason there is a door to offer at all.
  const { serverHoldsTheDiary } = useInstancePolicy();

  return (
    <DoorShell className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
      <Card className={cn(DOOR_CARD_CLASS, 'max-w-md')}>
        <CardHeader>
          {/* On a desktop the title starts on the shell's one top line, so nothing stands over it. */}
          <BrandIcon name="alert" className="size-6 text-muted-foreground lg:hidden" />
          <CardTitle data-slot="recover-title" className={DOOR_TITLE_CLASS}>
            {t('recover.title')}
          </CardTitle>
          <CardDescription>{t(serverHoldsTheDiary ? 'recover.leadManaged' : 'recover.lead')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* THE DOOR THE MANAGED LEAD NAMES. That sentence ends "Sign in
              again and this device brings it back", and a page that says it
              without offering the link makes the reader hunt for a route they
              were just told to take. It is the page's primary action here,
              above the backup section, because it is the remedy that actually
              exists on this instance. An open instance renders nothing: there
              is no account and no second copy to sign in to. */}
          {serverHoldsTheDiary && (
            <Button asChild className="h-11 w-full justify-center sm:w-auto md:h-10">
              <Link to="/sign-in">{t('chrome.signIn')}</Link>
            </Button>
          )}
          {firstDataLabel !== null && (
            <p className="text-sm text-muted-foreground">
              <Figures text={t('recover.firstDataAt', { date: firstDataLabel })} />
            </p>
          )}
          <div className="space-y-2 border-t pt-4 md:pt-6">
            <h2 className="font-body text-sm font-semibold text-balance">{t('recover.restoreHeading')}</h2>
            {/* Where the server holds a copy, signing in is the way back and the file is the second one. */}
            <RestoreFromBackup isMainAction={!serverHoldsTheDiary} />
          </div>
          <div className="space-y-2 border-t pt-4 md:pt-6">
            <h2 className="font-body text-sm font-semibold text-balance">{t('recover.noBackupHeading')}</h2>
            <p className="text-sm text-muted-foreground">{t('recover.noBackupBody')}</p>
            <Button asChild variant="outline" className="h-11 w-full justify-center sm:w-auto">
              <Link to="/onboarding">{t('recover.startFresh')}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </DoorShell>
  );
}
