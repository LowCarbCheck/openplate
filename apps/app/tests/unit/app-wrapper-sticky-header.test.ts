/**
 * The app header pins to the top of the viewport, and it pins BELOW every Radix
 * portal.
 *
 * Two separate things are frozen here, and only the first is obvious:
 *
 * 1. The `<header>` in `InnerContent` carries `sticky` and `top-0`. Drop either
 *    and the header scrolls away, which is the whole defect this round fixed.
 * 2. Its z-index is at most 40. This is the part that would rot quietly. The
 *    diary's calendar popover, every Sheet and every Dialog is a Radix portal at
 *    `z-50`. A future "the header is behind something" report is very easy to
 *    close by bumping this bar to `z-50`, which fixes nothing and puts the
 *    header ON TOP of the open calendar. So the number is PARSED and compared,
 *    not string-matched: `z-50` fails with a message that names the contract.
 *
 * There is no DOM in this suite, so this reads the source. That is fine for a
 * class-string contract: the class string is a literal in the file.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP_WRAPPER_PATH = fileURLToPath(new URL('../../app/components/app-wrapper.tsx', import.meta.url));

/** The class string on the one `<header>` element inside `InnerContent`. */
function readHeaderClassName(source: string): string {
  const innerContentAt = source.indexOf('function InnerContent(');
  assert.notEqual(innerContentAt, -1, 'app-wrapper.tsx no longer defines `InnerContent`; this test needs updating.');

  const headerAt = source.indexOf('<header', innerContentAt);
  assert.notEqual(headerAt, -1, 'No `<header` opening tag inside `InnerContent` in app-wrapper.tsx.');

  const openingTag = source.slice(headerAt, source.indexOf('>', headerAt));
  const match = /className="([^"]*)"/.exec(openingTag);
  assert.notEqual(match, null, `The <header> in InnerContent has no literal className: ${openingTag}`);
  // SAFETY: the assertion above rules out null.
  return match![1]!;
}

/** The numeric part of the single `z-<n>` class in a Tailwind class string. */
function readZIndex(className: string): number {
  const match = /(?:^|\s)z-(\d+)(?:\s|$)/.exec(className);
  assert.notEqual(match, null, `No \`z-<number>\` class found in: ${className}`);
  return Number(match![1]);
}

/** The literal className of the one line opening `<HeaderStatus>`'s direct parent div. */
function readHeaderStatusParentClassName(source: string): string {
  const headerStatusAt = source.indexOf('<HeaderStatus>');
  assert.notEqual(headerStatusAt, -1, 'app-wrapper.tsx no longer mounts <HeaderStatus>; this test needs updating.');

  const parentDivAt = source.lastIndexOf('<div', headerStatusAt);
  assert.notEqual(parentDivAt, -1, '<HeaderStatus> is no longer inside a <div> in app-wrapper.tsx.');

  const openingTag = source.slice(parentDivAt, source.indexOf('>', parentDivAt));
  const match = /className="([^"]*)"/.exec(openingTag);
  assert.notEqual(match, null, `<HeaderStatus>'s parent <div> has no literal className: ${openingTag}`);
  // SAFETY: the assertion above rules out null.
  return match![1]!;
}

const source = readFileSync(APP_WRAPPER_PATH, 'utf8');

describe('the app header sticks to the top of the viewport', () => {
  const className = readHeaderClassName(source);

  it('is position: sticky', () => {
    assert.ok(
      className.split(/\s+/).includes('sticky'),
      `The <header> in app-wrapper.tsx must carry \`sticky\` so it stays on screen while the page scrolls. Got: ${className}`,
    );
  });

  it('anchors at the top of the viewport', () => {
    assert.ok(
      className.split(/\s+/).includes('top-0'),
      `The <header> in app-wrapper.tsx must carry \`top-0\`. The scroll container is the document, so the header pins to the viewport top. Got: ${className}`,
    );
  });

  it('stays at or below z-40, under every Radix portal', () => {
    const z = readZIndex(className);
    assert.ok(
      z <= 40,
      `The app header is z-${z}. It must be at most z-40. Radix portals (Popover, Sheet, Dialog) render at z-50, ` +
        `so a header at z-50 or above would cover the diary's open calendar popover. BottomNav and the scan action ` +
        `bar are z-40; the header belongs on that same layer, not above it.`,
    );
  });
});

describe('the header status row can shrink below its text width', () => {
  it('gives <HeaderStatus>\'s direct parent flex div `min-w-0`', () => {
    const className = readHeaderStatusParentClassName(source);
    // Exact match, not `.includes('min-w-0')`: the old line was
    // `"flex flex-1 items-center justify-between gap-2"`, which contains
    // neither `min-w-0` nor `min-w`, so this fails against it as written.
    // `self-stretch` (M265) keeps the slot's box the header's height, so a
    // tall status grows nothing and moves nothing.
    assert.equal(
      className,
      'flex min-w-0 flex-1 items-center justify-between gap-2 self-stretch',
      `<HeaderStatus>'s parent div must carry \`min-w-0\` alongside \`flex-1\`, or a long status can't shrink ` +
        `below its text's intrinsic width and the header overflows the viewport. Got: ${className}`,
    );
  });
});

describe('the title and the page start on one line', () => {
  it('the header row, the Back link and the box around the page wear the same frame', () => {
    // The render never measures x, so the string they share is what is held here. The number is read in a browser
    // by `tests/e2e/desktop-frame.spec.ts`.
    const inner = source.slice(source.indexOf('function InnerContent('));
    const uses = inner.match(/\bPAGE_FRAME_CLASS,/g) ?? [];
    assert.equal(uses.length, 3, 'InnerContent must draw exactly three boxes with PAGE_FRAME_CLASS');
    assert.doesNotMatch(inner, /max-w-6xl|max-w-\[76rem\]|lg:px-8/, 'the frame is written once, in page-frame.tsx');
  });

  it('nothing stands left of the title on a desktop: the sidebar carries its own toggle', () => {
    assert.doesNotMatch(source, /SidebarTrigger|Separator/, 'the toggle and its rule belong to app-sidebar.tsx');
  });
});

describe('the fast chip is a sibling of the avatar group, not a member of it', () => {
  const groupOpening = '<div className="flex shrink-0 flex-row-reverse items-center gap-3 [direction:rtl]">';

  it('is mounted before the avatar group opens, so a late chip cannot widen the group', () => {
    const chipAt = source.indexOf('<FastChipSlot />');
    const groupAt = source.indexOf(groupOpening);
    assert.notEqual(chipAt, -1, 'app-wrapper.tsx no longer mounts <FastChipSlot />; this test needs updating.');
    assert.notEqual(groupAt, -1, 'The avatar group div changed; this test needs updating.');
    assert.ok(
      chipAt < groupAt,
      'The fast chip must come BEFORE the avatar group div. Inside it, a chip that arrives after the first paint ' +
        'widens the group and moves its left edge 68 px (tests/e2e/header-fast-chip-moves-nothing.spec.ts).',
    );
  });

  it('control: the avatar menu is inside the group, so the order above is the one that matters', () => {
    const groupAt = source.indexOf(groupOpening);
    const menuAt = source.indexOf('<AvatarMenu');
    assert.ok(menuAt > groupAt, 'The avatar menu must stay inside the group the chip is kept out of.');
  });
});
