/**
 * Sign in — and, when the account turns out to have no key records, finish the
 * setup that never completed.
 *
 * EXTRACTED from `routes/settings.sync.tsx` (M183 spec 03). `/sign-in` and the
 * signed-out `/settings/sync` screen render THIS component, in one copy: a
 * second credential form is how one of the two quietly rots.
 *
 * ── Why the repair lives HERE and not behind "create an account" ──────────
 *
 * An account whose device died between the signup and the key-record writes
 * exists with no key hierarchy. Sending that user back to "create an account"
 * answers `409` (the account exists) and always will — the only door left open
 * is a sign-in, which is exactly where the missing key records become visible.
 * Without the repair, neither door works and the account is permanently
 * unusable.
 *
 * The repair reuses `SyncSetupFlow` rather than growing a second provisioning
 * path beside it. Because provisioning opens the session mid-ceremony,
 * `onCeremonyActiveChange` has to be threaded up to the caller for the same
 * reason it is on the create path — otherwise `resolveSyncScreen` swaps in the
 * connected panel and unmounts the wizard mid-flight.
 *
 * ── A device that holds another account's diary (ADR-0023) ──────────────
 *
 * `signInToSync` answers `device-held` instead of opening a session, either
 * before any request (the typed address is not the lock's) or right after the
 * login (the id is not the lock's). The button keeps spinning while the held
 * diary is read for the step, and the step then REPLACES this form in one
 * paint with its lines settled. Cancel brings the form back as it was; the
 * erase reloads this same page for the incoming address.
 */
import { useState } from 'react';
import { getFormProps, getInputProps, useForm } from '@conform-to/react';
import type { Submission } from '@conform-to/react';
import { parseWithZod } from '@conform-to/zod/v4';
import { useTranslation } from 'react-i18next';
import { DOOR_ACTION_CLASS } from '#app/components/door-shell';
import { BrandIcon } from '#app/components/brand-icons';

import { AccountSwitchCard } from '#app/components/account-switch-card';
import { CredentialSubmitButton } from '#app/components/credential-submit-button';
import { FieldError } from '#app/components/field-error';
import { HealthConsentStep } from '#app/components/health-consent-step';
import { SyncSetupFlow } from '#app/components/sync-setup-flow';
import { Button } from '#app/components/ui/button';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { readHeldDiaryNotice } from '#app/lib/sync/account-switch';
import { canonicalizeEmail } from '#app/lib/sync/email';
import type { EraseNoticeLine } from '#app/lib/sync/erase-notice';
import { describeErrorForUser } from '#app/lib/sync/error-text';
import { classifySignInFailure } from '#app/lib/sync/sign-in-error';
import { makeSyncSignInSchema, type SyncSignInValues } from '#app/lib/sync/sign-in-schema';
import type { HealthConsentRequestWire } from '#app/lib/sync/engine/client/auth-wire';
import { signInToSync, syncNow, type SignInToSyncResult } from '#app/lib/sync/sync-actions';
import { DeviceHeldByAnotherAccountError, type DeviceLockOwner } from '#app/lib/sync/sync-state';

/** The account-switch step, once its lines are read: whose diary, what an erase loses, and who is arriving. */
interface HeldDevice {
  owner: DeviceLockOwner | null;
  lines: EraseNoticeLine[];
  incomingEmail: string;
}

/** The shape `parseWithZod` hands back for the sign-in form, and what a service refusal is replied onto. */
type SyncSignInSubmission = Submission<SyncSignInValues, string[], SyncSignInValues>;

