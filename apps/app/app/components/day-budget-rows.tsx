/**
 * The budget rows themselves: a stack of "label, headline, meter" rows that
 * replaced the diary hero's ring gauges.
 *
 * Presentational only: every string and every number arrives already
 * formatted from `#app/lib/day-budget-rows`, which is where the wording is
 * pinned by a unit test. This file owns three things and nothing else: the
 * colour of the status dot per metric, the meter, and the accessible reading
 * of a row. The row's SHAPE is the shared data-row recipe in
 * `#app/components/list-row`, so a budget row and a macro figure are visibly
 * the same kind of object.
 *
 * Two rules are load-bearing:
 *
 * 1. **Colour never carries meaning alone.** Every row states its metric in
 *    words; the status dot and the meter fill are the only coloured elements, and
 *    the headline text stays `text-foreground` unless the day is over a
 *    ceiling (amber, never destructive) or a floor is reached (brand, with a
 *    check mark beside it, so the state survives greyscale).
 * 2. **The meter is decoration; the `progress` element is the fact.** Assistive
 *    tech reads the real, unclamped figures, so a day at 62 of 50 g reports as
 *    "62 of 50" rather than silently capping at the ceiling, exactly as
 *    `RingProgress` does for the gauge this replaced.
 */
import { useTranslation } from 'react-i18next';
import { Link } from '#app/components/link';
import { BrandIcon } from '#app/components/brand-icons';
import { Figures } from '#app/components/figures';
import type { AnimatedHeadlines, BudgetFigure, DayBudgetRow, DayBudgetRowKey } from '#app/lib/day-budget-rows';
import { buildLedgerStatus } from '#app/lib/day-hero-lead';
import {
  DATA_ROW_CLASS,
  DATA_ROW_DOT_CLASS,
  DATA_ROW_LABEL_CLASS,
  DATA_ROW_VALUE_CLASS,
} from '#app/components/list-row';
import { cn } from '#app/lib/utils';

/**
 * The status dot and meter fill per metric. Net carbs and calories are the two
 * BUDGETS and share the brand colour, as their rings did; protein, fat and
 * fiber take the same macro tokens the ratio bar and the macro grid use, so a
 * row and its slice of that bar are visibly the same thing.
 */
export const ROW_FILL_CLASS = {
  netCarbs: 'bg-primary',
  calories: 'bg-primary',
  protein: 'bg-macro-protein',
  fat: 'bg-macro-fat',
  fiber: 'bg-macro-fiber',
} satisfies Record<DayBudgetRowKey, string>;

/**
 * The meter track: a lighter step of the row's own fill rather than a neutral
 * grey, so an empty meter still says which metric it belongs to. Protein, fat
 * and fiber sit a little heavier than the brand pair because their tokens are
 * less saturated at low opacity.
 */
export const ROW_TRACK_CLASS = {
  netCarbs: 'bg-primary/15',
  calories: 'bg-primary/15',
  protein: 'bg-macro-protein/20',
  fat: 'bg-macro-fat/20',
  fiber: 'bg-macro-fiber/20',
} satisfies Record<DayBudgetRowKey, string>;

/**
 * The small chip that says where a target came from: "Reference" or
 * "Calculated". Inter in sentence case, the face of the label it stands beside
 * (operator, 2026-12-24); it was mono small caps, a second face in the line.
 * The catalogs hold the words in lower case, for the sentence they also appear
 * in, so the capital is drawn here.
 */
const TARGET_TAG_CLASS =
  'inline-block bg-muted px-1 text-xs leading-tight text-muted-foreground first-letter:uppercase md:px-1.5 md:leading-[18px]';

/**
 * The chip in the stack of filled rows, on the card's own ground because the
 * row is already `bg-muted`.
 *
 * It has a cell of its own on the sub-line row. Inside the label cell a German
 * or Turkish label pushed it on to a second line, and the row was 22 px taller
 * on some days than on others.
 */
