/**
 * The two grid recipes the Insights tabs share (2026-09-21).
 *
 * `/trends` is a container and a grid: one column until the page has 48rem of
 * room, two after it (`trends.tsx`). A tab component returns its cards straight
 * into that grid, and each card either takes the whole row (`WIDE_CLASS`) or
 * shares one with a neighbour (`PAIR_CLASS`). Written once here so the Overview,
 * Meals and Goals tabs cannot drift into three slightly different gutters.
 *
 * The `@3xl` variants are CONTAINER queries, so they answer to the room the
 * page has and not to the window: with the sidebar open a 1024 px window gives
 * the page a phone-sized tablet's worth of room, and it stays one column.
 *
 * A row of a main card with a side card is a `PageSplit` inside a `WIDE_CLASS`,
 * so the seam stands where it does on the diary and on the overview.
 */

/** A card that runs across both columns. */
export const WIDE_CLASS = '@3xl:col-span-2';

/**
 * Two cards side by side across the full row. A lone child (the other one is
 * switched off, or has nothing to say) takes the whole row instead of leaving
 * half of it empty.
 */
export const PAIR_CLASS = 'grid gap-6 md:gap-8 @3xl:col-span-2 @3xl:grid-cols-2 @3xl:[&>*:only-child]:col-span-2';

/**
 * The header of a card in the side column. The card pads 20 px there and the
 * main card beside it 24 px, so without this the two titles miss by 4 px.
 */
export const SIDE_CARD_HEADER_CLASS = 'min-[75rem]:pt-6';

/**
 * A card with a name at the left and a record at the right, for the goals and
 * the fasts. It answers to the width of its COLUMN, so it wraps the card's two
 * parts and stands inside a column that is a container (`@container`).
 */
export const RECORD_CARD_CLASS = '@lg:grid @lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] @lg:items-start';

/** The record half of that card. Beside the name it gets the top padding a header would have given it. */
export const RECORD_CARD_CONTENT_CLASS = 'space-y-2 @lg:pt-(--card-pad)';
