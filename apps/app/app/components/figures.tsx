/**
 * A translated sentence that keeps each number together with its unit
 * (DESIGN.md section 4).
 *
 * Use it where a sentence carries numbers a person compares: a goal line, a
 * portion, a streak. A line breaks between words and never inside "4.3 g".
 *
 * ONE LINE, ONE FACE (operator, 2026-12-24). The digits take the face of the
 * line they stand in, so this component names no face at all. It used to draw
 * them in Victor Mono inside an Inter sentence, and that read as a font that
 * failed to load.
 */
import type { ReactElement } from 'react';

import { splitFigures } from '#app/lib/split-figures';

/**
 * One figure inside a sentence: digits of one width, in the weight of the line.
 * A step heavier looked like bold words scattered over a page of small meta lines.
 */
export const FIGURE_CLASS = 'whitespace-nowrap tabular-nums';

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