const REFERENCE_TAG_CLASS = cn(
  TARGET_TAG_CLASS,
  'col-start-1 row-start-2 min-w-0 justify-self-start bg-card md:bg-muted',
);

/** The same footnote where it is a whole request and a link: quiet words, never a chip of two lines. */
const TARGET_REQUEST_CLASS = 'text-xs leading-tight text-muted-foreground first-letter:uppercase';

/**
 * The tag beside a reference row's label.
 *
 * An ordinary default says one word, "reference", and is not actionable: there
 * is no fiber goal field to send anyone to. A default that fell back for a
 * missing due or birth date IS actionable, so it names the date it wants and
 * links to the life-phase page where that date is entered (M215 spec 01 moved
 * both dates off the targets page). Same size, same weight:
 * the tag is a footnote either way, never an alarm.
 */
export function ReferenceTag({ row, className = REFERENCE_TAG_CLASS }: { row: DayBudgetRow; className?: string }) {
  const { t } = useTranslation();
  if (!row.referenceDateMissing) {
    return (
      <span data-slot="target-tag" className={className}>
        {t('diary.drilldown.referenceTag')}
      </span>
    );
  }

  const key =
    row.missingReferenceDate === 'birth-date' ?
      'diary.drilldown.referenceTagBirthDateMissing'
    : 'diary.drilldown.referenceTagDateMissing';
  return (
    <Link
      to="/settings/life-phase"
      data-slot="target-tag"
      className={cn(className, 'underline underline-offset-2 hover:text-foreground')}
    >
      {t(key)}
    </Link>
  );
}

/**
 * The headline to paint for a row: the tweened string when the caller is
 * animating that metric, and the settled one otherwise. Only the two budget
 * rows can animate, because a floor row has no single figure to count toward.
 */
function headlineFor(row: DayBudgetRow, animated: AnimatedHeadlines | null): string {
  if (animated === null) return row.headline;
  if (row.key === 'netCarbs') return animated.netCarbs ?? row.headline;
  if (row.key === 'calories') return animated.calories ?? row.headline;
  return row.headline;
}

/**
 * One row, on the shared data-row recipe (`#app/components/list-row`): a label,
 * a figure and a status dot on a quiet filled row, which is the signature shape
 * of lowcarbcheck.org's own data pages (M243 spec 05a).
 *
 * THREE COLUMNS AND TWO GRID ROWS, not the recipe's plain flex line. The recipe
 * describes a row that states one figure; a budget row states a figure AND how
 * far through its budget the day is, so the caption and the optional reference
 * tag get a second line under it. Column 1 is the label and the tag, column 2
 * the figure and its caption, column 3 the dot, which spans both lines and
 * closes the row exactly as it does in `CarbCheck.tsx`.
 *
 * THE METER IS THE ROW'S FOOT, not a line of its own. It used to be a third
 * grid row, 8 px of track plus two gaps, on all five rows of a card that
 * already filled four fifths of the phone. Drawn as a fill along the bottom
 * edge of the row it costs no height at all, and `inset-x-0` keeps it the same
 * length in every row whatever the number beside it says: sizing it to a column
 * gave the rows tracks of 143, 164, 154, 143 and 154 px in one card, which the
 * mobile audit caught and `mobile-diary.spec.ts` now pins.
 *
 * A row with no target draws NO track: an empty one would read as a goal
 * sitting at zero percent, which is a different and wrong statement. Its
 * caption says "no target set" in words instead.
 */
