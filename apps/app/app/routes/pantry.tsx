/**
 * `/pantry`, what is in the fridge (M233/02).
 *
 * ── One screen, two arrivals ─────────────────────────────────────────────
 *
 * A person reaches this route either WITH an intake or WITHOUT one, and the
 * difference is the whole structure of the file.
 *
 * With: the intake composer on `/dashboard` or on this page pointed its camera
 * or its words here, `intake-handoff.ts` is holding them, and this screen runs
 * the pantry task and shows what came back as an editable review form. Confirm
 * folds it into the stored list; cancel throws the reading away and the stored
 * list is untouched.
 *
 * Without: the stored list itself, in the SAME editable rows, plus the
 * composer and a door to the recipes (spec 04).
 *
 * ── The rows are one component, not two ──────────────────────────────────
 *
 * A review form and a list editor are the same object here: a name, an amount,
 * a unit, a remove control and a way to add a line. Writing them twice would
 * be two places to fix the amount rules, so `PantryRows` is prop-driven and
 * both arrivals render it. Everything that decides what a person sees is a
 * PROP, never a hook read, so every state is renderable in a test (this repo
 * has no DOM test library; see `describe.tsx` for the same split and why).
 *
 * ── Client-only, like every tracker surface ──────────────────────────────
 *
 * The provider call is this browser's own (BYOK, or the account's allowance on
 * a managed instance) and the list lives in the on-device primary store, so
 * there is nothing for a server loader to do. The failure alert is `/scan`'s,
 * shared rather than copied (`components/intake/`), and so are the sentences
 * about a missing connection (`NoAiIntakeNotice`), because a second set of them
 * would drift the first time the allowance rules moved.
 *
 * ── The list needs no AI ─────────────────────────────────────────────────
 *
 * A saved list is the person's own data, and "Add an item" writes it by hand.
 * Without an AI, and on a server that reads no pantry, the composer is all that
 * goes: a line over the list says what an AI would add. The plate photo card
 * stood in place of the whole screen before, and hid what was saved.
 *
 * ── The pantry never reaches a food log ──────────────────────────────────
 *
 * Nothing here writes a `LocalFoodLog` or a `LocalPersonalFood`. A pantry row
 * is a thing somebody HAS, and turning it into a thing they ATE is spec 04's
 * job, through the diary's own store functions.
 */
import type { Route } from './+types/pantry';
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BrandIcon } from '#app/components/brand-icons';

import { Link } from '#app/components/link';
import { IconTile } from '#app/components/icon-tile';
import { PageColumn, PageSplit } from '#app/components/page-frame';
import { RouteErrorBoundary } from '#app/components/route-error-boundary';
import { Button } from '#app/components/ui/button';
import { Card, CardContent } from '#app/components/ui/card';
import { PAGE_LEAD_CLASS } from '#app/components/typography';
import { cn } from '#app/lib/utils';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#app/components/ui/select';
import { IntakeComposer } from '#app/components/intake/intake-composer';
import { ScanLoading } from '#app/components/intake/intake-connect-card';
import { IntakeFailureAlert } from '#app/components/intake/intake-failure-alert';
import { NoAiIntakeNotice, TaskUnsupportedNotice } from '#app/components/add/no-ai-intake-notice';
import { useAiIntake } from '#app/components/add/use-ai-connection';
import { useProviderCapabilities } from '#app/components/add/use-provider-capabilities';
import { useSyncSession } from '#app/components/sync-status';
import { useEffectiveAiSettings } from '#app/hooks/use-effective-ai-settings';
import { useFeatureGate } from '#app/hooks/use-feature-gate';
import { useServerInstance } from '#app/hooks/use-server-instance';
import { ClosedFeatureNote, FeatureGate } from '#app/components/plans/feature-gate';
import { hasPlansDoor } from '#app/lib/plans/plans-door';
import { describeIntakeFailure } from '#app/lib/ai/intake-failure';
import { taskSupported, type ProviderCapabilities } from '#app/lib/ai/provider-capabilities';
import { managedAiCredential, type EffectiveAiSettings } from '#app/lib/ai/managed-ai-settings';
import { newIntakeId } from '#app/lib/plans/trial-scans';
import { resolveProviderTriple } from '#app/lib/ai/provider-triple';
import { ADD_DESCRIBE_PATH, buildIntakeHref } from '#app/lib/intake-hrefs';
import { takeIntakeHandoff, type ScanHandoff } from '#app/lib/intake-handoff';
import { nextPantry, type PantryDraftRow } from '#app/lib/pantry-merge';
import { displayFoodName, pinShownFoodName } from '#app/lib/food-name';
import { trackPantryCaptured, type PantryCapturePath } from '#app/lib/matomo-events';
import { noteActivity } from '#app/lib/gamification/record';
import { fileToBase64 } from '#app/lib/file-to-base64';
import { prepareUploadPhoto } from '#app/lib/prepare-upload-photo';
import {
  getLocalAiSettings,
  listLocalPantryItems,
  recordLocalAiUsageEvent,
  replaceLocalPantry,
} from '#app/lib/local-store';
import type { LocalPantryItem, PantryUnit } from '#app/lib/local-store';
import {
  createVisionProvider,
  pantryPhotoTask,
  pantryTextTask,
  PANTRY_UNITS,
  VisionProviderError,
  VisionProviderFailure,
  type PantryIdentification,
  type ScanTokenUsage,
} from '#app/services/vision';
import { signalConsentRefusal } from '#app/lib/health-consent/health-consent';
import { estimateScanCostUsd } from '#app/services/vision/cost';
import { metaLanguage, metaTitle } from '#app/i18n/meta-title';
import { toLanguageCode, type LanguageCode } from '#app/i18n/language-prefs';

