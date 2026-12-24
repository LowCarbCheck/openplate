import { FOCUS_RING_CLASS, FOCUS_RING_INSET_CLASS } from '#app/lib/focus-class';
import { cn } from '#app/lib/utils';

/**
 * How one option in a set looks, picked and not picked (2026-12-23).
 *
 * PICKED IS INK, NEVER TEAL. Teal is the colour of the thing to press next, and
 * a filled teal chip beside a filled teal button asked for two presses at once.
 * Ink says "this is what is set". Every chip, tab and range switch reads these
 * two strings, so one screen cannot mark a choice in black and another in teal.
 *
 * The picked string names its own hover, because a chip's quiet hover fill
 * under the picked words left light text on a light ground.
 */
export const CHOICE_PICKED_CLASS = 'border-foreground bg-foreground text-background hover:bg-foreground';

/** The hairline is stronger than `--border`: it is the only edge a choice has, and in dark `--border` is almost the ground. */
export const CHOICE_IDLE_CLASS = 'border-muted-foreground/45 bg-background text-foreground hover:bg-muted';

/**
 * A small chip in a row of answers: the fasting windows, the moods, the
 * answers in settings. One recipe, so two rows of chips never look like two
 * kinds of control. 44 px on a phone, 32 px from `md`.
 *
 * @param isSelected - whether this chip is the current answer.
 * @returns the full class list for a chip button.
 */
export function choiceChipClass(isSelected: boolean): string {
  return cn(
    'inline-flex min-h-11 items-center justify-center border px-4 py-2 text-xs font-medium transition-colors md:min-h-8 md:px-3 md:py-1 md:text-sm',
    FOCUS_RING_CLASS,
    isSelected ? CHOICE_PICKED_CLASS : CHOICE_IDLE_CLASS,
  );
}

/**
 * The frame of a two to four way switch (kcal or g, a range, kg or lb). From
 * `md` the frame with its segments is 36 px, the height of a button and a select,
 * so the three stand in one row. Add `grid grid-cols-*` for segments of one width.
 */
export const SEGMENTED_CLASS = 'inline-flex border bg-card p-0.5 md:p-px';

/**
 * One option inside `SEGMENTED_CLASS`: 44 px on a phone, 32 px from `md`.
 *
 * NO BORDER ON A SEGMENT. The frame is the only edge, and ink marks the option
 * that is set, so nothing changes size when it moves.
 *
 * @param isActive - whether this option is the one that is set.
 * @returns the full class list for a segment, a button or a link.
 */
export function segmentClass(isActive: boolean): string {
  return cn(
    'inline-flex min-h-11 min-w-11 items-center justify-center px-3 py-1 text-center text-xs font-medium transition-colors md:min-h-8 md:text-sm',
    FOCUS_RING_INSET_CLASS,
    isActive ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
  );
}
