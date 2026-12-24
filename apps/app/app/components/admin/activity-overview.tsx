/**
 * Everybody's strip on one screen: the page that answers "is this person still
 * using it".
 *
 * ── Why it is its own tab ────────────────────────────────────────────────
 *
 * An operator running a study asks that question about everybody at once, and
 * the people list answers it one row at a time over seven days. Here the
 * window is a control, so the same list can be read over a week, a month or a
 * quarter without opening anybody.
 *
 * ── Sorted by last sign in, and the reason is in the model ───────────────
 *
 * `orderByRecentActivity` in `activity-strip.ts` owns the ordering, including
 * the rule that somebody who never arrived sorts last. It is a rule about
 * people rather than about pixels, so it is testable without a render.
 *
 * ── The window is the one the SERVICE drew ───────────────────────────────
 *
 * The control asks for seven, thirty or ninety days, and the sentence above
 * the list reports what came back. A service keeping less than was asked for
 * answers with its retention window, and a page that printed the request
 * instead would label a 30 day strip as 90 days of silence.
 *
 * ── EVERY VALUE IN A ROW IS NAMED ────────────────────────────────────────
 *
 * The date under each name is the last sign in, and it used to say so nowhere:
 * a bare "9/6/2026" under a person is as likely to be read as a joining date.
 * Wide enough, a header row names the columns; below that the row reflows and
 * each value carries its own label instead. Same rule, same shape, as the
 * people list, and the same switch: the width the LIST is given (`@2xl`), not
 * the window's. At 768 px the sidebar leaves the list 464 px, and a header that
 * asked the window drew 544 px of columns there and pushed the page sideways.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';

import { ActivityStrip } from '#app/components/admin/activity-strip';
import { LastSeenValue } from '#app/components/admin/last-seen';
import { Link } from '#app/components/link';
import { Badge } from '#app/components/ui/badge';
import { Button } from '#app/components/ui/button';
import { activityTotal, orderByRecentActivity, type ActivityByAccount } from '#app/lib/admin/activity-strip';
import type { AdminAccountView, AdminActivityWindow } from '#app/lib/admin/admin-wire';
import { SettingsEmpty } from '#app/components/settings/settings-empty';

/** The three windows the control offers. Days, because that is the unit the service counts in. */
export const ACTIVITY_WINDOW_DAYS: readonly number[] = [7, 30, 90];

/**
 * The widths the header and the rows share, as in `people-table.tsx`.
 *
 * The person column GROWS in both, which is what keeps the two fixed columns
 * after it against the right edge of the header and of every row alike. The
 * strip in between takes whatever its window needs, and a wide window simply
 * moves where the squares start, not where the numbers are.
 *
 * The strip is capped at the row's width (`max-w-full`). A thirty or ninety
 * day window is wider than a phone, and wider than a laptop at ninety, so the
 * capped strip takes a line of its own and its squares wrap inside it
 * (`activity-strip.tsx`) instead of pushing the page sideways. The two
 * labelled cells are capped and wrap too, for the reason `people-table.tsx`
 * gives: a long label and its value do not fit one line on a phone.
 */
const COLUMN_CLASS = {
  person: 'min-w-0 flex-1 basis-56',
  strip: 'flex max-w-full shrink-0 items-center gap-2',
  photosRead: 'flex max-w-full shrink-0 flex-wrap items-center gap-x-2 @2xl:block @2xl:w-24 @2xl:text-right',
  lastSeen: 'flex max-w-full shrink-0 flex-wrap items-center gap-x-2 @2xl:block @2xl:w-36 @2xl:text-right',
};

/** Where the whole-instance activity read is. One `kind`, so a spinner and a list can never be on screen together. */
export type ActivityOverviewState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; window: AdminActivityWindow; activity: ActivityByAccount };

export interface ActivityOverviewProps {
  people: AdminAccountView[];
  state: ActivityOverviewState;
  /** The window that was ASKED for. The one that was drawn comes back with the answer. */
  requestedDays: number;
  onRequestDays: (days: number) => void;
  onRetry: () => void;
}

