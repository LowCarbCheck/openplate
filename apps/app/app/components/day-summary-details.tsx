/**
 * The pieces of the diary's day summary card that are not the budget rows.
 *
 * Three exports, in the order the card stacks them:
 *
 * 1. `DayVerdictChip`, the day's one grade, which sits above the rows. It
 *    switches on the account's lens (M210) over `CarbImpactChip`,
 *    `KcalBudgetChip` and `ProteinChip`, and renders nothing at all for a
 *    person whose style asks for no grade.
 * 2. `WhatYouAte`, the composition block: the macro ratio bar, the four macro
 *    SHARES, the calorie line the caller passes in, and the footnotes. It
 *    states no figure the budget rows already carry; see `MacroBreakdown`.
 * 3. `SuggestionsDisclosure`, the card's one collapsed offer, naming the foods
 *    that would close the day's dominant gap.
 *
 * The rows themselves live in `#app/components/day-budget-rows`, over a model
 * in `#app/lib/day-budget-rows`. This file was `day-drill-down.tsx` until the
 * rows landed: M129/06 hid all of the above behind a "Day details" tap, next
 * to a per-target gap list. That gap list became the card's headline content,
 * and with the answers on top there was nothing left worth hiding. The
 * composition block renders inline now, and only the suggestions, which are an
 * offer rather than a fact, stay collapsed.
 *
 * All arithmetic is imported, none of it lives here: `#app/lib/macro-gaps`
 * decides the impact tier and the gaps, `#app/lib/food-suggestions` ranks the
 * foods. This module is composition and colour only.
 */
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from '#app/components/link';
import { Figures } from '#app/components/figures';
import { BrandIcon } from '#app/components/brand-icons';
import type { DaySummary } from '#app/models/food-log-summary';
import type {
  CarbImpact,
  CarbImpactLevel,
  DayGaps,
  DayVerdict,
  GapNutrient,
  KcalDayVerdict,
  KcalTier,
  ProteinDayVerdict,
  ProteinState,
} from '#app/lib/macro-gaps';
import { describeSuggestion, rankFoodSuggestions } from '#app/lib/food-suggestions';
import type { FoodSuggestion } from '#app/lib/food-suggestions';
import { SUGGESTION_FOODS } from '#app/data/suggestion-foods';
import { formatMacroNumberIn } from '#app/lib/format-macro-number';
import { MacroBasisToggle } from '#app/components/macro-basis-toggle';
import { MacroLegend } from '#app/components/macro-legend';
import { MacroRatioBar } from '#app/components/macro-ratio-bar';
import { computeMacroShares, percentOfShare } from '#app/lib/macro-ratio';
import type { MacroRatioGrams, MacroShareKey } from '#app/lib/macro-ratio';
import { useMacroShareBasis } from '#app/lib/macro-share-basis';
import type { MacroShareBasis } from '#app/lib/macro-share-basis';
import { SectionEyebrow } from '#app/components/typography';
import { FOCUS_RING_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

/** How many suggestions the disclosure offers. Enough to feel like a choice, few enough to scan standing up. */
const SUGGESTION_LIMIT = 4;

////////////////////////////////////////////////////////////////////////////////
// The day verdict chip, the card's one-glance grade
////////////////////////////////////////////////////////////////////////////////

/** Which of the three skins a chip wears. */
type VerdictTone = 'muted' | 'primary' | 'amber';

/**
 * The three chip skins. The palette deliberately tops out at amber and never
 * reaches `--destructive`: going past a ceiling describes the food, not a
 * failure, and this app's own convention (the over-budget meter fill, the
 * habit strip's over dots) is already "amber, never red" (DESIGN.md 2b).
 *
 * `amber` is used ONLY for a day that is over, or close enough to over that
 * the tier says so in words. Because two carb tiers therefore share a hue AND
 * the same fixed wash, colour is never the discriminator: the three-bar meter
 * beside the label carries the level, and the label states it in words.
 *
 * The chip stands on the hero's graph paper, so its wash lies on a solid card
 * colour: a see-through one let the grid lines run through the words.
 */
const VERDICT_CHIP_CLASS = {
  muted: 'border-border bg-card bg-linear-to-r from-muted/50 to-muted/50 text-muted-foreground',
  primary: 'border-primary/35 bg-card bg-linear-to-r from-primary/10 to-primary/10 text-primary',
  amber: 'border-accent-amber-border bg-accent-amber-surface text-accent-amber',
} satisfies Record<VerdictTone, string>;

/** Bar heights, shortest first, a rising staircase, so the meter reads as a level even unlit. */
const METER_BAR_HEIGHTS = ['h-1.5', 'h-2.5', 'h-3.5'] as const;

/**
 * Three-bar level meter. `currentColor` inherits the chip's tone, so the meter
 * never needs its own colour map, and unlit bars sit at 25% of the same hue
 * rather than on a separate neutral token.
 */
function ImpactMeter({ lit }: { lit: number }) {
  return (
    <span className="flex items-end gap-0.5" aria-hidden="true">
      {METER_BAR_HEIGHTS.map((height, index) => (
        <span key={height} className={cn('w-1 bg-current', height, index >= lit && 'opacity-25')} />
      ))}
    </span>
  );
}

/**
 * The chip itself: one meter, one label, one accessible sentence. Every lens
 * renders through this, so a new lens cannot arrive with its own geometry or
 * its own palette.
 */
function VerdictChip({
  tone,
  lit,
  label,
  srLabel,
}: {
  tone: VerdictTone;
  lit: number;
  label: string;
  srLabel: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 border px-3 py-1.5 text-xs font-semibold',
        VERDICT_CHIP_CLASS[tone],
      )}
      aria-label={srLabel}
    >
      <ImpactMeter lit={lit} />
      {label}
    </span>
  );
}