function BudgetRow({ row, animated }: { row: DayBudgetRow; animated: AnimatedHeadlines | null }) {
  const { t } = useTranslation();
  const isOver = row.tone === 'over';
  const isMet = row.tone === 'met';
  const fillClass = isOver ? 'bg-accent-amber' : ROW_FILL_CLASS[row.key];
  // A target always brings a progress text with it today, so the third state
  // (a track with nothing to caption it) is unreachable from the formatter.
  // It is still rendered as a blank line of the same height, because this
  // component takes any `DayBudgetRow` and a shorter row would break the grid.
  const noTargetText = row.fraction === null ? t('diary.drilldown.noTarget') : null;
  const subline = row.progressText ?? noTargetText;

  return (
    <li
      className={cn(
        DATA_ROW_CLASS,
        'relative grid grid-cols-[minmax(0,1fr)_auto_auto] gap-y-0.5 overflow-hidden p-2',
        // On a desktop card the fill made a stack of boxes in a box: the meter alone closes the row there.
        'md:grid-cols-[minmax(0,1fr)_auto] md:bg-transparent md:p-0 md:pb-3',
      )}
      data-slot="budget-row"
      data-metric={row.key}
    >
      {/*
        A German label beside the reference tag overflowed at a large font: it
        lost its tail to an ellipsis, or collapsed to nothing. The tag has its
        own cell on the second line, so the label owns the width of column 1
        and the word itself wraps rather than being clipped.
      */}
      <span className={cn(DATA_ROW_LABEL_CLASS, 'col-start-1 row-start-1 min-w-0 break-words')}>{row.label}</span>
      <span
        className={cn(
          DATA_ROW_VALUE_CLASS,
          // The headline is a phrase ("up to 24.9 g more"), so it is Inter like the label.
          'col-start-2 row-start-1 flex shrink-0 items-center gap-1.5 text-right font-body leading-tight',
          // Over-goal is amber and only amber: the day describes the food,
          // never the person (DESIGN.md §2b).
          isOver ? 'text-accent-amber'
          : isMet ? 'text-primary'
          : 'text-foreground',
        )}
      >
        {headlineFor(row, animated)}
        {isMet && <BrandIcon name="check" className="h-4 w-4 shrink-0" />}
      </span>
      {/*
        The dot closes the row and spans both lines, so it stays centred
        against the pair. It carries the metric's own colour, and amber once
        the day is over, which is never the only cue: the label names the
        metric and the caption states the figures.
      */}
      <span
        className={cn(DATA_ROW_DOT_CLASS, 'col-start-3 row-span-2 row-start-1 self-center md:hidden', fillClass)}
        aria-hidden="true"
      />

      {row.fraction !== null && (
        <div
          data-slot="budget-track"
          className={cn('absolute inset-x-0 bottom-0 h-1.5 overflow-hidden md:h-1', ROW_TRACK_CLASS[row.key])}
        >
          <div
            className={cn('h-full motion-safe:transition-[width] motion-safe:duration-500', fillClass)}
            style={{ width: `${row.fraction * 100}%` }}
          />
        </div>
      )}

      {row.targetSource === 'default' && <ReferenceTag row={row} />}
      {/*
        A DERIVED target is neither a goal the person typed in nor a population
        reference, so it wears its own footnote saying where the figure came
        from. Same size and same weight as the reference tag, and never a link:
        the numbers it is built from are already three separate fields on the
        targets page, so there is no one place to send anyone.
      */}
      {row.targetSource === 'derived' && (
        <span data-slot="target-tag" className={REFERENCE_TAG_CLASS}>
          {t('diary.drilldown.derivedTag')}
        </span>
      )}

      <span
        data-slot="budget-subline"
        aria-hidden={subline === null ? true : undefined}
        className="col-start-2 row-start-2 justify-self-end text-right text-xs text-muted-foreground tabular-nums"
      >
        {subline ?? '\u00a0'}
      </span>

      {/*
        The semantics live on a real element, not on the meter above: the same
        split `RingProgress` makes, and for the same reason. A row with no
        target has nothing to report progress against, so it states its
        sentence instead of inventing a maximum for it.
      */}
      <RowSemantics row={row} />
    </li>
  );
}

/**
 * The fact half of a row: a real `progress` element with the unclamped
 * figures, or the row's sentence when there is no target to report against.
 * Shared by both layouts, so neither can drift from the other in what
 * assistive tech hears.
 */