export function ActivityOverview({ people, state, requestedDays, onRequestDays, onRetry }: ActivityOverviewProps) {
  const { t } = useTranslation();
  const rows = orderByRecentActivity({ people, activity: state.kind === 'ready' ? state.activity : null });

  return (
    <div className="space-y-3 md:space-y-4">
      {/* From `md` the days it covers stand at the end of the switch's own line. */}
      <div className="space-y-3 md:flex md:flex-wrap md:items-center md:justify-between md:gap-x-6 md:gap-y-3 md:space-y-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{t('admin.activity.windowLabel')}</span>
          {ACTIVITY_WINDOW_DAYS.map((days) => (
            <Button
              key={days}
              type="button"
              size="sm"
              variant={days === requestedDays ? 'picked' : 'outline'}
              aria-pressed={days === requestedDays}
              onClick={() => onRequestDays(days)}
            >
              <Figures text={t('admin.activity.windowDays', { days })} />
            </Button>
          ))}
        </div>

        {state.kind === 'loading' && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <BrandIcon name="loader" className="h-4 w-4 animate-spin" />
            {t('admin.person.activityLoading')}
          </p>
        )}

        {state.kind === 'failed' && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{t('admin.activity.failed')}</p>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              {t('admin.person.activityRetry')}
            </Button>
          </div>
        )}

        {state.kind === 'ready' && (
          <p className="text-sm text-muted-foreground">
            <Figures
              text={t('admin.person.activityWindow', {
                days: state.window.days,
                from: state.window.fromDay,
                to: state.window.toDay,
              })}
            />
          </p>
        )}
      </div>

      {people.length === 0 ?
        <SettingsEmpty icon="users">{t('admin.people.empty')}</SettingsEmpty>
      : <div className="@container md:-mx-(--card-pad) md:-mb-(--card-pad)">
          <div className="border md:border-x-0 md:border-b-0">
            <ActivityHeader windowDays={state.kind === 'ready' ? state.window.days : null} />
            <ul className="divide-y">
              {rows.map((row) => (
                <li key={row.account.id}>
                  <Link
                    to={`/admin/people/${row.account.id}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 md:px-(--card-pad) @2xl:flex-nowrap transition-colors hover:bg-muted/50 focus-visible:bg-muted/50"
                  >
                    <div className={COLUMN_CLASS.person}>
                      <p className="flex items-center gap-2 truncate font-medium md:text-sm">
                        <span className="truncate">{row.account.displayName ?? t('admin.noName')}</span>
                        {row.account.suspendedAt !== null && (
                          <Badge variant="destructive" className="shrink-0">
                            {t('admin.standing.suspended')}
                          </Badge>
                        )}
                      </p>
                    </div>

                    {row.days !== null && (
                      <div className={`${COLUMN_CLASS.strip} ${stripWidthClass(row.days.length)}`}>
                        <InlineLabel>
                          <Figures text={t('admin.columns.recentDays', { days: row.days.length })} />
                        </InlineLabel>
                        <ActivityStrip days={row.days} size="row" />
                      </div>
                    )}

                    {row.days !== null && (
                      <div className={`${COLUMN_CLASS.photosRead} text-sm tabular-nums`}>
                        <InlineLabel>{t('admin.columns.photosRead')}</InlineLabel>
                        <span>{activityTotal(row.days)}</span>
                      </div>
                    )}

                    <div className={`${COLUMN_CLASS.lastSeen} text-sm tabular-nums`}>
                      <InlineLabel>{t('admin.columns.lastSeen')}</InlineLabel>
                      <span className="text-muted-foreground">
                        <LastSeenValue lastSeenAt={row.account.lastSeenAt} />
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      }
    </div>
  );
}

/**
 * How wide the strip's column is under the header row, so its heading stands over it. A week is one line of squares; a longer
 * window wraps at 15 squares, or at 30 where the list is wide.
 */
function stripWidthClass(days: number): string {
  return days <= 7 ? '@2xl:w-24' : '@2xl:w-52 @4xl:w-[26.125rem]';
}

/**
 * The names of the columns, for the widths that can carry them.
 *
 * `windowDays` is `null` while the strips are loading or after they failed, and
 * then the two columns that only exist with strips are not named. A heading
 * over an absence is a promise the page is not keeping.
 */
function ActivityHeader({ windowDays }: { windowDays: number | null }) {
  const { t } = useTranslation();

  return (
    <div className="hidden items-center gap-x-4 border-b px-4 py-2 md:px-(--card-pad) text-xs font-medium text-muted-foreground @2xl:flex">
      <span className={COLUMN_CLASS.person}>{t('admin.columns.person')}</span>
      {windowDays !== null && (
        <span className={`${COLUMN_CLASS.strip} ${stripWidthClass(windowDays)}`}>
          <Figures text={t('admin.columns.recentDays', { days: windowDays })} />
        </span>
      )}
      {windowDays !== null && <span className={COLUMN_CLASS.photosRead}>{t('admin.columns.photosRead')}</span>}
      <span className={COLUMN_CLASS.lastSeen}>{t('admin.columns.lastSeen')}</span>
    </div>
  );
}

/**
 * The name a value carries below the width the header needs. Same rule as the people list.
 *
 * `shrink-0`, because beside a capped strip it is the squares that should give
 * way and wrap, not the label, which would otherwise break into one word a line.
 */
function InlineLabel({ children }: { children: ReactNode }) {
  return <span className="shrink-0 text-xs text-muted-foreground @2xl:hidden">{children}</span>;
}
