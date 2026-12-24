/**
 * Unit tests for `#app/components/fast-chip`, the header's fasting pill.
 *
 * Renders the PRESENTATIONAL half (`FastChip`, prop-driven) rather than
 * `FastChipSlot`: the slot calls `useCurrentFast`, whose `useEffect` never
 * runs under `renderToStaticMarkup`, so the slot could only ever render its
 * null branch here. That split is why the chip is two components.
 *
 * Real English copy through `withI18n`, not a fixture catalog: an assertion
 * here should fail when `fasting.chip.*` is renamed in one place and not the
 * other, which a hermetic catalog would hide.
 *
 * Three things pinned that nothing else can:
 *
 * 1. **Overtime is never amber.** Fasting past the target is the intended
 *    outcome; colouring it as a warning would turn a win into an alarm.
 * 2. **The height contract.** `min-h-9` inside the header's `min-h-16` is what
 *    keeps the bar from growing when a fast starts.
 * 3. **The stage label is `lg:` only**, so a narrow header keeps the pill short
 *    enough for the `h1` to truncate first.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

import { FastChip } from '../../app/components/fast-chip';
import type { LocalFast } from '../../app/lib/local-store/schema';
import { withI18n } from './trends-i18n-harness';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const SIXTEEN = 16 * HOUR;

/** A fixed clock, so every figure below is arithmetic rather than a race. */
const NOW = 1_760_000_000_000;

function fastStartedHoursAgo(hours: number, overrides: Partial<LocalFast> = {}): LocalFast {
  const startedAt = NOW - hours * HOUR;
  return {
    id: 'fast-1',
    protocolId: '16:8',
    targetDurationMs: SIXTEEN,
    plannedStartAt: null,
    startedAt,
    endedAt: null,
    createdAt: startedAt,
    ...overrides,
  };
}

function render(fast: LocalFast, stageLabel?: string): string {
  return renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: ['/diary'] }, withI18n(createElement(FastChip, { fast, nowMs: NOW, stageLabel }))),
  );
}

/** The same chip, told how many other people on this instance are fasting. */
function renderWithOthers(fast: LocalFast, othersFasting: number | null): string {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: ['/diary'] },
      withI18n(createElement(FastChip, { fast, nowMs: NOW, othersFasting })),
    ),
  );
}

/** The rendered TEXT, with every tag (and therefore every class name) removed. */
function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, ' ');
}

const ACTIVE_LABEL_STEM = 'Fasting for';
const SCHEDULED_LABEL_STEM = 'Fast starts in';

describe('FastChip, a running fast', () => {
  const html = render(fastStartedHoursAgo(8));

  it('shows the elapsed figure', () => {
    assert.ok(textOf(html).includes('8 h'), `expected an 8 h elapsed figure: ${html}`);
  });

  it('hands off to the timer screen', () => {
    assert.ok(html.includes('href="/fasting"'), `the whole pill is the link to /fasting: ${html}`);
  });

  it('names the state in a full sentence for assistive tech', () => {
    assert.ok(
      html.includes(`aria-label="${ACTIVE_LABEL_STEM} 8 h, open the timer"`),
      `expected the active aria-label sentence: ${html}`,
    );
  });

  it('fits inside the header height budget and sets its digits tabular', () => {
    assert.ok(html.includes('min-h-9'), 'the pill must stay under the header`s min-h-16');
    assert.ok(html.includes('tabular-nums'), 'ticking digits must not shift width as they change');
    assert.ok(!html.includes('font-display'), 'the brand role is the wordmark\'s, never a live number');
  });
});

describe('FastChip past its target', () => {
  // 18 h into a 16 h window: two hours of overtime, which is a good outcome.
  const html = render(fastStartedHoursAgo(18));

  it('still shows only the elapsed figure', () => {
    assert.ok(textOf(html).includes('18 h'), `expected the elapsed figure to keep counting: ${html}`);
  });

  it('never turns amber', () => {
    assert.ok(!html.includes('amber'), `overtime is normal and must not be styled as a warning: ${html}`);
    // The control: the resting pill IS tinted, so "no colour at all" would be a
    // vacuous assertion. Prove the tint that should be there is there.
    assert.ok(html.includes('text-primary'), `the pill keeps its brand tint: ${html}`);
  });
});

describe('FastChip, a scheduled fast', () => {
  const scheduled = fastStartedHoursAgo(0, {
    startedAt: null,
    plannedStartAt: NOW + 3 * HOUR + 12 * MINUTE,
  });
  const html = render(scheduled);

  it('counts down to the start rather than showing a zero-length fast', () => {
    assert.ok(textOf(html).includes('in 3 h 12 min'), `expected a "starts in" countdown: ${html}`);
  });

  it('carries the scheduled sentence, and NOT the active one', () => {
    assert.ok(
      html.includes(`aria-label="${SCHEDULED_LABEL_STEM} 3 h 12 min, open the timer"`),
      `expected the scheduled aria-label sentence: ${html}`,
    );
    // The control for the pair above: the two labels are different strings, so
    // a chip that ignored its status would fail exactly here.
    assert.ok(!html.includes(ACTIVE_LABEL_STEM), `a scheduled fast must not claim to be running: ${html}`);
  });
});