export { RouteErrorBoundary as ErrorBoundary };

export const meta: Route.MetaFunction = ({ matches }) => [{ title: metaTitle(metaLanguage(matches), 'meta.pantry') }];

export const handle = {
  title: 'Pantry',
  titleKey: 'pantry.title',
  // No `backTo`: `/pantry` is a top-level catalog destination like `/fasting`.
};

/** The composer's own links, so the strip on this page hands its intake back to this page. */
const PANTRY_DESCRIBE_HREF = buildIntakeHref(ADD_DESCRIBE_PATH, { to: '/pantry' });

/** Where the recipes live (spec 04). Named once so the disabled door and the live one cannot disagree. */
export const PANTRY_RECIPES_HREF = '/pantry/recipes';

export async function clientLoader() {
  const [settings, items] = await Promise.all([getLocalAiSettings(), listLocalPantryItems()]);
  return { settings, items };
}
clientLoader.hydrate = true as const;

export function HydrateFallback(): ReactElement {
  return <ScanLoading />;
}

////////////////////////////////////////////////////////////////////////////////
// The provider call
////////////////////////////////////////////////////////////////////////////////

/** What one pantry reading attempt answers with: rows, or a sentence saying why not. */
type PantryReadResult =
  | { ok: true; identification: PantryIdentification }
  // `isFeatureClosed`: the core refused the request because the plan lacks the
  // pantry (`403 capability-required`), shown as the closed-feature note and not as a failure.
  // `canRetry`: the same intake may work a second time (`describeIntakeFailure`).
  | { ok: false; error: string; canRetry: boolean; isFeatureClosed?: boolean };

/** The hand-off with its photo re-encoded, or `null` when the photo could not be. A sentence passes as it is. */
async function withPreparedPhoto(handoff: ScanHandoff): Promise<ScanHandoff | null> {
  if (handoff.kind === 'text') return handoff;
  const preparation = await prepareUploadPhoto({ picked: handoff.file });
  return preparation.kind === 'ready' ? { kind: 'photo', file: preparation.file } : null;
}

/**
 * Runs ONE pantry task against the person's provider and records the usage.
 *
 * The usage row is written on every outcome, including a failure that billed
 * tokens, the same rule `/scan`'s `recordAttempt` follows: a paid attempt that
 * produced nothing is still a paid attempt, and dropping it would make the
 * settings page's monthly figure quietly wrong.
 */
async function readPantry({
  handoff,
  effective,
  language,
  failedMessage,
  unreadableMessage,
  notPreparedMessage,
}: {
  handoff: ScanHandoff;
  effective: EffectiveAiSettings;
  /** The app language at the moment of the call: the names come back in it (M251 spec 02). */
  language: LanguageCode;
  /** The generic "that did not work" sentence, already translated by the caller. */
  failedMessage: string;
  /** The sentence for an answer that did not parse, already translated by the caller. */
  unreadableMessage: string;
  /** The sentence for a photo this device could not re-encode, already translated by the caller. */
  notPreparedMessage: string;
}): Promise<PantryReadResult> {
  const triple = resolveProviderTriple(effective);
  if (triple === null) return { ok: false, error: failedMessage, canRetry: false };
  // A PHOTO IS RE-ENCODED BEFORE IT LEAVES, and one that cannot be is not sent.
  // The shelf photo used to go out as the camera wrote it, EXIF and all
  // (M3/05). Done before the `try` below on purpose: nothing was attempted, so
  // no usage row is written for it.
  const intake = await withPreparedPhoto(handoff);
  if (intake === null) return { ok: false, error: notPreparedMessage, canRetry: false };

  const record = async (usage: ScanTokenUsage | undefined, outcome: 'identified' | 'no_foods' | 'error') => {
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
      // One intake id for this identify, the person's one action (M253/05).
      credential:
        effective.source === 'managed' ?
          managedAiCredential({ intakeId: newIntakeId() })
        : { apiKey: effective.settings.apiKey ?? '' },
    });
    const identification =
      intake.kind === 'photo' ?
        await provider.runScan({
          task: pantryPhotoTask(language),
          image: { base64: await fileToBase64(intake.file), mimeType: intake.file.type },
        })
      : await provider.runTextIntake({ task: pantryTextTask(language), text: intake.text });
    await record(identification.usage, identification.items.length === 0 ? 'no_foods' : 'identified');
    return { ok: true, identification };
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
// The rows
////////////////////////////////////////////////////////////////////////////////

/**
 * The row shape and the save rule both live in `#app/lib/pantry-merge`, which
 * is pure and has a unit test of its own. Re-exported here because this screen
 * is where a row is edited, so a reader of the file finds the type it renders.
 */
export type { PantryDraftRow };

/** The sentinel the unit select uses for "no unit", since a Radix item cannot carry an empty value. */
const NO_UNIT_VALUE = 'none';

