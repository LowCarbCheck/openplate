/**
 * `/pantry/recipes`, two or three things to cook next out of what is on the
 * shelf and what is still open in the day (M233/04).
 *
 * ── The screen is one question asked once per slot ───────────────────────
 *
 * Arriving here spends an allowance unit, exactly as a plate scan does, and so
 * does every change of the meal select at the top. That is the only control on
 * the page, and it is the only thing that re-asks: nothing else here can spend
 * anything. The guard is a ref holding the slot the current answer was bought
 * for, so a re-render, a StrictMode double effect or a revalidation can never
 * buy the same answer twice.
 *
 * ── Why the slot lives in the URL ────────────────────────────────────────
 *
 * `?meal=` is where every other intake screen carries a slot
 * (`buildIntakeHref`), so a link into these recipes for a particular meal
 * already works, and Back behaves. It is parsed against the closed list, never
 * asserted: a hand-typed `?meal=brunch` is simply the default slot.
 *
 * ── Nothing is removed from the pantry ───────────────────────────────────
 *
 * Logging a recipe writes a food and a log and touches the shelf not at all. A
 * proposal is not a receipt: the person may cook it, halve it or ignore it,
 * and an app that quietly ate their eggs would be wrong more often than right.
 *
 * ── Client-only, like every tracker surface ──────────────────────────────
 *
 * The provider call is this browser's own and the day it reasons about is the
 * on-device diary, so there is nothing for a server loader to do. The failure
 * alert is `/scan`'s, shared through `components/intake/` rather than copied.
 */
