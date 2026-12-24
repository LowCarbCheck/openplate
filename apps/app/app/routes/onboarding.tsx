import type { ReactNode } from 'react';
import { Suspense, lazy, useEffect, useState } from 'react';
import type { Route } from './+types/onboarding';
import type { MetaFunction } from 'react-router';
import { Form, redirect, useNavigation } from 'react-router';
import { Trans, useTranslation } from 'react-i18next';
import { z } from 'zod';
import {
  getLocalAllergens,
  getLocalBodyMetrics,
  getLocalProfileGoals,
  listLocalWeightEntries,
  patchLocalProfileGoals,
  putLocalAllergens,
  putLocalBodyMetrics,
  resolveLocalTimezone,
  upsertLocalWeightEntryForDay,
} from '#app/lib/local-store';
import {
  BIOLOGICAL_SEX_VALUES,
  MAX_WEEKS_UNTIL_DUE_DATE,
  computeReferenceProteinFloor,
  hasBodyMetricsErrors,
  selectLatestWeighInKg,
  validateBodyMetricsForm,
} from '#app/models/body-metrics';
import { resolveGestation, resolveLactationMonths } from '#app/lib/reproductive-stage';
import type { BodyMetrics, BodyMetricsSubmission } from '#app/models/body-metrics';
import type { ReproductiveStatus } from '#app/lib/local-store/schema';
import { ReproductiveStatusFields } from '#app/components/reproductive-status-fields';
import { Figures } from '#app/components/figures';
import type { ReproductiveStatusValue } from '#app/components/reproductive-status-fields';
import { AllergenFields } from '#app/components/allergen-fields';
import { ALLERGENS_FIELD, readAllergensField } from '#app/models/allergens';
import type { Allergen } from '#app/models/allergens';
import { todayInTimezone } from '#app/lib/user-days';
import { clearHomeHint, writeHomeHint } from '#app/lib/home-entry';
import { CONFIG } from '#app/config';
import { isAnonymousStartAllowed } from '#app/lib/onboarding-gate';
import { readInstancePolicy } from '#app/lib/read-instance-policy';
import {
  readNutrientReferenceBasis,
  readRememberedNutrientReferenceBasis,
} from '#app/lib/nutrient-reference-basis-client';
import { useInstancePolicy } from '#app/hooks/use-public-config';
import { useDiaryHasServerCopy } from '#app/hooks/use-diary-has-server-copy';
import { getSyncSessionSnapshot } from '#app/lib/sync/sync-session';
import { hasDeviceSyncSession } from '#app/lib/sync/session-cache';
import {
  ONBOARDING_STEPS,
  STYLE_CARB_PRESETS,
  hasWeightStepErrors,
  initialCarbPresetSelection,
  initialStyleSelection,
  nextOnboardingStep,
  onboardingStepNumber,
  parseOnboardingStep,
  resolveExitDestination,
  resolveOnboardingTimezone,
  trackingFocusForPatch,
  validateStyleStep,
  validateWeightStep,
} from '#app/lib/onboarding';
import type {
  CarbPreset,
  OnboardingStep,
  StyleStepField,
  StyleStepValues,
  Translate,
  WeightStepSubmission,
} from '#app/lib/onboarding';
import {
  EATING_STYLES,
  STYLE_CAUTION_SOURCE_URL,
  applyEatingStyle,
  eatingStyle,
  styleCaution,
} from '#app/lib/eating-style';
import type { EatingStyle, EatingStyleId } from '#app/lib/eating-style';
import { isMainGoalId, MAIN_GOAL_IDS, MAIN_GOAL_LABEL_KEY, mainGoalForLens, type MainGoalId } from '#app/lib/main-goal';
import {
  WEIGHT_UNITS,
  formatKgForDisplay,
  fromKg,
  parseDisplayWeightToKg,
  roundWeightForDisplay,
  toWeightSubmitValue,
} from '#app/lib/weight-units';
import type { WeightUnit } from '#app/lib/weight-units';
import { WAYS_TO_LOG, WAYS_TO_LOG_SPEECH_PRIVACY_KEY } from '#app/lib/ways-to-log';
import type { WayToLog } from '#app/lib/ways-to-log';
import { FieldError } from '#app/components/field-error';
import { CHOICE_IDLE_CLASS, CHOICE_PICKED_CLASS, SEGMENTED_CLASS, segmentClass } from '#app/lib/choice-class';
import { cn } from '#app/lib/utils';
import { SECTION_EYEBROW_CLASS } from '#app/components/typography';
import { StepRail } from '#app/components/onboarding/step-rail';
import { ProgressBar } from '#app/components/progress-bar';
import { SubmitButton } from '#app/components/submit-button';
import { Button } from '#app/components/ui/button';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { Badge } from '#app/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { InstallAffordanceAction } from '#app/components/install-card';
import { useInstallAffordance } from '#app/hooks/use-install-affordance';
import type { InstallAffordanceControls } from '#app/hooks/use-install-affordance';
import type { InstallAffordance } from '#app/lib/pwa-install';
import { APP_NAME } from '#app/lib/brand';
import { Wordmark } from '#app/components/wordmark';
import { BrandIcon } from '#app/components/brand-icons';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import {
  trackOnboardingCompleted,
  trackOnboardingStepCompleted,
  trackOnboardingStepSkipped,
} from '#app/lib/matomo-events';

/**
 * The three cards' drawings, kept OUT of the main bundle.
 *
 * A returning person never reaches this step, so an offline-first PWA has no
 * business shipping first-run decoration in the chunk that boots the diary.
 * `lazy` defers the `import()` until `FirstFoodStep` actually renders, which is
 * after the step check, so the module is not fetched on `?step=focus`.
 * `tests/unit/ways-to-log-bundle.test.ts` fails the push if this becomes a
 * static import again.
 */
const WayToLogAnimation = lazy(() => import('#app/components/onboarding/ways-to-log-animation'));

// Title via the pure `meta-title` seam, with the language read off the ROOT
// loader through `matches` — never the i18next singleton (see `meta-title.ts`
// for why that would leak one visitor's language into another's <title>).
export const meta: MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.onboarding') }];

/** Submit-button intents that drive the single onboarding action. */
const INTENT = {
  SAVE_STYLE: 'save-style',
  SAVE_WEIGHT: 'save-weight',
  SAVE_BODY: 'save-body',
  SKIP: 'skip',
  FINISH: 'finish',
} as const;

/**
 * Every step that can come back with per-field errors reports through ONE
 * shape, so `actionData?.errors` never becomes a union the component has to
 * narrow before it can read a field. Whichever step didn't run contributes
 * `{}`.
 */
interface OnboardingStepErrors {
  style: StyleStepErrors;
  weight: WeightStepErrors;
  body: BodyStepErrors;
}

/** No errors at all — the shape every non-erroring branch returns. */
const NO_STEP_ERRORS: OnboardingStepErrors = { style: {}, weight: {}, body: {} };

/** The form field the style list submits. Named once, so the action reads back what the list wrote. */
const STYLE_FIELD = 'eatingStyle';

/** The form field the carb sub step submits, unchanged from the old focus step. */
const CARB_PRESET_FIELD = 'carbPreset';

/** The form field the kcal step submits, unchanged from the old focus step. */
const KCAL_TARGET_FIELD = 'kcalTarget';

/** The form field the main goal list submits, the profile field's own name. */
const MAIN_GOAL_FIELD = 'mainGoal';

/**
 * The query flag that carries "your protein goal has no weight to scale from"
 * across the redirect into the weight step.
 *
 * It travels in the URL rather than in action data because the style step
 * REDIRECTS on success, and action data does not survive a redirect. A flag in
 * the URL also means a reload of the weight step still shows the note.
 */
const NEEDS_WEIGHT_PARAM = 'needsWeight';

////////////////////////////////////////////////////////////////////////////////
// Server loader — non-health context only (M117/03: onboarding is local-only)
////////////////////////////////////////////////////////////////////////////////

/**
 * ONE fact, and it is about the instance rather than the person: is this a
 * managed instance (M187 spec 03)?
 *
 * Onboarding completion is a LOCAL concept (a new account has no server
 * profile row at all), so the "already complete → redirect to /diary" gate and
 * every field this route reads/writes live in `clientLoader`/`clientAction`
 * below. `managed` cannot: it comes from this server's own environment, and
 * the client half of the decision — is there a profile, is a session open —
 * has to be joined to it on the device. Hence the `serverLoader()` call there.
 */
export async function loader() {
  return {
    managed: CONFIG.instance.managed,
    // The two facts the reference protein needs (M263/04): the core server to
    // ask for the instance's basis, and this server's own basis.
    syncServerUrl: CONFIG.sync.syncServerUrl,
    nutrientReferenceBasis: CONFIG.nutrients.referenceBasis,
  };
}

////////////////////////////////////////////////////////////////////////////////
// Client loader
////////////////////////////////////////////////////////////////////////////////

/**
 * Renders the onboarding flow for a user who hasn't finished it (locally). An
 * already-completed user is sent to the diary rather than being re-shown
 * onboarding.
 *
 * Reaching the flow for real also CLEARS the home hint: this is the one place
 * that proves the device is not in the app, so it is where a stale hint (kept
 * cookies, wiped IndexedDB) gets destroyed. Without it the `/` → `/dashboard` →
 * `/onboarding` bounce would repeat on every visit instead of once.
 *
 * @throws a redirect to `/diary` when onboarding is already complete.
 */
