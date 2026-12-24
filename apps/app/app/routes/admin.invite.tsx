/**
 * `/admin/invite` — one address, and the three things that ride with it.
 *
 * ── Why this is a page and not a dialog on the console ───────────────────
 *
 * Its RESULT is the reason. On an instance with mail the answer is one
 * sentence, but on one without, the answer is a link that must be read,
 * copied, and understood as a credential before it is sent anywhere. That does
 * not belong in a box somebody dismisses with the escape key.
 *
 * ── The defaults are the whole design ────────────────────────────────────
 *
 * Type an address, press the button. The name is optional, the role is
 * standard, the allowance and the expiry are prefilled with values that suit
 * the ordinary case. An administrator inviting their fifth colleague should
 * not have to make four decisions again.
 *
 * ── A trial where the instance has one (M253/05) ─────────────────────────
 *
 * On an instance whose handshake names a scan trial (`instance.trial`), the
 * form offers "Free trial (N scans)" or "Standing allowance", the trial
 * picked, and sends `"trial": true`: the core writes its own trial pair, so no
 * number is typed here. The form waits for the handshake before it draws, so
 * the choice is there from its first paint and never arrives under a cursor.
 *
 * ── The first sentence is true before anything is sent ───────────────────
 *
 * It used to say "They get a mail with a link" on every instance, including
 * the ones that send no mail and hand the administrator the link instead. The
 * same handshake names `instance.mail`, so the sentence is picked from it
 * (`inviteBodyKey`), with a third one for a handshake that did not answer.
 *
 * ── Client-only, like every account screen ───────────────────────────────
 *
 * The loader answers "does this instance have a server" and nothing else. The
 * invitation is created by the browser against that server, so this app's own
 * server never holds an administrator's token and never sees an invitation
 * link.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getCollectionProps, getFormProps, getInputProps, getSelectProps, useForm } from '@conform-to/react';
import { parseWithZod } from '@conform-to/zod/v4';
import { Figures } from '#app/components/figures';
import { BrandIcon } from '#app/components/brand-icons';

import { NotAnAdministratorCard } from '#app/components/admin/not-an-administrator';
import { InviteResult } from '#app/components/admin/invite-result';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { Input } from '#app/components/ui/input';
import { NativeSelect } from '#app/components/ui/native-select';
import { Label } from '#app/components/ui/label';
import { ADMIN_HANDLE } from '#app/lib/admin/admin-handle';
import { currentAdminClient } from '#app/lib/admin/admin-session';
import {
  DEFAULT_INVITE_ALLOWANCE,
  DEFAULT_INVITE_EXPIRY_DAYS,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_INVITE_EXPIRY_DAYS,
  makeInviteSchema,
  type InviteFormValues,
} from '#app/lib/admin/invite-schema';
import { canonicalizeEmail } from '#app/lib/sync/email';
import type { Delivery } from '#app/lib/admin/admin-wire';
import { inviteBodyKey } from '#app/lib/admin/link-delivery';
import { isSyncRequestError } from '#app/lib/sync/engine/client/sync-error';
import { useAppNavigate } from '#app/hooks/use-app-navigate';
import { useServerInstanceRead } from '#app/hooks/use-server-instance';
import { offeredTrialScans } from '#app/lib/plans/signup-door';

/** What the page is doing. `sent` carries the answer the result card needs and nothing else. */
type InviteState =
  { kind: 'form' } | { kind: 'working' } | { kind: 'forbidden' } | { kind: 'sent'; email: string; delivery: Delivery };

export const handle = ADMIN_HANDLE;

export default function AdminInvite() {
  const { t } = useTranslation();
  const { isSettled, instance } = useServerInstanceRead();

  if (!isSettled) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('admin.invite.title')}</CardTitle>
        </CardHeader>
        <CardContent className="flex justify-center py-4" aria-busy="true">
          <BrandIcon name="loader" className="h-5 w-5 animate-spin text-muted-foreground" />
          <span className="sr-only">{t('chrome.loading')}</span>
        </CardContent>
      </Card>
    );
  }
  return <AdminInviteForm trialScans={offeredTrialScans(instance)} mail={instance?.mail ?? null} />;
}

/** What the form knows from the handshake before anything is sent. */
interface AdminInviteFormProps {
  trialScans: number | null;
  /** `instance.mail`, or `null` when the handshake did not answer. */
  mail: boolean | null;
}