/** Skin and lit-bar count per carb tier. Amber from `moderate` up, and the meter carries the level. */
const CARB_CHIP_LEVEL = {
  low: { tone: 'primary', lit: 1 },
  moderate: { tone: 'amber', lit: 2 },
  high: { tone: 'amber', lit: 3 },
} satisfies Record<CarbImpactLevel, { tone: VerdictTone; lit: number }>;

/**
 * The carb lens's verdict. Sits above the budget rows: "Moderate carb impact"
 * is a sentence a novice can act on, where a column of grams is homework.
 *
 * Measured against the person's own ceiling, always: since M210 there is no
 * reference to fall back on, so this chip renders only for a carb-lens account,
 * which has a ceiling by construction.
 */
export function CarbImpactChip({ impact }: { impact: CarbImpact }) {
  const { t } = useTranslation();
  const { tone, lit } = CARB_CHIP_LEVEL[impact.level];
  return (
    <VerdictChip
      tone={tone}
      lit={lit}
      label={impact.label}
      srLabel={t('diary.impact.ariaLabel', {
        label: impact.label,
        reference: t('diary.impact.againstGoal', { value: Math.round(impact.referenceG) }),
      })}
    />
  );
}

/** Skin and lit-bar count per calorie tier. Amber only once the day is near or past the target. */
const KCAL_CHIP_TIER = {
  within: { tone: 'primary', lit: 1 },
  near: { tone: 'amber', lit: 2 },
  over: { tone: 'amber', lit: 3 },
} satisfies Record<KcalTier, { tone: VerdictTone; lit: number }>;

/** Catalog key per calorie tier. The wording lives in `diary.impact.kcal.*`; only the mapping lives here. */
const KCAL_CHIP_LABEL_KEY = {
  within: 'diary.impact.kcal.within',
  near: 'diary.impact.kcal.near',
  over: 'diary.impact.kcal.over',
} satisfies Record<KcalTier, string>;

/**
 * The kcal lens's verdict, for someone whose style is about calories. The
 * label never names a number, the same discipline the carb chip follows: the
 * figures live one row below, and a chip's job is the one-glance answer.
 */