export async function clientLoader({ request, serverLoader }: Route.ClientLoaderArgs) {
  const profile = await getLocalProfileGoals();
  if (profile !== null && profile.onboardingCompletedAt !== null) {
    throw redirect('/diary');
  }
  // On a managed instance the anonymous path is CLOSED, not merely hidden:
  // hiding "Start" on `/welcome` while leaving this address open would let
  // somebody spend ten minutes answering questions into a diary they cannot
  // keep. A device with a profile row, or with a session open — which is what
  // the create-account flow arrives here with — is never turned away. The rule
  // itself is pure and lives with the gate it belongs to.
  // `requiresAccount` IS the question this gate asks, and it is asked of the
  // policy rather than of the mode name (M201 spec 07). The parameter is still
  // called `managed` in `onboarding-gate.ts`; the value handed to it is the
  // answer to "does a person need an account before they can use this
  // instance at all", which is exactly what the branch below means.
  // ONE server read for both questions below, so a client-side navigation
  // costs one `.data` fetch and not two.
  const serverData = serverLoader();
  const { requiresAccount } = await readInstancePolicy(() => serverData);
  const isAllowed = isAnonymousStartAllowed({
    managed: requiresAccount,
    hasProfile: profile !== null,
    hasSyncAccount: getSyncSessionSnapshot().account !== null,
  });
  if (!isAllowed) throw redirect('/welcome');
  clearHomeHint();
  // Settles the instance's reference basis for this tab. The style step saves
  // in the `clientAction`, which has no server loader to ask, so `saveStyle`
  // reads the answer this leaves behind.
  await readNutrientReferenceBasis(() => serverData);
  const url = new URL(request.url);
  const step = parseOnboardingStep(url.searchParams.get('step'));
  const entries = await listLocalWeightEntries();
  const latestWeight =
    entries.toSorted((a, b) =>
      a.dayKey < b.dayKey ? 1
      : a.dayKey > b.dayKey ? -1
      : 0,
    )[0] ?? null;
  return {
    step,
    // The style step's own state: the stored pick (absent before schema v20)
    // plus the three numbers a pre-v20 pick is derived from. All four ride the
    // loader because `initialStyleSelection` decides from the set of them, and
    // a screen that read only one would tick a style nobody chose.
    eatingStyle: profile?.eatingStyle ?? null,
    // The stored main goal, so a person who steps back finds their own pick
    // rather than the one their style implies.
    mainGoal: profile?.mainGoal ?? null,
    goalProteinFloorG: profile?.goalProteinFloorG ?? null,
    // Set by the style step's redirect when `high-protein` was picked with no
    // weigh-in on file, so the weight step can say why it matters now.
    needsWeight: url.searchParams.get(NEEDS_WEIGHT_PARAM) === '1',
    goalNetCarbsCeilingG: profile?.goalNetCarbsCeilingG ?? null,
    goalKcalTarget: profile?.goalKcalTarget ?? null,
    targetWeightKg: profile?.targetWeightKg ?? null,
    currentWeightKg: latestWeight?.weightKg ?? null,
    // Prefilled so re-entering the flow (or stepping back) shows what the
    // person already told us rather than an empty form that looks like it lost
    // their answers. Every field may be null, that is the normal case.
    bodyMetrics: await getLocalBodyMetrics(),
    // The allergen chips on the same step (M219/02 D4c), prefilled for the
    // same reason. Empty is the normal case, and Skip leaves it that way.
    allergens: await getLocalAllergens(),
    // The body step turns a due date into a trimester line, and it does that
    // against the person's own calendar day rather than the browser's.
    today: todayInTimezone(resolveLocalTimezone(profile)),
    // WHETHER THIS DEVICE IS SIGNED IN, open or cached, for the sentences that
    // say where the answers are kept (`useDiaryHasServerCopy`). Read here, not
    // off the live snapshot: this route sits under `_public`, where no resume
    // ever runs, so a hard load would see nobody signed in.
    hasDeviceSession: await hasDeviceSyncSession(),
  };
}
clientLoader.hydrate = true as const;

/**
 * Shown while the client loader reads onboarding state from the on-device
 * primary store (M117/03) — this route is now clientLoader-only.
 */
export function HydrateFallback() {
  const { t } = useTranslation();
  return (
    <output className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground" aria-live="polite">
      {t('onboarding.loading')}
    </output>
  );
}

type OnboardingLoaderData = Route.ComponentProps['loaderData'];

////////////////////////////////////////////////////////////////////////////////
// Client action (local-store writes — no server round-trip)
////////////////////////////////////////////////////////////////////////////////

/**
 * Single action behind every step. `save-*` intents persist that step and
 * advance to the next one; `skip` also just advances to the next step,
 * without saving that step's (optional) data — it does NOT exit the flow.
 * `finish` is the only real exit path, reached from the last step, and stamps
 * completion (locally) before redirecting so a user who's done is never
 * re-trapped in onboarding.
 *
 * Usability-overhaul fix: `skip` used to jump straight to `/diary` regardless
 * of which step it was pressed on — so skipping the (optional) weight step
 * also skipped "Log your first food", the step that actually teaches the
 * app's core action, giving Skip and Continue two different endings to the
 * same short wizard. Now every path through `focus`/`weight` — saved or
 * skipped — converges on the same next step, and only the last step's
 * actions (`FirstFoodStep`) leave the flow.
 *
 * @throws a 400 Response for an unrecognized intent.
 */
export async function clientAction({ request }: Route.ClientActionArgs) {
  const formData = await request.formData();
  const intent = formData.get('_intent');
  const step = parseOnboardingStep(new URL(request.url).searchParams.get('step'));
  // Silently capture the browser's time zone on every step (see `applyBrowserTimezone`).
  await applyBrowserTimezone(formData);

  if (intent === INTENT.SAVE_STYLE) {
    const result = validateStyleStep({
      style: readField(formData, STYLE_FIELD),
      carbPresetId: readField(formData, CARB_PRESET_FIELD),
      kcalTarget: readField(formData, KCAL_TARGET_FIELD),
      mainGoal: readField(formData, MAIN_GOAL_FIELD),
    });
    // Same rule as the weight and body steps: an incomplete answer stays on
    // the step. Advancing would store a style whose own number is missing, and
    // the day would then be graded by a lens with nothing behind it.
    if (!result.ok) return { errors: { ...NO_STEP_ERRORS, style: result.errors } };
    const needsWeight = await saveStyle(result.values);
    // The funnel step name is unchanged (`'focus'`): this is the same first
    // step of the same wizard, and `OnboardingStepName` in `matomo-events.ts`
    // is another module's contract. What the person answered never rides the
    // event, so nothing about the pick is reported either way.
    trackOnboardingStepCompleted('focus');
    return redirect(nextStepUrl(step, { needsWeight }));
  }
  if (intent === INTENT.SAVE_WEIGHT) {
    const submission = validateWeightStep({
      currentWeightKg: readField(formData, 'currentWeightKg'),
      targetWeightKg: readField(formData, 'targetWeightKg'),
    });
    // Stay on the step rather than advancing: a filled-in field we can't read
    // is the user's to fix, and silently skipping it is the bug this guards.
    if (hasWeightStepErrors(submission)) return { errors: { ...NO_STEP_ERRORS, weight: submission.errors } };
    await saveWeight(submission.values);
    trackOnboardingStepCompleted('weight');
    return redirect(nextStepUrl(step));
  }
  if (intent === INTENT.SAVE_BODY) {
    const submission = validateBodyMetricsForm(
      {
        heightCm: readField(formData, 'heightCm'),
        birthYear: readField(formData, 'birthYear'),
        biologicalSex: readField(formData, 'biologicalSex'),
        reproductiveStatus: readField(formData, 'reproductiveStatus'),
        // Both dates are read here as well, so a person who answers the
        // pregnancy question during onboarding keeps the date they typed. They
        // stay optional, exactly like every other field on this step.
        pregnancyDueDate: readField(formData, 'pregnancyDueDate'),
        lactationStartDate: readField(formData, 'lactationStartDate'),
      },
      { currentYear: new Date().getFullYear(), today: new Date() },
    );
    // Same rule as the weight step: stay put when a field was filled in but
    // can't be read, rather than advancing having quietly dropped it.
    if (hasBodyMetricsErrors(submission)) return { errors: { ...NO_STEP_ERRORS, body: submission.errors } };
    await putLocalBodyMetrics(submission.values);
    // The allergen chips travel the same form and the same save (D4c). Read
    // beside the metrics rather than through their validator, because there
    // is nothing to reject: an unknown value is dropped, and no chip is an
    // empty list. Skip never reaches this branch, so it writes nothing.
    await putLocalAllergens(readAllergensField(formData));
    trackOnboardingStepCompleted('body');
    return redirect(nextStepUrl(step));
  }
  if (intent === INTENT.SKIP) {
    trackOnboardingStepSkipped();
    return redirect(nextStepUrl(step));
  }
  if (intent === INTENT.FINISH) {
    await patchLocalProfileGoals({ onboardingCompletedAt: Date.now() });
    // `finish` is the only real exit from the flow (see this action's header),
    // so it is the only honest place to call onboarding complete. Fired after
    // the stamp so a failed write is never counted as a completion.
    trackOnboardingCompleted();
    // The exit destination is unchanged (`/diary`): a just-onboarded device has
    // nothing to show on Overview, and the diary's first-ever empty state is a
    // far better first screen. The hint written here is what sends the NEXT app
    // open to Overview instead.
    writeHomeHint();
    return redirect(resolveExitDestination(readField(formData, 'destination')));
  }
  throw new Response('Invalid onboarding intent', { status: 400 });
}

/** Reads a form field as a string, or `null` when it's absent or a File. */
function readField(formData: FormData, name: string): string | null {
  return z.string().safeParse(formData.get(name)).data ?? null;
}

/**
 * The URL of the step after `current`; falls back to the diary past the last
 * step. `needsWeight` rides along as a query flag, see `NEEDS_WEIGHT_PARAM`.
 */
function nextStepUrl(current: OnboardingStep, options: { needsWeight?: boolean } = {}): string {
  const next = nextOnboardingStep(current);
  if (next === null) return '/diary';
  const suffix = options.needsWeight === true ? `&${NEEDS_WEIGHT_PARAM}=1` : '';
  return `/onboarding?step=${next}${suffix}`;
}

/**
 * Persists the browser's IANA time zone when supplied, silently resolving an
 * invalid or missing value to UTC — the user never sees a time-zone error.
 */
async function applyBrowserTimezone(formData: FormData): Promise<void> {
  const raw = readField(formData, 'timezone');
  if (raw === null || raw.trim() === '') return;
  await patchLocalProfileGoals({ timezone: resolveOnboardingTimezone(raw) });
}

/**
 * Persists the style step: the four fields the style owns, plus the stored
 * `trackingFocus` reduced from the two numbers it just wrote.
 *
 * Everything the style decides is decided by `applyEatingStyle`, including
 * NULLING the fields the style does not own, so a person who switches away
 * from a carb style does not leave a live ceiling behind. This function only
 * gathers what that pure function needs.
 *
 * The reference protein floor is passed as `null` when the device holds no
 * body data at all. `computeReferenceProteinFloor` always answers, and its
 * last fallback is the flat labelling figure, so handing it in unconditionally
 * would write a protein goal onto every first-run profile, from nothing the
 * person ever told us. That is the "never invent a target" rule this whole
 * milestone is about.
 *
 * @param values - the validated answers from the style step.
 * @returns whether the person now needs to log a weight for their protein goal.
 */
