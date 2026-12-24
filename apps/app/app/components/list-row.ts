import { FOCUS_RING_INSET_CLASS } from '#app/lib/focus-class';

/**
 * The surfaces a list is made of: one card with hairline rows, the data row
 * inside a panel, and the neutral chip that states a fact beside a label.
 *
 * ── A LIST IS ONE CARD (operator, 2026-12-24) ────────────────────────────
 *
 * Every list drew a card per row, 12px apart, so a day of eight foods was eight
 * boxes and the eye read the gaps before the names. A list of rows is ONE card
 * now, and a hairline is all that stands between two rows:
 *
 *     <ul className={LIST_CARD_CLASS}>
 *       <li className={LIST_CARD_ROW_CLASS}>a row that goes nowhere</li>
 *       <li><Link className={cn(LIST_CARD_ROW_CLASS, LIST_CARD_ROW_LINK_CLASS)}>a row that opens</Link></li>
 *     </ul>
 *
 * Inside a `Card` that already has a header, the list takes `LIST_INSET_CLASS`
 * instead: hairlines from edge to edge and no second border. `EmptyPanel` in
 * its compact form stands in the same place when there is nothing to list.
 *
 * They are class strings and not components because these rows are a `button`,
 * a `div`, a link and a `form` in their own files, each with its own handlers:
 * the only thing they share is the surface.
 *
 * Every corner here is square (operator decision, 2026-09-22). The one round
 * shape is `DATA_ROW_DOT_CLASS`'s dot, a circle by design.
 */

/** One card for a whole list. Its children are the rows, with a hairline between them. */
export const LIST_CARD_CLASS = 'divide-y divide-border border bg-card [--row-pad:1rem] md:[--row-pad:var(--card-pad)]';

/** The same list inside a card that has a header: no border of its own, and the hairlines run to the card's edges. */
export const LIST_INSET_CLASS = 'divide-y divide-border border-t border-border [--row-pad:var(--card-pad)]';

/**
 * One row of that list. The list sets `--row-pad`, so the row's words start
 * where the words of the card around it, or the card above it, start.
 */
export const LIST_CARD_ROW_CLASS = 'flex min-h-14 items-center gap-3 px-[var(--row-pad,1rem)] py-3 md:min-h-12';

/** Added to a row that opens something. The mark of focus stays inside, because the row touches the card's edge. */
export const LIST_CARD_ROW_LINK_CLASS = `w-full text-left transition-colors hover:bg-primary/5 ${FOCUS_RING_INSET_CLASS}`;

/**
 * A data row inside a panel: a label, a figure and a status dot. No border, or
 * the panel would be a box of boxes, and a quiet fill instead.
 */
export const DATA_ROW_CLASS = 'flex items-center gap-2 bg-muted/50 p-3';

/** Its label: the quiet half of the row. */
export const DATA_ROW_LABEL_CLASS = 'text-sm font-medium text-muted-foreground';

/**
 * Its figure, pushed to the end and lined up digit under digit. A figure in a
 * column of its own stands alone, so it is one of the few in the mono face.
 */
export const DATA_ROW_VALUE_CLASS = 'ml-auto text-sm font-semibold font-mono tabular-nums';

/** Its status dot, which carries the colour the row is allowed to have. */
export const DATA_ROW_DOT_CLASS = 'size-4 shrink-0 rounded-full';

/**
 * A chip that states a fact beside a label.
 *
 * NEUTRAL, deliberately. These chips were `bg-primary/10 text-primary`, so a
 * meal's carb subtotal, a nutrient's share of its target and a bundle's item
 * count were all painted in the brand colour. A number is a number: the teal
 * budget on a screen is the active tab, the one primary action and the links
 * (DESIGN.md section 6), and spending it on arithmetic leaves nothing to point
 * at what a person should actually do.
 *
 * INTER, IN SENTENCE CASE. A chip stands in a line of words, so it takes the
 * face of that line: never `font-mono`, never capitals. Callers add their own
 * `text-xs` and `font-medium`; its digits already have one width.
 */
export const CHIP_NEUTRAL = 'bg-muted px-2 py-0.5 text-foreground tabular-nums';
