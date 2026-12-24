/**
 * `splitFigures` finds the numbers in a finished sentence, so a component can
 * keep each one on one line with its unit and a step heavier than the words around it, in the face
 * of those words (DESIGN.md section 4).
 *
 * The one promise that must never break: the parts joined together are the
 * sentence, in every language, whatever the pattern thinks a figure is.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { FIGURE_CLASS, Figures } from '../../app/components/figures';
import { splitFigures } from '../../app/lib/split-figures';

/** The figures of a sentence, in order. */
function figuresOf(text: string): string[] {
  return splitFigures(text)
    .filter((part) => part.isFigure)
    .map((part) => part.text);
}

describe('splitFigures', () => {
  it('takes a number with its separators and the unit that belongs to it', () => {
    assert.deepEqual(figuresOf('620 of 1,950 kcal, 3 entries'), ['620', '1,950 kcal', '3']);
    assert.deepEqual(figuresOf('9h of 16:8'), ['9h', '16:8']);
    assert.deepEqual(figuresOf('1.234,5 g am Tag'), ['1.234,5 g']);
  });

  it('keeps a sign and both places a percent sign can stand', () => {
    assert.deepEqual(figuresOf('-0.4 kg this week'), ['-0.4 kg']);
    assert.deepEqual(figuresOf('up to ~25 g more'), ['~25 g']);
    assert.deepEqual(figuresOf('Proteinin %40 kadarı'), ['%40']);
    assert.deepEqual(figuresOf('Protein 40%'), ['40%']);
  });

  it('leaves a digit that is part of a word, and a unit that is the start of one', () => {
    assert.deepEqual(figuresOf('Vitamin B12 and omega3'), []);
    assert.deepEqual(figuresOf('3 meals'), ['3']);
    assert.deepEqual(figuresOf('5 grapes'), ['5']);
  });

  it('gives every piece back, in order, with where it starts', () => {
    for (const text of ['', 'No figure here', '7', '7 days', 'At 14 logged days, 3 more.', '%40, sonra 2 g']) {
      const parts = splitFigures(text);
      assert.equal(parts.map((part) => part.text).join(''), text);
      for (const part of parts) assert.equal(text.slice(part.start, part.start + part.text.length), part.text);
    }
  });
});

describe('Figures', () => {
  it('draws the figure unbroken, in the face and the weight of its line', () => {
    const markup = renderToStaticMarkup(createElement(Figures, { text: '3 of 7 days' }));
    assert.match(FIGURE_CLASS, /^whitespace-nowrap tabular-nums$/);
    assert.doesNotMatch(FIGURE_CLASS, /\bfont-(?:mono|label|title)\b/, 'one line, one face');
    assert.equal(
      markup,
      `<span><span class="${FIGURE_CLASS}">3</span> of <span class="${FIGURE_CLASS}">7</span> days</span>`,
    );
  });
});
