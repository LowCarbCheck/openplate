/**
 * The queue of reported estimates: one row each, newest first.
 *
 * ── The queue carries nothing out of anybody's diary ─────────────────────
 *
 * A row names a report and an account, whether a photograph came with it, when
 * it arrived and when it deletes itself. It does NOT name the food, and it
 * does not draw the photograph. That is the service's decision rather than a
 * gap here: `feedback-admin-store.ts` leaves the figures out of the list so a
 * screenshot of the queue is not a page of other people's meals, and the
 * figures belong to the one report a reviewer opened.
 *
 * ── No thumbnails, deliberately ──────────────────────────────────────────
 *
 * Every read of a photograph is logged with the administrator who read it
 * (`admin-feedback-routes.ts`, the audit comment). A queue that drew twenty
 * thumbnails would write twenty audit lines nobody chose to create, and it
 * would bury the one line that says which meal was actually looked at. The
 * photograph is on the report's own page, one deliberate opening at a time.
 *
 * ── The row is not a link ────────────────────────────────────────────────
 *
 * Unlike the people list, where the row is one `<a>` and every action moved to
 * the person's page. A report has exactly one action, deleting it now, and it
 * is the action an operator takes from the queue after reading one line. So
 * the row carries a link and a button side by side rather than swallowing the
 * button inside the link.
 */
import { useTranslation } from 'react-i18next';
import { Figures } from '#app/components/figures';
import { BrandIcon } from '#app/components/brand-icons';

import { ConfirmButton } from '#app/components/admin/person-actions';
import { Link } from '#app/components/link';
import type { AdminFeedbackReport } from '#app/lib/admin/admin-wire';
import { reportDeletesAt } from '#app/lib/admin/feedback-console';
import { formatNumericDate } from '#app/i18n/date-locale';
import { SettingsEmpty } from '#app/components/settings/settings-empty';

export interface FeedbackQueueProps {
  reports: AdminFeedbackReport[];
  /** The window this instance advertises. Every row states its own deletion date from it. */
  retentionDays: number;
  /** The report a delete is in flight for, or `null`. One at a time, so the row that is going says so. */
  deletingId: number | null;
  onDelete: (reportId: number) => void;
}

export function FeedbackQueue({ reports, retentionDays, deletingId, onDelete }: FeedbackQueueProps) {
  const { t } = useTranslation();

  if (reports.length === 0) return <SettingsEmpty icon="inbox">{t('admin.feedback.empty')}</SettingsEmpty>;

  return (
    <div className="@container md:-mx-(--card-pad) md:-mb-(--card-pad)">
      <ul className="divide-y border md:border-x-0 md:border-b-0">
        {reports.map((report) => (
          <FeedbackRow
            key={report.id}
            report={report}
            retentionDays={retentionDays}
            isDeleting={deletingId === report.id}
            onDelete={() => onDelete(report.id)}
          />
        ))}
      </ul>
    </div>
  );
}

/** One report: what it is, when it goes, a way in, and the one action. */
function FeedbackRow({
  report,
  retentionDays,
  isDeleting,
  onDelete,
}: {
  report: AdminFeedbackReport;
  retentionDays: number;
  isDeleting: boolean;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const deletesAt = reportDeletesAt({ createdAt: report.createdAt, retentionDays });

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-(--card-pad) @2xl:grid @2xl:grid-cols-[minmax(7rem,1fr)_minmax(0,12rem)_14rem_auto]">
      <div className="min-w-0 flex-1 basis-56 space-y-1">
        <p className="font-medium md:text-sm">
          <Link to={`/admin/feedback/${report.id}`} className="underline-offset-4 hover:underline">
            {t('admin.feedback.reportTitle', { id: report.id })}
          </Link>
        </p>
        <p className="text-sm text-muted-foreground">{t('admin.feedback.person', { id: report.accountId })}</p>
      </div>
      <p className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
        {report.hasImage ?
          <>
            <BrandIcon name="image" className="h-4 w-4" />
            {t('admin.feedback.hasPhoto')}
          </>
        : <>
            <BrandIcon name="image-off" className="h-4 w-4" />
            {t('admin.feedback.noPhoto')}
          </>
        }
      </p>
      {/* Capped at the row, so the two date lines wrap. "Si cancella
          automaticamente il 20/10/2026" is 328 px on one line, and a 360 px
          phone gives the row 294. */}
      <div className="max-w-full shrink-0 space-y-1 text-sm text-muted-foreground max-md:sm:text-right">
        <p>
          <Figures
            text={t('admin.feedback.reportedAt', { date: formatNumericDate(report.createdAt, i18n.language) })}
          />
        </p>
        {deletesAt !== null && (
          <p>
            <Figures text={t('admin.feedback.deletesAt', { date: formatNumericDate(deletesAt, i18n.language) })} />
          </p>
        )}
      </div>
      <ConfirmButton
        label={t('admin.feedback.deleteCta')}
        title={t('admin.feedback.deleteConfirmTitle', { id: report.id })}
        body={t('admin.feedback.deleteConfirmBody')}
        confirmLabel={t('admin.feedback.deleteConfirmCta')}
        isBusy={isDeleting}
        onConfirm={onDelete}
      />
    </li>
  );
}
