/**
 * The keyboard focus mark, in two strings (DESIGN.md section 6).
 *
 * A LINE, NOT A GLOW. The mark is 2 px of the full ring colour, 4.8:1 on the
 * page and 5:1 on a card in light, and more in dark. The 3 px halo at half
 * strength it replaces measured 2.1:1 in light, and on a filled teal button it
 * was teal on teal. The gap is what keeps the line readable beside a filled
 * control.
 *
 * No `outline-none` beside these: in Tailwind 4 that utility also turns off the
 * outline a later variant asks for, and a mouse press draws no outline anyway.
 */

/** A control with air around it: a button, a chip, a card that is a link. */
export const FOCUS_RING_CLASS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** A control that touches its neighbour or its frame: a segment, a row in a card, a key inside a field. */
export const FOCUS_RING_INSET_CLASS =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring';
