/**
 * `MacroBreakdown` (`app/components/day-summary-details.tsx`), the four cells
 * under the diary's ratio bar, rendered to static markup with the shipped
 * English catalog. The grid keeps four cells on both bases; by calories the
 * fibre cell is kept as an `invisible` box so switching moves nothing.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

import { withI18n } from './trends-i18n-harness';
import { MacroBreakdown, WhatYouAte } from '../../app/components/day-summary-details';
import type { MacroShareBasis } from '../../app/lib/macro-share-basis';

const DAY = { carbs: 100, netCarbs: 80, protein: 100, fat: 100, fiber: 20 };

function render(basis: MacroShareBasis, grams = DAY): string {
  return renderToStaticMarkup(withI18n(createElement(MacroBreakdown, { grams, basis })));
}

/** Each cell as `[macro, isInvisible, percent text]`. */
function cellsOf(html: string): [string, boolean, string][] {
  return [
    ...html.matchAll(
      /data-slot="macro-share-cell" data-macro="(\w+)" class="([^"]*)">.*?<span data-slot="macro-share"[^>]*>([^<]*)<\/span>/g,
    ),
  ].map((match) => [match[1] ?? '', /\binvisible\b/.test(match[2] ?? ''), match[3] ?? '']);
}

describe('MacroBreakdown', () => {
  it('keeps four cells by calories, with the fibre cell invisible and the other three shown', () => {
    const cells = cellsOf(render('kcal'));
    assert.deepEqual(
      cells.map(([macro, isInvisible]) => [macro, isInvisible]),
      [
        ['carbs', false],
        ['fiber', true],
        ['protein', false],
        ['fat', false],
      ],
    );
    assert.deepEqual(
      cells.filter(([, isInvisible]) => !isInvisible).map(([, , text]) => text),
      // Net carbs 80 g at 4 plus fibre 20 g at 2 is 360 kcal, protein 400, fat 900: 360 / 1660 and so on.
      // (24, 24, 53 while the 100 g of total carbs was counted at 4 kcal per gram.)
      ['22%', '24%', '54%'],
    );
  });

  it('shows all four cells by grams, none invisible (control: the invisible class is not always on)', () => {
    const cells = cellsOf(render('grams'));
    assert.deepEqual(
      cells.map(([macro, isInvisible]) => [macro, isInvisible]),
      [
        ['carbs', false],
        ['fiber', false],
        ['protein', false],
        ['fat', false],
      ],
    );
    assert.deepEqual(
      cells.map(([, , text]) => text),
      ['31%', '6%', '31%', '31%'],
    );
  });

  it('holds the very text gram mode shows in the invisible fibre cell, so its height cannot differ', () => {
    const kcalFibre = cellsOf(render('kcal')).find(([macro]) => macro === 'fiber');
    const gramsFibre = cellsOf(render('grams')).find(([macro]) => macro === 'fiber');
    assert.equal(kcalFibre?.[2], gramsFibre?.[2]);
  });

  it('holds the figure of the other basis unseen, so a cell keeps its width when the basis changes', () => {
    const carbs = /data-macro="carbs".*?<\/div>/.exec(render('kcal'))?.[0] ?? '';
    assert.match(carbs, /<span aria-hidden="true" class="invisible [^"]*">31%<\/span>/);
    // Control: the fibre has one figure in all, and says it once.
    const fibre = /data-macro="fiber".*?<\/div>/.exec(render('kcal'))?.[0] ?? '';
    assert.equal([...fibre.matchAll(/%/g)].length, 1);
  });

  it('says unknown in all four cells, none invisible, when nothing is logged', () => {
    const none = { carbs: 0, netCarbs: 0, protein: 0, fat: 0, fiber: 0 };
    for (const basis of ['kcal', 'grams'] as const) {
      const cells = cellsOf(render(basis, none));
      assert.equal(cells.length, 4);
      for (const [macro, isInvisible, text] of cells) {
        assert.equal(isInvisible, false, `${macro} on ${basis}`);
        assert.equal(text, 'unknown');
      }
    }
  });

  it('reports the basis on the grid, for the browser tier', () => {
    assert.match(render('kcal'), /data-slot="macro-breakdown" data-basis="kcal"/);
    assert.match(render('grams'), /data-slot="macro-breakdown" data-basis="grams"/);
  });
});

/** The sentences of a block, in order. */
function sentencesOf(html: string): string[] {
  return [...html.matchAll(/<p[^>]*>(.*?)<\/p>/g)].map((match) => (match[1] ?? '').replace(/<[^>]+>/g, ''));
}

describe('WhatYouAte on a day with nothing logged', () => {
  const NOTHING = { ...DAY, carbs: 0, netCarbs: 0, protein: 0, fat: 0, fiber: 0 };
  const summary = { ...NOTHING, polyols: 0, kcal: 0, hasUnknowns: false, hasEstimates: false };

  function renderBlock(isDayEmpty: boolean): string {
    const block = createElement(WhatYouAte, { summary, caveat: null, kcalLine: null, isDayEmpty });
    return renderToStaticMarkup(withI18n(createElement(MemoryRouter, null, block)));
  }

  it('says one sentence, and draws no zeros and no notes about them', () => {
    const html = renderBlock(true);
    assert.deepEqual(sentencesOf(html), ['No macros logged yet']);
    assert.doesNotMatch(html, /data-slot="macro-breakdown"/);
    assert.doesNotMatch(html, /data-slot="day-summary-insights-link"/);
  });

  it('draws the figures and the notes on any other day (control)', () => {
    const html = renderBlock(false);
    assert.ok(sentencesOf(html).length > 1);
    assert.match(html, /data-slot="macro-breakdown"/);
  });
});
