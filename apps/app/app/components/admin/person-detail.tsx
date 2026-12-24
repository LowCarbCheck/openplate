/**
 * One person, opened: what is known about them, and everything an
 * administrator may do to them.
 *
 * ── Presentational, like the list ────────────────────────────────────────
 *
 * It takes a person, an activity request that is either running, failed or
 * answered, and one callback per action. The route owns the client, the fetch
 * and the re-read after every change, which is what lets this file be rendered
 * in a test with no session and no network, including in the state that
 * matters most: somebody who has never signed in.
 *
 * ── This is where every action lives now ─────────────────────────────────
 *
 * They used to be five buttons on every row of the list. A list is for finding
 * somebody; a page about one person is where changing them belongs, and it is
 * also the only place there is room to say what a change does before it is
 * made.
 *
 * ── Your own page still refuses two of them ──────────────────────────────
 *
 * The service refuses an administrator's changes to their own account, and the
 * reason is worth keeping visible: an instance whose last administrator
 * suspended or deleted themselves has nobody left who can undo it. Rather than
 * offer the buttons and explain the refusal, they are simply absent. Looking is
 * not changing, so an administrator may read their own page in full.
 *
 * ── It shows nothing that is not already stored ──────────────────────────
 *
 * Four facts, and all four are columns the service already had: a last-seen
 * instant, a join date, today's counter against the allowance, and one integer
 * per day. There is no diary content here, and there is none to be had: the
 * blobs are encrypted on the device and the operator of the instance cannot
 * read them. The screen says so rather than leaving an operator to assume the
 * absence is a missing feature.
 *
 * ── A quiet day is drawn; an absent day is not ───────────────────────────
 *
 * One square per entry the service sent, and the service sends every day of
 * the window (`activity-strip.ts` has the reasoning). So an empty square means
 * "this day happened and nothing was read", and the only days with no square
 * are the ones before the window, which the sentence under the strip names
 * outright. Nothing here is allowed to make those two look the same.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Figures } from '#app/components/figures';
import { BrandIcon } from '#app/components/brand-icons';

import { AccountLabelChip } from '#app/components/admin/account-label-chip';
import { ActivityStrip } from '#app/components/admin/activity-strip';
import { LastSeenValue } from '#app/components/admin/last-seen';
import { ConfirmButton, DeletePersonButton, PersonEditor, type PersonEdit } from '#app/components/admin/person-actions';
import { Link } from '#app/components/link';
import { Badge } from '#app/components/ui/badge';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { activityTotal } from '#app/lib/admin/activity-strip';
import type { AdminAccountActivity, AdminAccountView } from '#app/lib/admin/admin-wire';
import { formatNumericDate } from '#app/i18n/date-locale';
import { adminUsage } from '#app/lib/admin/admin-usage';
import { SettingsSplitRow } from '#app/components/settings/settings-split';

/** Where the activity request is. One `kind`, so a spinner and a strip can never be on screen together. */
export type PersonActivityState =
  { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; activity: AdminAccountActivity };

/** What this page can ask the route to do. Each resolves when the change has been stored and the account re-read. */
export interface PersonDetailActions {
  onSave: (input: PersonEdit) => Promise<void>;
  onSetSuspended: (input: { suspended: boolean }) => Promise<void>;
  onSendResetMail: () => Promise<void>;
  onDelete: () => Promise<void>;
}

export interface PersonDetailProps extends PersonDetailActions {
  person: AdminAccountView;
  activity: PersonActivityState;
  /** True on the signed-in administrator's own page. Suspension and deletion are absent there. */
  isSelf: boolean;
  /** Asks for the strip again after a failure. The person is already in hand, so only the strip is re-read. */
  onRetryActivity: () => void;
}