export function KcalBudgetChip({ verdict }: { verdict: KcalDayVerdict }) {
  const { t } = useTranslation();
  const { tone, lit } = KCAL_CHIP_TIER[verdict.tier];
  const label = t(KCAL_CHIP_LABEL_KEY[verdict.tier]);
  return (
    <VerdictChip
      tone={tone}
      lit={lit}
      label={label}
      srLabel={t('diary.impact.kcal.sr', {
        label,
        eaten: Math.round(verdict.consumed),
        target: Math.round(verdict.target),
      })}
    />
  );
}

/**
 * Skin and lit-bar count per protein state. Never amber: a floor is reached or
 * not yet reached, and there is no way to be over one, so the amber the other
 * two lenses use for "past the line" would mean nothing here.
 */
const PROTEIN_CHIP_STATE = {
  toGo: { tone: 'muted', lit: 1 },
  met: { tone: 'primary', lit: 3 },
} satisfies Record<ProteinState, { tone: VerdictTone; lit: number }>;

/**
 * The protein lens's verdict. Two states, and the unmet one carries the grams
 * still to go because that IS the action: "38 g protein to go" is a shopping
 * decision, where "protein goal not met" is a scolding with no next step.
 */
export function ProteinChip({ verdict }: { verdict: ProteinDayVerdict }) {
  const { t } = useTranslation();
  const { tone, lit } = PROTEIN_CHIP_STATE[verdict.state];
  const label =
    verdict.state === 'met' ?
      t('diary.impact.protein.met')
    : t('diary.impact.protein.toGo', { value: Math.round(verdict.remainingG) });
  return (
    <VerdictChip
      tone={tone}
      lit={lit}
      label={label}
      srLabel={t('diary.impact.protein.sr', {
        label,
        eaten: Math.round(verdict.consumed),
        floor: Math.round(verdict.floor),
      })}
    />
  );
}

/**
 * The day's grade, whichever one the account's lens asks for.
 *
 * Renders NOTHING for the `none` lens, which is a real answer rather than a
 * missing one: someone whose style is "just track" asked for the rows and no
 * verdict, and the card is complete without one. This switch is the only place
 * a lens turns into a chip, so a screen cannot show two grades or the wrong one.
 */
export function DayVerdictChip({ verdict }: { verdict: DayVerdict }) {
  if (verdict.lens === 'carb') return <CarbImpactChip impact={verdict.impact} />;
  if (verdict.lens === 'kcal') return <KcalBudgetChip verdict={verdict} />;
  if (verdict.lens === 'protein') return <ProteinChip verdict={verdict} />;
  return null;
}

/**
 * The chip on a day with nothing logged: the same box, no level lit, and a
 * statement instead of a grade. It keeps the chip's place, so the first entry
 * changes the words and moves nothing under them.
 */
export function EmptyDayChip() {
  const { t } = useTranslation();
  const label = t('diary.empty.ordinary.line');
  return <VerdictChip tone="muted" lit={0} label={label} srLabel={label} />;
}

////////////////////////////////////////////////////////////////////////////////
// Suggestions
////////////////////////////////////////////////////////////////////////////////

/** Catalog key for the helper line naming what the suggestions are FOR, because the section is meaningless without it. */
const SUGGESTION_INTRO_KEY = {
  protein: 'diary.suggestions.introProtein',
  fiber: 'diary.suggestions.introFiber',
} satisfies Record<GapNutrient, string>;

/**
 * Catalog key for the disclosure's own label. One string per nutrient rather
 * than one string with the nutrient interpolated: a nutrient dropped into a
 * sentence reads as a calque in German, where the noun wants a compound and an
 * article that agree with it.
 */
const SUGGESTION_DISCLOSURE_KEY = {
  protein: 'diary.suggestions.disclosureProtein',
  fiber: 'diary.suggestions.disclosureFiber',
} satisfies Record<GapNutrient, string>;

/**
 * One suggestion, as a whole-row link into the existing add flow with the
 * search pre-filled (`/add?q=…`), carrying the viewed day so a suggestion
 * taken while browsing a past day lands on that day. No new logging path, the
 * suggestion's job ends at handing the search box a name.
 */
