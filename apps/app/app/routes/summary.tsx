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
import { Figures } from '#app/components/figures';
import { BrandIcon } from '#app/components/brand-icons';

import { EmptyPanel } from '#app/components/empty-panel';
import { Link } from '#app/components/link';
import { PageColumn } from '#app/components/page-frame';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { PAGE_LEAD_CLASS } from '#app/components/typography';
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
import { formatDatedDay, formatDayLabel } from '#app/lib/format-day-label';
import { formatMacroNumberIn } from '#app/lib/format-macro-number';
import { ADD_SEARCH_PATH } from '#app/lib/intake-hrefs';
import { cn } from '#app/lib/utils';
import { buildCopyForMyAiDigest } from '#app/lib/ai-digest';
import { buildPrintableThirtyDaySummary } from '#app/lib/self-experiments';
import { shiftDate, todayInTimezone } from '#app/lib/user-days';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.summary') }];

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
    <output
      className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground md:mx-0 md:py-0 md:text-left"
      aria-live="polite"
    >
      <Figures text={t('summary.loading')} />
    </output>
  );
}

/** One headline fact: a hairline box in the phone's card, and from `md` a quiet tile, for a card holds no second box. */
const FACT_CLASS = 'border border-border p-3 md:border-0 md:bg-muted/50 md:p-4';
const FACT_LABEL_CLASS = 'text-xs text-muted-foreground md:mb-1';

/** A column head of the day table. Every `th` wears the label face otherwise, and a table head here is plain words. */
const TABLE_HEAD_CLASS = 'py-2 font-body font-medium lg:align-bottom';

/** One thing that was counted. */
interface CountRow {
  key: string;
  label: string;
  count: number;
}

/**
 * One card of counts.
 *
 * @param title - what was counted.
 * @param groups - its rows; a hairline stands between two groups.
 */
function CountCard({ title, groups }: { title: string; groups: readonly CountRow[][] }): ReactElement {
  return (
    <Card>
      <CardHeader className="md:pb-3">
        <CardTitle className="text-base md:text-lg">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {groups.map((rows, index) => (
          <ul
            key={rows[0]?.key}
            className={
              index === 0 ? 'space-y-1 md:space-y-1.5' : 'border-t border-border pt-2 md:mt-3 md:space-y-1.5 md:pt-3'
            }
          >
            {rows.map((row) => (
              // From `md` a zero is quiet, so the eye finds what was logged.
              <li
                key={row.key}
                className={cn(
                  'flex items-baseline justify-between gap-3',
                  row.count === 0 && 'md:text-muted-foreground',
                )}
              >
                <span>{row.label}</span>
                <span className="font-mono tabular-nums">{row.count}</span>
              </li>
            ))}
          </ul>
        ))}
      </CardContent>
    </Card>
  );
}

/** The three figures of a day in one cell: one line on a phone, and from `lg` three columns of their own. */
function DayFigures({ energy, netCarbs, fiber }: { energy: string; netCarbs: string; fiber: string }): ReactElement {
  return (
    <span className="lg:grid lg:grid-cols-[4rem_5rem_5rem] lg:gap-3 lg:text-right">
      <span>{energy}</span>
      <span aria-hidden="true" className="lg:hidden">
        {' / '}
      </span>
      <span>{netCarbs}</span>
      <span aria-hidden="true" className="lg:hidden">
        {' / '}
      </span>
      <span>{fiber}</span>
    </span>
  );
}