async function saveStyle(values: StyleStepValues): Promise<boolean> {
  const profile = await getLocalProfileGoals();
  const latestWeightKg = selectLatestWeighInKg(await listLocalWeightEntries());
  const bodyMetrics = await getLocalBodyMetrics();
  const today = todayInTimezone(resolveLocalTimezone(profile));
  const stage = {
    reproductiveStatus: bodyMetrics.reproductiveStatus,
    trimester: resolveGestation({ dueDate: bodyMetrics.pregnancyDueDate, today })?.trimester ?? null,
    lactationMonths: resolveLactationMonths({ startDate: bodyMetrics.lactationStartDate, today }),
  };
  const hasBodyBasis = latestWeightKg !== null || bodyMetrics.heightCm !== null;
  const referenceProteinFloorG =
    hasBodyBasis ?
      computeReferenceProteinFloor({
        ...stage,
        latestWeighInKg: latestWeightKg,
        heightCm: bodyMetrics.heightCm,
        biologicalSex: bodyMetrics.biologicalSex,
        birthYear: bodyMetrics.birthYear,
        currentYear: Number(today.slice(0, 4)),
        // The basis this route's `clientLoader` settled for the tab.
        nutrientReferenceBasis: readRememberedNutrientReferenceBasis(),
      }).grams
    : null;
  const { patch, needsWeight } = applyEatingStyle({
    style: values.style,
    currentGoals: {
      goalNetCarbsCeilingG: profile?.goalNetCarbsCeilingG ?? null,
      goalKcalTarget: profile?.goalKcalTarget ?? null,
      goalProteinFloorG: profile?.goalProteinFloorG ?? null,
      eatingStyle: profile?.eatingStyle ?? null,
    },
    carbPresetCeiling: values.carbPresetCeiling,
    kcalTarget: values.kcalTarget,
    latestWeightKg,
    referenceProteinFloorG,
  });
  // The main goal rides the same write: it is an answer on this step, and a
  // separate write would stamp a second `updatedAt` for one Continue.
  await patchLocalProfileGoals({ ...patch, trackingFocus: trackingFocusForPatch(patch), mainGoal: values.mainGoal });
  return needsWeight;
}

/**
 * Records today's weigh-in (if entered) and the target weight (blank clears
 * it). Takes already-validated values — see `validateWeightStep`, which is
 * where a filled-but-unreadable field is caught instead of reaching here as an
 * indistinguishable `null`.
 */
async function saveWeight(values: WeightStepSubmission['values']): Promise<void> {
  if (values.currentWeightKg !== null) {
    const profile = await getLocalProfileGoals();
    await upsertLocalWeightEntryForDay({
      dayKey: todayInTimezone(resolveLocalTimezone(profile)),
      weightKg: values.currentWeightKg,
    });
  }
  await patchLocalProfileGoals({ targetWeightKg: values.targetWeightKg });
}

////////////////////////////////////////////////////////////////////////////////
// Component
////////////////////////////////////////////////////////////////////////////////

/** Per-field i18n error keys the weight step renders after a rejected submit. */
type WeightStepErrors = WeightStepSubmission['errors'];

/** Per-field i18n error keys the style step renders after a rejected submit. */
type StyleStepErrors = Partial<Record<StyleStepField, string>>;

/**
 * The loader fields the style step reads, declared as its own shape rather
 * than taken whole from `OnboardingLoaderData`. The step needs five of them,
 * and naming those five is what lets its unit test hand in a fixture instead
 * of a cast of a route's generated loader type.
 */
export interface StyleStepData {
  eatingStyle: EatingStyleId | null;
  /** The stored main goal, or `null` (or a value this build does not know) when none was picked. */
  mainGoal: string | null;
  goalNetCarbsCeilingG: number | null;
  goalKcalTarget: number | null;
  goalProteinFloorG: number | null;
  bodyMetrics: { reproductiveStatus: ReproductiveStatus | null };
}

/** Per-field i18n error keys the body-metrics step renders after a rejected submit. */
type BodyStepErrors = BodyMetricsSubmission['errors'];

export default function Onboarding({ loaderData, actionData }: Route.ComponentProps) {
  const { step } = loaderData;
  // The only thing the action ever returns instead of a redirect (see
  // `clientAction`): the per-field errors of whichever step rejected.
  const errors: OnboardingStepErrors = actionData?.errors ?? NO_STEP_ERRORS;
  // ONE ANSWER FOR THE WHOLE FLOW: three steps say where the answers are kept,
  // and each must say the same thing the others do.
  const diaryHasServerCopy = useDiaryHasServerCopy({ hasDeviceSession: loaderData.hasDeviceSession });
  return (
    <div className="min-h-screen bg-background">
      <ProgressBar />
      {/* TWO PANES FROM `lg`. The left one is the ground and the width of the app's own menu, and the right one has
          the app's page frame, so every step, and the app after the last one, starts at the same left edge. The brand and the trust note are the same elements a phone draws above
          the card: here they lie on that pane, at its top and at its foot. */}
      <div className="mx-auto flex min-h-screen w-full max-w-lg flex-col px-4 py-8 sm:py-12 lg:grid lg:max-w-none lg:grid-cols-[16rem_minmax(0,1fr)] lg:p-0">
        <div
          aria-hidden="true"
          className="hidden border-r border-sidebar-border bg-sidebar lg:col-start-1 lg:row-start-1 lg:block"
        />
        <OnboardingHeader step={step} />
        {step === 'focus' && <LocalFirstExplainer diaryHasServerCopy={diaryHasServerCopy} />}
        <main className="mt-8 flex-1 lg:col-start-2 lg:row-start-1 lg:mt-0">
          {/* The first step keeps the id `focus` (see `ONBOARDING_STEPS`): the
              question it asks changed, the URL and the funnel step name did
              not, so a bookmarked `?step=focus` still lands on the first
              screen. */}
          {step === 'focus' && <StyleStep loaderData={loaderData} errors={errors.style} />}
          {step === 'weight' && <WeightStep loaderData={loaderData} errors={errors.weight} />}
          {step === 'body' && (
            <BodyStep loaderData={loaderData} errors={errors.body} diaryHasServerCopy={diaryHasServerCopy} />
          )}
          {step === 'first-food' && <FirstFoodStep diaryHasServerCopy={diaryHasServerCopy} />}
        </main>
      </div>
    </div>
  );
}

function OnboardingHeader({ step }: { step: OnboardingStep }) {
  const { t } = useTranslation();
  const current = onboardingStepNumber(step);
  return (
    <header className="flex flex-col items-center gap-6 lg:sticky lg:top-0 lg:col-start-1 lg:row-start-1 lg:items-stretch lg:gap-0 lg:self-start lg:text-sidebar-foreground">
      {/* The real brand mark, same asset and same treatment the sidebar and
          the public header already use — this was still the generic Layers
          icon in a teal square, i.e. the scaffold placeholder, on the very
          first screen a new user ever sees. */}
      <span className="flex items-center gap-2.5 lg:h-16 lg:gap-2 lg:border-b lg:border-primary/20 lg:px-4">
        <img src="/icons/icon-192.png?v=2" alt="" className="h-8 w-8 lg:size-7" />
        <Wordmark besideMark className="text-xl lg:text-lg" />
      </span>
      <p className={cn(SECTION_EYEBROW_CLASS, 'surface-menu max-lg:sr-only lg:px-5 lg:pt-6 lg:pb-3')}>
        <Figures text={t('onboarding.stepOf', { current, total: ONBOARDING_STEPS.length })} />
      </p>
      <StepRail step={step} className="surface-menu hidden lg:mx-3 lg:block" />
      <div className="flex items-center gap-2 lg:hidden">
        {ONBOARDING_STEPS.map((stepId, index) => (
          <span key={stepId} aria-hidden="true" className={cn('h-2 transition-all', dotClass(index + 1, current))} />
        ))}
      </div>
    </header>
  );
}

/**
 * First-run trust explainer (M117/08, spec 08 item 1) — shown only on the
 * flow's first step, once, before the visitor has been asked anything.
 * Usability-overhaul fix: this used to ALSO mention connecting "an AI key"
 * for photo scanning here — jargon a first-time visitor has no reason to
 * know yet, on the very first screen they see, about a feature nobody has
 * offered them. That promise now lives where photo scanning is actually
 * offered (`FirstFoodKeyNote`, the last step) and is spelled out in plain
 * terms there. This card sticks to the one fact that matters immediately:
 * the diary itself never leaves the device.
 */
function LocalFirstExplainer({ diaryHasServerCopy }: { diaryHasServerCopy: boolean }) {
  // MANAGED CHANGES THE FACT, not the tone (M196). "We never see it" is true
  // where there is no server holding anything; on an instance an organization
  // runs, the diary is on the server as ciphertext and the plate photo passes
  // through that same server on its way to the AI. Saying so on the first
  // screen is the point of this card.
  const { serverHoldsTheDiary } = useInstancePolicy();
  return (
    <div className="mt-6 space-y-2 border bg-muted/30 p-4 text-sm lg:sticky lg:bottom-0 lg:col-start-1 lg:row-start-1 lg:mx-5 lg:self-end lg:border-x-0 lg:border-b-0 lg:bg-transparent lg:px-0 lg:py-5 lg:text-xs lg:leading-relaxed lg:text-sidebar-foreground/80">
      <p className="flex items-start gap-2">
        <BrandIcon name="shield-check" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <span>
          {/* <Trans> rather than a plain t(): the emphasis sits mid-sentence, and
              splitting the sentence into three keys around it would force every
              translation into English word order. */}
          <Trans
            i18nKey={localFirstKey({ serverHoldsTheDiary, diaryHasServerCopy })}
            components={{ strong: <strong /> }}
          />
        </span>
      </p>
    </div>
  );
}

/**
 * The first screen's trust note, one of three.
 *
 * THREE, because two questions decide it. A managed instance keeps a copy and
 * runs the AI, and its note says both. An open instance whose person signed in
 * to its core server keeps a copy too, but the AI there is still their own, so
 * the managed note would be wrong about the photo: the synced note names the
 * copy and the operator's backup key and nothing else. With no account the
 * diary really does stay here, and the first note says so.
 *
 * Exported so `tests/unit/managed-instance-copy.test.ts` can ask it all three
 * questions instead of grepping this file for a ternary.
 *
 * @param input.serverHoldsTheDiary - `InstancePolicy.serverHoldsTheDiary`.
 * @param input.diaryHasServerCopy - `useDiaryHasServerCopy()`, true whenever the first is.
 * @returns the catalog key for the note this person may be told.
 */
export function localFirstKey({
  serverHoldsTheDiary,
  diaryHasServerCopy,
}: {
  serverHoldsTheDiary: boolean;
  diaryHasServerCopy: boolean;
}): string {
  if (serverHoldsTheDiary) return 'onboarding.localFirstManaged';
  if (diaryHasServerCopy) return 'onboarding.localFirstSynced';
  return 'onboarding.localFirst';
}

/** Progress-dot width/fill by position relative to the current step. */
function dotClass(position: number, current: number): string {
  if (position === current) return 'w-6 bg-primary';
  if (position < current) return 'w-2 bg-primary/60';
  return 'w-2 bg-muted';
}

/** The app's page frame (`PAGE_FRAME_CLASS`) for a box that is a phone's card below `lg` and must keep its own padding there. */
const PANE_FRAME_CLASS = 'lg:mx-auto lg:w-full lg:max-w-[76rem] lg:px-8';

/** The one card a step draws in the pane, around its fields. On a phone the step's own card is around them already. */
const PANE_CARD_CLASS = 'lg:border lg:bg-card lg:p-(--card-pad)';

/**
 * The bar the step's buttons stand in from `lg`: the foot of the window, across the pane.
 *
 * FIXED, so Continue is at one point of the screen on every step and at every scroll position. It used to be the
 * last row of a card whose height each step decided, so it moved a hand's width from step to step. The pane keeps
 * `lg:pb-24` free for it, and `FOCUS_CLEAR_CLASS` keeps a focused field out from under it.
 */
