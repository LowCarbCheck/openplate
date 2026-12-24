/**
 * The weekly recap card that sits above the chart: this Monday→Sunday week vs.
 * last week, phrased kindly (no scolding, everything hedged with "~" and whole
 * grams). Presentational only — all numbers arrive pre-aggregated from the pure
 * recap/weight/eating-window libs. Weight is shown as a raw first→last delta and
 * explicitly labelled noisy; no smoothing is implied here.
 */
import { Trans, useTranslation } from 'react-i18next';
import type { WeeklyRecap } from '#app/lib/trend-recap';
import type { WeeklyWeightChange } from '#app/lib/trend-weight';
import type { EatingWindow } from '#app/lib/trend-eating-window';
import { formatFastDuration } from '#app/models/fasting';
import { computeMacroShares, percentOfShare } from '#app/lib/macro-ratio';
import type { MacroRatioGrams, MacroShareKey } from '#app/lib/macro-ratio';
import { useMacroShareBasis } from '#app/lib/macro-share-basis';
import type { MacroShareBasis } from '#app/lib/macro-share-basis';
import { formatMacroNumberIn } from '#app/lib/format-macro-number';
import { MacroBasisToggle } from '#app/components/macro-basis-toggle';
import { FIGURE_CLASS, Figures } from '#app/components/figures';
import { MacroLegend } from '#app/components/macro-legend';
import { MacroRatioBar } from '#app/components/macro-ratio-bar';
import { SectionEyebrow } from '#app/components/typography';
import { Card, CardContent, CardHeader, CardTitle } from '#app/components/ui/card';
import { cn } from '#app/lib/utils';

/** One minute, for the eating window's length. */
const MS_PER_MINUTE = 60_000;

/**
 * The narrow slice of i18next's `t` the module-scope formatters need — they are
 * called during render, not from a component body, so `t` is threaded in.
 */
type Translate = (key: string, params?: Readonly<Record<string, string | number | boolean | Date>>) => string;

/** The goals that gate the optional recap lines (a null goal hides its line). */
interface RecapGoals {
  netCarbsCeiling: number | null;
  proteinFloor: number | null;
}

/** Whole-gram, "~"-hedged rendering of an average grams value. */
function formatGrams(value: number): string {
  return `~${Math.round(value)} g`;
}

