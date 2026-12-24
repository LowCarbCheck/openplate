/**
 * A translated sentence with its figures in Victor Mono and its words in Inter
 * (DESIGN.md section 4, operator decision 2026-12-23).
 *
 * Use it where a sentence carries numbers a person compares: a goal line, a
 * portion, a streak. A label that is ONLY a figure needs no component, it takes
 * `font-mono tabular-nums` itself.
 */
import type { ReactElement } from 'react';

import { splitFigures } from '#app/lib/split-figures';

/**
 * One figure inside a sentence. The space before its unit is drawn narrower: a
 * mono space is twice as wide as one in Inter, and "50 g" read as two words.
 *
 * `leading-[0]`: the two faces sit on the baseline at different depths, so a
 * figure with a line height of its own made its line taller than the line
 * under it. The sentence's own line height is the only one that counts.
 *
 * `figure-inline` (app/app.css) gives it one step more weight than its sentence:
 * Victor Mono is the thinner face, and a "50" in it read as grey beside Inter.
 */
export const FIGURE_CLASS = 'figure-inline whitespace-nowrap font-mono tabular-nums leading-[0] [word-spacing:-0.3em]';

/** @param text - the finished sentence, already translated and filled in. */
export function Figures({ text }: { text: string }): ReactElement {
  // ONE ELEMENT, not a fragment: inside a button or a chip, which are flex rows,
  // every loose piece would become an item of its own with the row's gap in it.
  return (
    <span>
      {splitFigures(text).map((part) =>
        part.isFigure ?
          <span key={part.start} className={FIGURE_CLASS}>
            {part.text}
          </span>
        : part.text,
      )}
    </span>
  );
}
