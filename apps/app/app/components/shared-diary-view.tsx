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
import { PageSplit } from '#app/components/page-frame';
import { SettingsEmpty } from '#app/components/settings/settings-empty';
import { displayFoodName } from '#app/lib/food-name';
import { formatDatedDay, formatDayLabel } from '#app/lib/format-day-label';
import { formatMacroNumberIn } from '#app/lib/format-macro-number';
import { dateLabelLocale } from '#app/i18n/date-locale';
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
  const lastUpdated = new Intl.DateTimeFormat(dateLabelLocale(i18n.language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(diary.createdAt));

  // The words of `/summary`, so the two printed records name a thing the same way.
  const figure = (value: number): string => formatMacroNumberIn(i18n.language, value);
  const averages = [
    `${t('trends.metric.calories')} ${figure(summary30.avgKcalPerLoggedDay)} kcal`,
    `${t('trends.metric.netCarbs')} ${figure(summary30.avgNetCarbsGPerLoggedDay)} g`,
    `${t('trends.metric.protein')} ${figure(summary30.avgProteinGPerLoggedDay)} g`,
    `${t('trends.metric.fiber')} ${figure(summary30.avgFiberGPerLoggedDay)} g`,
  ];
  const stoolTypes = BRISTOL_SCALES.filter((scale) => summary30.bristolCounts[scale] > 0).map(
    (scale) => `${t(`checkIn.bristolScale.${scale}`)} (${summary30.bristolCounts[scale]})`,
  );
  const tagsAndSymptoms = [
    ...GI_TAGS.filter((tag) => summary30.giTagCounts[tag] > 0).map(
      (tag) => `${t(`checkIn.giTags.${tag}`)} (${summary30.giTagCounts[tag]})`,
    ),
    ...BODY_SYMPTOMS.filter((symptom) => summary30.symptomCounts[symptom] > 0).map(
      (symptom) => `${t(`checkIn.symptoms.${symptom}`)} (${summary30.symptomCounts[symptom]})`,
    ),
  ];

  return (
    <section data-slot="shared-diary-view" className="space-y-4 md:space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">
            {t('sharing.clinician.patientTitle', { accountId: diary.grantorAccountId })}
          </h2>
          <p className="text-xs text-muted-foreground">{t('sharing.clinician.readOnly')}</p>
          <p className="text-xs text-muted-foreground">
            {t('sharing.clinician.lastUpdated', { at: lastUpdated })}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>
          <BrandIcon name="print" className="h-4 w-4" />
          {t('summary.print')}
        </Button>
      </header>

      {/* The month beside the days from 1200px, above them on anything narrower. */}
      <PageSplit
        phoneOrder="aside-first"
        className="gap-4 md:gap-8"
        aside={
          <div data-slot="shared-thirty-day-summary" className="space-y-3 border bg-card p-4 text-sm md:p-(--card-pad)">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">
                {t('summary.periodLabel', {
                  from: formatDatedDay(summary30.fromDayKey, i18n.language),
                  to: formatDatedDay(summary30.toDayKey, i18n.language),
                })}
              </p>
              <p className="text-xs text-muted-foreground">
                <Figures
                  text={`${t('summary.mealDays')}: ${summary30.daysWithMeals} · ${t('summary.checkinDays')}: ${summary30.daysWithCheckins}`}
                />
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              <Figures text={`${t('summary.avgMacros')}: ${averages.join(', ')}`} />
            </p>
            {stoolTypes.length + tagsAndSymptoms.length > 0 && (
              <div className="grid gap-2 border-t border-border pt-2 text-xs text-muted-foreground sm:grid-cols-2">
                {stoolTypes.length > 0 && (
                  <div>
                    {t('summary.bristolHeading')}: {stoolTypes.join(', ')}
                  </div>
                )}
                {tagsAndSymptoms.length > 0 && (
                  <div>
                    {t('summary.tagsAndSymptomsHeading')}: {tagsAndSymptoms.join(', ')}
                  </div>
                )}
              </div>
            )}
            <p className="text-xs text-muted-foreground">{t('sharing.clinician.disclaimer')}</p>
          </div>
        }
        main={
          <div className="space-y-4">
            {days.length === 0 && <SettingsEmpty icon="diary">{t('sharing.clinician.noEntries')}</SettingsEmpty>}

            <ul className="space-y-3 md:space-y-0 md:divide-y md:divide-border md:border md:bg-card md:empty:hidden">
              {days.map((day) => (
                <li key={day.dayKey} className="p-4 max-md:border max-md:bg-card md:px-(--card-pad) md:py-5">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-sm font-medium">{formatDayLabel(day.dayKey, i18n.language)}</p>
                    <p className="text-sm text-muted-foreground">
                      <Figures text={t('sharing.clinician.dayNetCarbs', { grams: Math.round(day.netCarbs) })} />
                    </p>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {day.entries.map((entry) => (
                      <li
                        key={entry.id}
                        className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground md:text-sm"
                      >
                        <span className="min-w-0 truncate">{displayFoodName(entry, i18n.language)}</span>
                        <span>
                          <Figures
                            text={t('sharing.clinician.entryGrams', { grams: Math.round(entry.quantityGrams) })}
                          />
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        }
      />
    </section>
  );
}
