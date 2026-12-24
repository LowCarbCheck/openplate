/**
 * The columns a page stands in (`app/components/page-frame.tsx`).
 *
 * WHAT IS HELD. Below `md` a page that moves onto `PageColumn` keeps the wrapper it had, `mx-auto max-w-2xl`, so the
 * phone does not move. From `md` no column centres itself. `PageSplit` writes the document in the phone's order, so a
 * keyboard and a screen reader meet the parts in the order a phone draws them.
 *
 * WHAT IS NOT. Where the boxes land is layout, which this suite has no browser for:
 * `tests/e2e/desktop-frame.spec.ts` measures it.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';

import { PageColumn, PageSplit, type PhoneOrder } from '../../app/components/page-frame';

/** The class tokens of the first element in the markup that carries this `data-slot`. */
function classesOf(html: string, slot: string): string[] {
  const tag = [...html.matchAll(/<div\b[^>]*>/g)].map((match) => match[0]).find((div) => div.includes(`data-slot="${slot}"`));
  assert.ok(tag !== undefined, `no element with data-slot="${slot}" in ${html}`);
  return (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/);
}

/** A split with one word in each column. */
function renderSplit(phoneOrder?: PhoneOrder): string {
  return renderToStaticMarkup(<PageSplit phoneOrder={phoneOrder} main={<p>meals</p>} aside={<p>summary</p>} />);
}

/** Which column the document writes first. */
function firstColumn(html: string): 'aside' | 'main' {
  return html.indexOf('summary') < html.indexOf('meals') ? 'aside' : 'main';
}

describe('PageColumn', () => {
  for (const width of ['reading', 'full'] as const) {
    it(`${width}: on a phone it is the wrapper every page had, and from md it is not centred`, () => {
      const classes = classesOf(renderToStaticMarkup(<PageColumn width={width}>text</PageColumn>), 'page-column');
      assert.deepEqual(
        classes.filter((cls) => !cls.includes(':')),
        ['mx-auto', 'max-w-2xl'],
      );
      assert.ok(classes.includes('md:mx-0'), `Got: ${classes.join(' ')}`);
      assert.equal(classes.includes('md:max-w-none'), width === 'full', 'only the full column fills the frame');
      assert.equal(classes.includes('md:max-w-reading'), width === 'reading', 'only the reading column stops at 672 px');
    });
  }

  it('keeps the page name and the rhythm a page gives it', () => {
    const html = renderToStaticMarkup(
      <PageColumn width="reading" data-slot="check-in-page" className="space-y-6 md:space-y-8" />,
    );
    const classes = classesOf(html, 'check-in-page');
    assert.ok(classes.includes('space-y-6') && classes.includes('md:space-y-8'));
  });
});

describe('PageSplit', () => {
  it('writes the aside first unless the phone wants the main column first', () => {
    assert.equal(firstColumn(renderSplit()), 'aside');
    assert.equal(firstColumn(renderSplit('aside-first')), 'aside');
    assert.equal(firstColumn(renderSplit('mixed')), 'aside');
    assert.equal(firstColumn(renderSplit('main-first')), 'main');
  });

  it('puts the aside back on top between md and the two columns when the phone has it last', () => {
    assert.ok(classesOf(renderSplit('main-first'), 'page-split-aside').includes('md:max-[75rem]:-order-1'));
    assert.ok(!classesOf(renderSplit(), 'page-split-aside').includes('md:max-[75rem]:-order-1'));
  });

  it('dissolves both columns on a phone only when the page orders the parts itself', () => {
    for (const slot of ['page-split-main', 'page-split-aside']) {
      assert.ok(classesOf(renderSplit('mixed'), slot).includes('max-md:contents'), slot);
      assert.ok(!classesOf(renderSplit(), slot).includes('max-md:contents'), slot);
    }
  });

  it('is 340 px beside the rest from 1200 px of window, where a card in the aside pads 20 px', () => {
    const split = classesOf(renderSplit(), 'page-split');
    assert.ok(split.includes('min-[75rem]:grid-cols-[minmax(0,1fr)_21.25rem]'), split.join(' '));
    assert.ok(classesOf(renderSplit(), 'page-split-aside').includes('min-[75rem]:[--card-pad:1.25rem]'));
  });
});
