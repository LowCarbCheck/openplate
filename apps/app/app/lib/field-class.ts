import { cn } from '#app/lib/utils';

/**
 * The look of a thing to type in or to pick from: an input, a text area and both
 * selects read it, so four kinds of field are one kind of box (DESIGN.md section 6).
 *
 * The ground is the card's own, the edge is `--input`, 3:1 on a card and on the
 * page in both themes. Focus turns that edge teal and doubles it inwards of the
 * layout, so nothing moves. A field that is off keeps words a person can read.
 */
export const FIELD_CLASS = cn(
  'min-w-0 border border-input bg-card text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground',
  'focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring',
  'aria-invalid:border-destructive-ink aria-invalid:focus-visible:ring-destructive-ink',
  'disabled:cursor-not-allowed disabled:border-border disabled:bg-muted/50 disabled:text-muted-foreground disabled:opacity-100',
);