export function PersonDetail({ person, activity, isSelf, onRetryActivity, ...actions }: PersonDetailProps) {
  const { t, i18n } = useTranslation();
  const [isEditing, setIsEditing] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isSuspended = person.suspendedAt !== null;

  /**
   * One action, with its own failure beside it.
   *
   * The message is deliberately ours rather than the server's: `PROTOCOL.md`
   * §4 forbids branching on its prose, and showing it would put an English
   * sentence from another codebase into a German page.
   */
  async function run(action: () => Promise<void>): Promise<void> {
    setIsBusy(true);
    setError(null);
    try {
      await action();
      setIsEditing(false);
    } catch {
      setError(t('admin.edit.failed'));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Button asChild type="button" variant="ghost" size="sm" className="md:-ml-3">
        <Link to="/admin">
          <BrandIcon name="arrow-left" className="h-4 w-4" />
          {t('admin.person.back')}
        </Link>
      </Button>

      <SettingsSplitRow
        className="gap-6"
        main={
          <Card>
            <CardHeader>
              <CardTitle className="truncate">{person.displayName ?? t('admin.noName')}</CardTitle>
              <CardDescription className="truncate">{person.email}</CardDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {isSelf && <Badge variant="outline">{t('admin.you')}</Badge>}
                <Badge variant="secondary">
                  {person.role === 'admin' ? t('admin.role.admin') : t('admin.role.standard')}
                </Badge>
                <Badge variant={isSuspended ? 'destructive' : 'outline'}>
                  {isSuspended ? t('admin.standing.suspended') : t('admin.standing.active')}
                </Badge>
                {person.label !== null && <AccountLabelChip label={person.label} />}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 md:grid-cols-4 md:border-t md:pt-5">
                <div>
                  <dt className="text-xs text-muted-foreground">{t('admin.columns.lastSeen')}</dt>
                  <dd>
                    <LastSeenValue lastSeenAt={person.lastSeenAt} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t('admin.columns.joined')}</dt>
                  <dd>{formatNumericDate(person.createdAt, i18n.language)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t('admin.columns.usedToday')}</dt>
                  <dd>{adminUsage({ person, t })}</dd>
                </div>
                {/* THE FREE SCANS (M253/05), only for an account that has a scan
                trial: used against given, both from the account row. */}
                {person.trialScans !== null && (
                  <div data-slot="person-trial-scans">
                    <dt className="text-xs text-muted-foreground">{t('admin.columns.trialScans')}</dt>
                    <dd>
                      <Figures
                        text={t('admin.trialScansUsed', {
                          used: person.trialScans.granted - person.trialScans.left,
                          granted: person.trialScans.granted,
                        })}
                      />
                    </dd>
                  </div>
                )}
              </dl>

              {error !== null && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

              {isEditing ?
                <PersonEditor
                  person={person}
                  isBusy={isBusy}
                  onCancel={() => setIsEditing(false)}
                  onSave={(next) => void run(() => actions.onSave(next))}
                />
              : <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setIsEditing(true)}>
                    {t('admin.edit.open')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    // The small size pads a button with an icon 2 px less a side. This icon stands over the label.
                    className="relative has-[>svg]:px-3"
                    disabled={isBusy}
                    onClick={() => void run(() => actions.onSendResetMail())}
                  >
                    {/* The label keeps the button's width while busy and the
                    spinner is drawn over it, so no neighbour moves. An icon
                    beside the label would not fit "Envoyer un lien de
                    réinitialisation" on a 360 px phone. */}
                    <span className={isBusy ? 'opacity-0' : undefined}>{t('admin.resetMail.cta')}</span>
                    {isBusy && <BrandIcon name="loader" className="absolute inset-0 m-auto h-4 w-4 animate-spin" />}
                  </Button>
                  {!isSelf && (
                    <>
                      {isSuspended ?
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void run(() => actions.onSetSuspended({ suspended: false }))}
                        >
                          {t('admin.reactivate.cta')}
                        </Button>
                      : <ConfirmButton
                          label={t('admin.suspend.cta')}
                          title={t('admin.suspend.confirmTitle', { email: person.email })}
                          body={t('admin.suspend.confirmBody')}
                          confirmLabel={t('admin.suspend.confirmCta')}
                          isBusy={isBusy}
                          onConfirm={() => void run(() => actions.onSetSuspended({ suspended: true }))}
                        />
                      }
                      <DeletePersonButton
                        email={person.email}
                        isBusy={isBusy}
                        onConfirm={() => void run(() => actions.onDelete())}
                      />
                    </>
                  )}
                </div>
              }

              {isSelf && <p className="text-xs text-muted-foreground">{t('admin.person.selfNote')}</p>}
            </CardContent>
          </Card>
        }
        aside={
          <Card>
            <CardHeader>
              <CardTitle>{t('admin.person.activityTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <ActivitySection state={activity} onRetry={onRetryActivity} />
              <p className="text-xs text-muted-foreground">{t('admin.person.noDiary')}</p>
            </CardContent>
          </Card>
        }
      />
    </div>
  );
}

/** The three things the strip can be. Guard clauses first, the strip last. */
function ActivitySection({ state, onRetry }: { state: PersonActivityState; onRetry: () => void }) {
  const { t } = useTranslation();

  if (state.kind === 'loading') {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <BrandIcon name="loader" className="h-4 w-4 animate-spin" />
        {t('admin.person.activityLoading')}
      </p>
    );
  }

  if (state.kind === 'failed') {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{t('admin.person.activityFailed')}</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t('admin.person.activityRetry')}
        </Button>
      </div>
    );
  }

  const { activity } = state;
  const total = activityTotal(activity.days);

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        <Figures text={t('admin.person.activityWindow', {
          days: activity.window.days,
          from: activity.window.fromDay,
          to: activity.window.toDay,
        })} />
      </p>
      <ActivityStrip days={activity.days} />
      <p className="text-sm">
        {total === 0 ? t('admin.person.activityQuiet') : t('admin.person.activityTotal', { photos: total })}
      </p>
      <p className="text-xs text-muted-foreground">{t('admin.person.activityLegend')}</p>
    </div>
  );
}