import { displayFoodName } from '#app/lib/food-name';
import type { Route } from './+types/pantry.recipes';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import { redirect, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';

import { PageColumn } from '#app/components/page-frame';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { Button } from '#app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#app/components/ui/card';
import { ScanLoading } from '#app/components/intake/intake-connect-card';
import { IntakeFailureAlert } from '#app/components/intake/intake-failure-alert';
import { IntakeUnsupportedCard } from '#app/components/intake/intake-unsupported-card';
import { NoAiIntakeNotice } from '#app/components/add/no-ai-intake-notice';
import { useAiIntake, type AiIntakeDoor } from '#app/components/add/use-ai-connection';
import { useProviderCapabilities } from '#app/components/add/use-provider-capabilities';
import { EmptyPanel } from '#app/components/empty-panel';
import { Link } from '#app/components/link';
import { MealSelectField } from '#app/components/meal-select-field';
import { useAppNavigate } from '#app/hooks/use-app-navigate';
import { useEffectiveAiSettings } from '#app/hooks/use-effective-ai-settings';
import { useFeatureGate } from '#app/hooks/use-feature-gate';
import { useServerInstance, useServerInstanceRead } from '#app/hooks/use-server-instance';
import { useSyncSession } from '#app/components/sync-status';
import { ClosedFeatureNote } from '#app/components/plans/feature-gate';
import { hasPlansDoor } from '#app/lib/plans/plans-door';
import { managedAiCredential, type EffectiveAiSettings } from '#app/lib/ai/managed-ai-settings';
import { describeIntakeFailure } from '#app/lib/ai/intake-failure';
import { taskSupported } from '#app/lib/ai/provider-capabilities';
import { newIntakeId } from '#app/lib/plans/trial-scans';
import { resolveProviderTriple } from '#app/lib/ai/provider-triple';
import { MEAL_TYPES } from '#app/lib/meal-choice';
import { mealTypeForTime } from '#app/lib/meal-time';
import { trackFoodLogged } from '#app/lib/matomo-events';
import { noteActivity } from '#app/lib/gamification/record';
import { buildRecipeLogEntry } from '#app/lib/recipe-log';
import { keepServableRecipes, roundServingGramsForDisplay, servingsEatenOptions } from '#app/lib/recipe-serving';
import { formatMacroNumberIn } from '#app/lib/format-macro-number';
import { Label } from '#app/components/ui/label';
import { PAGE_LEAD_CLASS, SectionEyebrow } from '#app/components/typography';
import { dayTotalsFromLogs } from '#app/lib/day-totals-from-logs';
import type { Translate } from '#app/lib/macro-gaps';
import { computeRemainingDay, describeRemainingDayForPrompt } from '#app/lib/remaining-day';
import type { Remaining, RemainingDay } from '#app/lib/remaining-day';
import { todayInTimezone } from '#app/lib/user-days';
import { cn } from '#app/lib/utils';
import { randomUuid } from '#app/lib/uuid';
import {
  getLocalAiSettings,
  getLocalProfileGoals,
  listLocalFoodLogsForDay,
  listLocalPantryItems,
  putLocalFood,
  putLocalFoodLog,
  recordLocalAiUsageEvent,
  resolveLocalTimezone,
} from '#app/lib/local-store';
import type { LocalPantryItem } from '#app/lib/local-store';
import {
  createVisionProvider,
  RECIPE_PROPOSAL_TASK,
  VisionProviderError,
  VisionProviderFailure,
  type RecipeProposal,
  type RecipeProposals,
  type ScanTokenUsage,
} from '#app/services/vision';
import { signalConsentRefusal } from '#app/lib/health-consent/health-consent';
import { buildRecipeProposalUserPrompt } from '#app/services/vision/recipe-prompt';
import { estimateScanCostUsd } from '#app/services/vision/cost';
import type { MealType } from '#types/enums';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.recipes') }];

export const handle = {
  title: 'Recipes',
  titleKey: 'recipes.title',
  backTo: '/pantry',
};

////////////////////////////////////////////////////////////////////////////////
// Pure helpers
////////////////////////////////////////////////////////////////////////////////

/**
 * The slot named in `?meal=`, or null when there is none to read.
 *
 * A lookup against the closed list rather than an assertion, the same rule the
 * pantry's unit select follows: anything outside the four slots is a URL
 * nobody in the app wrote, and the screen falls back to the clock.
 */
export function parseSlotParam(value: string | null): MealType | null {
  return MEAL_TYPES.find((meal) => meal === value) ?? null;
}

/**
 * Main slots still to come, counting from `slot` to the end of the day.
 *
 * Breakfast, lunch and dinner are the three the day's budget is divided by. A
 * SNACK IS NOT ONE OF THEM and never reduces the count: it is an extra meal in
 * a day whose main slots are already accounted for, so it is given the share a
 * single meal would get at the end of the day, which is the smallest share on
 * offer and the right one for a meal nobody planned the budget around.
 */
export function mainSlotsLeft(slot: MealType): number {
  return SLOTS_LEFT_BY_SLOT[slot];
}

/** The table {@link mainSlotsLeft} reads. `satisfies`, so a fifth slot is a compile error here. */
const SLOTS_LEFT_BY_SLOT = { breakfast: 3, lunch: 2, dinner: 1, snack: 1 } satisfies Record<MealType, number>;

////////////////////////////////////////////////////////////////////////////////
// The loader
////////////////////////////////////////////////////////////////////////////////

export async function clientLoader() {
  const [settings, items, profile] = await Promise.all([
    getLocalAiSettings(),
    listLocalPantryItems(),
    getLocalProfileGoals(),
  ]);
  // AN EMPTY SHELF HAS NO RECIPES. `/pantry`'s own door is already disabled in
  // that state, so this is the belt to that braces: a deep link, a bookmark or
  // a list emptied in another tab lands on the list rather than on a screen
  // that would buy an answer about nothing.
  if (items.length === 0) throw redirect('/pantry');

  const timezone = resolveLocalTimezone(profile);
  const dayKey = todayInTimezone(timezone);
  const logs = await listLocalFoodLogsForDay(dayKey);
  return { settings, items, goals: profile, timezone, dayKey, totals: dayTotalsFromLogs(logs) };
}
clientLoader.hydrate = true as const;

export function HydrateFallback(): ReactElement {
  return <ScanLoading />;
}

////////////////////////////////////////////////////////////////////////////////
// The provider call
////////////////////////////////////////////////////////////////////////////////

/** What one proposal attempt answers with: recipes, or a sentence saying why not. */
type RecipeReadResult =
  | { ok: true; proposals: RecipeProposals }
  // `isFeatureClosed`: the core refused because the plan lacks the pantry (`403 capability-required`).
  // `canRetry`: the same question may work a second time (`describeIntakeFailure`).
  | { ok: false; error: string; canRetry: boolean; isFeatureClosed?: boolean };

/**
 * Runs ONE recipe task against the person's provider and records the usage.
 *
 * The usage row is written on every outcome, including a failure that billed
 * tokens, the same rule `/scan` and `/pantry` follow: a paid attempt that
 * produced nothing is still a paid attempt, and dropping it would make the
 * settings page's monthly figure quietly wrong.
 */
async function proposeRecipes({
  pantry,
  day,
  language,
  effective,
  failedMessage,
  unreadableMessage,
}: {
  pantry: readonly LocalPantryItem[];
  day: RemainingDay;
  language: string;
  effective: EffectiveAiSettings;
  /** The generic "that did not work" sentence, already translated by the caller. */
  failedMessage: string;
  /** The sentence for an answer that did not parse, already translated by the caller. */
  unreadableMessage: string;
}): Promise<RecipeReadResult> {
  const triple = resolveProviderTriple(effective);
  if (triple === null) return { ok: false, error: failedMessage, canRetry: false };

  const record = async (usage: ScanTokenUsage | undefined, outcome: 'identified' | 'error') => {
    await recordLocalAiUsageEvent({
      provider: triple.provider,
      model: triple.model,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
      // `null` for a managed call, the honest answer rather than a missing
      // feature: the catalog prices a person's OWN provider key, and a managed
      // call is spent against an allowance their organization pays for.
      estimatedCostUsd:
        effective.source === 'managed' || usage === undefined ?
          null
        : (estimateScanCostUsd(triple.provider, triple.model, usage) ?? null),
      outcome,
    });
  };

  try {
    const provider = createVisionProvider({
      provider: triple.provider,
      model: triple.model,
      baseUrl: triple.baseUrl,
      // One intake id for this round of recipes, the person's one action (M253/05).
      credential:
        effective.source === 'managed' ?
          managedAiCredential({ intakeId: newIntakeId() })
        : { apiKey: effective.settings.apiKey ?? '' },
    });
    const proposals = await provider.runTextIntake({
      task: RECIPE_PROPOSAL_TASK,
      text: buildRecipeProposalUserPrompt({
        // The names in the language the recipes are asked for (M251/03).
        pantry: pantry.map((item) => ({ ...item, name: displayFoodName(item, language) })),
        remainingDayBlock: describeRemainingDayForPrompt(day, language),
        slot: day.slot,
        language,
      }),
    });
    await record(proposals.usage, 'identified');
    return { ok: true, proposals };
  } catch (error) {
    const usage = error instanceof VisionProviderError ? error.usage : undefined;
    await record(usage, 'error');
    // THE CORE WANTS THE CONSENT FIRST (2026-09-29): told to the layout, which
    // sends the person to the consent screen, as a refused scan does.
    if (error instanceof VisionProviderFailure && error.failureCause === 'consent-required') signalConsentRefusal();
    const failure = describeIntakeFailure(error, { failed: failedMessage, unreadable: unreadableMessage });
    return {
      ok: false,
      error: failure.message,
      canRetry: failure.canRetry,
      isFeatureClosed: error instanceof VisionProviderFailure && error.failureCause === 'capability-required',
    };
  }
}

////////////////////////////////////////////////////////////////////////////////
// The card
////////////////////////////////////////////////////////////////////////////////

/** One per-serving figure, beside what is left of the day's target for it. */
interface MacroLine {
  /** The already-translated nutrient name. */
  label: string;
  /** The serving's own figure. */
  value: number;
  /** What is left of the day's target, or null when the person set none. */
  remaining: number | null;
}

/** Whole numbers everywhere on the card: these are estimates, and decimals would dress them up. */
function whole(value: number): number {
  return Math.round(value);
}

/**
 * What stands beside a figure whose nutrient has a target.
 *
 * A TARGET WITH NOTHING LEFT IS REACHED. "24 of 0 left" compared the serving
 * with a zero, which reads as a mistake in the sum.
 */
function TargetNote({ left }: { left: number }): ReactElement {
  const { t } = useTranslation();
  return (
    <span className="ml-1 text-xs font-normal text-muted-foreground">
      {left <= 0 ? t('recipes.macros.reached') : <Figures text={t('recipes.macros.ofLeft', { left })} />}
    </span>
  );
}

/** One ingredient with its amount, the unit in the reader's language and in the right number. */
function ingredientLine(
  ingredient: RecipeProposal['ingredients'][number],
  { t, language }: { t: Translate; language: string },
): string {
  const { name, amount, unit } = ingredient;
  if (amount === null || unit === null) return name;
  return `${name}, ${t(`recipes.units.${unit}`, { count: amount, amount: formatMacroNumberIn(language, amount) })}`;
}

/** What is left of one nutrient's target, or null when the person set none. */
function leftOf(row: Remaining | null): number | null {
  return row === null ? null : row.remaining;
}

/**
 * The five lines, in the order the diary reads its macros, SCALED BY THE
 * SERVINGS the stepper is showing.
 *
 * The scale is applied here rather than at the render, so what the card shows
 * beside "of 420 left" and what `buildRecipeLogEntry` writes are the same
 * multiplication of the same figures.
 */
function macroLines(
  recipe: RecipeProposal,
  day: RemainingDay,
  servingsEaten: number,
  t: (key: string) => string,
): MacroLine[] {
  const eaten = (perServing: number): number => perServing * servingsEaten;
  return [
    { label: t('recipes.macros.kcal'), value: eaten(recipe.perServing.kcal), remaining: leftOf(day.kcal) },
    { label: t('recipes.macros.protein'), value: eaten(recipe.perServing.proteinG), remaining: leftOf(day.protein) },
    { label: t('recipes.macros.netCarbs'), value: eaten(recipe.perServing.carbsG), remaining: leftOf(day.netCarbs) },
    { label: t('recipes.macros.fiber'), value: eaten(recipe.perServing.fiberG), remaining: leftOf(day.fiber) },
    { label: t('recipes.macros.fat'), value: eaten(recipe.perServing.fatG), remaining: leftOf(day.fat) },
  ];
}

/**
 * The next rung of the half-serving ladder in `direction`, or the current one
 * at either end.
 *
 * Walked as an INDEX into the ladder rather than added to, because the ladder
 * is the authority on what a person may choose: an arithmetic step would walk
 * straight past `servings` on a recipe whose top rung is not a multiple of the
 * step.
 */
function stepServings(options: readonly number[], current: number, direction: 1 | -1): number {
  const index = options.indexOf(current);
  const next = index === -1 ? 0 : index + direction;
  return options[Math.min(Math.max(next, 0), options.length - 1)] ?? current;
}

/**
 * One proposal, as a card.
 *
 * PRESENTATIONAL AND PROP-DRIVEN, exported so every state of it is renderable
 * in a test without a store, a provider or a router: what a person sees is
 * decided by `recipe`, `day` and `isLogging`, never by a hook read.
 */
export function RecipeCard({
  recipe,
  day,
  isLogging,
  onLog,
}: {
  recipe: RecipeProposal;
  day: RemainingDay;
  isLogging: boolean;
  onLog: (servingsEaten: number) => void;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const options = servingsEatenOptions(recipe.servings);
  // ONE WHOLE SERVING is the default, because that is what the card was built
  // around and what the model sized against the slot's share. The stepper is
  // there for the person who ate half of it or went back for more.
  const [servingsEaten, setServingsEaten] = useState(1);
  const servingsText = formatMacroNumberIn(i18n.language, servingsEaten);
  const stepperId = useId();
  const logLabel =
    recipe.servings <= 1 ?
      t('recipes.servingsEaten.logOne', { count: servingsText })
    : t('recipes.servingsEaten.logOf', {
        count: servingsText,
        servings: formatMacroNumberIn(i18n.language, recipe.servings),
      });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base md:text-lg">{recipe.title}</CardTitle>
        <p className="text-sm text-muted-foreground md:max-w-[72ch]">{recipe.whyItFits}</p>
        {recipe.prepMinutes !== null && (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <BrandIcon name="clock" className="h-3 w-3" />
            <Figures text={t('recipes.prepMinutes', { minutes: whole(recipe.prepMinutes) })} />
          </p>
        )}
      </CardHeader>
      {/* THREE COLUMNS IN A WIDE WINDOW: what to take off the shelf, what to do with it, and at the right edge what
          one serving costs the day with the button that logs it. A phone reads the same parts one under the other:
          the figures, the ingredients, the steps, the button. */}
      <CardContent className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] lg:grid-rows-[auto_1fr] lg:gap-x-8">
        <div className="space-y-4 md:space-y-2 lg:col-start-2 lg:row-start-1">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-1 lg:gap-y-0 lg:divide-y lg:border-y">
            {macroLines(recipe, day, servingsEaten, t).map((line) => (
              <div key={line.label} className="flex flex-col lg:flex-row lg:items-baseline lg:justify-between lg:py-2">
                <dt className="text-xs text-muted-foreground lg:text-sm">{line.label}</dt>
                <dd className="tabular-nums lg:font-medium">
                  {whole(line.value)}
                  {/* A NUTRIENT WITH NO TARGET GETS THE BARE FIGURE, and that is
                      why the serving's own number is never inside the sentence:
                      "12 of null left" is nonsense, a zero in its place would be
                      a claim the person never made, and a phrase carrying both
                      figures was read backwards by two of the five translators. */}
                  {line.remaining !== null && <TargetNote left={whole(line.remaining)} />}
                </dd>
              </div>
            ))}
          </dl>

          {/* THE WEIGHT, SAID AS AN ESTIMATE AND ROUNDED TO 10 G. The figures
              above are per weight, so a card without one asks a person to log a
              portion nobody named. "About" and the rounding are the honest
              frame: the model estimated this from its own ingredient amounts. */}
          <p className="text-xs text-muted-foreground">
            <Figures
              text={t('recipes.servingWeight', {
                grams: roundServingGramsForDisplay(recipe.servingGrams * servingsEaten),
              })}
            />
          </p>
        </div>

        <div className="space-y-4 lg:col-start-1 lg:row-span-2 lg:row-start-1 min-[75rem]:grid min-[75rem]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] min-[75rem]:gap-x-8 min-[75rem]:space-y-0">
          <div className="space-y-1 md:space-y-2">
            <SectionEyebrow as="h3">{t('recipes.ingredients')}</SectionEyebrow>
            <ul className="space-y-0.5 text-sm md:space-y-1.5">
              {recipe.ingredients.map((ingredient) => (
                <li
                  key={`${ingredient.name}-${ingredient.amount ?? 'none'}`}
                  className="flex items-center gap-1 md:flex-wrap md:gap-x-2"
                >
                  <span>{ingredientLine(ingredient, { t, language: i18n.language })}</span>
                  {/* WHAT IS NOT ON THE SHELF, said plainly. A recipe that
                      quietly assumed an ingredient would send somebody to a shop
                      they did not know they needed. */}
                  {!ingredient.fromPantry && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <BrandIcon name="shopping-list" className="h-3 w-3" />
                      {t('recipes.notInPantry')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>

          {/* A phone folds the steps away, a wide window has the room to show them. */}
          <details className="group text-sm md:hidden">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between text-muted-foreground">
              <SectionEyebrow as="h3">{t('recipes.steps')}</SectionEyebrow>
              <BrandIcon name="chevron-down" className="size-4 transition-transform group-open:rotate-180" />
            </summary>
            <RecipeSteps steps={recipe.steps} className="mt-2" />
          </details>
          <div className="space-y-2 max-md:hidden">
            <SectionEyebrow as="h3">{t('recipes.steps')}</SectionEyebrow>
            <RecipeSteps steps={recipe.steps} className="max-w-[60ch] text-sm md:space-y-1.5" />
          </div>
        </div>

        <div className="space-y-4 md:flex md:flex-wrap md:items-end md:gap-4 md:space-y-0 lg:col-start-2 lg:row-start-2 lg:grid lg:content-start lg:items-stretch">
          {/* HOW MANY SERVINGS THEY ATE. The same shape as the scan review's
              grams stepper: two icon buttons around a read-only figure,
              each with its own label, because a bare "+" is unreachable by
              anyone who is not looking at it. */}
          <div className="grid gap-1 lg:flex lg:items-center lg:justify-between lg:gap-2">
            <Label htmlFor={stepperId}>{t('recipes.servingsEaten.label')}</Label>
            <div className="flex items-center gap-2 lg:gap-0">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label={t('recipes.servingsEaten.decrease')}
                onClick={() => setServingsEaten((current) => stepServings(options, current, -1))}
              >
                <BrandIcon name="minus" className="h-4 w-4" />
              </Button>
              <output id={stepperId} className="w-16 text-center text-sm font-medium tabular-nums lg:w-12">
                {servingsText}
              </output>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label={t('recipes.servingsEaten.increase')}
                onClick={() => setServingsEaten((current) => stepServings(options, current, 1))}
              >
                <BrandIcon name="add" className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <Button
            type="button"
            className="w-full md:w-auto lg:w-full"
            onClick={() => onLog(servingsEaten)}
            disabled={isLogging}
          >
            {/* A RECIPE THAT MAKES ONE SERVING HIDES "of 1" (see `logLabel`):
                there is nothing to choose between, and naming the total would
                read as a second figure the person has to reconcile. */}
            {isLogging ? t('recipes.logging') : logLabel}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function RecipeSteps({ steps, className }: { steps: readonly string[]; className: string }): ReactElement {
  return (
    <ol className={cn('list-decimal space-y-1 pl-5', className)}>
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

/**
 * The page with no AI to write a recipe. A recipe is the one thing on it, so
 * the page says that and where to get one. An instance whose AI comes with the
 * account has no such page, and its own sentence stands in the button's place.
 */
function RecipesNeedAi({ door }: { door: AiIntakeDoor }): ReactElement {
  const { t } = useTranslation();
  return (
    <PageColumn width="reading">
      <EmptyPanel
        variant="page"
        icon="recipes"
        title={t('recipes.needsAi.title')}
        action={
          door.kind === 'byok' ?
            <Button asChild size="lg">
              <Link to="/settings/ai">{t('add.aiIntake.connect')}</Link>
            </Button>
          : <NoAiIntakeNotice
              door={door}
              byokMessage={t('recipes.needsAi.body')}
              byokLinkLabel={t('add.aiIntake.connect')}
              byokHref="/settings/ai"
            />
        }
      >
        {t('recipes.needsAi.body')}
      </EmptyPanel>
    </PageColumn>
  );
}

////////////////////////////////////////////////////////////////////////////////
// The route
////////////////////////////////////////////////////////////////////////////////

/** What the screen is doing right now. One value, so "asking" and "failed" cannot both be true. */
type RecipePhase =
  | { kind: 'asking' }
  | { kind: 'ready'; recipes: RecipeProposal[] }
  | { kind: 'failed'; message: string; canRetry: boolean; isFeatureClosed: boolean };

export default function PantryRecipes({ loaderData }: Route.ComponentProps): ReactElement {
  const { t, i18n } = useTranslation();
  const navigate = useAppNavigate();
  const effective = useEffectiveAiSettings(loaderData.settings);
  // WHY THERE IS NO AI, for the page that stands in for the recipes then.
  const { door } = useAiIntake();
  const { isResuming } = useSyncSession();
  // THE PANTRY'S GATE (M2/05): recipes are built from the pantry and are part
  // of it. Taken once the connection is known, so a person on their own key
  // (`source: 'stored'`) is never closed out. This screen asks on ARRIVAL, so a
  // closed answer must stop the request, not only hide its result.
  const pantryGate = useFeatureGate('pantry', {
    isReady: effective !== null,
    isOwnKey: effective?.source === 'stored',
  });
  const plansAvailable = hasPlansDoor(useServerInstance());
  // WHAT THE CONNECTED SERVER SAYS IT RUNS. This screen buys its answer on
  // ARRIVAL, with no tap in between, so it is the one place that has to wait
  // for the answer: asking a server that cannot suggest recipes would fail
  // after the arrival with nothing said first. Settled at once for every
  // provider that is not asked, and bounded by the probe's timeout for one
  // that is, so a dead `/models` delays the screen and never blocks it.
  const { capabilities, settled: haveCapabilities } = useProviderCapabilities(effective);
  const isRecipesSupported = taskSupported(capabilities, 'recipes');
  // WHETHER THE HANDSHAKE HAS ANSWERED, and with which model. A managed
  // instance whose handshake names no model has nothing to buy a round with,
  // and that must be said rather than waited for (M253/05, below).
  const instanceRead = useServerInstanceRead();
  const hasNoManagedModel =
    effective?.source === 'managed' && instanceRead.isSettled && (instanceRead.instance?.ai?.model ?? null) === null;
  const [searchParams, setSearchParams] = useSearchParams();
  const [phase, setPhase] = useState<RecipePhase>({ kind: 'asking' });
  const [isLogging, setIsLogging] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);

  // The clock's own slot, read ONCE: a screen that re-read it every render
  // would move the person's default under them as the hour turned.
  const [clockSlot] = useState<MealType>(() => mealTypeForTime({ at: new Date(), timezone: loaderData.timezone }));
  const slot = parseSlotParam(searchParams.get('meal')) ?? clockSlot;

  const day = useMemo(
    () =>
      computeRemainingDay({
        totals: loaderData.totals,
        goals: loaderData.goals,
        slot,
        slotsLeft: mainSlotsLeft(slot),
      }),
    [loaderData.totals, loaderData.goals, slot],
  );

  // THE ROUND THE CURRENT ANSWER WAS BOUGHT FOR, a slot and how often the person
  // pressed "Try again". Every run costs an allowance unit, so the effect below
  // asks once per round and never again: a re-render, a revalidation or a
  // StrictMode double effect all find their own round here.
  const [attempt, setAttempt] = useState(0);
  const boughtForRef = useRef<string | null>(null);
  const dayRef = useRef(day);
  dayRef.current = day;
  const itemsRef = useRef(loaderData.items);
  itemsRef.current = loaderData.items;

  useEffect(() => {
    // NO CONNECTION, so nothing was spent and nothing can be: the screen falls
    // back to the panel below, and the ref stays empty so the answer is bought
    // the moment a connection resolves.
    if (effective === null) return;
    // A CLOSED PLAN BUYS NOTHING: the note below is drawn instead, and the ref
    // stays empty.
    if (!pantryGate.isOpen) return;
    // NOTHING IS BOUGHT until the server has said what it runs, and nothing at
    // all from one that does not suggest recipes: the card below says so, and
    // the ref stays empty.
    if (!haveCapabilities || !isRecipesSupported) return;
    // AN INSTANCE WITH NO MODEL AT ALL is a failure to show, not a wait: the
    // handshake has answered and named none, so no round can be bought.
    if (hasNoManagedModel) {
      setPhase({ kind: 'failed', message: t('recipes.errors.noModel'), canRetry: false, isFeatureClosed: false });
      return;
    }
    // A MANAGED MODEL NOT READ YET is no answer to buy with (M253/05). The
    // first render resolves the managed settings before the handshake's model
    // has landed (`useEffectiveAiSettings` starts it at `null`), and buying
    // then failed the round with no request sent and locked the slot below,
    // so a managed instance never proposed a recipe on arrival. The effect
    // runs again when the model arrives, or when the handshake says there is
    // none (the branch above).
    if (effective.source === 'managed' && effective.model === null) return;
    const round = `${slot}-${attempt}`;
    if (boughtForRef.current === round) return;
    boughtForRef.current = round;
    setPhase({ kind: 'asking' });
    void (async () => {
      const result = await proposeRecipes({
        pantry: itemsRef.current,
        day: dayRef.current,
        language: i18n.language,
        effective,
        failedMessage: t('recipes.errors.failed'),
        unreadableMessage: t('scan.errors.provider.unreadable'),
      });
      if (!result.ok) {
        setPhase({
          kind: 'failed',
          message: result.error,
          canRetry: result.canRetry,
          isFeatureClosed: result.isFeatureClosed === true,
        });
        return;
      }
      // A RECIPE WHOSE SERVING WEIGHT IS NOT PLAUSIBLE IS NOT SHOWN. See
      // `#app/lib/recipe-serving`: the weight is the base every macro on the
      // card and every figure in the log entry is computed from, so a wrong
      // one is not a cosmetic problem. Nothing is clamped, so an answer that
      // loses every recipe is the same outcome as an answer that never
      // arrived, and it says so with the same alert.
      const servable = keepServableRecipes(result.proposals.recipes);
      if (servable.length === 0) {
        setPhase({ kind: 'failed', message: t('recipes.errors.failed'), canRetry: true, isFeatureClosed: false });
        return;
      }
      setPhase({ kind: 'ready', recipes: servable });
    })();
  }, [
    effective,
    pantryGate.isOpen,
    haveCapabilities,
    isRecipesSupported,
    hasNoManagedModel,
    slot,
    attempt,
    i18n.language,
    t,
  ]);

  const logRecipe = useCallback(
    async (recipe: RecipeProposal, servingsEaten: number): Promise<void> => {
      setIsLogging(true);
      setLogError(null);
      try {
        const { food, log } = buildRecipeLogEntry({
          recipe,
          servingsEaten,
          slot,
          dayKey: loaderData.dayKey,
          now: Date.now(),
          ids: { foodId: randomUuid(), logId: randomUuid(), logBatchId: randomUuid() },
        });
        // The SAME two store functions `/scan`'s confirm calls, in the same
        // order: the food exists before anything points at it.
        await putLocalFood(food);
        await putLocalFoodLog(log);
        trackFoodLogged('recipe');
        await noteActivity({ signal: 'log.food', now: Date.now() });
        void navigate('/diary');
      } catch {
        // THE CARDS STAY ON SCREEN. Nothing about the proposal changed, and it
        // cost an allowance unit to ask for, so the person keeps it and the
        // button; a screen that navigated to the diary anyway would claim a
        // meal that is not in it.
        setLogError(t('recipes.errors.logFailed'));
      } finally {
        setIsLogging(false);
      }
    },
    [loaderData.dayKey, navigate, slot, t],
  );

  if (effective === null) {
    if (isResuming) return <ScanLoading />;
    return <RecipesNeedAi door={door} />;
  }

  // NOT YET ANSWERED: the loading screen the route arrived on, so the page or
  // the card is drawn once and nothing moves when the answer lands.
  if (!haveCapabilities) return <ScanLoading />;
  // THE SERVER DOES NOT SUGGEST RECIPES, said in place of the page and not
  // after a failed call.
  if (!isRecipesSupported) {
    return (
      <PageColumn width="reading">
        <IntakeUnsupportedCard />
      </PageColumn>
    );
  }

  if (!pantryGate.isOpen) {
    return (
      <PageColumn width="reading">
        <ClosedFeatureNote feature="pantry" />
      </PageColumn>
    );
  }

  return (
    <PageColumn width="full" className="space-y-4 md:space-y-6">
      <div className="space-y-4 md:flex md:flex-wrap md:items-center md:justify-between md:gap-x-6 md:gap-y-4 md:space-y-0">
        <p className={PAGE_LEAD_CLASS}>{t('recipes.lead')}</p>
        <MealSelectField
          className="grid gap-2 md:flex md:items-center md:gap-3 md:[&>button]:w-44"
          id="recipes-meal"
          name="meal"
          label={t('recipes.slotLabel')}
          value={slot}
          onChange={(value) => {
            // "NO MEAL" IS NOT AN ANSWER HERE. The shared picker offers it
            // because a diary entry may have no slot, but a proposal is built
            // FOR a slot: the share of the day and the whole prompt depend on
            // one. Choosing it changes nothing, and the select falls back to the
            // slot it already showed, which is the honest refusal.
            const next = parseSlotParam(value);
            if (next === null) return;
            // REPLACE, not push: changing the slot is a correction to this
            // screen, not a step deeper, so Back still leaves for the pantry.
            setSearchParams({ meal: next }, { replace: true });
          }}
        />
      </div>

      {phase.kind === 'asking' && (
        <output
          className="block py-16 text-center text-sm text-muted-foreground md:border md:bg-card md:py-36"
          aria-live="polite"
        >
          {t('recipes.asking')}
        </output>
      )}

      {logError !== null && <IntakeFailureAlert title={t('recipes.errors.title')}>{logError}</IntakeFailureAlert>}

      {/* THE CORE'S REFUSAL OF A CLOSED FEATURE takes the error slot's place
          with the same note the gate draws (M2/05). */}
      {phase.kind === 'failed' &&
        (phase.isFeatureClosed ?
          <ClosedFeatureNote feature="pantry" hasPlansLink={plansAvailable} />
        : <IntakeFailureAlert
            title={t('recipes.errors.title')}
            onRetry={phase.canRetry ? () => setAttempt((current) => current + 1) : undefined}
          >
            {phase.message}
          </IntakeFailureAlert>)}

      {phase.kind === 'ready' &&
        phase.recipes.map((recipe) => (
          <RecipeCard
            key={recipe.title}
            recipe={recipe}
            day={day}
            isLogging={isLogging}
            onLog={(servingsEaten) => void logRecipe(recipe, servingsEaten)}
          />
        ))}
    </PageColumn>
  );
}