export default function SummaryRoute({ loaderData }: Route.ComponentProps): ReactElement {
  const { t, i18n } = useTranslation();
  const { summary, markdownDigest } = loaderData;
  const [copied, setCopied] = useState(false);
  // From `md` a window with nothing in it is one panel with the two ways to fill it, not six cards of zeros.
  const isEmpty = summary.days.length === 0;
  const recordClass = isEmpty ? 'md:hidden' : undefined;

  const figure = (value: number): string => formatMacroNumberIn(i18n.language, value);
  const averages = [
    { label: t('trends.metric.calories'), value: figure(summary.avgKcalPerLoggedDay), unit: 'kcal' },
    { label: t('trends.metric.netCarbs'), value: figure(summary.avgNetCarbsGPerLoggedDay), unit: 'g' },
    { label: t('trends.metric.protein'), value: figure(summary.avgProteinGPerLoggedDay), unit: 'g' },
    { label: t('trends.metric.fiber'), value: figure(summary.avgFiberGPerLoggedDay), unit: 'g' },
  ];

  /** A stored tag in the reader's language. A tag of a newer build is printed as it is stored. */
  function tagLabel(tag: string): string {
    const giTag = GI_TAGS.find((candidate) => candidate === tag);
    if (giTag !== undefined) return t(`checkIn.giTags.${giTag}`);
    const symptom = BODY_SYMPTOMS.find((candidate) => candidate === tag);
    return symptom === undefined ? tag : t(`checkIn.symptoms.${symptom}`);
  }

  /** The day's stool types and how easy they were, in the words `/check-in` uses. Empty for a day without one. */
  function stoolOf(row: (typeof summary.days)[number]): string {
    const types = row.bristolValues.map((scale) => t(`checkIn.bristolScale.${scale}`));
    const eases = row.stoolEases.map((ease) => t(`checkIn.ease.${ease}`));
    return [...types, ...eases].join(', ');
  }

  // With the year, because the page is printed and kept.
  const period = t('summary.periodLabel', {
    from: formatDatedDay(summary.fromDayKey, i18n.language),
    to: formatDatedDay(summary.toDayKey, i18n.language),
  });

  async function handleCopy(): Promise<void> {
    await navigator.clipboard.writeText(markdownDigest);
    setCopied(true);
  }

  return (
    <PageColumn
      width="full"
      data-slot="printable-summary-page"
      className="space-y-6 md:space-y-8 print:max-w-none print:space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          {/* From `md` the header above already says it, on the same x. */}
          <h2 className="text-xl font-semibold text-foreground md:hidden">{t('summary.title')}</h2>
          <p className={PAGE_LEAD_CLASS}>{t('summary.subtitle')}</p>
        </div>
        <div className={cn('flex flex-wrap gap-2', recordClass)}>
          <Button type="button" variant="outline" onClick={() => void handleCopy()}>
            <BrandIcon name="copy" />
            {copied ? t('summary.copied') : t('summary.copyMarkdown')}
          </Button>
          <Button type="button" onClick={() => window.print()}>
            <BrandIcon name="print" />
            {t('summary.print')}
          </Button>
        </div>
      </div>

      {isEmpty && (
        <EmptyPanel
          variant="page"
          icon="clinician-brief"
          title={period}
          className="max-md:hidden"
          action={
            <Button asChild size="lg">
              <Link to={ADD_SEARCH_PATH}>{t('add.title')}</Link>
            </Button>
          }
          secondary={
            <Button asChild size="lg" variant="outline">
              <Link to="/check-in">{t('checkIn.title')}</Link>
            </Button>
          }
        >
          {t('summary.empty')}
        </EmptyPanel>
      )}

      <Card className={recordClass}>
        <CardHeader>
          <CardTitle>{period}</CardTitle>
          <CardDescription>{t('summary.disclaimer')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3 md:gap-2 min-[75rem]:grid-cols-[1fr_1fr_3fr]">
          <div className={FACT_CLASS}>
            <p className={FACT_LABEL_CLASS}>{t('summary.mealDays')}</p>
            <p className="text-2xl font-semibold font-mono tabular-nums">{summary.daysWithMeals}</p>
          </div>
          <div className={FACT_CLASS}>
            <p className={FACT_LABEL_CLASS}>{t('summary.checkinDays')}</p>
            <p className="text-2xl font-semibold font-mono tabular-nums">{summary.daysWithCheckins}</p>
          </div>
          <div className={FACT_CLASS}>
            <p className={FACT_LABEL_CLASS}>{t('summary.avgMacros')}</p>
            {/* A sentence of four figures, and four figures of their own where the tile is wide enough for them. */}
            <p className="text-sm font-medium tabular-nums min-[75rem]:hidden">
              {averages.map((average) => `${average.label} ${average.value} ${average.unit}`).join(', ')}
            </p>
            <dl className="hidden grid-cols-4 gap-4 min-[75rem]:grid">
              {averages.map((average) => (
                <div key={average.label} className="flex flex-col-reverse justify-end">
                  <dt className="text-xs text-muted-foreground">{average.label}</dt>
                  <dd className="text-2xl font-semibold font-mono tabular-nums [word-spacing:-0.35em]">
                    {average.value} <span className="text-sm font-normal text-muted-foreground">{average.unit}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </CardContent>
      </Card>

      <div className={cn('grid gap-4 sm:grid-cols-2 md:gap-8 md:max-lg:grid-cols-1', recordClass)}>
        <CountCard
          title={t('summary.bristolHeading')}
          groups={[
            BRISTOL_SCALES.map((scale) => ({
              key: `${scale}`,
              label: t(`checkIn.bristolScale.${scale}`),
              count: summary.bristolCounts[scale],
            })),
          ]}
        />
        <CountCard
          title={t('summary.stoolEaseHeading')}
          groups={[
            STOOL_EASES.map((ease) => ({
              key: ease,
              label: t(`checkIn.ease.${ease}`),
              count: summary.stoolEaseCounts[ease],
            })),
          ]}
        />
        <CountCard
          title={t('summary.urineHeading')}
          groups={[
            URINE_COLORS.map((color) => ({
              key: color,
              label: t(`checkIn.urineColor.${color}`),
              count: summary.urineColorCounts[color],
            })),
            URINE_SMELLS.map((smell) => ({
              key: smell,
              label: t(`checkIn.urineSmell.${smell}`),
              count: summary.urineSmellCounts[smell],
            })),
          ]}
        />
        <CountCard
          title={t('summary.tagsAndSymptomsHeading')}
          groups={[
            GI_TAGS.map((tag) => ({
              key: tag,
              label: t(`checkIn.giTags.${tag}`),
              count: summary.giTagCounts[tag],
            })),
            BODY_SYMPTOMS.map((symptom) => ({
              key: symptom,
              label: t(`checkIn.symptoms.${symptom}`),
              count: summary.symptomCounts[symptom],
            })),
          ]}
        />
      </div>

      <Card className={recordClass}>
        <CardHeader>
          <CardTitle className="text-base md:text-lg">{t('summary.timelineHeading')}</CardTitle>
        </CardHeader>
        <CardContent>
          {summary.days.length === 0 ?
            <p className="text-sm text-muted-foreground">
              <Figures text={t('summary.empty')} />
            </p>
          : <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs tabular-nums lg:text-sm">
                <thead>
                  <tr className="border-b border-border text-muted-foreground lg:text-xs">
                    <th className={cn(TABLE_HEAD_CLASS, 'pr-3 lg:pr-4 min-[75rem]:pr-6')}>{t('entry.edit.date')}</th>
                    <th className={cn(TABLE_HEAD_CLASS, 'pr-3 lg:pr-4 min-[75rem]:pr-6 lg:text-right')}>{t('trends.tabs.meals')}</th>
                    <th className={cn(TABLE_HEAD_CLASS, 'pr-3 lg:pr-4 min-[75rem]:pr-6')}>
                      <DayFigures
                        energy={t('trends.metric.calories')}
                        netCarbs={t('trends.metric.netCarbs')}
                        fiber={t('trends.metric.fiber')}
                      />
                    </th>
                    <th className={cn(TABLE_HEAD_CLASS, 'pr-3 lg:pr-4 min-[75rem]:pr-6')}>{t('checkIn.recentStool')}</th>
                    <th className={TABLE_HEAD_CLASS}>{t('summary.symptomsColumn')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {summary.days.map((row) => (
                    <tr key={row.dayKey}>
                      <td className="py-2 pr-3 font-medium md:whitespace-nowrap md:max-lg:pr-2 lg:py-2.5 lg:pr-4 min-[75rem]:pr-6">
                        {formatDayLabel(row.dayKey, i18n.language)}
                      </td>
                      <td className="py-2 pr-3 lg:pr-4 min-[75rem]:pr-6 lg:text-right">{row.mealCount}</td>
                      <td className="py-2 pr-3 lg:pr-4 min-[75rem]:pr-6">
                        <DayFigures
                          energy={figure(row.kcal)}
                          netCarbs={`${figure(row.netCarbsG)}\u00a0g`}
                          fiber={`${figure(row.fiberG)}\u00a0g`}
                        />
                      </td>
                      <td className="py-2 pr-3 lg:pr-4 min-[75rem]:pr-6">{stoolOf(row)}</td>
                      <td className="py-2">{row.tags.map(tagLabel).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          }
        </CardContent>
      </Card>
    </PageColumn>
  );
}