export function RowSemantics({ row }: { row: DayBudgetRow }) {
  if (row.target === null) return <span className="sr-only">{row.srLabel}</span>;
  return (
    <progress
      className="sr-only"
      value={Math.round(row.consumed)}
      max={Math.round(row.target)}
      aria-label={row.srLabel}
    />
  );
}

/** A meter fill, amber once the row is over, the metric's own colour otherwise. */
function fillClassFor(row: DayBudgetRow): string {
  return row.tone === 'over' ? 'bg-accent-amber' : ROW_FILL_CLASS[row.key];
}

/** The figure's ink: amber over a ceiling, brand once a floor is reached, plain otherwise. */
function toneTextClass(row: DayBudgetRow): string {
  if (row.tone === 'over') return 'text-accent-amber';
  if (row.tone === 'met') return 'text-primary';
  return 'text-foreground';
}

/**
 * A meter on a neutral track, the lead view's recipe (layout D). The track is
 * `bg-muted` rather than a tint of the metric: in this layout the fill is the
 * one coloured thing on the line, so an empty track stays quiet.
 */
function LeadViewMeter({ row, heightClass }: { row: DayBudgetRow; heightClass: string }) {
  if (row.fraction === null) return null;
  return (
    <div data-slot="budget-track" aria-hidden="true" className={cn('overflow-hidden bg-muted', heightClass)}>
      <div
        className={cn('h-full motion-safe:transition-[width] motion-safe:duration-500', fillClassFor(row))}
        style={{ width: `${row.fraction * 100}%` }}
      />
    </div>
  );
}

/**
 * The footnote a target that is not the person's own carries: "reference" for
 * a population figure, the linked date request when the reference fell back,
 * "calculated" for the derived fat figure. Nothing for a goal they set.
 * Inline, beside the label, in the quiet list.
 */
function InlineTargetTag({ row }: { row: DayBudgetRow }) {
  const { t } = useTranslation();
  if (row.targetSource === 'default')
    return (
      <ReferenceTag
        row={row}
        className={row.referenceDateMissing ? cn(TARGET_REQUEST_CLASS, 'ms-2 inline-block') : INLINE_TAG_CLASS}
      />
    );
  if (row.targetSource === 'derived')
    return (
      <span data-slot="target-tag" className={INLINE_TAG_CLASS}>
        {t('diary.drilldown.derivedTag')}
      </span>
    );
  return null;
}

/** The chip after a label in the quiet list. `align-top` with the 1 px keeps the line as tall as a line with no chip. */
const INLINE_TAG_CLASS = cn(TARGET_TAG_CLASS, 'ms-2 mt-px align-top');

/**
 * The caption under the lead figure.
 *
 * With a target it is the row's own headline ("up to 24.9 g more", "12 g still
 * needed", "Reached"), tweened where the diary tweens it. A protein lead on
 * the reference intake says so in words, because that figure is not one the
 * person set. With NO target it says "No daily target" and links to the page
 * where one is set: the lead stays on the metric the person chose, and the
 * caption is the honest half of that choice.
 */
function LeadCaption({ row, headline }: { row: DayBudgetRow; headline: string }) {
  const { t } = useTranslation();
  if (row.target === null) {
    return (
      <Link
        to="/settings/nutrition"
        data-slot="budget-lead-no-target"
        className="inline-flex min-h-11 items-center text-xs text-primary underline-offset-4 hover:underline md:min-h-5 md:text-sm"
      >
        {t('diary.budget.leadNoTarget')}
      </Link>
    );
  }
  const isMet = row.tone === 'met';
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground md:text-sm">
      <span className={cn('inline-flex items-center gap-1', row.tone === 'default' ? undefined : toneTextClass(row))}>
        <Figures text={headline} />
        {isMet && <BrandIcon name="check" className="size-3.5 shrink-0" />}
      </span>
      {row.targetSource === 'default' &&
        (row.referenceDateMissing ?
          <ReferenceTag row={row} className={TARGET_REQUEST_CLASS} />
        : <span>{t('diary.budget.referenceTarget')}</span>)}
    </p>
  );
}

