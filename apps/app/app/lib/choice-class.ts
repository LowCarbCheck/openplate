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
 * kinds of control.
 *
 * @param isSelected - whether this chip is the current answer.
 * @returns the full class list for a chip button.
 */
export function choiceChipClass(isSelected: boolean): string {
  return cn(
    'inline-flex min-h-11 items-center justify-center border px-4 py-2 text-xs font-medium transition-colors',
    isSelected ? CHOICE_PICKED_CLASS : CHOICE_IDLE_CLASS,
  );
}