const PANE_BAR_CLASS = 'lg:fixed lg:right-0 lg:bottom-0 lg:left-64 lg:z-10 lg:border-t lg:bg-background';
const FOCUS_CLEAR_CLASS = 'lg:[&_:is(input,button,a,label)]:scroll-mb-28';

/** The wizard's chip: a label around a hidden radio or checkbox. 44 px on a phone, 32 px from `md`, like every chip. */
function wizardChipClass(isSelected: boolean): string {
  return cn(
    chipClass(isSelected),
    'flex min-h-11 cursor-pointer items-center border px-4 py-2 text-sm transition-colors md:min-h-8 md:px-3 md:py-1',
    'has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-ring',
  );
}

/**
 * Shared step card: title, calm one-line description, and body. Every step's
 * copy reassures that choices are changeable later (DESIGN.md tone).
 */
function StepShell({
  title,
  description,
  contentClassName,
  children,
}: {
  title: string;
  description: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    // ONE CARD ON A PHONE, NO CARD IN THE PANE. From `lg` the pane is the page: the title and the sentence stand on
    // its ground, and each step draws one card around what it asks. A card around those would be a card in a card.
    <Card className="lg:border-0 lg:bg-transparent">
      <CardHeader className={cn(PANE_FRAME_CLASS, 'lg:pt-14 lg:pb-8')}>
        <CardTitle data-slot="onboarding-step-title" className="text-2xl tracking-tight text-balance">
          {title}
        </CardTitle>
        <CardDescription className="text-base lg:max-w-[68ch]">{description}</CardDescription>
      </CardHeader>
      <CardContent className={cn('space-y-6', PANE_FRAME_CLASS, 'lg:pb-24', contentClassName)}>{children}</CardContent>
    </Card>
  );
}

/**
 * Hidden field carrying the browser's IANA time zone. Read on the client only
 * (after mount) so SSR and hydration agree on an empty value first, then the
 * real zone is filled in before the user can submit.
 */
function TimezoneField() {
  const [timezone, setTimezone] = useState('');
  useEffect(() => {
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
  }, []);
  return <input type="hidden" name="timezone" value={timezone} readOnly />;
}

/**
 * Primary "Continue" submit, plus a quiet "Skip for now" on the steps that have
 * one.
 *
 * `canSkip` exists for the style step, and only for it. Skipping a step means
 * "do not answer this", and on every other step that is a real, distinct
 * outcome: no weight logged, no body metrics given, no first food. The style
 * step already SPELLS that outcome as an answer, `just-track`, which is the
 * whole point of listing it. Offering Skip beside it would put the same
 * decision on the screen twice, once as a considered pick that writes a style
 * and once as a link that writes nothing, and the two would grade a day
 * differently for no reason a reader could see.
 */
