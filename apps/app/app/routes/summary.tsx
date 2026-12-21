/**
 * Printable 30-Day Personal Summary (`/summary`, M7 Spec 06).
 *
 * Strictly descriptive personal record keeping: raw food averages, stool,
 * urine, and symptom counts, and a chronological day table. Deliberately
 * contains ZERO automated lag claims, ZERO trigger labels, and ZERO medical
 * conclusions so the user can print or hand it to a clinician as raw diary
 * documentation.
 */
import { useState, type ReactElement } from 'react';
import type { Route } from './+types/summary';
import { useTranslation } from 'react-i18next';
import { Copy, Printer } from 'lucide-react';

import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import {
  BODY_SYMPTOMS,
  BRISTOL_SCALES,
  GI_TAGS,
  STOOL_EASES,
  URINE_COLORS,
  URINE_SMELLS,
  getLocalProfileGoals,
  listLocalBodyCheckinsInRange,
  listLocalFoodLogsInRange,
  listLocalPantryItems,
  listLocalSelfExperiments,
  resolveLocalTimezone,
} from '#app/lib/local-store';
import { buildCopyForMyAiDigest } from '#app/lib/ai-digest';
import { buildPrintableThirtyDaySummary } from '#app/lib/self-experiments';
import { shiftDate, todayInTimezone } from '#app/lib/user-days';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: metaTitle(metaLanguage(matches), 'meta.summary') },
];

export const handle = {
  title: '30-day summary',
  titleKey: 'summary.title',
  backTo: '/trends',
};

const WINDOW_DAYS = 30;

export async function loader() {
  return {};
}

export async function clientLoader() {
  const profile = await getLocalProfileGoals();
  const timezone = resolveLocalTimezone(profile);
  const today = todayInTimezone(timezone);
  const fromDate = shiftDate(today, -(WINDOW_DAYS - 1));
  const [foodLogs, bodyCheckins, pantryItems, selfExperiments] = await Promise.all([
    listLocalFoodLogsInRange({ fromDate, toDate: today }),
    listLocalBodyCheckinsInRange({ fromDate, toDate: today }),
    listLocalPantryItems(),
    listLocalSelfExperiments(),
  ]);
  const summary = buildPrintableThirtyDaySummary({
    foodLogs,
    bodyCheckins,
    endDayKey: today,
    windowDays: WINDOW_DAYS,
  });
  const markdownDigest = buildCopyForMyAiDigest({
    snapshot: { profile, foodLogs, bodyCheckins, pantryItems, selfExperiments },
    endDayKey: today,
    windowDays: WINDOW_DAYS,
    includeCheckins: true,
    includePantry: false,
  });
  return { summary, markdownDigest };
}
clientLoader.hydrate = true as const;

export function HydrateFallback(): ReactElement {
  const { t } = useTranslation();
  return (
    <output className="mx-auto block max-w-3xl py-16 text-center text-sm text-muted-foreground" aria-live="polite">
      {t('summary.loading')}
    </output>
  );
}

export default function SummaryRoute({ loaderData }: Route.ComponentProps): ReactElement {
  const { t } = useTranslation();
  const { summary, markdownDigest } = loaderData;
  const [copied, setCopied] = useState(false);

  async function handleCopy(): Promise<void> {
    await navigator.clipboard.writeText(markdownDigest);
    setCopied(true);
  }

  return (
    <div data-slot="printable-summary-page" className="mx-auto max-w-3xl space-y-6 print:max-w-none print:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-xl font-semibold text-foreground">{t('summary.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('summary.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void handleCopy()}>
            <Copy className="h-4 w-4" aria-hidden="true" />
            {copied ? t('summary.copied') : t('summary.copyMarkdown')}
          </Button>
          <Button type="button" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t('summary.print')}
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            {t('summary.periodLabel', { from: summary.fromDayKey, to: summary.toDayKey })}
          </CardTitle>
          <CardDescription>{summary.disclaimer}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="border border-border p-3">
            <p className="text-xs text-muted-foreground">{t('summary.mealDays')}</p>
            <p className="text-2xl font-semibold tabular-nums">{summary.daysWithMeals}</p>
          </div>
          <div className="border border-border p-3">
            <p className="text-xs text-muted-foreground">{t('summary.checkinDays')}</p>
            <p className="text-2xl font-semibold tabular-nums">{summary.daysWithCheckins}</p>
          </div>
          <div className="border border-border p-3">
            <p className="text-xs text-muted-foreground">{t('summary.avgMacros')}</p>
            <p className="text-sm font-medium tabular-nums">
              {summary.avgKcalPerLoggedDay} kcal, {summary.avgNetCarbsGPerLoggedDay}g net carbs,{' '}
              {summary.avgProteinGPerLoggedDay}g protein, {summary.avgFiberGPerLoggedDay}g fiber
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('summary.bristolHeading')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm tabular-nums">
            {BRISTOL_SCALES.map((scale) => (
              <div key={scale} className="flex justify-between">
                <span>Type {scale}</span>
                <span>{summary.bristolCounts[scale]}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('summary.stoolEaseHeading')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm tabular-nums">
            {STOOL_EASES.map((ease) => (
              <div key={ease} className="flex justify-between">
                <span>{t(`checkIn.ease.${ease}`)}</span>
                <span>{summary.stoolEaseCounts[ease]}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('summary.urineHeading')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm tabular-nums">
            {URINE_COLORS.map((color) => (
              <div key={color} className="flex justify-between">
                <span>{t(`checkIn.urineColor.${color}`)}</span>
                <span>{summary.urineColorCounts[color]}</span>
              </div>
            ))}
            <div className="border-t border-border pt-2">
              {URINE_SMELLS.map((smell) => (
                <div key={smell} className="flex justify-between">
                  <span>{t(`checkIn.urineSmell.${smell}`)}</span>
                  <span>{summary.urineSmellCounts[smell]}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('summary.tagsAndSymptomsHeading')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm tabular-nums">
            {GI_TAGS.map((tag) => (
              <div key={tag} className="flex justify-between">
                <span>{t(`checkIn.giTags.${tag}`)}</span>
                <span>{summary.giTagCounts[tag]}</span>
              </div>
            ))}
            <div className="border-t border-border pt-2">
              {BODY_SYMPTOMS.map((symptom) => (
                <div key={symptom} className="flex justify-between">
                  <span>{t(`checkIn.symptoms.${symptom}`)}</span>
                  <span>{summary.symptomCounts[symptom]}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('summary.timelineHeading')}</CardTitle>
        </CardHeader>
        <CardContent>
          {summary.days.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('summary.empty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Date</th>
                    <th className="py-2 pr-3 font-medium">Meals</th>
                    <th className="py-2 pr-3 font-medium">kcal / Net carbs / Fiber</th>
                    <th className="py-2 pr-3 font-medium">Bristol / Ease</th>
                    <th className="py-2 font-medium">Notes and tags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {summary.days.map((row) => (
                    <tr key={row.dayKey}>
                      <td className="py-2 pr-3 font-medium">{row.dayKey}</td>
                      <td className="py-2 pr-3">{row.mealCount}</td>
                      <td className="py-2 pr-3">
                        {row.kcal} / {row.netCarbsG}g / {row.fiberG}g
                      </td>
                      <td className="py-2 pr-3">
                        {row.bristolValues.join(',') || '-'} / {row.stoolEases.join(',') || '-'}
                      </td>
                      <td className="py-2">{row.tags.join(', ') || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">{t('summary.disclaimer')}</p>
    </div>
  );
}
