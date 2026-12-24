/**
 * Finds the figures inside a finished sentence, so a component can draw them
 * in the mono face and leave the words in Inter.
 *
 * WHY A SPLIT AND NOT TWO STRINGS. The app's sentences come whole from the
 * translation catalogs ("620 of 1,950 kcal, 3 entries"), and word order
 * differs in six languages. Cutting the string into parts in the catalog would
 * freeze the English order. So the sentence stays one string, and the digits
 * are found in the text a person reads.
 *
 * A figure is a run of digits with its separators (`1,240`, `16:8`, `50/50`)
 * and the unit that belongs to it (`25 g`, `40%`, Turkish `%40`), with the sign or the `~` in front of it. Digits
 * inside a word ("B12") are part of the word and stay in Inter.
 */

/** One piece of a sentence: a figure, or the words between two figures. */
export interface FigurePart {
  text: string;
  isFigure: boolean;
  /** Where the piece starts in the sentence, which is also its identity: no two pieces share one. */
  start: number;
}

const FIGURE_PATTERN =
  /(?<![\p{L}\p{N}])(?:%[ \u00a0\u202f]?)?~?[+\u2212-]?\d+(?:[.,:/\u2019\u00a0\u202f-]\d+)*(?:[ \u00a0\u202f]?(?:%|kcal|kg|mg|\u00b5g|\u03bcg|g|ml|cm|lbs?|oz|h|min|m)(?![\p{L}\p{N}]))?/gu;

/**
 * Splits `text` into figures and the words between them, in order. The parts
 * joined together are always exactly `text`.
 *
 * @param text - a finished, translated sentence.
 */
export function splitFigures(text: string): FigurePart[] {
  const parts: FigurePart[] = [];
  let end = 0;
  for (const match of text.matchAll(FIGURE_PATTERN)) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index), isFigure: false, start: end });
    parts.push({ text: match[0], isFigure: true, start: match.index });
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end), isFigure: false, start: end });
  return parts;
}