/**
 * The lead: the main goal's figure, large, with an 8 px meter and a quiet
 * caption (layout D, operator decision 2026-09-23).
 *
 * The big number is what the person ATE, set against the target in the small
 * suffix ("25.1 / 50 g"), and the caption says what that means ("up to 24.9 g
 * more"). The old row put the sentence big and the figure small, so the eye
 * met a different kind of phrase on every line; here the figure is the one
 * thing at that size.
 */
function BudgetLead({ row, headline, figure }: { row: DayBudgetRow; headline: string; figure: BudgetFigure }) {
  return (
    <div
      data-slot="budget-lead"
      data-metric={row.key}
      className="space-y-2 border-b pb-3 md:space-y-3 md:pb-4 md:@xl/day:border-b-0 md:@xl/day:pb-0"
    >
      <div>
        <p className="text-xs text-muted-foreground md:text-sm">{row.label}</p>
        <p
          className={cn(
            'mt-1 text-[2rem] font-semibold leading-tight font-mono tabular-nums md:mt-1.5 md:text-[2.5rem] md:leading-none',
            toneTextClass(row),
          )}
        >
          {figure.value}
          <span className="text-sm font-normal text-muted-foreground md:text-base"> {figure.suffix}</span>
        </p>
      </div>
      <LeadViewMeter row={row} heightClass="h-2" />
      <LeadCaption row={row} headline={headline} />
      <RowSemantics row={row} />
    </div>
  );
}

/**
 * One line of the quiet list under the lead: the label, the figure against
 * its target, and a 3 px meter across the full width. No hairline between the
 * lines: on this fill a hairline and an empty meter are the same grey, and a
 * row read as two rules. The meters separate the rows. No dot and no sentence:
 * the meter carries the colour, the figure carries the amount, and the
 * sentence each row used to print is still what assistive tech hears.
 *
 * A row with no target draws no meter, the same rule the older layout keeps.
 *
 * TOP ALIGNED, with the label set 1 px lower by hand. The label is Inter and the
 * figure is Victor Mono, whose baselines differ by 1 px at this size. Aligning
 * them with `items-baseline` made every row 1 px taller or shorter as the fonts
 * arrived, and the page under the list moved.
 */
function QuietRow({ row }: { row: DayBudgetRow }) {
  const isMet = row.tone === 'met';
  return (
    <li
      data-slot="budget-row"
      data-metric={row.key}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5 py-2 last:pb-0 md:gap-y-2 md:py-2.5 md:@xl/day:first:pt-0"
    >
      <span className="min-w-0 translate-y-px break-words text-sm">
        {row.label}
        <InlineTargetTag row={row} />
      </span>
      <span
        className={cn(
          'inline-flex items-center gap-1 text-right text-sm font-semibold font-mono tabular-nums',
          toneTextClass(row),
        )}
      >
        <span>
          {row.figure.value}
          <span className="text-xs font-normal text-muted-foreground"> {row.figure.suffix}</span>
        </span>
        {isMet && <BrandIcon name="check" className="size-3.5 shrink-0" />}
      </span>
      {row.fraction !== null && (
        <div className="col-span-2">
          <LeadViewMeter row={row} heightClass="h-[3px]" />
        </div>
      )}
      <RowSemantics row={row} />
    </li>
  );
}

/**
 * The meter in a ledger row: a 6 px bar in the metric's own colour on a tint of
 * it, amber once the row is over, and a thin dashed line where there is no
 * target. The dashed line sits in a box of the same height, so a row without a
 * target is as tall as one with, and an empty track is never drawn: it would
 * read as a goal sitting at zero percent.
 */