function SuggestionRow({
  suggestion,
  nutrient,
  addBase,
}: {
  suggestion: FoodSuggestion;
  nutrient: GapNutrient;
  addBase: string;
}) {
  const { t, i18n } = useTranslation();
  const separator = addBase.includes('?') ? '&' : '?';
  return (
    <Link
      to={`${addBase}${separator}q=${encodeURIComponent(suggestion.food.name)}`}
      className={cn(
        'group flex items-center gap-3 border border-border bg-card px-3 py-2.5 transition-colors hover:border-primary/50 hover:bg-primary/5 md:border-0 md:bg-transparent md:px-0',
        FOCUS_RING_CLASS,
      )}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary transition-colors group-hover:bg-primary/20 md:size-8">
        <BrandIcon name="add" className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{suggestion.food.name}</span>
        <span className="block text-xs text-muted-foreground tabular-nums">
          {Math.round(suggestion.servingGrams)} g ·{' '}
          {describeSuggestion(suggestion, nutrient, (value) => formatMacroNumberIn(i18n.language, value), t)}
        </span>
      </span>
    </Link>
  );
}

/**
 * Ranks the foods that would close the day's dominant gap.
 *
 * FAIL-OPEN is the contract, not an aspiration: if the bundled dataset is
 * missing, empty, or malformed in a way that throws while ranking, this
 * returns an empty list and the disclosure renders NOTHING: no error card, no
 * empty-state apology. The rows and the composition block above are complete
 * on their own, and a broken enrichment must never be the reason a user can't
 * read their own day.
 *
 * @param gaps - the day's gaps, whose `dominantGap` decides what to rank for.
 * @param dateKey - the viewed day, which rotates the list across days without making it move within one.
 * @param loggedFoodNames - what the day already contains, so it is not suggested back.
 * @returns the ranked foods, or an empty list when there is nothing to offer.
 */
function rankSuggestionsForDay({
  gaps,
  dateKey,
  loggedFoodNames,
}: {
  gaps: DayGaps;
  dateKey: string;
  loggedFoodNames: readonly string[];
}): FoodSuggestion[] {
  const dominant = gaps.dominantGap;
  if (dominant === null) return [];
  try {
    return rankFoodSuggestions({
      foods: SUGGESTION_FOODS,
      nutrient: dominant.nutrient,
      remainingG: dominant.remainingG,
      carbHeadroomG: gaps.carbHeadroomG,
      limit: SUGGESTION_LIMIT,
      dateKey,
      loggedFoodNames,
    });
  } catch {
    // Enrichment, never a dependency. See this function's doc comment.
    return [];
  }
}

/** The ranked list itself, with the line naming what it is for and the licence credit that rides with the numbers. */
function FoodSuggestions({
  suggestions,
  nutrient,
  addBase,
}: {
  suggestions: FoodSuggestion[];
  nutrient: GapNutrient;
  addBase: string;
}) {
  const { t } = useTranslation();

  // Licence credit rides with the numbers, at the point of display (DESIGN.md
  // §6), deduped, because four BLS-sourced foods owe one credit, not four.
  const attributions = Array.from(
    new Set(
      suggestions.map((suggestion) => suggestion.food.attribution).filter((value): value is string => value !== null),
    ),
  );

  return (
    <div className="space-y-2.5 pt-3">
      <p className="text-xs text-muted-foreground">{t(SUGGESTION_INTRO_KEY[nutrient])}</p>
      {/* Cards on a phone, one list with hairlines beside a mouse: this stands inside a card there. */}
      <ul className="space-y-2 md:space-y-0 md:divide-y">
        {suggestions.map((suggestion) => (
          <li key={suggestion.food.slug}>
            <SuggestionRow suggestion={suggestion} nutrient={nutrient} addBase={addBase} />
          </li>
        ))}
      </ul>
      <p className="text-[11px] leading-relaxed text-muted-foreground md:text-xs">
        {t('diary.suggestions.attribution')}
        {attributions.length > 0 && ` ${attributions.join(' · ')}`}
      </p>
    </div>
  );
}

