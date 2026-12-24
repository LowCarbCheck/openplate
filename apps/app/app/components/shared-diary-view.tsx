/**
 * A patient's diary, read-only, decrypted ON THE CLINICIAN'S DEVICE.
 *
 * `app/routes/settings.data.tsx` states the house rule — the diary lives on
 * the device — and this is the first screen that renders SOMEBODY ELSE's
 * diary. The rule does not bend for that: the share wrap is opened with the
 * clinician's private key and the blob with the DEK it yields, both in this
 * browser. No server holds either, and no loader fetches a patient blob.
 *
 * The component is deliberately presentational and takes a decrypted
 * {@link SharedDiary}. That keeps every decision about what a grantee may see
 * in `sharing.ts` — which only ever hands over the SHAREABLE region, never the
 * owner-private compartment — and lets this screen be rendered in a test.
 */
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';
import { displayFoodName } from '#app/lib/food-name';
import { Button } from '#app/components/ui/button';

import {
  BODY_SYMPTOMS,
  BRISTOL_SCALES,
  GI_TAGS,
  computeDailyTotals,
} from '#app/lib/local-store';
import type { LocalFoodLog } from '#app/lib/local-store';
import { buildPrintableThirtyDaySummary } from '#app/lib/self-experiments';
import type { SharedDiary } from '#app/lib/sync/sharing';

/** How many recent days the read view lists. A clinician wants the recent picture, not an archive. */
const DAYS_SHOWN = 14;

/** One day of the patient's diary, as this view renders it. */
interface SharedDiaryDay {
  dayKey: string;
  netCarbs: number;
  entries: LocalFoodLog[];
}

/** Buckets the shared logs by day, most recent first. Pure — the same aggregate the owner's own diary uses. */
export function summariseSharedDiary(logs: readonly LocalFoodLog[], limit = DAYS_SHOWN): SharedDiaryDay[] {
  const dayKeys = [...new Set(logs.map((log) => log.dayKey))].toSorted().toReversed().slice(0, limit);
  return dayKeys.map((dayKey) => ({
    dayKey,
    netCarbs: computeDailyTotals(logs, dayKey).summary?.netCarbs ?? 0,
    entries: logs.filter((log) => log.dayKey === dayKey),
  }));
}

export function SharedDiaryView({ diary }: { diary: SharedDiary }) {
  const { t, i18n } = useTranslation();
  const days = summariseSharedDiary(diary.snapshot.foodLogs);
  const checkins = diary.snapshot.bodyCheckins ?? [];
  const latestDayKey =
    days[0]?.dayKey ??
    checkins.map((entry) => entry.dayKey).toSorted().at(-1) ??
    new Date(diary.createdAt).toISOString().slice(0, 10);
  const summary30 = buildPrintableThirtyDaySummary({
    foodLogs: diary.snapshot.foodLogs,
    bodyCheckins: checkins,
    endDayKey: latestDayKey,
    windowDays: 30,
  });

  return (
    <section data-slot="shared-diary-view" className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">
            {t('sharing.clinician.patientTitle', { accountId: diary.grantorAccountId })}
          </h2>
          <p className="text-xs text-muted-foreground">{t('sharing.clinician.readOnly')}</p>
          <p className="text-xs text-muted-foreground">
            {t('sharing.clinician.lastUpdated', { at: new Date(diary.createdAt).toLocaleString() })}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>
          <BrandIcon name="print" className="h-4 w-4" />
          {t('summary.print')}
        </Button>
      </header>

      <div data-slot="shared-thirty-day-summary" className="space-y-3 border bg-card p-4 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-medium">
            {t('summary.periodLabel', { from: summary30.fromDayKey, to: summary30.toDayKey })}
          </p>
          <p className="text-xs text-muted-foreground">
            <Figures text={`${summary30.daysWithMeals}d meals · ${summary30.daysWithCheckins}d check-ins`} />
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          <Figures
            text={`${t('summary.avgMacros')}: ${summary30.avgKcalPerLoggedDay} kcal, ${summary30.avgNetCarbsGPerLoggedDay}g net carbs, ${summary30.avgProteinGPerLoggedDay}g protein, ${summary30.avgFiberGPerLoggedDay}g fiber`}
          />
        </p>
        {summary30.daysWithCheckins > 0 && (
          <div className="grid gap-2 border-t border-border pt-2 text-xs text-muted-foreground sm:grid-cols-2">
            <div>
              Bristol:{' '}
              {BRISTOL_SCALES.filter((scale) => summary30.bristolCounts[scale] > 0)
                .map((scale) => `T${scale} (${summary30.bristolCounts[scale]})`)
                .join(', ') || 'none'}
            </div>
            <div>
              Tags/symptoms:{' '}
              {[
                ...GI_TAGS.filter((tag) => summary30.giTagCounts[tag] > 0).map(
                  (tag) => `${tag} (${summary30.giTagCounts[tag]})`,
                ),
                ...BODY_SYMPTOMS.filter((sym) => summary30.symptomCounts[sym] > 0).map(
                  (sym) => `${sym} (${summary30.symptomCounts[sym]})`,
                ),
              ].join(', ') || 'none'}
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{summary30.disclaimer}</p>
      </div>

      {days.length === 0 && <p className="text-sm text-muted-foreground">{t('sharing.clinician.noEntries')}</p>}

      <ul className="space-y-3">
        {days.map((day) => (
          <li key={day.dayKey} className="border bg-card p-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-medium">{day.dayKey}</p>
              <p className="text-sm text-muted-foreground">
                <Figures text={t('sharing.clinician.dayNetCarbs', { grams: Math.round(day.netCarbs) })} />
              </p>
            </div>
            <ul className="mt-2 space-y-1">
              {day.entries.map((entry) => (
                <li key={entry.id} className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
                  <span className="min-w-0 truncate">{displayFoodName(entry, i18n.language)}</span>
                  <span><Figures text={t('sharing.clinician.entryGrams', { grams: Math.round(entry.quantityGrams) })} /></span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
