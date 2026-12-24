/**
 * `/study` — the researcher's console (M163/03, `openplate-core` ADR-0003).
 *
 * ── A second persona, at the top level ───────────────────────────────────
 *
 * `/shared` established the shape: somebody who is not this device's diary
 * owner gets a screen of their own, at the root of the app, with NO loader.
 * This is that again, one recipient class over. It exports no `loader`,
 * `action`, `clientLoader` or `clientAction`, and none may be added: the
 * study's private key is unwrapped in this browser, and a server that could
 * see any part of that traffic would be a server that could be asked for it.
 *
 * It sits OUTSIDE `_personal` on purpose. That layout runs the onboarding gate
 * and mounts `SyncController`, both of which are about the device owner's
 * diary — and a researcher opening this console may have no diary at all.
 *
 * ── The account here is the STUDY's, never the researcher's ──────────────
 *
 * Two accounts, two passphrases, two compartments, two vaults. The console's
 * session lives in `research/study-session.ts` and is never published to
 * `sync-session.ts`, so nothing that syncs a diary can see it and nothing here
 * can reach a diary. Its outgoing blob is an EMPTY diary plus the study's own
 * compartment (`research/study-snapshot.ts`), which is what stops the
 * researcher's own diary from being pushed into an account whose fingerprint
 * is printed in a consent document.
 *
 * ── Sign-in per use ──────────────────────────────────────────────────────
 *
 * Leaving this screen closes the session. There is no hint, no token and no
 * state on disk: a study console is opened deliberately, for as long as it is
 * being used.
 */
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetaFunction } from 'react-router';
import { DOOR_ACTION_CLASS, DOOR_CARD_CLASS, DOOR_TITLE_CLASS, DoorShell } from '#app/components/door-shell';
import { BrandIcon } from '#app/components/brand-icons';

import { Link } from '#app/components/link';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { HealthConsentField } from '#app/components/health-consent-field';
import { StudyCohortPanel } from '#app/components/study-cohort-panel';
import { StudyKeyCard } from '#app/components/study-key-card';
import { Alert, AlertDescription, AlertTitle } from '#app/components/ui/alert';
import { CredentialSubmitButton } from '#app/components/credential-submit-button';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { useSyncServerUrl } from '#app/hooks/use-public-config';
import { useServerInstanceRead } from '#app/hooks/use-server-instance';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { isConsentRequiredRefusal, isHealthConsentRefusal } from '#app/lib/health-consent/health-consent';
import { canonicalizeEmail } from '#app/lib/sync/email';
import { describeErrorForUser } from '#app/lib/sync/error-text';
import { cn } from '#app/lib/utils';
import {
  buildExportHeaderLines,
  buildResearchExportStrings,
  exportStudyCohortCsv,
  type Translate,
} from '#app/lib/sync/research/export';
import type { StudyCohort } from '#app/lib/sync/research/study';
import { toneCohortLines } from '#app/lib/sync/research/study-console-view';
import {
  closeStudyConsole,
  createStudyAccount,
  generateStudyKey,
  loadStudyIdentity,
  pullCohort,
  signInToStudy,
  type StudyConsoleIdentity,
} from '#app/lib/sync/research/study-session';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.study') }];

export const handle = {
  titleKey: 'research.console.title',
  title: 'Study console',
};

/** A button of the console: a phone's full width, and from `md` as wide as its words. */
const STUDY_ACTION_CLASS = 'h-11 w-full md:h-10 md:w-auto';

/** The phone's column. */
const STUDY_COLUMN_CLASS = 'mx-auto max-w-xl px-4 py-10';

/** Where the console is. `open` is the only state that has a vault behind it. */
type ConsoleState = { status: 'signed-out' } | { status: 'open'; identity: StudyConsoleIdentity };

/** What a pull produced. `unavailable` is a deployment with no research lane, which is not an error (ADR-0003 prohibition 9). */
type CohortState = { status: 'idle' } | { status: 'unavailable' } | { status: 'ready'; cohort: StudyCohort };

