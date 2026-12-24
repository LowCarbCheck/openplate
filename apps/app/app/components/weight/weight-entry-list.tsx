import { BrandIcon } from '#app/components/brand-icons';
import { useTranslation } from 'react-i18next';
import { formatRecordDay } from '#app/lib/format-day-label';
import { browserTimezone } from '#app/lib/format-instant';
import { formatMacroNumberIn } from '#app/lib/format-macro-number';
import { todayInTimezone } from '#app/lib/user-days';
import { fromKg, type WeightUnit } from '#app/lib/weight-units';
import { ConfirmAction } from '#app/components/confirm-action';
import { Button } from '#app/components/ui/button';

/** One weigh-in row rendered in the recent-entries list. */
export interface WeightEntryRow {
  /** Opaque row id — a local-store client id (M117/03), not a numeric server id. */
  id: string;
  /** Calendar day, `YYYY-MM-DD`. */
  measuredAt: string;
  weightKg: number;
}

interface WeightEntryListProps {
  entries: WeightEntryRow[];
  /** `_intent` value posted to the route action for a delete. */
  deleteIntent: string;
  /** Unit each row's weight is displayed in — stored data (and the delete action) stay kg-keyed either way. */
  weightUnit: WeightUnit;
}

/**
 * Recent weigh-ins, newest first, each with a confirm-guarded delete
 * (DESIGN.md §7 — no `window.confirm`). Presentational: it renders loader data
 * and posts deletes to the owning route's action via `ConfirmAction`.
 */
export function WeightEntryList({ entries, deleteIntent, weightUnit }: WeightEntryListProps) {
  const { t, i18n } = useTranslation();
  const today = todayInTimezone(browserTimezone());

  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('trends.weight.empty')}</p>;
  }

  return (
    <ul className="divide-y">
      {entries.map((entry) => (
        <li key={entry.id} className="flex items-center justify-between py-2 text-sm md:py-1">
          <span className="text-muted-foreground">{formatRecordDay(entry.measuredAt, { today, language: i18n.language })}</span>
          <span className="flex items-center gap-3">
            <span className="font-medium font-mono tabular-nums">
              {formatMacroNumberIn(i18n.language, fromKg(entry.weightKg, weightUnit))} {weightUnit}
            </span>
            <ConfirmAction
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0"
                  aria-label={t('trends.weight.deleteLabel', { date: entry.measuredAt })}
                >
                  <BrandIcon name="trash" className="text-muted-foreground" />
                </Button>
              }
              title={t('trends.weight.deleteTitle')}
              description={t('trends.weight.deleteDescription')}
              confirmText={t('trends.weight.deleteConfirm')}
              confirmVariant="destructive"
              formData={{ _intent: deleteIntent, weightEntryId: entry.id }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}