/**
 * The card's one remaining disclosure: "4 foods that would close the protein
 * gap".
 *
 * The label states the offer rather than naming a drawer, so a collapsed card
 * still tells the reader what is inside it. Collapsed by default, because a
 * suggestion is an offer and the day's own figures are already answered above.
 * Renders nothing at all when there is no unmet floor, or when ranking yields
 * no food. The ranking runs ONCE, feeding both the count in the label and
 * the list behind it.
 */
export function SuggestionsDisclosure({
  gaps,
  addBase,
  dateKey,
  loggedFoodNames,
}: {
  gaps: DayGaps;
  addBase: string;
  /** The viewed day, `YYYY-MM-DD`. The list rotates on it, so it is a required input, never read from a clock here. */
  dateKey: string;
  /** The names of the foods already logged on that day, which the ranking drops. */
  loggedFoodNames: readonly string[];
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const panelId = useId();

  const dominant = gaps.dominantGap;
  const suggestions = rankSuggestionsForDay({ gaps, dateKey, loggedFoodNames });
  if (dominant === null || suggestions.length === 0) return null;

  return (
    <div className="md:border-t md:pt-3 md:@2xl/details:col-span-2">
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
        aria-controls={panelId}
        className={cn(
          'flex min-h-11 w-full items-center justify-between gap-2 border border-primary/25 bg-card/60 px-3.5 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-card md:min-h-9 md:border-0 md:bg-transparent md:px-0 md:hover:bg-transparent md:hover:text-primary',
          FOCUS_RING_CLASS,
        )}
      >
        <Figures text={t(SUGGESTION_DISCLOSURE_KEY[dominant.nutrient], { count: suggestions.length })} />
        {/* The chevron's rotation is `motion-safe:`-gated, so a reduced-motion
            visitor gets the state change without the spin. */}
        <BrandIcon
          name="chevron-down"
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-200 md:size-5',
            isOpen && 'rotate-180',
          )}
        />
      </button>
      {isOpen && (
        <div id={panelId} className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1">
          <FoodSuggestions suggestions={suggestions} nutrient={dominant.nutrient} addBase={addBase} />
        </div>
      )}
    </div>
  );
}

////////////////////////////////////////////////////////////////////////////////
// What you ate
////////////////////////////////////////////////////////////////////////////////

/** The macros in the order the gram-basis `MacroRatioBar` draws its segments. */
const MACRO_ORDER = ['carbs', 'fiber', 'protein', 'fat'] as const satisfies readonly MacroShareKey[];