/**
 * The unit a select answered with, as the closed set rather than a string.
 *
 * A lookup against the list, never an assertion: the Radix select's
 * `onValueChange` is typed `string`, and anything outside the four units
 * (including the "no unit" sentinel above) is a row with no unit, which is a
 * state the store already holds.
 */
function readUnitValue(value: string): PantryUnit | null {
  return PANTRY_UNITS.find((unit) => unit === value) ?? null;
}

/**
 * A stored item as a draft row, its name box showing the reader's language
 * (M251/03). See `PantryDraftRow.nameOrigin` for how an untouched row saves.
 */
export function draftFromStored(item: LocalPantryItem, language: string): PantryDraftRow {
  const shownName = displayFoodName(item, language);
  return {
    key: item.id,
    name: shownName,
    nameOrigin: { storedName: item.name, shownName, nameTranslations: item.nameTranslations },
    amount: item.amount === null ? '' : String(item.amount),
    unit: item.unit,
    category: item.category,
  };
}

/**
 * A freshly read item as a draft row, carrying the reading's translations with
 * the entry for the language on screen pinned to the name the box shows.
 */
export function draftFromReading(
  item: PantryIdentification['items'][number],
  key: string,
  language: string,
): PantryDraftRow {
  return {
    key,
    name: item.name,
    nameOrigin: {
      storedName: item.name,
      shownName: item.name,
      nameTranslations: pinShownFoodName({ translations: item.translations, name: item.name, language }),
    },
    amount: item.amount === null ? '' : String(item.amount),
    unit: item.unit,
    category: item.category,
  };
}

/** The columns of the list, for its head and for every line in it. */
const PANTRY_ROW_GRID =
  'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2 px-3 md:grid-cols-[minmax(0,1fr)_6rem_10rem_2rem]';

/**
 * A field in the list. On a phone it is a box like every other field.
 *
 * FROM `md` THE LIST READS AS A LIST: a field shows its words and no box. Its
 * edge arrives when it can be used, a hairline on the three fields of the line
 * under the pointer, the full 3:1 edge on the field itself, and the focus line on
 * the one being typed in. A tablet has no pointer to rest, so there the hairline
 * is always drawn.
 */
const PANTRY_FIELD_CLASS =
  'md:border-transparent md:bg-transparent md:pointer-coarse:border-border md:group-hover:border-border md:hover:border-input md:focus-visible:border-ring md:aria-expanded:border-ring dark:md:bg-transparent';

/** An empty line, for "add a line". */
function blankRow(key: string): PantryDraftRow {
  return { key, name: '', amount: '', unit: null, category: 'other' };
}

/** The ref of a line somebody just asked for: the cursor goes into its name once, as the line appears. */
function focusNewLine(field: HTMLInputElement | null): void {
  field?.focus();
}

interface PantryLines {
  /** The newest line that asked for the cursor, or null. */
  focusKey: string | null;
  /** Adds an empty line at the top and puts the cursor in it: the button stands over the list. */
  addFirst: () => void;
  /** Adds an empty line at the end: the button stands under the list. */
  addLast: () => void;
}

/** The two ways to add a line by hand, shared by the stored list and the review of a reading. */
function usePantryLines({
  rows,
  onChange,
}: {
  rows: readonly PantryDraftRow[];
  onChange: (rows: PantryDraftRow[]) => void;
}): PantryLines {
  const nextKey = useRef(0);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const mint = (): string => {
    nextKey.current += 1;
    return `new-${nextKey.current}`;
  };
  return {
    focusKey,
    addFirst: () => {
      const key = mint();
      setFocusKey(key);
      onChange([blankRow(key), ...rows]);
    },
    addLast: () => onChange([...rows, blankRow(mint())]),
  };
}

