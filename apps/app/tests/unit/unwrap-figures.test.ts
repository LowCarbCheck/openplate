/** The helper against what `<Figures>` really renders, so a new class on a figure fails here first. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { Figures } from '../../app/components/figures';
import { unwrapFigures } from './unwrap-figures';

const SENTENCE = '21.7 g net carbs, 3 of 7 days';

function render(text: string): string {
  return renderToStaticMarkup(createElement('p', { className: 'text-sm' }, createElement(Figures, { text })));
}

describe('unwrapFigures', () => {
  it('gives the classed element its whole sentence back', () => {
    assert.ok(!render(SENTENCE).includes(SENTENCE), 'CONTROL: the raw markup cuts the sentence');
    assert.equal(unwrapFigures(render(SENTENCE)), `<p class="text-sm">${SENTENCE}</p>`);
    assert.equal(unwrapFigures(render('no figure')), '<p class="text-sm">no figure</p>');
  });

  it('CONTROL: a span with a class, and a figure drawn by hand, stay as they are', () => {
    const markup = '<span class="text-red-600">5 g</span><span class="font-mono tabular-nums">5</span>';
    assert.equal(unwrapFigures(markup), markup);
  });
});
