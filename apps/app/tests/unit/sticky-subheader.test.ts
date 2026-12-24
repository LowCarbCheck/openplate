/**
 * `StickySubheader` is the bar that pins under the app header, and its offset is
 * only correct because of a number written in a DIFFERENT file.
 *
 * The bar says `top-16`. The header it must sit under says `min-h-16`. Nothing
 * in the type system or in Tailwind links those two literals, so a future change
 * to the header height, a taller header for a new control, say, would leave this
 * bar either overlapping the header or floating below it with a strip of
 * scrolling page showing through the gap. Neither renders as an error; both just
 * look slightly wrong on one page. So the offset contract is checked by parsing
 * both files and comparing the numbers, with a failure message that names both.
 *
 * The rest is a render: the outer element carries the pin classes and the
 * negative margins that cancel the page padding, and the child it was given is
 * actually inside it. From `md` the bar is no box, and its distances are read as
 * numbers off its own classes and the page's padding in `app-wrapper.tsx`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { PAGE_FRAME_CLASS } from '../../app/components/page-frame';
import { StickySubheader } from '../../app/components/sticky-subheader';

const APP_WRAPPER_PATH = fileURLToPath(new URL('../../app/components/app-wrapper.tsx', import.meta.url));
const SUBHEADER_PATH = fileURLToPath(new URL('../../app/components/sticky-subheader.tsx', import.meta.url));

const CHILD_TEXT = 'the day navigator';

const markup = renderToStaticMarkup(
  createElement(StickySubheader, null, createElement('p', { 'data-testid': 'child' }, CHILD_TEXT)),
);

/** The class list of the single outer element the component renders. */
function readOuterClasses(html: string): string[] {
  const match = /^<div class="([^"]*)"/.exec(html);
  assert.notEqual(match, null, `StickySubheader did not render a <div> with a class attribute. Got: ${html}`);
  return match![1]!.split(/\s+/);
}

describe('StickySubheader pins under the app header', () => {
  const classes = readOuterClasses(markup);

  it('is position: sticky', () => {
    assert.ok(classes.includes('sticky'), `Expected \`sticky\` on the outer element. Got: ${classes.join(' ')}`);
  });

  it('offsets by the header height', () => {
    assert.ok(classes.includes('top-16'), `Expected \`top-16\` on the outer element. Got: ${classes.join(' ')}`);
  });

  it('layers below the header', () => {
    assert.ok(classes.includes('z-30'), `Expected \`z-30\` on the outer element. Got: ${classes.join(' ')}`);
  });

  it('cancels the page padding at every breakpoint', () => {
    // The gutters are `PAGE_FRAME_CLASS`'s, so they are read from it and not typed again.
    const gutters = PAGE_FRAME_CLASS.split(/\s+/).filter((cls) => /(?:^|:)px-\d+$/.test(cls));
    assert.deepEqual(gutters, ['px-4', 'md:px-6', 'lg:px-8']);
    for (const cls of gutters.flatMap((gutter) => [gutter, gutter.replace(/px-(\d+)$/, '-mx-$1')])) {
      assert.ok(
        classes.includes(cls),
        `Expected \`${cls}\` so the ground of the bar reaches over the frame's gutters. Got: ${classes.join(' ')}`,
      );
    }
  });

  it('is no box from md: no rule, no card, the page ground', () => {
    for (const cls of ['md:border-b-0', 'md:bg-background']) {
      assert.ok(classes.includes(cls), `Expected \`${cls}\`. Got: ${classes.join(' ')}`);
    }
    assert.deepEqual(
      classes.filter((cls) => /border-(?:x|l|r)/.test(cls)),
      [],
      'the bar has no side borders at any width',
    );
  });

  it('renders its child inside the bar', () => {
    assert.match(markup, /<div class="[^"]*sticky[^"]*"[^>]*>\s*<p data-testid="child">the day navigator<\/p>\s*<\/div>/);
  });

  it('pulls the page padding off its top only when it is the first thing under the header', () => {
    assert.ok(
      classes.includes('first:-mt-4'),
      `Expected \`first:-mt-4\` so no band of page shows between the header and this bar on a phone, and so a banner ` +
        `above the bar keeps the gap the page asked for. Got: ${classes.join(' ')}`,
    );
    assert.ok(
      !classes.includes('-mt-4'),
      `The pull-up must stay scoped to \`first:\`. Unscoped, a banner above this bar would sit 8px from the ` +
        `header instead of 24. Got: ${classes.join(' ')}`,
    );
  });
});

describe('from md the row in the bar stands 32 px under the header and 32 px over the next section', () => {
  const classes = readOuterClasses(markup);

  /** A spacing class as pixels: `md:-mt-3` is -12. */
  const pixels = (pattern: RegExp): number => {
    const values = classes.flatMap((cls) => pattern.exec(cls)?.slice(1) ?? []);
    assert.equal(values.length, 1, `Expected one class matching ${pattern}. Got: ${classes.join(' ')}`);
    return Number(values[0]) * 4;
  };

  it('takes back exactly the padding it adds over the row, first on the page or under a banner', () => {
    assert.equal(pixels(/^md:-mt-(\d+)$/), pixels(/^md:py-(\d+)$/));
    assert.equal(pixels(/^md:first:-mt-(\d+)$/), pixels(/^md:py-(\d+)$/));
    const pagePadding = /backTo \? 'md:pt-4' : 'md:pt-(\d+)'/.exec(readFileSync(APP_WRAPPER_PATH, 'utf8'));
    assert.equal(Number(pagePadding?.[1]) * 4, 32, 'the page pads 32 px under the header, so the row starts there');
  });

  it('leaves 32 px to the next section, its own padding counted', () => {
    assert.equal(pixels(/^md:py-(\d+)$/) + pixels(/^md:mb-(\d+)$/), 32);
  });
});

describe('the header offset is one contract across two files', () => {
  it('StickySubheader `top-N` equals the app header `min-h-N`', () => {
    // Parsed here rather than imported from `app-wrapper-sticky-header.test.ts`:
    // importing a sibling test file re-registers its whole suite inside this
    // process, so the same assertions would report twice.
    const headerSource = readFileSync(APP_WRAPPER_PATH, 'utf8');
    const headerAt = headerSource.indexOf('<header', headerSource.indexOf('function InnerContent('));
    assert.notEqual(headerAt, -1, 'No `<header` inside `InnerContent` in app-wrapper.tsx.');
    const headerClasses = headerSource.slice(headerAt, headerSource.indexOf('>', headerAt));
    const headerMatch = /(?:^|\s)min-h-(\d+)(?:\s|"|$)/.exec(headerClasses);
    assert.notEqual(headerMatch, null, `No \`min-h-<number>\` on the <header> in app-wrapper.tsx. Got: ${headerClasses}`);
    const headerHeight = Number(headerMatch![1]);

    const subheaderSource = readFileSync(SUBHEADER_PATH, 'utf8');
    const offsetMatch = /(?:^|\s)top-(\d+)(?:\s|")/.exec(subheaderSource);
    assert.notEqual(offsetMatch, null, 'No `top-<number>` class found in app/components/sticky-subheader.tsx.');
    const offset = Number(offsetMatch![1]);

    assert.equal(
      offset,
      headerHeight,
      `app/components/sticky-subheader.tsx pins at \`top-${offset}\` but the <header> in ` +
        `app/components/app-wrapper.tsx is \`min-h-${headerHeight}\`. These two numbers are one contract: ` +
        `if the subheader offset is smaller the bar hides under the header, if it is larger a strip of ` +
        `scrolling page shows between them. Change both, in both files.`,
    );
  });
});