function LedgerMeter({ row }: { row: DayBudgetRow }) {
  if (row.fraction === null) {
    return (
      <div data-slot="budget-track-none" aria-hidden="true" className="flex h-1.5 items-center">
        <div className="w-full border-t-2 border-dashed border-border" />
      </div>
    );
  }
  return (
    <div data-slot="budget-track" aria-hidden="true" className={cn('h-1.5 overflow-hidden', ROW_TRACK_CLASS[row.key])}>
      <div
        className={cn('h-full motion-safe:transition-[width] motion-safe:duration-500', fillClassFor(row))}
        style={{ width: `${row.fraction * 100}%` }}
      />
    </div>
  );
}

/** The ink of a ledger status line: amber over a limit, brand once a floor is reached, quiet otherwise. */
function ledgerStatusClass(tone: DayBudgetRow['tone']): string {
  if (tone === 'over') return 'text-accent-amber';
  if (tone === 'met') return 'text-primary';
  return 'text-muted-foreground';
}

/**
 * One line of the Overview hero's ledger: label, meter, value over a status
 * line (layout F, 2026-10-11).
 *
 * THE THREE COLUMNS ARE FIXED, not sized by their content. Each row is its own
 * grid, so an `auto` column would give every row a different meter length, the
 * defect `mobile-diary.spec.ts` was written for. The label and value columns
 * are rems, the meter takes the rest, and a long German label wraps inside its
 * cell instead of pushing the meter. A row is 36 to 44 px tall.
 *
 * THE WIDER COLUMNS FOLLOW THE LEDGER'S OWN WIDTH, not the window's: beside a
 * main column it is 300 px wide on a 1440 px screen, and columns meant for a
 * wide page left the meter 30 px there.
 *
 * No status dot: the meter already carries the colour, and a dot beside it said
 * the same thing a second time. A reference or derived target keeps its small
 * tag beside the label, so a figure the person did not set is never mistaken
 * for one they did.
 */
function LedgerRow({ row }: { row: DayBudgetRow }) {
  const { t, i18n } = useTranslation();
  const status = buildLedgerStatus({ row, t, language: i18n.language });
  const isMet = status.tone === 'met';
  return (
    <li
      data-slot="budget-row"
      data-metric={row.key}
      /* From `md` the outer columns hold "Ballaststoffe" with its chip and "83,5 g verbleibend" on one line, so every
         row is as tall as the next. The meter pays for it. */
      className="grid min-h-9 grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-x-2.5 border-t px-3 py-1 first:border-t-0 @sm:grid-cols-[7.5rem_minmax(0,1fr)_6.5rem] @sm:gap-x-3 md:@lg:grid-cols-[10rem_minmax(0,1fr)_7.5rem]"
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 break-words text-sm md:gap-y-1 leading-tight text-muted-foreground">
        {row.label}
        <LedgerTag row={row} />
      </span>
      <LedgerMeter row={row} />
      <span className="min-w-0 text-right leading-tight font-mono tabular-nums">
        <span className="block text-sm font-semibold leading-tight text-foreground">
          {row.figure.value}
          <span className="text-xs font-normal text-muted-foreground"> {row.figure.suffix}</span>
        </span>
        <span
          data-slot="budget-status"
          className={cn(
            'inline-flex items-center gap-1 font-body text-xs leading-tight md:whitespace-nowrap',
            ledgerStatusClass(status.tone),
          )}
        >
          <Figures text={status.text} />
          {isMet && <BrandIcon name="check" className="size-3 shrink-0" />}
        </span>
      </span>
      {row.targetSource === 'default' && row.referenceDateMissing && (
        <ReferenceTag row={row} className={cn(TARGET_REQUEST_CLASS, 'col-span-3 pt-0.5')} />
      )}
      <RowSemantics row={row} />
    </li>
  );
}