/**
 * The day's four macro SHARES, drawn by the one key every macro bar has
 * (`#app/components/macro-legend`). On a phone it is four tiles, two to a line
 * and four across where the BLOCK is wide enough (M129/01, M243 spec 05a).
 *
 * THE FIGURE IS A PERCENTAGE, NOT A GRAM COUNT, and that is the reason this
 * block can sit under the budget rows at all.
 *
 * It stated grams until a design audit read the card cold and asked why two
 * dark blocks a few hundred pixels apart said almost the same thing. They did:
 * `buildDayBudgetRows` pushes a protein, a fat and a fiber row for EVERY
 * account, unconditionally, so all three gram figures were already on screen
 * with a goal beside them, and these cells printed the same numbers again with
 * nothing beside them. Fat was verbatim: both sides ran the day's fat through
 * `formatMacroNumberIn`, so "18 g" appeared twice. Protein and fiber were the
 * same quantity at two precisions, whole grams in the row's caption against one
 * decimal here, which is worse than a repeat: it invites the reader to check
 * the two against each other and find them disagree.
 *
 * A share is the one thing about the day no row states. It also makes these
 * cells an HONEST legend for the bar directly above: a cell now reports the
 * same quantity its segment's width encodes, where a gram figure reported a
 * different one. The rounding is `Math.round`, the rounding
 * `summarizeRatioForLabel` already applies, so the bar's visually hidden
 * sentence and these four cells never read differently.
 *
 * This is the same rule `WhatYouAte`'s `kcalLine` has followed since the
 * recomposition, now applied to the macros as well: a figure a budget row
 * already frames as an answer is not repeated here as a bare fact.
 *
 * NO GRAM FIGURE IS LOST BY IT. Net carbs, protein, fat and fiber each have a
 * row. Gross carbohydrate is the one number that was only ever here, and the
 * footnote under these cells is its definition: it is net carbs plus fiber plus
 * any sugar alcohols, and it is the one macro figure this app sets no goal
 * against.
 *
 * TWO DEVIATIONS OF THE PHONE'S TILE from the data-row recipe
 * (`#app/components/list-row`), both because the tile is a half-width column
 * rather than a full-width row:
 *
 * 1. **The dot is 10 px, not the recipe's 16.** A 16 px dot beside an 11 px
 *    label reads as the loudest thing in the block, and the same swatch sizes
 *    the ratio-bar legend directly above it.
 * 2. **The cell WRAPS instead of clipping.** The label and the figure sit on
 *    one line where they fit and the figure drops under the label where they
 *    do not. "Kohlenhydrate" beside "12.4 g" needs 157 px in the body face and
 *    a cell at a 360 px phone is 142, so a one-line cell would have to
 *    truncate a word, which is what the M243 clip sweep exists to stop.
 *
 * Colour still isn't the sole encoding: every cell is named in words, the cells
 * are in a fixed order matching the ratio bar's segment order, and the colour
 * is the dot rather than the text colour of the figure itself.
 *
 * THE SHARE IS BY CALORIES UNLESS THE PERSON CHOSE GRAMS. The calorie share
 * (net carbs and protein at 4 kcal per gram, fibre at 2, fat at 9; see
 * `#app/lib/macro-energy`) has three segments: the fibre's energy sits in the
 * carb segment and fibre has no cell of its own there. The grid still has FOUR cells in both modes,
 * so switching never moves the line below: in calorie mode the fibre cell is
 * drawn `invisible`, which keeps its box and takes it out of the accessibility
 * tree. It carries the very text the gram mode shows, so its height is the
 * same in both modes whatever the language wraps to.
 *
 * @param grams - the day's macro grams, the SAME object the bar above is given, so the legend and the segments can never be computed from different figures.
 * @param basis - the share the bar above draws, so a cell reports the quantity its segment encodes.
 */
export function MacroBreakdown({ grams, basis }: { grams: MacroRatioGrams; basis: MacroShareBasis }) {
  const { t } = useTranslation();
  const shares = { kcal: computeMacroShares(grams, 'kcal'), grams: computeMacroShares(grams, 'grams') };

  function figureOf(macro: MacroShareKey, figureBasis: MacroShareBasis): string | null {
    const basisShares = shares[figureBasis];
    // Nothing logged means there is no ratio to state, and the bar above draws
    // its empty track for the same reason. "0 %" would be a claim about the day
    // rather than an admission about it, so the cells borrow the catalog's own
    // word for a macro figure it does not have.
    if (basisShares === null) return t('diary.macros.unknown');
    const percent = percentOfShare({ shares: basisShares, key: macro });
    return percent === null ? null : t('diary.macroRatio.share', { percent: Math.round(percent) });
  }

  return (
    <MacroLegend
      phone="tiles"
      basis={basis}
      entries={MACRO_ORDER.map((macro) => ({
        macro,
        figures: { kcal: figureOf(macro, 'kcal'), grams: figureOf(macro, 'grams') },
      }))}
    />
  );
}