function StepActions({
  primaryIntent,
  primaryPendingLabel,
  canSkip = true,
}: {
  primaryIntent: string;
  primaryPendingLabel: string;
  canSkip?: boolean;
}) {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const isBusy = navigation.state !== 'idle';
  const submittedIntent = navigation.formData?.get('_intent');
  const skipLabel =
    isBusy && submittedIntent === INTENT.SKIP ? t('onboarding.actions.skipping') : t('onboarding.actions.skip');
  return (
    <div className={PANE_BAR_CLASS}>
      <div
        className={cn(
          'flex flex-col items-center gap-1 pt-2 md:flex-row-reverse md:gap-2',
          PANE_FRAME_CLASS,
          'lg:py-4',
        )}
      >
        <SubmitButton
          name="_intent"
          value={primaryIntent}
          pending={isBusy && submittedIntent === primaryIntent}
          pendingLabel={primaryPendingLabel}
          disabled={isBusy}
          size="lg"
          className="max-md:h-11 max-md:w-full md:min-w-36"
        >
          {t('onboarding.actions.continue')}
        </SubmitButton>
        {canSkip && (
          <Button
            type="submit"
            name="_intent"
            value={INTENT.SKIP}
            variant="link"
            disabled={isBusy}
            className="h-11 text-muted-foreground md:h-10"
          >
            {skipLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Step 1, the eating style (M210)
////////////////////////////////////////////////////////////////////////////////

/**
 * The first question the app asks, and the only one that decides how a day is
 * graded.
 *
 * It replaced a pair of independent switches (net carbs, calories) plus a
 * carb preset. Two switches could express "carbs and calories" but never
 * "protein", and nothing they wrote said whether a person with no numbers at
 * all had chosen that or simply skipped. The five styles say it in one pick,
 * and `applyEatingStyle` turns the pick into the numbers.
 *
 * NOTHING IS PRESELECTED on a first run. `initialStyleSelection` returns
 * `null` for a profile with nothing stored, and this component starts on that
 * answer, so a person who taps Continue without choosing is asked again rather
 * than given a style they never picked. A returning person still finds their
 * own style ticked.
 *
 * Exported for `tests/unit/onboarding-style-step.test.ts`, which renders it and
 * counts what is checked. There is no DOM in this repo's test tier, so a
 * static render of the real component is the only way to prove the control.
 */
export function StyleStep({ loaderData, errors }: { loaderData: StyleStepData; errors: StyleStepErrors }) {
  const { t } = useTranslation();
  const [style, setStyle] = useState<EatingStyleId | null>(() => initialStyleSelection(loaderData));
  const [carbPreset, setCarbPreset] = useState<string | null>(() =>
    initialCarbPresetSelection(loaderData.goalNetCarbsCeilingG),
  );
  // The main goal the person PICKED on this screen, or the one stored before.
  // `null` means "follow the style": the list then shows the lens's own
  // answer, and it moves with the style until the person picks one.
  // The calorie target as TYPED, held here rather than in the field, so a
  // number typed under "low-carb and calories" is still there after a switch
  // to "calories", whatever the field's slot did in between.
  const [kcalTarget, setKcalTarget] = useState(() =>
    loaderData.goalKcalTarget === null ? '' : String(loaderData.goalKcalTarget),
  );
  const [pickedMainGoal, setPickedMainGoal] = useState<MainGoalId | null>(() =>
    isMainGoalId(loaderData.mainGoal) ? loaderData.mainGoal : null,
  );
  // The picked style's lens, which the main goal follows until the person
  // picks one. The follow-up questions are read off the same TABLE, in
  // `styleFollowUp`, never off a second list of style ids here.
  const definition = style === null ? null : eatingStyle(style);
  return (
    <StepShell title={t('onboarding.style.title')} description={t('onboarding.step.style.description')}>
      {/* THE LIST BESIDE WHAT IT ASKS, from `lg`: the five ways of eating are one card with hairline rows, and the
          number that matters most, the carb limit and the calories stand in a column at its right, in the slots
          `StyleFollowUpCell` holds for them. Under the list, as on a phone, they were a hole in the middle of a
          card until a style was picked. */}
      <Form
        method="post"
        className={cn(
          'space-y-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] lg:gap-x-8 lg:gap-y-8 lg:space-y-0',
          FOCUS_CLEAR_CLASS,
        )}
      >
        <TimezoneField />
        <div className="space-y-6 lg:row-span-2 lg:space-y-3">
          <div className="space-y-3 lg:space-y-0 lg:border lg:bg-card">
            {EATING_STYLES.map((candidate) => (
              <StyleOptionCard
                key={candidate.id}
                style={candidate}
                isSelected={style === candidate.id}
                onSelect={() => setStyle(candidate.id)}
              />
            ))}
          </div>
          <FieldError id="eatingStyle-error" errors={errors.style === undefined ? undefined : [t(errors.style)]} />
        </div>
        {/* NOTHING BELOW MOVES ON A PICK (owner report, 2026-10-01). The main
            goal is on screen from the first paint, with nothing ticked until a
            style or a tap decides, and every follow-up a style can ask sits in
            ONE reserved cell under it: see `StyleFollowUpCell`. */}
        <MainGoalPicker
          selected={pickedMainGoal ?? (definition === null ? null : mainGoalForLens(definition.lens))}
          onSelect={setPickedMainGoal}
        />
        <StyleFollowUpCell
          style={style}
          reproductiveStatus={loaderData.bodyMetrics.reproductiveStatus}
          carbPreset={carbPreset}
          onCarbPresetSelect={setCarbPreset}
          kcalTarget={kcalTarget}
          onKcalTargetChange={setKcalTarget}
          errors={errors}
        />
        {/* No Skip here: `just-track` in the list above IS the "no goal"
            answer, so a second way to decline would only be a way to decline
            differently. */}
        <StepActions
          primaryIntent={INTENT.SAVE_STYLE}
          primaryPendingLabel={t('onboarding.actions.saving')}
          canSkip={false}
        />
      </Form>
    </StepShell>
  );
}

/**
 * One style in the list. A real radio carries the state, so the browser
 * submits it, assistive tech announces "selected, 1 of 5", and the five are
 * mutually exclusive without any JavaScript deciding that.
 *
 * The `onboarding.style.hint` line sits under `low-carb` only, and it is a
 * hint rather than a default: it says where most people start without ticking
 * anything on their behalf.
 */
function StyleOptionCard({
  style,
  isSelected,
  onSelect,
}: {
  style: EatingStyle;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  return (
    <label
      // The radio's own name: the detail line and the hint stay on screen but
      // would otherwise be read out as part of every option.
      aria-label={t(style.labelKey)}
      className={cn(
        'flex min-h-11 cursor-pointer items-start gap-3 border p-4 transition-colors',
        'has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-ring',
        // A row of the list, not a box: only the hairline above it stays. Not `divide-y`, a row that takes its own
        // border away would take that hairline with it.
        'lg:border-x-0 lg:border-t-0 lg:border-border lg:px-(--card-pad) lg:last:border-b-0',
        styleCardClass(isSelected),
      )}
    >
      <input
        type="radio"
        name={STYLE_FIELD}
        value={style.id}
        checked={isSelected}
        onChange={onSelect}
        className="mt-1 checked:border-foreground checked:bg-transparent checked:text-foreground"
      />
      {/* `min-w-0` and a hint that WRAPS (M243 spec 06). This is what made the
          whole document 409 px wide on a 360 px Italian phone, and 374 px in
          Spanish and French: `Badge` is `whitespace-nowrap`, the Italian hint
          is a 60 character sentence, and a nowrap child sets its flex parent's
          minimum width. Nothing was visibly cut, so the page simply scrolled
          sideways, which is why it read as following the page height. The
          badge keeps its shape and takes a second line. */}
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block font-medium">{t(style.labelKey)}</span>
        <span className="block text-sm text-muted-foreground">
          <Figures text={t(style.detailKey)} />
        </span>
        {style.id === 'low-carb' && (
          <span className="block pt-1">
            <Badge variant="secondary" className="whitespace-normal text-left">
              {t('onboarding.style.hint')}
            </Badge>
          </span>
        )}
      </span>
    </label>
  );
}

/**
 * Border/fill for a style card by selection state. Picked is INK, the edge and the radio's dot, like every other
 * choice in the app: teal is the button under the list.
 *
 * The hover edge is the brand TOKEN, not a raw palette green (M243 spec 06,
 * DESIGN.md section 11): `teal-300` is a colour `openplate-brand` does not own
 * and the app therefore may not type.
 */
function styleCardClass(isSelected: boolean): string {
  if (isSelected) return 'border-foreground bg-accent/40 lg:bg-muted/60';
  return 'border-border hover:border-primary/40 lg:hover:bg-muted/60';
}

/**
 * The sourced caution note (M206/05), under the style list.
 *
 * `styleCaution` decides, and it returns a KEY or nothing: no block, no
 * adjusted number, no colour beyond muted text. The app has no business
 * overriding a clinician, and the hidden reference that used to move with a
 * person's bodily state is exactly what this milestone deleted.
 *
 * A FIRST RUN NEVER SEES THIS. The body step, where a pregnancy or lactation
 * status is recorded, comes AFTER this one (`ONBOARDING_STEPS`), so on a first
 * pass the status is always null and this renders nothing. It fires for a
 * person who re-enters the wizard with a status already on file; the surface
 * that carries the note for everyone else is the settings style card
 * (M210 spec 04).
 *
 * Exported for its unit test, which is the only way to prove the note appears
 * for exactly the three restricting styles.
 */
export function StyleCautionNote({
  style,
  reproductiveStatus,
}: {
  style: EatingStyleId | null;
  reproductiveStatus: ReproductiveStatus | null;
}) {
  if (style === null) return null;
  if (styleCaution(style, reproductiveStatus) === null) return null;
  return <StyleCautionText />;
}

/** The caution sentence itself, with its source link. `StyleCautionNote` decides when it applies. */
function StyleCautionText() {
  const { t } = useTranslation();
  return (
    <p className="text-sm text-muted-foreground">
      {/* <Trans> rather than a plain t(): the source link sits mid-sentence,
          and splitting the sentence around it would force every translation
          into English word order. */}
      <Trans
        i18nKey="onboarding.style.caution"
        components={{
          sourceLink: (
            <a
              href={STYLE_CAUTION_SOURCE_URL}
              target="_blank"
              rel="noreferrer"
              aria-label={t('onboarding.style.sourceLabel')}
              className="underline underline-offset-2"
            />
          ),
        }}
      />
    </p>
  );
}

/** What one style asks after it is picked, and whether the caution note applies to it. */
export interface StyleFollowUp {
  asksCarbLimit: boolean;
  asksCalories: boolean;
  hasCaution: boolean;
}

/**
 * What `style` asks after it is picked, read off the style TABLE and
 * `styleCaution`, never off a second list of style ids here.
 */
export function styleFollowUp(style: EatingStyleId, reproductiveStatus: ReproductiveStatus | null): StyleFollowUp {
  const definition = eatingStyle(style);
  return {
    asksCarbLimit: definition.carbSubPreset,
    asksCalories: definition.kcalMode === 'asked',
    hasCaution: styleCaution(style, reproductiveStatus) !== null,
  };
}

/**
 * Whether ANY style could show the caution note for this person. The status
 * is loader data and never changes on this screen, so a person with no
 * pregnancy or lactation on file gets no caution slot at all: the note cannot
 * appear for them, and its height is not reserved for nothing.
 */
export function canShowStyleCaution(reproductiveStatus: ReproductiveStatus | null): boolean {
  return EATING_STYLES.some((candidate) => styleFollowUp(candidate.id, reproductiveStatus).hasCaution);
}

/** The attributes of one follow-up slot: shown, or holding its place hidden, inert and silent. */
interface FollowUpSlotAttributes {
  className: string;
  inert: boolean;
  'aria-hidden': true | undefined;
}

/** A slot's wrapper attributes. See `StyleFollowUpCell` for why a hidden slot stays in the layout. */
function followUpSlotAttributes(isActive: boolean): FollowUpSlotAttributes {
  return {
    className: cn(!isActive && 'invisible [&_*]:transition-none'),
    inert: !isActive,
    'aria-hidden': isActive ? undefined : true,
  };
}

/**
 * Every follow-up a style can ask, in FIXED SLOTS that never leave the layout
 * (owner report, 2026-10-01): the caution note (only for a person it can
 * apply to), then the carb limit, then the calorie target. Each control is
 * drawn once, and a pick only shows or hides slots, so nothing on screen
 * moves, neither below the cell nor inside it. Stacking the questions as
 * layers of one grid cell was tried first and made the calorie field jump
 * 257 px between "low-carb and calories" and "calories".
 *
 * The price is a blank area: before any pick the whole cell is blank, and on
 * "calories" the carb limit's slot is blank above the calorie field.
 *
 * A HIDDEN SLOT IS INERT AND SUBMITS NOTHING. It is `invisible`, `inert` and
 * `aria-hidden`, and its controls carry no `name` and are disabled, so the
 * form sends exactly what it sent when only the picked style's questions were
 * mounted. `[&_*]:transition-none` hides a slot in the same frame it stops
 * applying, as in `forgot.tsx`: a child's own transition would otherwise
 * animate the inherited `visibility` and draw it for 150 ms.
 */
function StyleFollowUpCell({
  style,
  reproductiveStatus,
  carbPreset,
  onCarbPresetSelect,
  kcalTarget,
  onKcalTargetChange,
  errors,
}: {
  style: EatingStyleId | null;
  reproductiveStatus: ReproductiveStatus | null;
  carbPreset: string | null;
  onCarbPresetSelect: (id: string) => void;
  kcalTarget: string;
  onKcalTargetChange: (value: string) => void;
  errors: StyleStepErrors;
}) {
  const active = style === null ? null : styleFollowUp(style, reproductiveStatus);
  const showsCarbLimit = active?.asksCarbLimit === true;
  const showsCalories = active?.asksCalories === true;
  return (
    <div data-slot="style-follow-up" className="space-y-6">
      {canShowStyleCaution(reproductiveStatus) && (
        <div data-follow-up-slot="caution" {...followUpSlotAttributes(active?.hasCaution === true)}>
          <StyleCautionText />
        </div>
      )}
      <div data-follow-up-slot="carbs" {...followUpSlotAttributes(showsCarbLimit)}>
        <CarbPresetPicker
          selected={carbPreset}
          onSelect={onCarbPresetSelect}
          errorKey={errors.carbPreset}
          isActive={showsCarbLimit}
        />
      </div>
      <div data-follow-up-slot="kcal" {...followUpSlotAttributes(showsCalories)}>
        <KcalTargetField
          value={kcalTarget}
          onValueChange={onKcalTargetChange}
          errorKey={errors.kcalTarget}
          isActive={showsCalories}
        />
      </div>
    </div>
  );
}

/**
 * Chip text with its gram number folded in, so "Keto"/"Low-carb"/"Moderate"
 * are never shown as bare, unexplained names — the number used to appear
 * only in the preset's detail line, and only once a chip was already selected,
 * which meant picking one meant guessing first. The number comes off
 * `preset.ceiling` (data, not copy) and only the surrounding wording is
 * translated, so no locale can drop it. `t` is passed in rather than pulled
 * from a hook so this stays callable — and testable — outside React.
 */
export function carbPresetChipLabel(preset: CarbPreset, t: Translate): string {
  const label = t(preset.labelKey);
  if (preset.ceiling === null) return label;
  return t('onboarding.carbPreset.chipWithCeiling', { label, ceiling: preset.ceiling });
}

/**
 * The 20/50/100 g sub step, shown for the two carb styles and REQUIRED there.
 *
 * `STYLE_CARB_PRESETS` is the old chip list minus "Decide later": a carb style
 * with no ceiling is the state M210 removed, so the answer that used to mean
 * "no number" is now a different style rather than a fourth chip. Nothing is
 * preselected for a person with no stored ceiling, for the same reason nothing
 * is preselected in the style list above.
 */
function CarbPresetPicker({
  selected,
  onSelect,
  errorKey,
  isActive,
}: {
  selected: string | null;
  onSelect: (id: string) => void;
  errorKey?: string;
  /** False while its slot in `StyleFollowUpCell` is hidden: no name, disabled, nothing submitted. */
  isActive: boolean;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2 border border-dashed p-4 lg:border-0 lg:p-0">
      <legend className="px-1 text-sm font-medium lg:px-0">{t('onboarding.carbPreset.legend')}</legend>
      <div className="flex flex-wrap gap-2">
        {STYLE_CARB_PRESETS.map((preset) => (
          <label key={preset.id} className={wizardChipClass(selected === preset.id)}>
            <input
              type="radio"
              name={isActive ? CARB_PRESET_FIELD : undefined}
              value={preset.id}
              checked={selected === preset.id}
              onChange={() => onSelect(preset.id)}
              disabled={!isActive}
              className="sr-only"
            />
            {carbPresetChipLabel(preset, t)}
          </label>
        ))}
      </div>
      {/* Every preset's detail line is drawn into ONE grid cell, stacked, and
          only the picked one is visible: the cell is as tall as the longest
          line from the first paint, so picking a chip, or switching between
          two, moves nothing below it (DESIGN.md section 7). It used to render
          only once a chip was picked, and the Continue button dropped 24 px. */}
      <p data-slot="carb-preset-detail" className="grid text-xs text-muted-foreground">
        {STYLE_CARB_PRESETS.map((preset) => (
          <span
            key={preset.id}
            className={cn('col-start-1 row-start-1', preset.id === selected ? undefined : 'invisible')}
          >
            {t(preset.detailKey)}
          </span>
        ))}
      </p>
      {/* The line's room is held from `md`: Continue without a limit pushed the calorie field below it down by 28 px. */}
      <div className="md:min-h-5">
        <FieldError id="carbPreset-error" errors={errorKey === undefined ? undefined : [t(errorKey)]} />
      </div>
    </fieldset>
  );
}

/**
 * "Which number matters most?", on screen from the first paint (2026-10-01;
 * it used to appear once a style was picked, and pushed the actions down).
 *
 * Nothing is ticked before a style is picked, for the same reason nothing is
 * preselected in the style list, and a radio group with nothing ticked
 * submits nothing, exactly as the absent list did. Then it is pre-selected
 * from the style's lens, so Continue never asks twice: carb
 * styles and "just track" start on net carbs, the calorie style on calories,
 * high protein on protein. The answer decides which figure the diary card
 * leads with, and nothing else. Chips rather than cards: three short words,
 * one tap, the same recipe as the carb limit above. Every chip keeps the same
 * padding picked or not, so a pick moves nothing beside it.
 */
function MainGoalPicker({ selected, onSelect }: { selected: MainGoalId | null; onSelect: (goal: MainGoalId) => void }) {
  const { t } = useTranslation();
  return (
    <fieldset data-slot="onboarding-main-goal" className="space-y-2">
      <legend className="text-sm font-medium">{t('onboarding.mainGoal.label')}</legend>
      <div className="flex flex-wrap gap-2 pt-1">
        {MAIN_GOAL_IDS.map((goal) => (
          <label key={goal} className={wizardChipClass(selected === goal)}>
            <input
              type="radio"
              name={MAIN_GOAL_FIELD}
              value={goal}
              checked={selected === goal}
              onChange={() => onSelect(goal)}
              className="sr-only"
            />
            {t(MAIN_GOAL_LABEL_KEY[goal])}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Border/fill for a net-carb preset chip by selection state.
 *
 * The same two looks as every other choice in the app: three ceilings on offer
 * are three quiet keys, and the one in force is ink. Colours and edge only,
 * never a padding, or picking one would push its neighbours sideways.
 */
function chipClass(isSelected: boolean): string {
  return isSelected ? CHOICE_PICKED_CLASS : CHOICE_IDLE_CLASS;
}

/**
 * The calorie target, shown for the two styles that ask for one and REQUIRED
 * there.
 *
 * The label is `onboarding.kcal.requiredLabel`, not `onboarding.kcal.label`:
 * that one says "(optional)" and its hint invites the reader to leave the field
 * blank, both of which are false here, because a style that asks for a target
 * does not save without one.
 */
function KcalTargetField({
  value,
  onValueChange,
  errorKey,
  isActive,
}: {
  /** The typed text, owned by `StyleStep` so it follows the person across styles. */
  value: string;
  onValueChange: (value: string) => void;
  errorKey?: string;
  /** False while its slot in `StyleFollowUpCell` is hidden: no name, disabled, nothing submitted. */
  isActive: boolean;
}) {
  const { t } = useTranslation();
  const hasError = errorKey !== undefined;
  return (
    <div className="space-y-2 border border-dashed p-4 lg:border-0 lg:p-0">
      <Label htmlFor={KCAL_TARGET_FIELD}>{t('onboarding.kcal.requiredLabel')}</Label>
      <Input
        id={KCAL_TARGET_FIELD}
        name={isActive ? KCAL_TARGET_FIELD : undefined}
        disabled={!isActive}
        type="number"
        inputMode="numeric"
        min={1}
        max={9999}
        step={1}
        placeholder={t('onboarding.kcal.placeholder')}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        aria-invalid={hasError ? true : undefined}
        aria-describedby={hasError ? 'kcalTarget-error' : undefined}
      />
      {/* Its room is held from `md` as above, or Continue drops from under the pointer that pressed it. */}
      <div className="md:min-h-5">
        <FieldError id="kcalTarget-error" errors={hasError ? [t(errorKey)] : undefined} />
      </div>
    </div>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Step 2 — weight
////////////////////////////////////////////////////////////////////////////////

/**
 * Converts a raw display string from one unit to another — thin glue over
 * `#app/lib/weight-units`'s two independently-tested primitives, used only
 * when the user deliberately flips the kg/lb toggle (not while typing; see
 * `WeightField`'s doc comment for why typing stays uncontrolled-feeling).
 */
function convertWeightDisplay(display: string, fromUnit: WeightUnit, toUnit: WeightUnit): string {
  return formatKgForDisplay(parseDisplayWeightToKg(display, fromUnit), toUnit);
}

/** Segmented kg/lb toggle — both weight fields on this step share one unit. */
function WeightUnitToggle({ unit, onChange }: { unit: WeightUnit; onChange: (unit: WeightUnit) => void }) {
  const { t } = useTranslation();
  return (
    <fieldset aria-label={t('onboarding.weight.unitToggleLabel')} className={SEGMENTED_CLASS}>
      {WEIGHT_UNITS.map((candidate) => (
        <button
          key={candidate}
          type="button"
          aria-pressed={unit === candidate}
          onClick={() => onChange(candidate)}
          // A phone keeps the switch it has always had: a row of its own over two fields, in capitals. From `md` the
          // units read as they do in the settings.
          className={cn(segmentClass(unit === candidate), 'max-md:min-h-8 max-md:text-sm max-md:uppercase')}
        >
          {candidate}
        </button>
      ))}
    </fieldset>
  );
}

/**
 * A single weight input in the currently-selected unit. The visible input is
 * controlled by the raw display STRING the user is typing (not by a
 * round-tripped kg number) so a keystroke never gets silently rewritten
 * mid-entry — only a deliberate unit-toggle click reformats it. The value
 * that actually gets submitted travels through a hidden field in kilograms
 * (`toWeightSubmitValue`), so the rest of the flow needs no changes at all.
 *
 * The visible input is deliberately `type="text"` + `inputMode="decimal"`
 * rather than `type="number"`: mobile still gets a numeric keypad, but a
 * `type="number"` input in bad-input state reports `value === ''` in Chromium,
 * so a decimal comma never even reached the parser — the keystrokes vanished
 * before any validation could see them.
 */
function WeightField({
  id,
  label,
  unit,
  display,
  onDisplayChange,
  placeholderKg,
  errorKey,
}: {
  id: string;
  label: string;
  unit: WeightUnit;
  display: string;
  onDisplayChange: (value: string) => void;
  placeholderKg: number;
  errorKey?: string;
}) {
  const { t } = useTranslation();
  const errorId = `${id}-error`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t('onboarding.weight.fieldLabel', { label, unit })}</Label>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        placeholder={t('onboarding.weight.placeholder', { value: roundWeightForDisplay(fromKg(placeholderKg, unit)) })}
        value={display}
        onChange={(event) => onDisplayChange(event.target.value)}
        aria-invalid={errorKey ? true : undefined}
        aria-describedby={errorKey ? errorId : undefined}
      />
      <input type="hidden" name={id} value={toWeightSubmitValue(display, unit)} />
      <FieldError id={errorId} errors={errorKey ? [t(errorKey)] : undefined} />
    </div>
  );
}

function WeightStep({ loaderData, errors }: { loaderData: OnboardingLoaderData; errors: WeightStepErrors }) {
  const { t } = useTranslation();
  const [unit, setUnit] = useState<WeightUnit>('kg');
  const [currentDisplay, setCurrentDisplay] = useState(() => formatKgForDisplay(loaderData.currentWeightKg, 'kg'));
  const [targetDisplay, setTargetDisplay] = useState(() => formatKgForDisplay(loaderData.targetWeightKg, 'kg'));

  function changeUnit(nextUnit: WeightUnit): void {
    setCurrentDisplay((display) => convertWeightDisplay(display, unit, nextUnit));
    setTargetDisplay((display) => convertWeightDisplay(display, unit, nextUnit));
    setUnit(nextUnit);
  }

  return (
    <StepShell title={t('onboarding.step.weight.title')} description={t('onboarding.step.weight.description')}>
      <Form method="post" className={cn('space-y-6', FOCUS_CLEAR_CLASS)}>
        <TimezoneField />
        {/* Set by the style step when `high-protein` was picked with no
            weigh-in on file: the floor fell back to the reference, and this is
            the one place that says why a weight would change it. */}
        {loaderData.needsWeight && (
          <p className="border border-dashed p-4 text-sm text-muted-foreground lg:max-w-2xl lg:border-0 lg:bg-muted/60">
            {t('onboarding.style.needsWeight')}
          </p>
        )}
        {/* Both weights share one unit, so the switch stands over them, and from `lg` the two fields side by side. */}
        <div
          className={cn(
            'space-y-6 lg:grid lg:max-w-2xl lg:grid-cols-2 lg:items-start lg:gap-x-6 lg:gap-y-5 lg:space-y-0',
            PANE_CARD_CLASS,
          )}
        >
          <div className="flex items-center justify-between gap-2 lg:col-span-2">
            <p className="text-sm font-medium">{t('onboarding.weight.units')}</p>
            <WeightUnitToggle unit={unit} onChange={changeUnit} />
          </div>
          <WeightField
            id="currentWeightKg"
            label={t('onboarding.weight.current')}
            unit={unit}
            display={currentDisplay}
            onDisplayChange={setCurrentDisplay}
            placeholderKg={72.5}
            errorKey={errors.currentWeightKg}
          />
          <div className="space-y-2 lg:contents">
            <WeightField
              id="targetWeightKg"
              label={t('onboarding.weight.target')}
              unit={unit}
              display={targetDisplay}
              onDisplayChange={setTargetDisplay}
              placeholderKg={68}
              errorKey={errors.targetWeightKg}
            />
            <p className="text-xs text-muted-foreground lg:col-span-2 lg:text-sm">{t('onboarding.weight.hint')}</p>
          </div>
        </div>
        <StepActions primaryIntent={INTENT.SAVE_WEIGHT} primaryPendingLabel={t('onboarding.actions.saving')} />
      </Form>
    </StepShell>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Step 3 — body metrics (M135), entirely optional
////////////////////////////////////////////////////////////////////////////////

/**
 * A chip-styled radio group — the same affordance the carb presets already use,
 * reused here so a one-of-N answer looks the same everywhere in the flow. The
 * value travels as a plain radio, so the step needs no client JS to submit.
 */
function ChipRadioGroup({
  name,
  legend,
  hint,
  options,
  selected,
  onSelect,
}: {
  name: string;
  legend: string;
  hint: string;
  options: readonly { value: string; label: string }[];
  selected: string;
  onSelect: (value: string) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="flex flex-wrap gap-2 pt-1">
        {options.map((option) => (
          <label key={option.value} className={wizardChipClass(selected === option.value)}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={selected === option.value}
              onChange={() => onSelect(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Lays `ReproductiveStatusFields` out for a wide window: the date and the week count beside each other, and from
 * `xl` that pair beside the chips. The pair is held open from the first paint whatever is picked (its
 * `reserveLayout`). Under the chips it was a hole of 230 px at the end of the card for everybody it does not concern,
 * and at their right it is the end of a row.
 */
const REPRODUCTIVE_LAYOUT_CLASS = cn(
  'md:[&_[data-slot=reproductive-date-cell]>div]:grid md:[&_[data-slot=reproductive-date-cell]>div]:grid-cols-2',
  'md:[&_[data-slot=reproductive-date-cell]>div]:content-start md:[&_[data-slot=reproductive-date-cell]>div]:gap-x-6',
  'md:[&_[data-slot=reproductive-date-cell]>div]:gap-y-2 md:[&_[data-slot=reproductive-date-cell]>div]:space-y-0',
  'md:[&_[data-slot=reproductive-date-cell]>div>*]:col-start-1',
  'md:[&_label[for$=-weeks]]:col-start-2! md:[&_label[for$=-weeks]]:row-start-1',
  'md:[&_label[for$=-weeks]+p]:col-start-2! md:[&_label[for$=-weeks]+p]:row-start-2',
  'md:[&_input[id$=-weeks]]:col-start-2! md:[&_input[id$=-weeks]]:row-start-3',
  'xl:[&>fieldset]:grid xl:[&>fieldset]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] xl:[&>fieldset]:grid-rows-[auto_auto_1fr]',
  'xl:[&>fieldset]:gap-x-12 xl:[&>fieldset]:gap-y-2 xl:[&>fieldset]:space-y-0 xl:[&>fieldset>legend]:pb-2',
  'xl:[&_[data-slot=reproductive-date-cell]]:col-start-2 xl:[&_[data-slot=reproductive-date-cell]]:row-span-3 xl:[&_[data-slot=reproductive-date-cell]]:row-start-1',
  'xl:[&_[data-slot=reproductive-date-cell]>div]:pt-0',
);

/** A plain optional number field with its own "why we ask" line underneath the label. */
function BodyNumberField({
  id,
  label,
  hint,
  placeholder,
  value,
  onValueChange,
  errorKey,
}: {
  id: string;
  label: string;
  hint: string;
  placeholder: string;
  value: string;
  onValueChange: (value: string) => void;
  errorKey?: string;
}) {
  const { t } = useTranslation();
  const errorId = `${id}-error`;
  return (
    <div className="space-y-2 md:row-span-4 md:grid md:grid-rows-subgrid md:space-y-0">
      <Label htmlFor={id}>{label}</Label>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <Input
        id={id}
        name={id}
        type="text"
        inputMode="numeric"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        aria-invalid={errorKey ? true : undefined}
        aria-describedby={errorKey ? errorId : undefined}
      />
      <FieldError id={errorId} errors={errorKey ? [t(errorKey)] : undefined} />
    </div>
  );
}

/**
 * The optional body-metrics step. Every field can be left alone, Skip walks
 * straight past it, and nothing downstream breaks when all four stay unset —
 * the app behaves exactly as it did before this step existed.
 *
 * Each field carries its own one-line reason for being asked, because this is
 * the one screen in the flow where someone hands over health data, and "why"
 * is the only thing that makes that a fair request. The reassurance that it
 * stays on the device is in the step description rather than repeated per
 * field (DESIGN.md §10.7 — one phrasing per idea).
 */
function BodyStep({
  loaderData,
  errors,
  diaryHasServerCopy,
}: {
  loaderData: OnboardingLoaderData;
  errors: BodyStepErrors;
  diaryHasServerCopy: boolean;
}) {
  const { t } = useTranslation();
  const stored: BodyMetrics = loaderData.bodyMetrics;
  const [heightCm, setHeightCm] = useState(stored.heightCm === null ? '' : String(stored.heightCm));
  const [birthYear, setBirthYear] = useState(stored.birthYear === null ? '' : String(stored.birthYear));
  const [biologicalSex, setBiologicalSex] = useState<string>(stored.biologicalSex ?? '');
  const [reproductive, setReproductive] = useState<ReproductiveStatusValue>({
    reproductiveStatus: stored.reproductiveStatus ?? 'none',
    pregnancyDueDate: stored.pregnancyDueDate ?? '',
    lactationStartDate: stored.lactationStartDate ?? '',
  });
  const [allergens, setAllergens] = useState<Allergen[]>(loaderData.allergens);

  const sexOptions = [
    ...BIOLOGICAL_SEX_VALUES.map((value) => ({ value, label: t(`bodyMetrics.sex.${value}`) })),
    { value: '', label: t('bodyMetrics.sex.unset') },
  ];

  return (
    <StepShell
      title={t('onboarding.step.body.title')}
      // "They stay on this device" is false once an account keeps a copy.
      description={t(
        diaryHasServerCopy ? 'onboarding.step.body.descriptionSynced' : 'onboarding.step.body.description',
      )}
    >
      <Form method="post" className={cn('space-y-6', FOCUS_CLEAR_CLASS)}>
        <TimezoneField />
        {/* ONE CARD from `xl`: height, year and sex at the left, the fourteen allergens at the right of a hairline, and
            the pregnancy question across the foot. Between `lg` and `xl` the pane has room for one column. */}
        <div
          className={cn(
            'space-y-6 xl:grid xl:grid-cols-[minmax(0,1fr)_26rem] xl:grid-rows-[auto_1fr] xl:gap-6 xl:space-y-0',
            PANE_CARD_CLASS,
          )}
        >
          {/* Side by side from `md`, label under label and box beside box, however many lines each reason takes. */}
          <div className="space-y-6 md:grid md:grid-cols-2 md:gap-x-6 md:gap-y-2 md:space-y-0">
            <BodyNumberField
              id="heightCm"
              label={t('bodyMetrics.height.label')}
              hint={t('bodyMetrics.height.hint')}
              placeholder={t('bodyMetrics.height.placeholder')}
              value={heightCm}
              onValueChange={setHeightCm}
              errorKey={errors.heightCm}
            />
            <BodyNumberField
              id="birthYear"
              label={t('bodyMetrics.birthYear.label')}
              hint={t('bodyMetrics.birthYear.hint')}
              placeholder={t('bodyMetrics.birthYear.placeholder')}
              value={birthYear}
              onValueChange={setBirthYear}
              errorKey={errors.birthYear}
            />
          </div>
          <div>
            <ChipRadioGroup
              name="biologicalSex"
              legend={t('bodyMetrics.sex.legend')}
              hint={t('bodyMetrics.sex.hint')}
              options={sexOptions}
              selected={biologicalSex}
              onSelect={setBiologicalSex}
            />
          </div>
          {/* The same fieldset `/settings/profile` shows, component and all
            (M219/02 D4c): a person with a food allergy wants it set on day
            one, and this is already the one screen that asks for health
            data. The sentence about what a chip is not is part of the
            component, so it is said here too. Still optional: Skip walks
            past it and leaves the list empty, which means no chip. */}
          <div className="xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:border-l xl:pl-6">
            <AllergenFields
              value={allergens}
              onChange={setAllergens}
              name={ALLERGENS_FIELD}
              chipClassName={wizardChipClass}
            />
          </div>
          {/* The same fieldset `/settings/life-phase` shows, component and all, so the
            wizard and the settings page cannot drift about what may be entered
            here. It asks anyone who did not answer "male", it reveals one date
            beside the chosen chip, and `none` is always right there to put the
            answer back. Still optional: Skip walks past it, and a status with
            no date is a perfectly good save.

            `normalizeBodyMetrics` drops a stored status, and its date with it,
            the moment the answer stops applying, so hiding the control never
            leaves a stale answer behind in the store.

            LAST BEFORE THE ACTIONS, and `reserveLayout` (owner report,
            2026-10-01): a sex pick above it and a status pick inside it swap
            what shows inside a box that keeps its height, so the allergens no
            longer sit below something that grows and shrinks. */}
          <div className={cn('xl:col-span-2 xl:border-t xl:pt-6', REPRODUCTIVE_LAYOUT_CLASS)}>
            <ReproductiveStatusFields
              biologicalSex={biologicalSex}
              value={reproductive}
              onChange={setReproductive}
              today={loaderData.today}
              statusName="reproductiveStatus"
              dueDateField={{
                name: 'pregnancyDueDate',
                id: 'pregnancyDueDate',
                errorId: 'pregnancyDueDate-error',
                errors:
                  errors.pregnancyDueDate ?
                    [t(errors.pregnancyDueDate, { weeks: MAX_WEEKS_UNTIL_DUE_DATE })]
                  : undefined,
              }}
              lactationStartDateField={{
                name: 'lactationStartDate',
                id: 'lactationStartDate',
                errorId: 'lactationStartDate-error',
                errors:
                  errors.lactationStartDate ?
                    [t(errors.lactationStartDate, { weeks: MAX_WEEKS_UNTIL_DUE_DATE })]
                  : undefined,
              }}
              chipClassName={wizardChipClass}
              reserveLayout
            />
          </div>
        </div>
        <StepActions primaryIntent={INTENT.SAVE_BODY} primaryPendingLabel={t('onboarding.actions.saving')} />
      </Form>
    </StepShell>
  );
}

////////////////////////////////////////////////////////////////////////////////
// Step 4 — first food (exit paths)
////////////////////////////////////////////////////////////////////////////////

/**
 * The wizard's last step, which is also the only lesson in the flow.
 *
 * It teaches the THREE ways a food gets into the diary, one card each, and
 * every card starts the real action instead of demonstrating it (M200 spec 01).
 * The teaching sits here rather than in a carousel in front of the wizard for
 * one reason: a carousel makes the first run longer before anyone has logged
 * anything, and the screen most likely to be skipped is the one nobody has
 * invested in yet. `ONBOARDING_STEPS` does not grow.
 *
 * Every card submits FINISH with a destination rather than opening the camera
 * on tap: the Form has to stamp onboarding completion before the user lands
 * anywhere, unlike every other add-food surface.
 *
 * Exported (it touches no loader data, and its one prop is a plain boolean) so
 * `tests/unit/first-food-install.test.ts` can render it for real through
 * `renderToStaticMarkup` and prove the install footnote's position against
 * actual markup rather than the route's source text.
 */
export function FirstFoodStep({ diaryHasServerCopy }: { diaryHasServerCopy: boolean }) {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const isBusy = navigation.state !== 'idle';
  const destination = navigation.formData?.get('destination');
  const laterLabel =
    isBusy && destination === '/diary' ? t('onboarding.firstFood.finishing') : t('onboarding.firstFood.later');
  return (
    <StepShell
      title={t('onboarding.step.firstFood.title')}
      description={t('onboarding.step.firstFood.description')}
      // Two notes side by side under the three ways, and no gap of their own: they bring one from a phone.
      contentClassName="lg:grid lg:grid-cols-2 lg:gap-x-6 lg:gap-y-6 lg:space-y-0"
    >
      <Form method="post" className={cn('space-y-3 lg:col-span-2', FOCUS_CLEAR_CLASS)}>
        <TimezoneField />
        <input type="hidden" name="_intent" value={INTENT.FINISH} />
        {/* Three cards in a column on a phone. From `lg` one card with a hairline between the ways, and from `xl`
            the three stand beside each other. */}
        <div className="space-y-3 lg:space-y-0 lg:border lg:bg-card xl:grid xl:grid-cols-3">
          {WAYS_TO_LOG.map((way) => (
            <WayToLogCard key={way.id} way={way} isBusy={isBusy} activeDestination={destination} />
          ))}
        </div>
        {/* Directly under the speak card. Speaking IS a way to log now, so
            this line is no longer about what the microphone cannot do; it is
            the one privacy fact the card cannot carry in its own two lines,
            that the recording goes to the browser's maker and only TEXT ever
            leaves this app. See `ways-to-log.ts`. */}
        <p className="text-xs text-muted-foreground">{t(WAYS_TO_LOG_SPEECH_PRIVACY_KEY)}</p>
        {/* AT THE LEFT END OF THE BAR, not where Continue was: a second press of Continue that lands on this step
            would leave the lesson before it was read. */}
        <div className={PANE_BAR_CLASS}>
          <div className={cn('pt-1 text-center lg:text-left', PANE_FRAME_CLASS, 'lg:py-4')}>
            <Button
              type="submit"
              name="destination"
              value="/diary"
              variant="link"
              disabled={isBusy}
              className="h-11 text-muted-foreground md:h-10 lg:-ml-4"
            >
              {laterLabel}
            </Button>
          </div>
        </div>
      </Form>
      <FirstFoodKeyNote diaryHasServerCopy={diaryHasServerCopy} />
      <FirstFoodInstallNote />
    </StepShell>
  );
}

/**
 * One way in: its drawing, its name, and one plain line saying what it does.
 *
 * The whole card is the submit button, so there is no "learn more" step
 * between reading about a way and using it.
 */
function WayToLogCard({
  way,
  isBusy,
  activeDestination,
}: {
  way: WayToLog;
  isBusy: boolean;
  /** The destination the in-flight submit carries, so only the tapped card spins. */
  activeDestination: FormDataEntryValue | null | undefined;
}) {
  const { t } = useTranslation();
  return (
    <SubmitButton
      name="destination"
      value={way.destination}
      pending={isBusy && activeDestination === way.destination}
      pendingLabel={t('onboarding.firstFood.opening')}
      disabled={isBusy}
      variant="outline"
      className="h-auto w-full justify-start gap-4 whitespace-normal p-4 text-left md:h-auto lg:gap-5 lg:border-x-0 lg:border-t-0 lg:border-border lg:bg-transparent lg:p-(--card-pad) lg:last:border-b-0 lg:hover:bg-muted/60 lg:has-[>svg]:px-(--card-pad) lg:dark:bg-transparent lg:dark:hover:bg-muted/60 xl:flex-col xl:items-start xl:border-r xl:border-b-0 xl:last:border-r-0"
    >
      {/* The drawing is decoration around the label, so its absence while the
          chunk loads must not move the text: the fallback reserves the box. */}
      <Suspense fallback={<span className="size-10 shrink-0" aria-hidden="true" />}>
        <WayToLogAnimation way={way.id} />
      </Suspense>
      <span className="flex flex-col gap-0.5 lg:gap-1.5">
        <span className="text-sm font-medium lg:text-base lg:font-semibold">{t(way.titleKey)}</span>
        <span className="text-xs font-normal text-muted-foreground lg:text-sm lg:leading-relaxed">
          {t(way.descriptionKey)}
        </span>
      </span>
    </SubmitButton>
  );
}

/** The quiet box the two notes under the three ways stand in. */
const FOOTNOTE_CLASS =
  'mt-4 flex items-start gap-2 bg-muted/50 px-4 py-3 text-xs text-muted-foreground lg:mt-0 lg:gap-3 lg:bg-muted/70 lg:py-4 lg:text-sm lg:leading-relaxed';

/**
 * Soft, low-key note that photo scanning needs a connection to an AI
 * provider the user sets up themselves — placed BELOW the actions on
 * purpose, because connecting one is deliberately not a step of onboarding.
 * This is also the first (and only) place onboarding mentions it at all —
 * see `LocalFirstExplainer`'s doc comment for why it was pulled off the
 * first step. Spelled out without the "API/AI key" jargon a first-time
 * reader has never heard (per the usability audit), and folds in the
 * on-device privacy promise that used to live on step 1, since it's directly
 * relevant right here. It can't just link to `/settings/ai`: that route sits
 * under the `_personal` onboarding gate, which would bounce a still-mid-
 * onboarding user (no `onboardingCompletedAt`, zero logs) straight back here.
 * So it submits the `finish` intent first — stamping local completion via the
 * same exit machinery as the other actions — and lands on settings with a
 * `?next=diary` return, so connecting a key flows on to the diary.
 */
function FirstFoodKeyNote({ diaryHasServerCopy }: { diaryHasServerCopy: boolean }) {
  const { t } = useTranslation();
  // There is nothing to go and set up when the estimates come with the
  // account, so the question is where the AI comes from (M201/07).
  const { aiComesFromTheInstance } = useInstancePolicy();
  const navigation = useNavigation();
  const isBusy = navigation.state !== 'idle';
  const isOpening = isBusy && navigation.formData?.get('destination') === '/settings/ai?next=diary';
  return (
    <Form method="post" className={FOOTNOTE_CLASS}>
      <TimezoneField />
      <input type="hidden" name="_intent" value={INTENT.FINISH} />
      <BrandIcon name="key" className="mt-0.5 h-4 w-4 shrink-0" />
      {/* ON A MANAGED INSTANCE THE ESTIMATE IS INCLUDED (M192/05), so this is
          one sentence and no link: there is nothing to go and set up, and the
          old copy sent people to a settings page whose whole content is a
          provider they do not need. */}
      {aiComesFromTheInstance ?
        <span>{t('onboarding.firstFood.managedNote')}</span>
      : <span>
          {/* The connection stays here either way; "just like your diary" is
              the half that stops being true once an account keeps a copy. */}
          {t(diaryHasServerCopy ? 'onboarding.firstFood.keyNoteSynced' : 'onboarding.firstFood.keyNote')}{' '}
          <button
            type="submit"
            name="destination"
            value="/settings/ai?next=diary"
            disabled={isBusy}
            className="text-primary underline underline-offset-4 disabled:opacity-60"
          >
            {isOpening ? t('onboarding.firstFood.opening') : t('onboarding.firstFood.keyNoteLink')}
          </button>
        </span>
      }
    </Form>
  );
}

/**
 * The lesson's last footnote: an offer to install the app, placed after
 * `FirstFoodKeyNote` so it reads as the quietest thing on the screen — the
 * three cards above are the lesson, this is a bonus for the platforms that
 * can act on it. First-run is where teaching an install matters most: a
 * returning person who already knows the three ways never sees this step,
 * so the settings hub's `InstallCard` is their only other chance to be told.
 *
 * Shows nothing only for a device that ALREADY has the app installed. A
 * browser that simply cannot install (desktop Firefox, desktop Safari, Chrome
 * before `beforeinstallprompt`) is a different state and gets the plain
 * sentence instead: see `FirstFoodInstallFootnote`.
 *
 * THE BOX IS RESERVED FROM THE FIRST PAINT (owner report, 2026-10-01). The
 * first paint cannot know the answer: the platform checks run in an effect,
 * and Chrome can offer the install while this step is on screen. So every
 * answer is drawn into one cell and only the current one shows: see
 * `FirstFoodInstallReserve`.
 *
 * Reuses `InstallAffordanceAction`, `InstallCard`'s own prompt-vs-iOS body,
 * and the same `install.*` copy already shipped for the settings hub, so the
 * platform branching is written in exactly one place and this component only
 * supplies its own quiet layout — matching `FirstFoodKeyNote`'s muted box
 * rather than the settings hub's bordered `Card`, which read as too heavy
 * stacked directly under three cards that are already boxed.
 *
 * Split into this thin hook-reading shell and the exported, prop-driven
 * `FirstFoodInstallFootnote` below, for exactly one reason: `useInstallAffordance`
 * reads browser globals that `renderToStaticMarkup` cannot exercise (no
 * `useEffect`, and `useSyncExternalStore` always takes the server snapshot),
 * so a test that wants real rendered markup for the `'prompt'` and
 * `'ios-instructions'` cases has to render the presentational half directly
 * with explicit props. See `tests/unit/first-food-install.test.ts`.
 */
function FirstFoodInstallNote() {
  const { affordance, promptInstall } = useInstallAffordance();
  return <FirstFoodInstallReserve affordance={affordance} promptInstall={promptInstall} />;
}

/** The three answers that draw something, each one layer of `FirstFoodInstallReserve`. */
const INSTALL_NOTE_LAYERS = [
  'cannot-install',
  'prompt',
  'ios-instructions',
] as const satisfies readonly InstallAffordance[];

/**
 * ONE CELL, THREE LAYERS: the footnote for every answer that draws something,
 * stacked in the same grid area, so the cell is as tall as the tallest answer
 * at this width and in this language from the first paint. The current answer
 * shows; the others are `invisible`, `inert` and `aria-hidden`, so no hidden
 * install button can be reached. On an already-installed device every layer
 * is hidden and the box stays, empty: taking it away would move the page
 * after the first paint, which is the thing this cell exists to prevent.
 *
 * Each layer is itself a one-column grid, so the footnote's muted box
 * stretches to the cell and every answer draws the same box. The same
 * `[&_*]:transition-none` as `StyleFollowUpCell`: the install button's own
 * transition would otherwise draw a hidden layer for 150 ms.
 *
 * Exported for `tests/unit/first-food-install.test.ts`.
 */
export function FirstFoodInstallReserve({ affordance, promptInstall }: InstallAffordanceControls) {
  return (
    <div data-slot="first-food-install-note" className="grid [&>*]:col-start-1 [&>*]:row-start-1">
      {INSTALL_NOTE_LAYERS.map((layer) => {
        const isActive = layer === affordance;
        return (
          <div
            key={layer}
            data-install-layer={layer}
            className={cn('grid', !isActive && 'invisible [&_*]:transition-none')}
            inert={!isActive}
            aria-hidden={isActive ? undefined : true}
          >
            <FirstFoodInstallFootnote affordance={layer} promptInstall={promptInstall} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * The footnote's actual markup, taking the hook's own return shape as props.
 *
 * Answers all four affordance states, because two of them look alike and are
 * not (see `InstallAffordance`):
 *
 * - `'already-installed'`: nothing at all, an empty string rather than an
 *   empty box. The reader is already using the installed app.
 * - `'cannot-install'`: one plain sentence saying openplate installs on a
 *   phone. It is INFORMATION, not an affordance, so it carries no button and
 *   no link: this browser cannot install, and anything pressable here would
 *   either do nothing or promise something it cannot deliver. Teaching that
 *   the app installs is the entire point of this lesson, and desktop Firefox,
 *   desktop Safari and a Chrome that has not fired `beforeinstallprompt` are
 *   the majority of first runs. Saying nothing to them, which is what the
 *   single old `'none'` value did, meant the lesson taught nothing at all.
 * - `'prompt'` and `'ios-instructions'`: the shared `InstallAffordanceAction`
 *   body, unchanged.
 */
export function FirstFoodInstallFootnote({ affordance, promptInstall }: InstallAffordanceControls) {
  const { t } = useTranslation();

  if (affordance === 'already-installed') return null;

  if (affordance === 'cannot-install') {
    return (
      <div className={FOOTNOTE_CLASS}>
        <BrandIcon name="download" className="mt-0.5 h-4 w-4 shrink-0" />
        <p>{t('install.phoneNote', { appName: APP_NAME })}</p>
      </div>
    );
  }

  return (
    <div className={FOOTNOTE_CLASS}>
      <BrandIcon name="download" className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex flex-col items-start gap-2">
        <p>
          <span className="font-medium text-foreground">{t('install.title', { appName: APP_NAME })}</span>{' '}
          {t('install.description', { appName: APP_NAME })}
        </p>
        <InstallAffordanceAction affordance={affordance} promptInstall={promptInstall} />
      </div>
    </div>
  );
}
