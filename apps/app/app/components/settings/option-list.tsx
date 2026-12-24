/**
 * One question with a few answers, on a settings page: the eating style, the
 * main goal, the model of an AI provider, the way an agent signs in.
 *
 * On a phone each answer is a box of its own, a target for a thumb. From `md`
 * that was five full width boxes inside a box, so there the answers are ONE
 * list: hairlines that run to the card's edges, and a radio mark that says one
 * of them holds. The picked answer is ink, never teal (DESIGN.md section 2).
 *
 * The card's own padding is `--card-pad`, so the list works in a side column
 * too. It has to be a direct part of the padded box it stands in.
 */
import type { ReactElement } from 'react';

import { cn } from '#app/lib/utils';

export const OPTION_LIST_CLASS = 'flex flex-col gap-2 md:-mx-(--card-pad) md:gap-0 md:border-y md:border-border';

export function optionRowClass(isPicked: boolean): string {
  return cn(
    'flex cursor-pointer items-start gap-3 border p-3 text-left transition-colors',
    // Not `divide-y`: the row takes its own side borders away, and that rule
    // would take the hairline with them.
    'md:border-x-0 md:border-t-0 md:border-border md:px-(--card-pad) md:last:border-b-0',
    'has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-ring',
    isPicked ? 'border-foreground bg-muted/50' : 'hover:bg-muted/50',
  );
}

/** The mark of one answer. A true circle, so it may be round (DESIGN.md section 5). */
export function RadioMark({ isPicked, className }: { isPicked: boolean; className?: string }): ReactElement {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
        isPicked ? 'border-foreground' : 'border-muted-foreground/60',
        className,
      )}
    >
      <span className={cn('size-2 rounded-full bg-foreground', !isPicked && 'invisible')} />
    </span>
  );
}