/** A signed whole-gram delta, e.g. `+6 g` / `−4 g` / `no change`. */
function formatGramsDelta(value: number, t: Translate): string {
  const rounded = Math.round(value);
  if (rounded === 0) return t('trends.recap.noChange');
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)} g`;
}

/** A signed one-decimal kilogram delta, e.g. `+0.4 kg` / `−0.5 kg` / `no change`. */
function formatKgDelta(value: number, t: Translate, language: string): string {
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return t('trends.recap.noChange');
  return `${rounded > 0 ? '+' : '−'}${formatMacroNumberIn(language, Math.abs(rounded))} kg`;
}

/**
 * The headline average-net-carbs line, with a neutral vs.-last-week comparison.
 *
 * `Trans` rather than a split pair of keys: the bolded figure sits mid-sentence
 * in English but German may want it elsewhere, and only a whole-sentence key
 * lets a translator move it.
 */
function AverageLine({ current, previous }: { current: WeeklyRecap; previous: WeeklyRecap }) {
  const { t } = useTranslation();

  if (current.avgNetCarbs === null) {
    return <p className="text-sm text-muted-foreground md:text-base md:leading-7">{t('trends.recap.noEntries')}</p>;
  }
  const hasComparison = previous.avgNetCarbs !== null;
  return (
    <p className="text-sm md:text-base md:leading-7">
      <Trans
        i18nKey="trends.recap.averaged"
        values={{ value: formatGrams(current.avgNetCarbs) }}
        components={{ strong: <span className={cn(FIGURE_CLASS, 'font-semibold')} /> }}
      />
      {hasComparison && (
        <span className="text-muted-foreground">
          {' '}
          <Figures
            text={t('trends.recap.vsLastWeek', {
              delta: formatGramsDelta(current.avgNetCarbs - (previous.avgNetCarbs ?? 0), t),
            })}
          />
        </span>
      )}
      .
    </p>
  );
}

/** The macros of the average day, in the order `MacroRatioBar` draws its segments. */
const AVERAGE_DAY_MACROS = ['carbs', 'fiber', 'protein', 'fat'] as const satisfies readonly MacroShareKey[];

/**
 * "An average day" — the week's composition as the spec-01 `MacroRatioBar`
 * (M129/04). This card was text-only, which meant the one thing a week of
 * logging is actually good for — the SHAPE of a typical day — had to be
 * reconstructed in the reader's head from a list of sentences. The bar shows it
 * at a glance; the labelled figures under it keep the meaning off hue alone.
 *
 * The figures follow the bar's basis: a percent of the day's calories by
 * default ("Carbs 42%"), the honest grams the bar's widths can only imply when
 * the person switched to grams ("Carbs ~30 g"). The key is `MacroLegend`, which
 * holds four slots in both modes, so the switch moves nothing.
 *
 * Presentational: the basis and its setter come from the caller.
 */
export function AverageDayComposition({
  grams,
  basis,
  onBasisChange,
}: {
  grams: MacroRatioGrams;
  basis: MacroShareBasis;
  onBasisChange: (basis: MacroShareBasis) => void;
}) {
  const { t } = useTranslation();
  const kcalShares = computeMacroShares(grams, 'kcal');

  /** A percent, and the grams on a week with no calories to share. Fibre has no segment by calories. */
  function kcalFigureOf(macro: MacroShareKey): string | null {
    if (macro === 'fiber') return null;
    const percent = kcalShares === null ? null : percentOfShare({ shares: kcalShares, key: macro });
    return percent === null ? formatGrams(grams[macro]) : t('diary.macroRatio.share', { percent: Math.round(percent) });
  }

  return (
    <div data-slot="average-day" data-basis={basis} className="space-y-2 pt-1 md:space-y-3 md:pt-0">
      <div className="flex items-center justify-between gap-2">
        <SectionEyebrow>{t('trends.recap.averageDay')}</SectionEyebrow>
        <MacroBasisToggle basis={basis} onChange={onBasisChange} idPrefix="average-day-basis" />
      </div>
      <MacroRatioBar grams={grams} basis={basis} className="h-2.5" />
      <MacroLegend
        phone="columns"
        basis={basis}
        entries={AVERAGE_DAY_MACROS.map((macro) => ({
          macro,
          figures: { kcal: kcalFigureOf(macro), grams: formatGrams(grams[macro]) },
        }))}
      />
    </div>
  );
}

/** One line of the recap's list. */
const RECAP_FACT_CLASS =
  'text-sm text-muted-foreground md:flex md:min-h-11 md:max-h-20 md:flex-1 md:flex-wrap md:items-center md:justify-between md:gap-x-4 md:border-t md:py-2.5 md:text-foreground';

/** The recap's average-day block with the person's chosen basis. */
function AverageDay({ grams }: { grams: MacroRatioGrams }) {
  const [basis, setBasis] = useMacroShareBasis();
  return <AverageDayComposition grams={grams} basis={basis} onBasisChange={setBasis} />;
}

/**
 * The recap card.
 *
 * @param current - this week's aggregated stats.
 * @param previous - last week's stats (for the comparison line).
 * @param weight - raw first→last weight change this week, or null.
 * @param eatingWindow - median eating-window span this week, or null.
 * @param goals - the goals gating the ceiling / protein lines.
 */
export function WeeklyRecapCard({
  current,
  previous,
  weight,
  eatingWindow,
  goals,
}: {
  current: WeeklyRecap;
  previous: WeeklyRecap;
  weight: WeeklyWeightChange | null;
  eatingWindow: EatingWindow | null;
  goals: RecapGoals;
}) {
  const ceiling = goals.netCarbsCeiling;
  const proteinFloor = goals.proteinFloor;
  const { t, i18n } = useTranslation();
  return (
    // The hero panel (M129/01, reworked in M243/04), trends' equivalent of
    // the diary's totals card: the one card on this page worth leading with.
    // It takes exactly the treatment that card takes, `surface-brand` and the
    // hero radius over an ordinary card hairline, so "this is the hero" means
    // one consistent thing across the app rather than a different tint per
    // page. The graph paper inside the panel is what marks it; the fill and
    // the border are an ordinary card's.
    //
    // From `md` the sentence has the 28 px lines of the paper and stands 26 px
    // under the title, so one shift clears the title and every line of it.
    <Card className="surface-brand h-full overflow-hidden md:flex md:flex-col md:[background-position:0_0,-1px_-1px,-1px_20px]">
      <CardHeader className="md:pb-6.5">
        <CardTitle>{t('trends.recap.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 md:flex md:flex-1 md:flex-col md:space-y-6">
        <AverageLine current={current} previous={previous} />

        {current.avgMacroGrams !== null && <AverageDay grams={current.avgMacroGrams} />}

        {/* From `md` a list with one rhythm: a hairline over every line, and every line as tall as the next. They
            share what the card beside this one leaves over, up to 80 px a line. */}
        <ul data-slot="recap-facts" className="space-y-2 empty:hidden md:flex md:flex-1 md:flex-col md:space-y-0">
          {ceiling !== null && current.daysUnderCeiling !== null && current.loggedDays > 0 && (
            <li className={RECAP_FACT_CLASS}>
              <Figures
                text={t('trends.recap.underGoal', {
                  days: current.daysUnderCeiling,
                  total: current.loggedDays,
                  goal: formatMacroNumberIn(i18n.language, ceiling),
                })}
              />
            </li>
          )}

          {proteinFloor !== null && current.daysHitProteinFloor !== null && current.loggedDays > 0 && (
            <li className={RECAP_FACT_CLASS}>
              <Figures
                text={t('trends.recap.metProtein', {
                  days: current.daysHitProteinFloor,
                  total: current.loggedDays,
                  goal: formatMacroNumberIn(i18n.language, proteinFloor),
                })}
              />
            </li>
          )}

          {weight !== null && (
            <li className={RECAP_FACT_CLASS}>
              <span>
                <Figures
                  text={t('trends.recap.weight', {
                    first: formatMacroNumberIn(i18n.language, weight.firstKg),
                    last: formatMacroNumberIn(i18n.language, weight.lastKg),
                    delta: formatKgDelta(weight.deltaKg, t, i18n.language),
                  })}
                />
              </span>
              {/* Apart from the sentence. Inline, the 12px caveat changed size
                  mid-sentence, and the space this component inserted before it
                  landed in front of the comma the catalog value used to start
                  with. */}
              <span className="block text-xs text-muted-foreground">{t('trends.recap.weightNoisy')}</span>
            </li>
          )}

          {/*
            M123/07: `estimateShare` is mathematically honest, 0 is a real,
            computed "you didn't use AI estimation this week" answer, not a
            missing value (see trend-recap.ts's doc comment). But surfacing
            "~0% of this week's calories are AI-estimated" to someone who has
            never touched the scan feature (i.e. everyone, by default) reads as
            a broken/empty stat, not information. Only worth a line when there
            is something to actually report: some AI-estimated share this week.
          */}
          {current.estimateShare !== null && current.estimateShare > 0 && (
            <li className={RECAP_FACT_CLASS}>
              <Figures text={t('trends.recap.estimateShare', { percent: Math.round(current.estimateShare * 100) })} />
            </li>
          )}

          {eatingWindow !== null && (
            <li className={RECAP_FACT_CLASS}>
              <Figures
                text={t('trends.recap.eatingWindow', {
                  duration: formatFastDuration(Math.round(eatingWindow.medianSpanMinutes) * MS_PER_MINUTE, t),
                  days: eatingWindow.loggedDayCount,
                })}
              />
            </li>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}