export function SignInPanel({
  serverUrl,
  initialEmail,
  onCancel,
  onForgot,
  onForgetName,
  onSignedIn,
  onCeremonyActiveChange,
  onCeremonyComplete,
}: {
  serverUrl: string;
  initialEmail: string;
  /** Omitted where there is nowhere to cancel BACK to, e.g. on `/sign-in`, which is a page rather than a mode. */
  onCancel?: () => void;
  /**
   * "Forgot password?" — a NAVIGATION, and the caller owns where to.
   *
   * It used to open an inline recovery form on this same card. `/forgot` is a
   * page of its own now (M192/05), because the answer to it arrives by mail
   * minutes later and a person who closes the tab has to be able to come back
   * to a link rather than to a card three taps deep inside a settings screen.
   */
  onForgot: () => void;
  /** "Not you?" — offered only beside a prefilled name, and only where the caller can act on it. */
  onForgetName?: () => void;
  /**
   * Handed the finished sign-in INSTEAD of the default first pull.
   *
   * `/sign-in` takes this over because it has to survive a failed pull with a
   * retry that never re-asks for the password, and this form is unmounted by
   * then. Without it the default below is right: pull once, and report the
   * failure on the form the person is still looking at.
   */
  onSignedIn?: () => void;
  /**
   * Reports the repair wizard holding something the person must still see, so
   * a surrounding screen can refuse to swap it out. Optional: `/sign-in` is a
   * page of its own with nothing to swap in, and passes nothing.
   */
  onCeremonyActiveChange?: (isActive: boolean) => void;
  /**
   * The repair ceremony FINISHED: its account card was shown and
   * acknowledged.
   *
   * Separate from the flag above, and for the reason recorded in
   * `sync-setup-flow.tsx`: the flag's `false` is re-fired by an effect cleanup
   * and is not an end-of-ceremony signal. A caller that treats it as one acts
   * while the recovery code is still on its way to the screen.
   */
  onCeremonyComplete?: () => void;
}) {
  const { t } = useTranslation();
  const [isBusy, setIsBusy] = useState(false);
  // The service's refusal, fed back into the form as Conform's `lastResult`.
  // It is a FORM-level error on purpose: one status answers both a wrong name
  // and a wrong passphrase, so naming a field would be a guess — and an
  // account-enumeration oracle if the guess were right.
  const [lastResult, setLastResult] = useState<ReturnType<SyncSignInSubmission['reply']> | undefined>(undefined);
  const [repair, setRepair] = useState<
    | (Extract<SignInToSyncResult, { status: 'setup-incomplete' }> & {
        passphrase: string;
      })
    | null
  >(null);
  // THE CONSENT THE REPAIR NEEDS FIRST, once ticked (M266). `null` until then.
  // The ceremony below writes the key records the moment it mounts, and the
  // core refuses them to an account that owes the instance a consent, so it is
  // not mounted until the account owes nothing or the box has been ticked.
  const [agreedConsent, setAgreedConsent] = useState<HealthConsentRequestWire | null>(null);
  // THE STEP, when the device holds another account's diary (ADR-0023). Set
  // only once its lines are read, so it is drawn once, settled.
  const [held, setHeld] = useState<HeldDevice | null>(null);

  const [form, fields] = useForm({
    id: 'sync-signin',
    lastResult,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: makeSyncSignInSchema(t) });
    },
    // Nothing red before the person asks for it, but a corrected field clears
    // its own error as it is typed. See `.claude/conform-to-react.md`.
    shouldRevalidate: 'onInput',
    defaultValue: { email: initialEmail, passphrase: '' },
    onSubmit(event, { submission }) {
      // No action to post to: signing in is Argon2id and a fetch to the sync
      // service, both in this browser, and the default navigation would
      // abandon them.
      event.preventDefault();
      if (submission?.status !== 'success') return;
      void handleSubmit(submission);
    },
  });

  async function handleSubmit(submission: SyncSignInSubmission): Promise<void> {
    if (submission.status !== 'success') return;
    const { email, passphrase } = submission.value;
    setIsBusy(true);
    setLastResult(undefined);
    try {
      // THE CANONICAL FORM goes to the service — NFKC, trimmed, lowercased,
      // the same normalisation the server's unique index applies. Sending the
      // raw field would derive a verifier against a different string, which on
      // screen is indistinguishable from a wrong password.
      const result = await signInToSync({ serverUrl, email: canonicalizeEmail(email), passphrase });
      if (result.status === 'device-held') {
        await showAccountSwitch({ owner: result.owner, incomingEmail: email });
        return;
      }
      if (result.status === 'setup-incomplete') {
        setRepair({ ...result, passphrase });
        return;
      }
      if (onSignedIn !== undefined) {
        onSignedIn();
        return;
      }
      await syncNow();
    } catch (caught) {
      // THE GUARD'S OWN REFUSAL, for a lock another tab wrote while this
      // sign-in ran: the same step, never an error under the form.
      if (caught instanceof DeviceHeldByAnotherAccountError) {
        await showAccountSwitch({ owner: caught.owner, incomingEmail: email });
        return;
      }
      setLastResult(submission.reply({ formErrors: [describeSignInError(caught, t)] }));
    } finally {
      setIsBusy(false);
    }
  }

  /** Reads the held diary while the button still spins, then swaps the form for the step. */
  async function showAccountSwitch({
    owner,
    incomingEmail,
  }: {
    owner: DeviceLockOwner | null;
    incomingEmail: string;
  }): Promise<void> {
    const lines = await readHeldDiaryNotice({ owner });
    setHeld({ owner, lines, incomingEmail });
  }

  // The hint under the email field, and the id it shares with that field's
  // `aria-describedby`. It exists because someone who set a password via an
  // invite link goes looking for a username afterwards: there is none, the
  // email address is the only identifier, and its letter case makes no
  // difference (`canonicalizeEmail` lowercases it before the server ever
  // sees it).
  const emailHintId = `${fields.email.id}-hint`;
  const emailInputProps = getInputProps(fields.email, { type: 'email' });
  const emailDescribedBy = [emailInputProps['aria-describedby'], emailHintId].filter(Boolean).join(' ');

  if (held !== null) {
    return (
      <AccountSwitchCard
        owner={held.owner}
        lines={held.lines}
        incomingEmail={held.incomingEmail}
        // THIS PAGE, AGAIN, as a new document: `/sign-in` or the signed-out
        // settings screen, filled in for the incoming address.
        destination={globalThis.window.location.pathname}
        onCancel={() => setHeld(null)}
      />
    );
  }

  if (repair !== null) {
    const owedConsent = repair.healthConsent;
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('sync.signIn.finishSetup')}</p>
        {owedConsent !== null && agreedConsent === null ?
          <HealthConsentStep onAgree={() => setAgreedConsent({ version: owedConsent.version })} />
        : <SyncSetupFlow
            resume={{ passphrase: repair.passphrase }}
            onCeremonyActiveChange={onCeremonyActiveChange}
            onCeremonyComplete={onCeremonyComplete}
            provision={async (input) => {
              const outcome = await repair.completeSetup({
                passphrase: input.passphrase,
                healthConsent: agreedConsent,
              });
              // Fired, never awaited, for the same reason as the create path: the
              // ceremony is finished the moment the key records exist, and a
              // network round trip after that would only hold the screen.
              void syncNow().catch(() => undefined);
              return outcome;
            }}
          />
        }
      </div>
    );
  }

  return (
    <form {...getFormProps(form)} className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('sync.signIn.intro')}</p>
      <div className="space-y-2">
        <Label htmlFor={fields.email.id}>{t('sync.emailLabel')}</Label>
        {/* Conform owns the field: id, name, seeded value and the
            `aria-invalid`/`aria-describedby` pair all come from the same
            metadata `FieldError` reads. No `required` — the browser's native
            popup would intercept the submit with untranslated copy. The hint
            below exists because people who set a password via an invite link
            go looking for a username afterwards: the email address is the
            only identifier, and its letter case makes no difference. */}
        <Input
          {...emailInputProps}
          aria-describedby={emailDescribedBy}
          autoComplete="username"
          spellCheck={false}
          autoCapitalize="none"
        />
        <p id={emailHintId} className="text-xs text-muted-foreground">
          {t('sync.signIn.emailHint')}
        </p>
        <FieldError id={fields.email.errorId} errors={fields.email.errors} />
        {/* Beside the prefilled address, because that is the thing it disowns.
            The device remembers an address so a returning person does not have
            to type it; the shared or handed-on device needs one line to say
            the address is not theirs. */}
        {onForgetName !== undefined && initialEmail !== '' && (
          <button
            type="button"
            onClick={onForgetName}
            className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {t('sync.signIn.notYou')}
          </button>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor={fields.passphrase.id}>{t('sync.passphraseLabel')}</Label>
        <Input {...getInputProps(fields.passphrase, { type: 'password' })} autoComplete="current-password" />
        <FieldError id={fields.passphrase.errorId} errors={fields.passphrase.errors} />
      </div>
      <FieldError id={form.errorId} errors={form.errors} />
      <div className="flex flex-col gap-2">
        {/* NOT a plain submit button: it stays disabled in the server-rendered
            markup, so a submit that lands before hydration cannot turn this
            passphrase into a `?passphrase=…` in the address bar. See
            `credential-submit-button.tsx`. */}
        <CredentialSubmitButton className={DOOR_ACTION_CLASS} disabled={isBusy}>
          {isBusy && <BrandIcon name="loader" className="h-4 w-4 animate-spin" />}
          {isBusy ? t('sync.signIn.working') : t('sync.signIn.submit')}
        </CredentialSubmitButton>
        <button
          type="button"
          onClick={onForgot}
          className="min-h-11 text-sm md:min-h-8 text-primary underline-offset-4 hover:underline"
        >
          {t('sync.signIn.forgot')}
        </button>
        {onCancel !== undefined && (
          <Button type="button" variant="ghost" className="h-11 w-full" onClick={onCancel}>
            {t('sync.cancel')}
          </Button>
        )}
      </div>
    </form>
  );
}

/**
 * Turns a sign-in failure into copy the user can act on.
 *
 * ONE message for a wrong address and a wrong password, because the service
 * answers one status for both — telling them apart would make this form an
 * account-enumeration oracle. Everything else keeps its own words: a DEK that
 * will not unwrap is not a wrong passphrase, and saying so sends people to try
 * harder at something that cannot work.
 */
function describeSignInError(cause: unknown, t: (key: string) => string): string {
  if (classifySignInFailure(cause) === 'rejected') return t('sync.signIn.failed');
  return describeErrorForUser(cause, t('sync.signIn.failed'));
}