function PantryRows({
  rows,
  onChange,
  lines,
  actions,
}: {
  rows: readonly PantryDraftRow[];
  onChange: (rows: PantryDraftRow[]) => void;
  lines: PantryLines;
  /** What finishes the list: save, and in a review also discard. */
  actions: ReactNode;
}): ReactElement {
  const { t } = useTranslation();

  const patch = (key: string, change: Partial<PantryDraftRow>): void =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  return (
    // ONE LIST, not a card a line. Nine cards with three labels each were three
    // phone screens of the words "Item", "Amount" and "Unit". The labels are
    // now the head of the list from `md`, and on a phone the hint in an empty
    // field; every field keeps its own label for a screen reader.
    //
    // A FIXED SHAPE, not a wrapping flex row. Wrapping put the unit select and
    // the delete button side by side in the middle of the card, so the button
    // that throws a line away moved with the width of the unit word beside it.
    // On a phone the name and the button share the first line, the amount and
    // its unit the second. From `md` the four of them are one line.
    //
    // THE CARD GROWS A FOOT from `md`: on a phone the list is the card and the
    // buttons stand under it, and in a wide window the buttons are the last row
    // of the same card, which stays on screen while a long list scrolls.
    <div className="space-y-3 md:space-y-0 md:border md:bg-card">
      {rows.length > 0 && (
        <Card data-slot="pantry-rows" className="md:border-0">
          <CardContent className="divide-y divide-border p-0">
            <div
              aria-hidden="true"
              className={cn(PANTRY_ROW_GRID, 'hidden py-2 text-xs font-medium text-muted-foreground md:grid')}
            >
              <span className="pl-3.25">{t('pantry.review.nameLabel')}</span>
              <span className="pr-3.25 text-right">{t('pantry.review.amountLabel')}</span>
              <span className="pl-3.25">{t('pantry.review.unitLabel')}</span>
            </div>
            {rows.map((row) => (
              <div key={row.key} className={cn(PANTRY_ROW_GRID, 'group grid py-3 md:py-1.5')}>
                <div className="col-span-2 col-start-1 row-start-1 min-w-0 md:col-span-1">
                  <Label htmlFor={`pantry-name-${row.key}`} className="sr-only">
                    {t('pantry.review.nameLabel')}
                  </Label>
                  <Input
                    id={`pantry-name-${row.key}`}
                    className={cn(PANTRY_FIELD_CLASS, 'text-ellipsis md:font-medium')}
                    placeholder={t('pantry.review.nameLabel')}
                    value={row.name}
                    ref={row.key === lines.focusKey ? focusNewLine : undefined}
                    onChange={(event) => patch(row.key, { name: event.target.value })}
                  />
                </div>
                <div className="col-start-1 row-start-2 min-w-0 md:col-start-2 md:row-start-1">
                  <Label htmlFor={`pantry-amount-${row.key}`} className="sr-only">
                    {t('pantry.review.amountLabel')}
                  </Label>
                  <Input
                    id={`pantry-amount-${row.key}`}
                    // An empty amount is an answer ("no amount", said beside it), so from `md` its hint waits for the cursor.
                    className={cn(
                      PANTRY_FIELD_CLASS,
                      'tabular-nums md:text-right md:not-focus:placeholder:text-transparent',
                    )}
                    inputMode="decimal"
                    placeholder={t('pantry.review.amountLabel')}
                    value={row.amount}
                    onChange={(event) => patch(row.key, { amount: event.target.value })}
                  />
                </div>
                <div className="col-span-2 col-start-2 row-start-2 min-w-0 md:col-span-1 md:col-start-3 md:row-start-1">
                  <Label htmlFor={`pantry-unit-${row.key}`} className="sr-only">
                    {t('pantry.review.unitLabel')}
                  </Label>
                  <Select
                    value={row.unit ?? NO_UNIT_VALUE}
                    onValueChange={(value) => patch(row.key, { unit: readUnitValue(value) })}
                  >
                    <SelectTrigger
                      id={`pantry-unit-${row.key}`}
                      className={cn('w-full', PANTRY_FIELD_CLASS, row.unit === null && 'md:text-muted-foreground')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_UNIT_VALUE}>{t('pantry.review.unitNone')}</SelectItem>
                      {PANTRY_UNITS.map((unit) => (
                        <SelectItem key={unit} value={unit}>
                          {t(`pantry.units.${unit}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="col-start-3 row-start-1 md:col-start-4"
                  aria-label={t('pantry.review.removeAria', { name: row.name })}
                  onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
                >
                  <BrandIcon name="trash" className="size-4 text-muted-foreground md:size-5" />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <Button type="button" variant="outline" className="w-full md:hidden" onClick={lines.addLast}>
        <BrandIcon name="add" className="h-4 w-4" />
        {t('pantry.review.addLine')}
      </Button>
      <div
        data-slot="pantry-actions"
        className="flex gap-2 pt-1 md:sticky md:bottom-0 md:z-10 md:flex-row-reverse md:border-t md:bg-card md:px-6 md:py-3"
      >
        {actions}
      </div>
    </div>
  );
}

/** "Add an item" in the toolbar over the list. A phone has the same button under the rows. */
function AddLineButton({ onClick, className }: { onClick: () => void; className?: string }): ReactElement {
  const { t } = useTranslation();
  return (
    <Button type="button" variant="outline" className={cn('max-md:hidden', className)} onClick={onClick}>
      <BrandIcon name="add" />
      {t('pantry.review.addLine')}
    </Button>
  );
}

////////////////////////////////////////////////////////////////////////////////
// The two arrivals
////////////////////////////////////////////////////////////////////////////////

/**
 * Which of the pantry's two ways in the connected AI server reads.
 *
 * A UNION, not two booleans: "reads neither" is `null`, the same as no AI at
 * all, and the list is then kept by hand.
 *
 * `photo` and `words` are two different tasks on the wire (`pantryImage`,
 * `pantryText`), and a server can run one and not the other. Only the way it
 * does not run is taken away: a person on a photo-only server still has the
 * camera, and one on a words-only server still has the keyboard.
 */
export type PantryIntakeWays = 'both' | 'photo' | 'words';

/**
 * Which ways in a server reads, or `null` when it reads neither.
 *
 * PURE, so the decision is a unit test and not a branch in the route.
 */
export function pantryIntakeWays(capabilities: ProviderCapabilities): PantryIntakeWays | null {
  const canReadPhoto = taskSupported(capabilities, 'pantryImage');
  const canReadWords = taskSupported(capabilities, 'pantryText');
  if (canReadPhoto && canReadWords) return 'both';
  if (canReadPhoto) return 'photo';
  if (canReadWords) return 'words';
  return null;
}

/**
 * The key of the line under the pantry's heading. One key per way in, because
 * "Photograph a shelf" is false on a server with no photo reading and "write
 * the list" is false on one with no word reading, and a sentence built from
 * parts could not be reordered by a translator.
 */
export function pantryLeadKey({
  intakeWays,
  hasStoredItems,
}: {
  intakeWays: PantryIntakeWays;
  hasStoredItems: boolean;
}): string {
  const base = hasStoredItems ? 'pantry.lead' : 'pantry.empty';
  if (intakeWays === 'both') return base;
  return intakeWays === 'photo' ? `${base}Photo` : `${base}Words`;
}

/**
 * The strip a person hands the pantry an intake with: both ways in, or the one
 * the server reads. "Photo", not the diary's "Plate photo": this camera reads a
 * shelf.
 */
function PantryComposer({ intakeWays }: { intakeWays: PantryIntakeWays }): ReactElement {
  const { t } = useTranslation();
  if (intakeWays === 'photo') {
    return (
      <IntakeComposer
        variant="photoOnly"
        layout="row"
        className="md:w-auto"
        scanTo="/pantry"
        photoLabel={t('launcher.photo')}
      />
    );
  }
  if (intakeWays === 'words') {
    return (
      <IntakeComposer
        variant="wordsOnly"
        className="md:w-75"
        describeTo={PANTRY_DESCRIBE_HREF}
        label={t('pantry.composerLabel')}
      />
    );
  }
  return (
    <IntakeComposer
      layout="row"
      className="md:w-auto"
      describeTo={PANTRY_DESCRIBE_HREF}
      scanTo="/pantry"
      label={t('pantry.composerLabel')}
      photoLabel={t('launcher.photo')}
    />
  );
}

/**
 * The stored list, its composer and the recipes door.
 *
 * PRESENTATIONAL AND PROP-DRIVEN, exported so a test can render every state
 * including the disabled door. An empty pantry gets the composer and one
 * sentence: a dashed empty box would be a container drawn around nothing, and
 * the composer already says what to do about it.
 */
export function PantryList({
  rows,
  onChange,
  onSave,
  isSaving,
  hasStoredItems,
  intakeWays,
  isPantryOpen = true,
  intakeNote = null,
  alert = null,
}: {
  rows: readonly PantryDraftRow[];
  onChange: (rows: PantryDraftRow[]) => void;
  onSave: () => void;
  isSaving: boolean;
  /** Anything that went wrong on the last save, rendered above the list. Null on an ordinary render. */
  alert?: ReactNode;
  /**
   * Whether the STORE holds anything, which is what the recipes door asks.
   *
   * Not `rows.length > 0`: a person who has just typed a line has not saved it
   * yet, and a door that opened on unsaved text would take them to recipes
   * built from a pantry the recipe screen cannot see.
   */
  hasStoredItems: boolean;
  /**
   * Which ways in the connected AI server reads (`pantryIntakeWays`). `null`
   * is no AI, or a server that reads neither: no composer, the list by hand.
   *
   * REQUIRED, with no default. A default of `'both'` would compile at every
   * call site and keep offering a way in the server has said it cannot run,
   * which is the confusing failure this prop exists to end.
   */
  intakeWays: PantryIntakeWays | null;
  /** What an AI would add, and the way to one. Drawn over the list, and only when `intakeWays` is null. */
  intakeNote?: ReactNode;
  /**
   * `false` when the plan does not include the pantry scan (M2/05). The AI
   * composer is replaced by the closed-feature note; the stored list, its
   * manual editing and the recipes door stay exactly as they are. Defaults open
   * so every other caller, and every instance with no plans, is unchanged.
   */
  isPantryOpen?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const lines = usePantryLines({ rows, onChange });
  const lead =
    isPantryOpen && intakeWays !== null ? t(pantryLeadKey({ intakeWays, hasStoredItems })) : t('pantry.leadClosed');
  // A CLOSED PLAN KEEPS THE LIST BY HAND, EMPTY OR NOT: with no scan to
  // start a list from, the rows and their add line are the only way in. With no
  // AI the empty shelf asks for its first line, and that line opens the list.
  const hasList = hasStoredItems || !isPantryOpen || rows.length > 0;

  if (!hasList) {
    return (
      <PageColumn data-slot="pantry-page" width="full" className="space-y-4 md:space-y-8">
        {alert}
        {/* THE EMPTY SHELF. A phone says it in one line over the composer. From `md` the page has a whole window
            to fill, so the same line and the same composer stand in the panel every empty page has (`EmptyPanel`,
            DESIGN.md section 6). */}
        <section className="space-y-4 md:flex md:min-h-88 md:items-center md:gap-8 md:space-y-0 md:border md:bg-card md:p-12">
          <IconTile name="pantry" size="lg" className="max-md:hidden" />
          <div className="min-w-0 flex-1 space-y-4 md:space-y-6">
            <div className="md:space-y-2">
              <h2 className="text-xl font-semibold tracking-tight max-md:hidden">{t('pantry.door.title')}</h2>
              <p className="text-sm text-muted-foreground md:max-w-[52ch] md:text-base md:leading-relaxed">{lead}</p>
            </div>
            {intakeWays === null ?
              <>
                <Button type="button" size="lg" className="max-md:w-full" onClick={lines.addFirst}>
                  <BrandIcon name="add" />
                  {t('pantry.review.addLine')}
                </Button>
                {intakeNote}
              </>
            : <PantryComposer intakeWays={intakeWays} />}
          </div>
        </section>
        {/* THE DOOR TO THE RECIPES (spec 04), shut while the pantry is empty,
            and shut means it does not navigate: a `Link` with `aria-disabled`
            still follows its href, so the empty state renders a `span` with no
            href at all rather than a link that looks refused and then goes
            anyway. From `md` the empty page asks for one thing only. */}
        <span
          aria-disabled="true"
          className="-my-3 inline-flex min-h-11 cursor-not-allowed items-center gap-1 py-3 text-sm font-medium text-muted-foreground md:hidden"
        >
          {t('pantry.recipes.link')}
        </span>
      </PageColumn>
    );
  }

  return (
    <PageColumn data-slot="pantry-page" width="full" className="space-y-4 md:space-y-8">
      {alert}
      <div className="space-y-4">
        <div className="space-y-2">
          <p className={PAGE_LEAD_CLASS}>{lead}</p>
          {intakeWays === null && intakeNote}
        </div>
        {/* ONE TOOLBAR FROM `md`: every way to put something on the shelf, at one height. */}
        <div className="md:flex md:flex-wrap md:items-center md:gap-2">
          {intakeWays !== null && (
            <FeatureGate feature="pantry" isOpen={isPantryOpen}>
              <PantryComposer intakeWays={intakeWays} />
            </FeatureGate>
          )}
          <AddLineButton onClick={lines.addFirst} className="md:h-10" />
        </div>
      </div>
      <PageSplit
        phoneOrder="main-first"
        className="gap-5"
        main={
          <PantryRows
            rows={rows}
            onChange={onChange}
            lines={lines}
            actions={
              <Button type="button" className="flex-1 md:flex-none" onClick={onSave} disabled={isSaving}>
                {isSaving ? t('pantry.review.saving') : t('pantry.review.saveList')}
              </Button>
            }
          />
        }
        aside={<RecipesDoor hasStoredItems={hasStoredItems} />}
      />
    </PageColumn>
  );
}

/**
 * The door to the recipes (spec 04): a line of text under the list on a phone,
 * and from `md` a card that says what is behind it.
 *
 * Shut while the store holds nothing, and shut means it does not navigate: a
 * `Link` with `aria-disabled` still follows its href, so that state renders a
 * `span` with no href at all.
 */
function RecipesDoor({ hasStoredItems }: { hasStoredItems: boolean }): ReactElement {
  const { t } = useTranslation();
  return (
    <section className="flex md:items-center md:justify-between md:gap-6 md:border md:bg-card md:p-(--card-pad) min-[75rem]:flex-col min-[75rem]:items-stretch min-[75rem]:gap-4">
      <div className="space-y-1 max-md:hidden">
        <h2 className="text-lg font-semibold tracking-tight">{t('recipes.title')}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{t('recipes.lead')}</p>
      </div>
      {hasStoredItems ?
        <Link to={PANTRY_RECIPES_HREF} className={cn(RECIPES_DOOR_CLASS, RECIPES_DOOR_OPEN_CLASS)}>
          {t('pantry.recipes.link')}
        </Link>
      : <span
          aria-disabled="true"
          className={cn(RECIPES_DOOR_CLASS, 'cursor-not-allowed text-muted-foreground md:border-border md:bg-muted/50')}
        >
          {t('pantry.recipes.link')}
        </span>
      }
    </section>
  );
}

/** A text link with a thumb's height on a phone, and the outline button's shape from `md`. */
const RECIPES_DOOR_CLASS =
  '-my-3 inline-flex min-h-11 items-center gap-1 py-3 text-sm font-medium md:my-0 md:h-9 md:min-h-0 md:shrink-0 md:justify-center md:border md:px-4 md:py-0';

const RECIPES_DOOR_OPEN_CLASS =
  'text-primary underline-offset-4 hover:underline md:border-muted-foreground/45 md:bg-background md:text-foreground md:hover:bg-accent md:hover:no-underline';

/**
 * The review form for a fresh reading: the same rows, with confirm and cancel.
 *
 * Cancel is not "undo": nothing has been written, so it simply throws the
 * reading away and the stored list is exactly as it was. That is why it says
 * discard rather than cancel, and why it costs no confirmation dialog.
 */
export function PantryReview({
  rows,
  onChange,
  onConfirm,
  onDiscard,
  isSaving,
  notes,
  alert = null,
}: {
  rows: readonly PantryDraftRow[];
  onChange: (rows: PantryDraftRow[]) => void;
  onConfirm: () => void;
  onDiscard: () => void;
  isSaving: boolean;
  /** Anything the model said about the reading as a whole, or null. */
  notes: string | null;
  /**
   * Anything that went wrong on the last save, rendered above the rows.
   *
   * The reading STAYS ON SCREEN behind it: a store write that failed has
   * thrown nothing away, and a screen that fell back to the stored list would
   * lose a reading the person has already paid for and corrected.
   */
  alert?: ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  const lines = usePantryLines({ rows, onChange });
  return (
    // A reading column, not the full frame: the name and its amount are checked as one line, so they stand close.
    <PageColumn data-slot="pantry-page" width="reading" className="space-y-4">
      {alert}
      <div className="md:flex md:items-end md:justify-between md:gap-6">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">{t('pantry.review.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('pantry.review.lead')}</p>
        </div>
        <AddLineButton onClick={lines.addFirst} className="md:shrink-0" />
      </div>
      {notes !== null && <p className="text-xs text-muted-foreground">{notes}</p>}
      <PantryRows
        rows={rows}
        onChange={onChange}
        lines={lines}
        actions={
          <>
            <Button type="button" className="flex-1 md:flex-none" onClick={onConfirm} disabled={isSaving}>
              {isSaving ? t('pantry.review.saving') : t('pantry.review.confirm')}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="flex-1 md:flex-none"
              onClick={onDiscard}
              disabled={isSaving}
            >
              {t('pantry.review.discard')}
            </Button>
          </>
        }
      />
    </PageColumn>
  );
}

////////////////////////////////////////////////////////////////////////////////
// The route
////////////////////////////////////////////////////////////////////////////////

/** What the screen is doing right now. One value, so "reading" and "failed" cannot both be true. */
type PantryPhase =
  | { kind: 'list' }
  | { kind: 'reading'; subject: 'photo' | 'text' }
  | { kind: 'review'; subject: 'photo' | 'text'; notes: string | null }
  // `retry`: the intake to send again, or null where a second try cannot help.
  | { kind: 'failed'; retry: ScanHandoff | null; message: string; isFeatureClosed: boolean };

export default function Pantry({ loaderData }: Route.ComponentProps): ReactElement {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const effective = useEffectiveAiSettings(loaderData.settings);
  // WHY THERE IS NO AI, for the line over the list. Read only when there is none.
  const { door } = useAiIntake();
  const { isResuming } = useSyncSession();
  // THE PANTRY SCAN'S GATE (M2/05). A person on their OWN key is never gated
  // (`source: 'stored'`), and the answer is taken once the connection is known
  // so that fact is in it. The stored list is not behind this gate.
  const pantryGate = useFeatureGate('pantry', {
    isReady: effective !== null,
    isOwnKey: effective?.source === 'stored',
  });
  const plansAvailable = hasPlansDoor(useServerInstance());
  // WHAT THE CONNECTED SERVER SAYS IT RUNS. Full for every provider that is
  // not a self-hosted server, and settled at once for all of them.
  const providerCapabilities = useProviderCapabilities(effective);
  const [stored, setStored] = useState<LocalPantryItem[]>(loaderData.items);
  const [rows, setRows] = useState<PantryDraftRow[]>(() =>
    loaderData.items.map((item) => draftFromStored(item, i18n.language)),
  );
  const [phase, setPhase] = useState<PantryPhase>({ kind: 'list' });
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Holds the freshest reader so the hand-off effect below can run it without
  // re-subscribing every render, the same pair `/scan` uses.
  const readRef = useRef<(handoff: ScanHandoff) => void>(() => {});

  const effectiveRef = useRef(effective);
  effectiveRef.current = effective;

  useEffect(() => {
    readRef.current = (handoff: ScanHandoff) => {
      const subject = handoff.kind === 'photo' ? 'photo' : 'text';
      const settings = effectiveRef.current;
      // NO CONNECTION, so nothing was spent and nothing can be: the screen
      // stays on the list, which says that an AI is missing, and the intake is
      // dropped rather than parked for later.
      if (settings === null) return;
      setPhase({ kind: 'reading', subject });
      void (async () => {
        const result = await readPantry({
          handoff,
          effective: settings,
          language: toLanguageCode(i18n.language),
          failedMessage: t('pantry.errors.failed'),
          unreadableMessage: t('scan.errors.provider.unreadable'),
          notPreparedMessage: t('scan.errors.photo.notPrepared'),
        });
        if (!result.ok) {
          setPhase({
            kind: 'failed',
            retry: result.canRetry ? handoff : null,
            message: result.error,
            isFeatureClosed: result.isFeatureClosed === true,
          });
          return;
        }
        if (result.identification.items.length === 0) {
          setPhase({
            kind: 'failed',
            retry: null,
            message: t('pantry.errors.nothingFound'),
            isFeatureClosed: false,
          });
          return;
        }
        setRows(
          result.identification.items.map((item, index) => draftFromReading(item, `read-${index}`, i18n.language)),
        );
        setPhase({ kind: 'review', subject, notes: result.identification.notes ?? null });
      })();
    };
  });

  // THE HAND-OFF, taken on every ARRIVAL rather than once on mount.
  //
  // This screen is the one place that hands an intake to ITSELF: the composer
  // on it points its camera at `/pantry`, so a photograph taken here arrives
  // through a navigation to the route that is already mounted, and a
  // mount-only effect never runs again. The photo was then held forever and
  // the screen sat on its empty list as if nothing had been taken, which is
  // what `tests/e2e/pantry-to-recipe.spec.ts` walks.
  //
  // `location.key` is new for every navigation, including one to the same URL,
  // so it is the arrival itself. Nothing can be read twice: `takeIntakeHandoff`
  // empties the slot as it reads, so a re-render, a revalidation or a
  // StrictMode double-effect all find it empty and no intake is re-charged.
  useEffect(() => {
    const handed = takeIntakeHandoff();
    if (handed === null) return;
    readRef.current(handed);
  }, [location.key]);

  const save = useCallback(
    async (path: PantryCapturePath): Promise<void> => {
      setIsSaving(true);
      setSaveError(null);
      try {
        // ONE WRITE, and what it contains depends on where the rows came from:
        // a reading ADDS to the shelf, the list IS the shelf. See `nextPantry`.
        const written = await replaceLocalPantry(nextPantry({ stored, rows, path, now: Date.now() }));
        setStored(written);
        setRows(written.map((item) => draftFromStored(item, i18n.language)));
        trackPantryCaptured(path);
        // The pantry's own signal, on the ONE write this screen performs and
        // after it succeeded: the catch below is the failed save (M235/04).
        await noteActivity({ signal: 'pantry.edit', now: Date.now() });
        setPhase({ kind: 'list' });
      } catch {
        // THE ROWS STAY EXACTLY WHERE THEY ARE. A store write that failed threw
        // nothing away, so the phase is untouched and the person can press the
        // button again; a screen that silently returned to the list would look
        // like it had saved.
        setSaveError(t('pantry.errors.saveFailed'));
      } finally {
        setIsSaving(false);
      }
    },
    [rows, stored, t, i18n.language],
  );

  /** The last save's failure, or null. Rendered above whichever surface is showing. */
  const saveAlert =
    saveError === null ? null : <IntakeFailureAlert title={t('pantry.errors.title')}>{saveError}</IntakeFailureAlert>;

  // THE LIST, THE SAME ONE ON EVERY PATH BELOW: with an AI, without one, and under a failed reading.
  const drawList = (intake: { ways: PantryIntakeWays | null; note?: ReactNode }): ReactElement => (
    <PantryList
      rows={rows}
      onChange={setRows}
      onSave={() => void save('manual')}
      isSaving={isSaving}
      hasStoredItems={stored.length > 0}
      intakeWays={intake.ways}
      intakeNote={intake.note}
      isPantryOpen={pantryGate.isOpen}
      alert={saveAlert}
    />
  );

  // NO AI IS NOT NO PANTRY. The list is the person's own data and needs none,
  // so it is drawn with the line that says what an AI would add. A session
  // that is still being reopened looks the same as no AI for a moment, so the
  // screen waits for it.
  if (effective === null) {
    if (isResuming) return <ScanLoading />;
    return drawList({
      ways: null,
      note: (
        <NoAiIntakeNotice
          door={door}
          byokMessage={t('pantry.needsProvider')}
          byokLinkLabel={t('add.aiIntake.connect')}
          byokHref="/settings/ai"
        />
      ),
    });
  }

  if (phase.kind === 'reading') {
    return (
      <output
        className="mx-auto block max-w-2xl py-16 text-center text-sm text-muted-foreground md:mx-0 md:max-w-none md:border md:bg-card md:py-36"
        aria-live="polite"
      >
        {t('pantry.reading')}
      </output>
    );
  }

  if (phase.kind === 'review') {
    return (
      <PantryReview
        rows={rows}
        onChange={setRows}
        onConfirm={() => void save(phase.subject)}
        onDiscard={() => {
          setRows(stored.map((item) => draftFromStored(item, i18n.language)));
          setPhase({ kind: 'list' });
        }}
        isSaving={isSaving}
        notes={phase.notes}
        alert={saveAlert}
      />
    );
  }

  // A READING IN FLIGHT OR UNDER REVIEW is the person's own work and is never
  // taken away by what a server says afterwards, so both are answered above.
  // Only the two screens that OFFER a way in (the list, and the list under a
  // failure) are gated.
  //
  // NOT YET ANSWERED: the loading screen the route arrived on, so the card or
  // the list is drawn once and nothing moves when the answer lands. Settled at
  // once for every provider that is not asked, and bounded by the probe's
  // timeout for one that is.
  if (!providerCapabilities.settled) return <ScanLoading />;
  const intakeWays = pantryIntakeWays(providerCapabilities.capabilities);
  // THE SERVER READS NEITHER A PHOTO NOR WORDS: the same list by hand, with a
  // line that says so in the place of the composer.
  if (intakeWays === null) {
    return drawList({
      ways: null,
      note: (
        <TaskUnsupportedNotice
          message={t('intakeUnsupported.pantry')}
          linkLabel={t('intakeUnsupported.choose')}
          href="/settings/ai"
        />
      ),
    });
  }

  if (phase.kind === 'failed') {
    const { retry } = phase;
    return (
      <PageColumn data-slot="pantry-page" width="full" className="space-y-4 md:space-y-6">
        {/* THE CORE'S REFUSAL OF A CLOSED FEATURE takes the error slot's place
            with the same note the gate draws (M2/05). */}
        {phase.isFeatureClosed ?
          <ClosedFeatureNote feature="pantry" hasPlansLink={plansAvailable} />
        : <IntakeFailureAlert
            title={t('pantry.errors.title')}
            onRetry={retry === null ? undefined : () => readRef.current(retry)}
          >
            {phase.message}
          </IntakeFailureAlert>
        }
        {drawList({ ways: intakeWays })}
      </PageColumn>
    );
  }

  return drawList({ ways: intakeWays });
}