/** Under 360 px "15 h 12 min" cut the page title, so there the pill names the full hours only. */
describe('FastChip on a phone under 360 px', () => {
  /** The words the pill draws there, and the words it draws from 360 px. */
  const words = (fast: LocalFast): [string | undefined, string | undefined] => {
    const html = render(fast);
    return [
      /<span class="min-\[360px\]:hidden">([^<]*)</u.exec(html)?.[1],
      /<span class="max-\[360px\]:hidden">([^<]*)</u.exec(html)?.[1],
    ];
  };

  it('drops the minutes once there is a full hour', () => {
    assert.deepEqual(words(fastStartedHoursAgo(15.2)), ['15 h', '15 h 12 min']);
    const planned = fastStartedHoursAgo(0, { startedAt: null, plannedStartAt: NOW + 3 * HOUR + 12 * MINUTE });
    assert.deepEqual(words(planned), ['in 3 h', 'in 3 h 12 min']);
  });

  it('keeps the minutes of the first hour, which has no others', () => {
    assert.deepEqual(words(fastStartedHoursAgo(0.7)), ['42 min', '42 min']);
  });

  it('still reads out the whole figure', () => {
    assert.ok(render(fastStartedHoursAgo(15.2)).includes(`aria-label="${ACTIVE_LABEL_STEM} 15 h 12 min, open the timer"`));
  });
});

describe('FastChip stage label', () => {
  it('renders the caller`s stage after a middle dot, from lg up only', () => {
    const html = render(fastStartedHoursAgo(8), 'Fat burning');

    assert.ok(textOf(html).includes('· Fat burning'), `expected the stage after a middle dot: ${html}`);
    assert.ok(html.includes('hidden lg:inline'), `the stage must be lg:-only so the pill stays short: ${html}`);
  });

  it('has a word space on both sides of the dot', () => {
    // The dot was a flex item: 6 px of gap before it and a space after it.
    const html = render(fastStartedHoursAgo(8), 'Fat burning');
    assert.match(html, /8 h<span class="hidden lg:inline"> · Fat burning<\/span>/u);
  });

  it('renders no stage and no stray dot when the caller passes none', () => {
    const html = render(fastStartedHoursAgo(8));

    assert.ok(!textOf(html).includes('·'), `no separator without a stage to separate: ${html}`);
    assert.ok(!html.includes('lg:inline'), `no lg:-only span exists without a stage: ${html}`);
  });
});

/**
 * The avatar button beside the chip draws the account's name, which arrives late. A chip drawn before it would stand
 * 160 px from the circle and then jump, so where the button draws a name the chip waits for it.
 */
describe('FastChip and the account name beside it', () => {
  /** The classes on the pill itself. */
  const pillClasses = (isNamePending: boolean): string[] => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/diary'] },
        withI18n(createElement(FastChip, { fast: fastStartedHoursAgo(8), nowMs: NOW, isNamePending })),
      ),
    );
    return (/<a\b[^>]*class="([^"]*)"/.exec(html)?.[1] ?? '').split(/\s+/);
  };

  it('is not drawn while the name is on its way, at the widths that show a name', () => {
    const waiting = pillClasses(true);
    assert.ok(waiting.includes('lg:hidden') && waiting.includes('sm:max-md:hidden'), waiting.join(' '));
    // A phone shows no name, so there the chip never waits.
    assert.ok(!waiting.includes('hidden'), waiting.join(' '));
  });

  it('the control: with the name settled it is drawn at every width', () => {
    assert.deepEqual(
      pillClasses(false).filter((cls) => cls.endsWith('hidden')),
      [],
    );
  });

  it('waits at exactly the widths at which the avatar button draws a name', () => {
    // The two class lists live in two files, so the pair is read here.
    const source = readFileSync(fileURLToPath(new URL('../../app/components/avatar-menu.tsx', import.meta.url)), 'utf8');
    assert.match(source, /'hidden h-5 [^']*\bsm:block md:max-lg:hidden'/);
  });
});

/**
 * The company sentence (M222). It rides the `aria-label` and nothing else: the
 * pill has no room for a second line, and a count of strangers is not a figure
 * anyone needs to read off a header.
 */
describe('FastChip and the pulse count', () => {
  it('appends the plural sentence after the state, for more than one other', () => {
    const html = renderWithOthers(fastStartedHoursAgo(8), 2);

    assert.ok(
      html.includes(`aria-label="${ACTIVE_LABEL_STEM} 8 h, open the timer 2 others are fasting right now"`),
      `expected the state sentence then the count sentence: ${html}`,
    );
  });

  it('appends the singular sentence for exactly one other', () => {
    const html = renderWithOthers(fastStartedHoursAgo(8), 1);

    assert.ok(
      html.includes(`aria-label="${ACTIVE_LABEL_STEM} 8 h, open the timer 1 other person is fasting right now"`),
      `expected the singular form, not "1 others": ${html}`,
    );
  });

  it('carries neither sentence when there is no figure', () => {
    // The control for the two above: the same chip with `null` must read
    // exactly as it did before the pulse existed.
    const html = renderWithOthers(fastStartedHoursAgo(8), null);

    assert.ok(
      html.includes(`aria-label="${ACTIVE_LABEL_STEM} 8 h, open the timer"`),
      `the state sentence must be the whole label: ${html}`,
    );
    assert.ok(!html.includes('fasting right now'), `no count sentence without a count: ${html}`);
  });

  it('never puts the count in the visible pill', () => {
    const html = renderWithOthers(fastStartedHoursAgo(8), 2);

    assert.ok(!textOf(html).includes('fasting right now'), `the sentence is for assistive tech only: ${html}`);
  });
});