/** Triggers a browser download. Browser-only, and the file never leaves this device on the way. */
function downloadCsv({ filename, body }: { filename: string; body: string }): void {
  const blob = new Blob([body], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function StudyConsole() {
  const syncServerUrl = useSyncServerUrl();
  // The gate, and the whole of it: with no sync there is no study account to
  // sign into, so the console renders one honest sentence and constructs no
  // client. Everything below takes the URL as a string, so there is no path
  // on which a sign-in could be attempted against an absent one.
  if (syncServerUrl === null) return <NoSyncCard />;
  return <StudyConsoleBody serverUrl={syncServerUrl} />;
}

function StudyConsoleBody({ serverUrl }: { serverUrl: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<ConsoleState>({ status: 'signed-out' });
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  // "The account exists", not "here is your recovery code" (M192/05). A study
  // account is escrowed like every other account now, so there is nothing for
  // a researcher to write down and nothing here to write it on.
  const [isCreated, setIsCreated] = useState(false);
  // THE CONSENT TO HEALTH DATA the instance asks of every account, a study's
  // too (2026-09-29): the version `/health` names, or `null` for none. The
  // sign-in card waits for this read, so the box arrives with the card rather
  // than pushing its buttons down after it.
  const instanceRead = useServerInstanceRead();
  const consentVersion = instanceRead.instance?.healthConsent?.version ?? null;
  // Whether the line under the box says it has to be ticked.
  const [isConsentMessageShown, setIsConsentMessageShown] = useState(false);

  // Leaving the console ends the session. There is nothing to persist and
  // nothing that should outlive the screen.
  useEffect(() => closeStudyConsole, []);

  /** Back to the sign-in card, with the line under the consent box showing. */
  function askForConsentAgain(): void {
    closeStudyConsole();
    setState({ status: 'signed-out' });
    setIsConsentMessageShown(true);
  }

  async function run(operation: () => Promise<void>, failureKey: string): Promise<void> {
    setIsBusy(true);
    setError(null);
    try {
      await operation();
    } catch (caught) {
      // THE CORE WANTS THE CONSENT: a signup without the box (`400`), or a
      // study account that never agreed meeting a data route (`403`). Both
      // are answered under the box, where ticking it is the fix, and never as
      // the protocol token the service sent. An open console goes back to the
      // sign-in card for it, because that is where the box is: a wording the
      // operator changed mid-session is the one way to get here signed in.
      if (isHealthConsentRefusal(caught) || isConsentRequiredRefusal(caught)) {
        askForConsentAgain();
        return;
      }
      setError(describeErrorForUser(caught, t(failureKey)));
    } finally {
      setIsBusy(false);
    }
  }

  function handleSignIn({
    email,
    inviteToken,
    passphrase,
    isNewAccount,
    isConsentTicked,
  }: {
    email: string;
    inviteToken: string;
    passphrase: string;
    isNewAccount: boolean;
    isConsentTicked: boolean;
  }): void {
    // AN UNTICKED BOX CREATES NOTHING. The core would refuse the signup, and
    // saying so here costs no request and no Argon2id run.
    if (isNewAccount && consentVersion !== null && !isConsentTicked) {
      setIsConsentMessageShown(true);
      return;
    }
    setIsConsentMessageShown(false);
    const healthConsent = consentVersion === null ? null : { version: consentVersion, isTicked: isConsentTicked };
    void run(async () => {
      setIsCreated(false);
      if (isNewAccount) {
        // A STUDY ACCOUNT COMES FROM AN INVITE like every other account under
        // protocol 2, so this card asks for one. The address is still typed
        // rather than read off the invite: the console is a standalone screen
        // with no join link behind it, and `readSyncInvite` would be a round
        // trip added to a form a researcher fills in once.
        await createStudyAccount({ serverUrl, inviteToken, passphrase, healthConsent });
        setIsCreated(true);
      } else {
        const signedIn = await signInToStudy({ serverUrl, email, passphrase, healthConsent });
        if (signedIn.status === 'setup-completed') setIsCreated(true);
      }
      setState({ status: 'open', identity: await loadStudyIdentity() });
    }, 'research.console.signIn.failed');
  }

  function handleGenerate(): void {
    void run(async () => {
      setState({ status: 'open', identity: await generateStudyKey() });
    }, 'research.console.identity.failed');
  }

  const intro = (
    <>
      <header className="space-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <BrandIcon name="experiments" className="size-6" /> {t('research.console.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('research.console.description')}</p>
        {/* `research.console.separateAccount` used to be repeated here, word for
            word, above the sign-in card that already carries it as its
            description. Kept in the card: that is where the sentence is
            actually acting on a decision the reader is about to make. */}
      </header>

      {error !== null && <p className="text-sm text-destructive-ink">{error}</p>}

      {isCreated && (
        <Alert>
          <AlertTitle>{t('research.console.created.title')}</AlertTitle>
          <AlertDescription>{t('research.console.created.body')}</AlertDescription>
        </Alert>
      )}
    </>
  );

  // Signed out it is a door like the others. Open, it is a page of cards with nothing beside it.
  if (state.status === 'signed-out') {
    return (
      <DoorShell className={STUDY_COLUMN_CLASS}>
        <div className="space-y-6 lg:w-full lg:max-w-88">
          {intro}
          {instanceRead.isSettled && (
            <SignInCard
              onSubmit={handleSignIn}
              isBusy={isBusy}
              consentVersion={consentVersion}
              isConsentMessageShown={isConsentMessageShown}
              onConsentTicked={() => setIsConsentMessageShown(false)}
            />
          )}
        </div>
      </DoorShell>
    );
  }
  return (
    <main className={cn(STUDY_COLUMN_CLASS, 'space-y-6 md:max-w-3xl md:space-y-8 md:py-16')}>
      {intro}
      <StudyKeyCard identity={state.identity} onGenerate={handleGenerate} isBusy={isBusy} />
      <CohortSection onConsentRefused={askForConsentAgain} />
    </main>
  );
}

function NoSyncCard() {
  const { t } = useTranslation();
  return (
    <DoorShell className="mx-auto max-w-xl px-4 py-16">
      <Card className={DOOR_CARD_CLASS}>
        <CardHeader>
          <CardTitle className={DOOR_TITLE_CLASS}>{t('research.console.noSync.title')}</CardTitle>
          <CardDescription>{t('research.console.noSync.body')}</CardDescription>
        </CardHeader>
        <CardContent>
          {/* The one way on, as on `/sign-in` with accounts off. */}
          <Button asChild variant="outline" className="h-11 md:h-10 md:px-6">
            <Link to="/welcome">{t('chrome.back')}</Link>
          </Button>
        </CardContent>
      </Card>
    </DoorShell>
  );
}

/** The id of the line under the consent box, which the box names while the line shows. */
const CONSENT_MESSAGE_ID = 'study-console-consent-message';

function SignInCard({
  onSubmit,
  isBusy,
  consentVersion,
  isConsentMessageShown,
  onConsentTicked,
}: {
  onSubmit: (input: {
    email: string;
    inviteToken: string;
    passphrase: string;
    isNewAccount: boolean;
    isConsentTicked: boolean;
  }) => void;
  isBusy: boolean;
  /** The consent version the instance asks for, which draws the box, or `null` for none and no box. */
  consentVersion: string | null;
  /** Whether the line under the box says it has to be ticked. */
  isConsentMessageShown: boolean;
  /** The box was ticked, so the line under it can go. */
  onConsentTicked: () => void;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [passphrase, setPassphrase] = useState('');
  // Unticked, always: consent has to be an act (Art. 7 GDPR).
  const [isConsentTicked, setIsConsentTicked] = useState(false);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit({
      email: canonicalizeEmail(email),
      inviteToken: inviteToken.trim(),
      passphrase,
      isNewAccount: false,
      isConsentTicked,
    });
  };

  return (
    <Card className={cn(DOOR_CARD_CLASS, 'lg:border-t lg:pt-6')}>
      <CardHeader>
        <CardTitle>{t('research.console.signIn.title')}</CardTitle>
        <CardDescription>{t('research.console.separateAccount')}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <Label htmlFor="study-console-email">{t('sync.emailLabel')}</Label>
            <Input
              id="study-console-email"
              type="email"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="study-console-invite">{t('sync.create.inviteLabel')}</Label>
            <Input
              id="study-console-invite"
              type="text"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              value={inviteToken}
              onChange={(event) => setInviteToken(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t('sync.create.inviteHint')}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="study-console-passphrase">{t('research.console.signIn.passphraseLabel')}</Label>
            <Input
              id="study-console-passphrase"
              type="password"
              autoComplete="off"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </div>
          {/* THE SAME BOX `/join` DRAWS, on an instance that asks every
              account for a consent to health data, a study account included.
              Its message line is always there, so the buttons never move when
              it shows. One sentence for both buttons: ticking the box is what
              either of them needs. */}
          {consentVersion !== null && (
            <HealthConsentField
              inputProps={{
                id: 'study-console-consent',
                name: 'healthConsent',
                checked: isConsentTicked,
                onChange: (event) => {
                  setIsConsentTicked(event.target.checked);
                  if (event.target.checked) onConsentTicked();
                },
                'aria-invalid': isConsentMessageShown || undefined,
                'aria-describedby': isConsentMessageShown ? CONSENT_MESSAGE_ID : undefined,
              }}
              messageId={CONSENT_MESSAGE_ID}
              message={t('healthConsent.requiredToContinue')}
              isMessageShown={isConsentMessageShown}
            />
          )}
          {/* Disabled in the server-rendered markup as well as while the
              boxes are empty. The empty-box check happens to hold the same
              line before hydration, but only by accident: it is about a form
              nobody has filled in, and it would stop holding the moment
              somebody seeded a field. The guard that is ABOUT the leak lives
              in `credential-submit-button.tsx`. */}
          <div className="flex flex-col gap-4 md:gap-3">
            <CredentialSubmitButton
              className={DOOR_ACTION_CLASS}
              disabled={isBusy || email === '' || passphrase === ''}
            >
              {isBusy && <BrandIcon name="loader" className="mr-2 h-4 w-4 animate-spin" />}
              {t('research.console.signIn.signIn')}
            </CredentialSubmitButton>
            <Button
              type="button"
              variant="outline"
              className="h-11 w-full"
              disabled={isBusy || inviteToken === '' || passphrase === ''}
              onClick={() =>
                onSubmit({
                  email: canonicalizeEmail(email),
                  inviteToken: inviteToken.trim(),
                  passphrase,
                  isNewAccount: true,
                  isConsentTicked,
                })
              }
            >
              {t('research.console.signIn.create')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/**
 * The pull, the summary and the export.
 *
 * The window is ASKED FOR rather than inferred from the rows: it is the window
 * the study asked contributors for, an empty cohort still has one, and
 * `exportStudyCohortCsv` echoes it into the file.
 */
function CohortSection({ onConsentRefused }: { onConsentRefused: () => void }) {
  const { t } = useTranslation();
  const [fromDayKey, setFromDayKey] = useState('');
  const [toDayKey, setToDayKey] = useState('');
  const [cohort, setCohort] = useState<CohortState>({ status: 'idle' });
  const [isPulling, setIsPulling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The export's sentences, from the shipped catalog — the same object the
  // file's preamble is built from, so the screen cannot drift from it.
  const translate: Translate = (key, params) => t(key, params);
  const strings = buildResearchExportStrings(translate);

  async function handlePull(): Promise<void> {
    setIsPulling(true);
    setError(null);
    try {
      const pulled = await pullCohort();
      setCohort(
        pulled.status === 'unavailable' ? { status: 'unavailable' } : { status: 'ready', cohort: pulled.value },
      );
    } catch (caught) {
      // The study account lost its consent mid-session (the wording changed):
      // back to the card with the box, rather than the protocol token here.
      if (isConsentRequiredRefusal(caught)) {
        onConsentRefused();
        return;
      }
      setError(describeErrorForUser(caught, t('research.console.cohort.failed')));
    } finally {
      setIsPulling(false);
    }
  }

  function handleExport(): void {
    if (cohort.status !== 'ready') return;
    downloadCsv({
      filename: `study-cohort-${fromDayKey}-${toDayKey}.csv`,
      body: exportStudyCohortCsv({ cohort: cohort.cohort, fromDayKey, toDayKey, strings }),
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('research.console.cohort.title')}</CardTitle>
          <CardDescription>{t('research.console.cohort.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="study-cohort-from">{t('research.console.cohort.fromLabel')}</Label>
              <Input
                id="study-cohort-from"
                type="date"
                value={fromDayKey}
                onChange={(event) => setFromDayKey(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="study-cohort-to">{t('research.console.cohort.toLabel')}</Label>
              <Input
                id="study-cohort-to"
                type="date"
                value={toDayKey}
                onChange={(event) => setToDayKey(event.target.value)}
              />
            </div>
          </div>

          <Button
            type="button"
            className={STUDY_ACTION_CLASS}
            disabled={isPulling || fromDayKey === '' || toDayKey === ''}
            onClick={() => void handlePull()}
          >
            {isPulling && <BrandIcon name="loader" className="mr-2 h-4 w-4 animate-spin" />}
            {isPulling ? t('research.console.cohort.pulling') : t('research.console.cohort.pull')}
          </Button>

          {error !== null && <p className="text-sm text-destructive-ink">{error}</p>}
          {cohort.status === 'unavailable' && (
            <p className="text-sm text-muted-foreground">{t('research.console.cohort.unavailable')}</p>
          )}
        </CardContent>
      </Card>

      {cohort.status === 'ready' && (
        <StudyCohortPanel
          lines={toneCohortLines({
            // The screen's sentences and the file's are ONE call to one
            // builder — the export writes the same array, one function down.
            lines: buildExportHeaderLines({ cohort: cohort.cohort, fromDayKey, toDayKey, strings }),
            cohort: cohort.cohort,
          })}
          participantCount={cohort.cohort.rows.length}
          onExport={handleExport}
        />
      )}
    </div>
  );
}