/**
 * The tag after a ledger label: "reference" for a population figure,
 * "calculated" for the derived fat figure, nothing for a goal the person set.
 *
 * A reference that fell back for a missing date is NOT drawn here. Its words
 * are a whole request ("reference, add your due date") and a link, which would
 * wrap to three lines inside a label cell 88 px wide, so `LedgerRow` draws it
 * on a line of its own under the row.
 */
function LedgerTag({ row }: { row: DayBudgetRow }) {
  const { t } = useTranslation();
  if (row.targetSource === 'default' && !row.referenceDateMissing)
    return (
      <span data-slot="target-tag" className={TARGET_TAG_CLASS}>
        {t('diary.drilldown.referenceTag')}
      </span>
    );
  if (row.targetSource === 'derived')
    return (
      <span data-slot="target-tag" className={TARGET_TAG_CLASS}>
        {t('diary.drilldown.derivedTag')}
      </span>
    );
  return null;
}

/**
 * What the lead view needs beyond the rows: the tweened figure, when the
 * caller animates it. `null` paints the settled figure.
 */
export interface BudgetLeadView {
  animatedFigure: BudgetFigure | null;
}

/**
 * The day's budget rows.
 *
 * TWO LAYOUTS. With `lead`, the first row is the lead figure and the others
 * are a quiet list under it (layout D, the diary only). Without it, the stack
 * of filled rows below, unchanged, which the dashboard and catch-up keep.
 *
 * A STACK OF FILLED ROWS, not a divided list. The rows were hairline-separated
 * while they sat on the hero's own fill; each one carries the data-row recipe's
 * quiet fill now, and a divider between two filled blocks draws nothing anyone
 * can see. The separation is the gap.
 *
 * @param rows - the rows to draw, already in display order; with `lead`, the first one leads.
 * @param animatedHeadlines - tweened headlines for the two budget rows, or null where the caller does not animate (the dashboard does not).
 * @param lead - the lead view's extras, or null for the stack of filled rows.
 * @param density - `'ledger'` draws the rows as the Overview hero's compact ledger, one bordered block with hairline dividers, and the lead is drawn by the caller above it (`DayBudgetLead`). Only `/dashboard` passes it.
 */
export function DayBudgetRows({
  rows,
  animatedHeadlines = null,
  lead = null,
  density = 'default',
}: {
  rows: DayBudgetRow[];
  animatedHeadlines?: AnimatedHeadlines | null;
  lead?: BudgetLeadView | null;
  density?: 'default' | 'ledger';
}) {
  if (density === 'ledger') {
    return (
      <ul data-slot="budget-ledger" className="@container border bg-card">
        {rows.map((row) => (
          <LedgerRow key={row.key} row={row} />
        ))}
      </ul>
    );
  }
  if (lead !== null) {
    const [first, ...rest] = rows;
    if (first === undefined) throw new Error('DayBudgetRows was asked for a lead view with no rows');
    // NO FILL AND NO INSET. The hero card draws graph paper behind its head
    // band only (DESIGN.md section 5b): the lead figure stands on it, as the
    // Overview's does, and the paper has faded out where the rows start. A
    // tinted block here read as a second card inside the first.
    //
    // Where the diary's card is as wide as the page (a window under 1200 px),
    // the lead stands at the left and the rows at the right.
    return (
      <div
        data-slot="budget-lead-view"
        className="md:@xl/day:grid md:@xl/day:grid-cols-2 md:@xl/day:items-start md:@xl/day:gap-x-12"
      >
        <BudgetLead
          row={first}
          headline={headlineFor(first, animatedHeadlines)}
          figure={lead.animatedFigure ?? first.figure}
        />
        <ul>
          {rest.map((row) => (
            <QuietRow key={row.key} row={row} />
          ))}
        </ul>
      </div>
    );
  }
  return (
    <ul className="space-y-1 md:space-y-4">
      {rows.map((row) => (
        <BudgetRow key={row.key} row={row} animated={animatedHeadlines} />
      ))}
    </ul>
  );
}