/** The invitation form, once the handshake says whether the instance runs a trial and sends mail. */
function AdminInviteForm({ trialScans, mail }: AdminInviteFormProps) {
  const { t } = useTranslation();
  const navigate = useAppNavigate();
  const [state, setState] = useState<InviteState>({ kind: 'form' });
  const [failure, setFailure] = useState<string | null>(null);

  const [form, fields] = useForm({
    id: 'admin-invite',
    defaultValue: {
      email: '',
      displayName: '',
      role: 'member',
      dailyAiLimit: String(DEFAULT_INVITE_ALLOWANCE),
      expiresInDays: String(DEFAULT_INVITE_EXPIRY_DAYS),
      // The trial is PICKED where there is one: it is the instance's own offer.
      grant: trialScans === null ? 'standing' : 'trial',
    },
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: makeInviteSchema(t) });
    },
    shouldRevalidate: 'onInput',
    onSubmit(event, { submission }) {
      event.preventDefault();
      if (submission?.status !== 'success') return;
      void send(submission.value);
    },
  });

  async function send(values: InviteFormValues): Promise<void> {
    const client = currentAdminClient();
    if (client === null) {
      setState({ kind: 'forbidden' });
      return;
    }
    setState({ kind: 'working' });
    setFailure(null);
    // CANONICALISED HERE, so the address in the result card is the one the
    // service stored. Showing what was typed would tell an administrator they
    // invited `Anna@Example.ORG` when the account is `anna@example.org`.
    const email = canonicalizeEmail(values.email);
    const displayName = values.displayName.trim();
    // A TRIAL SENDS NO NUMBER: the core writes its own pair for it.
    const isTrial = trialScans !== null && values.grant === 'trial';
    try {
      const outcome = await client.createInvite({
        email,
        displayName: displayName === '' ? null : displayName,
        role: values.role,
        dailyAiLimit: isTrial ? undefined : values.dailyAiLimit,
        trial: isTrial ? true : undefined,
        expiresInDays: values.expiresInDays,
      });
      if (outcome.status === 'forbidden') {
        setState({ kind: 'forbidden' });
        return;
      }
      setState({ kind: 'sent', email, delivery: { emailed: outcome.value.emailed, link: outcome.value.link } });
    } catch (error) {
      // A `409` is the one failure with a useful sentence: this address already
      // has an account, so the person does not need an invitation, they need
      // to sign in. Everything else is the same "it did not go through".
      const alreadyHere = isSyncRequestError(error) && error.kind === 'conflict';
      setFailure(alreadyHere ? t('admin.invite.exists', { email }) : t('admin.invite.failed'));
      setState({ kind: 'form' });
    }
  }

  if (state.kind === 'forbidden') return <NotAnAdministratorCard />;
  const isTrialPicked = trialScans !== null && fields.grant.value !== 'standing';

  if (state.kind === 'sent') {
    return (
      <InviteResult
        email={state.email}
        delivery={state.delivery}
        next={{
          kind: 'invite-another',
          onClick: () => {
            setState({ kind: 'form' });
            setFailure(null);
          },
        }}
      />
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('admin.invite.title')}</CardTitle>
        <CardDescription>{t(inviteBodyKey({ mail }))}</CardDescription>
      </CardHeader>
      <CardContent>
        <form {...getFormProps(form)} className="space-y-4 md:grid md:grid-cols-2 md:gap-x-4 md:gap-y-5 md:space-y-0">
          <div className="space-y-2">
            <Label htmlFor={fields.email.id}>{t('admin.invite.emailLabel')}</Label>
            <Input {...getInputProps(fields.email, { type: 'email' })} autoComplete="off" />
            {fields.email.errors !== undefined && (
              <p className="text-sm text-red-600 dark:text-red-400">{fields.email.errors}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor={fields.displayName.id}>{t('admin.invite.nameLabel')}</Label>
            <Input
              {...getInputProps(fields.displayName, { type: 'text' })}
              autoComplete="off"
              maxLength={MAX_DISPLAY_NAME_LENGTH}
            />
            <p className="text-xs text-muted-foreground">{t('admin.invite.nameHint')}</p>
          </div>

          {trialScans !== null && (
            <fieldset data-slot="invite-grant" className="space-y-2 md:col-span-full">
              <legend className="text-sm font-medium">{t('admin.invite.grantLabel')}</legend>
              {getCollectionProps(fields.grant, { type: 'radio', options: ['trial', 'standing'] }).map(
                ({ key, ...props }) => (
                  <label key={key} htmlFor={props.id} className="flex min-h-11 items-center gap-2 text-sm md:min-h-8">
                    <input {...props} className="h-4 w-4 accent-primary" />
                    {props.value === 'trial' ?
                      t('admin.invite.grantTrial', { count: trialScans })
                    : t('admin.invite.grantStanding')}
                  </label>
                ),
              )}
            </fieldset>
          )}

          <div className="grid gap-4 sm:grid-cols-2 md:col-span-full">
            <div className="space-y-2">
              <Label htmlFor={fields.role.id}>{t('admin.role.label')}</Label>
              <NativeSelect {...getSelectProps(fields.role)}>
                <option value="member">{t('admin.role.standard')}</option>
                <option value="admin">{t('admin.role.admin')}</option>
              </NativeSelect>
            </div>

            {/* The picked grant reveals its own field: a standing allowance is
                a number, a trial is the instance's and has none. */}
            {!isTrialPicked && (
              <div className="space-y-2">
                <Label htmlFor={fields.dailyAiLimit.id}>{t('admin.invite.allowanceLabel')}</Label>
                <Input {...getInputProps(fields.dailyAiLimit, { type: 'number' })} min={0} step={1} />
                <p className="text-xs text-muted-foreground">
                  <Figures text={t('admin.invite.allowanceHint')} />
                </p>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor={fields.expiresInDays.id}>{t('admin.invite.expiryLabel')}</Label>
            <Input
              {...getInputProps(fields.expiresInDays, { type: 'number' })}
              min={1}
              max={MAX_INVITE_EXPIRY_DAYS}
              step={1}
              className="sm:max-w-[10rem]"
            />
            <p className="text-xs text-muted-foreground"><Figures text={t('admin.invite.expiryHint')} /></p>
            {fields.expiresInDays.errors !== undefined && (
              <p className="text-sm text-red-600 dark:text-red-400">{fields.expiresInDays.errors}</p>
            )}
          </div>

          {failure !== null && <p className="text-sm text-red-600 md:col-span-full dark:text-red-400">{failure}</p>}

          <div className="flex flex-col gap-2 sm:flex-row md:col-span-full">
            <Button type="submit" disabled={state.kind === 'working'}>
              {state.kind === 'working' && <BrandIcon name="loader" className="h-4 w-4 animate-spin" />}
              {state.kind === 'working' ? t('admin.invite.sending') : t('admin.invite.submit')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => void navigate('/admin')}>
              {t('admin.invite.back')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