/**
 * What the day was made of: the ratio bar, the four macro shares, and the
 * footnotes that qualify them.
 *
 * This is the COMPOSITION half of the card, and it sits under the budget rows
 * on purpose. The rows answer "how much, against what I set"; this answers
 * "what shape was the day", which is the one question about a day that no row
 * asks. Keeping the two questions apart is what stops the card reading as two
 * blocks of the same numbers (see `MacroBreakdown` for the audit that found it
 * doing exactly that).
 *
 * NOTHING HERE MAY RESTATE A BUDGET ROW'S FIGURE. `kcalLine` is passed in
 * rather than derived here for that reason: a card that already carries a
 * calorie budget row passes null. `MacroBreakdown` follows the same rule by
 * construction, since a share is not a figure any row states.
 */
export function WhatYouAte({
  summary,
  caveat,
  kcalLine,
  isDayEmpty = false,
}: {
  summary: DaySummary;
  caveat: string | null;
  /**
   * Nothing is logged on this day: the label, the empty bar and one sentence.
   * Three explanations of figures that are not there yet say less than that.
   * The switch keeps its box, so the first entry leaves the label and the bar
   * where they are and only adds lines under them.
   */
  isDayEmpty?: boolean;
  /** The calorie figure, or null when a calorie budget row already carries it. */
  kcalLine: ReactNode;
}) {
  const { t } = useTranslation();
  const [basis, setBasis] = useMacroShareBasis();
  // ONE object, read by the bar and by the cells under it. Built here rather
  // than twice, so a segment's width and the figure naming it cannot be
  // computed from different numbers.
  const grams: MacroRatioGrams = {
    carbs: summary.carbs,
    netCarbs: summary.netCarbs,
    protein: summary.protein,
    fat: summary.fat,
    fiber: summary.fiber,
  };
  return (
    <div className="@container/ate space-y-3">
      {/* The title row reserves the toggle's 44 px from the first paint, so
          the control's presence moves nothing. */}
      <div className="flex items-center justify-between gap-2">
        <SectionEyebrow as="h4">{t('diary.drilldown.whatYouAte')}</SectionEyebrow>
        <div className={cn(isDayEmpty && 'invisible')}>
          <MacroBasisToggle basis={basis} onChange={setBasis} idPrefix="what-you-ate-basis" />
        </div>
      </div>
      <MacroRatioBar grams={grams} basis={basis} className="h-2.5" />
      {isDayEmpty ?
        <p className="text-sm text-muted-foreground">{t('diary.macroRatio.empty')}</p>
      : <WhatYouAteFigures grams={grams} basis={basis} caveat={caveat} kcalLine={kcalLine} />}
    </div>
  );
}

/** Everything under the bar of a day that has entries: the key, the notes and the door into Insights. */
function WhatYouAteFigures({
  grams,
  basis,
  caveat,
  kcalLine,
}: {
  grams: MacroRatioGrams;
  basis: MacroShareBasis;
  caveat: string | null;
  kcalLine: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <>
      <MacroBreakdown grams={grams} basis={basis} />
      <div className="space-y-1">
        {kcalLine}
        <p className="text-xs text-muted-foreground">{t('diary.drilldown.netCarbsMeaning')}</p>
        <p className="text-xs text-muted-foreground">
          <Figures text={t('diary.drilldown.fiberEnergyNote')} />
        </p>
        {caveat && <p className="text-xs text-muted-foreground">{caveat}</p>}
      </div>
      {/*
        The door into the Nutrition tab (M239/06): this block already states
        today's macros, and the tab draws the honest chart of them over time.

        `inline-flex min-h-11` rather than `inline-block` (M243 spec 05a): the
        ink is 16 px of text, and 16 px is not a target a thumb can hit. The
        box is 44 px and the words sit centred in it, so the link gained a
        target without gaining a size. It was one of the four entries frozen in
        `tests/e2e/lcc-lineage-tap-targets.spec.ts`, and its entry is gone.
      */}
      <Link
        to="/trends?tab=nutrition"
        data-slot="day-summary-insights-link"
        className="inline-flex min-h-11 items-center text-xs text-primary underline-offset-4 hover:underline md:min-h-5 md:text-sm"
      >
        {t('trends.overview.openInsights', { name: t('trends.title') })}
      </Link>
    </>
  );
}
