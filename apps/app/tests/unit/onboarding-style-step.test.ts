/**
 * The style screen itself (M210 spec 02): the five items, the two follow-up
 * questions, and the caution note.
 *
 * There is no DOM test library in this repo, so the component is rendered to
 * static markup with the REAL English catalog behind it. That is enough for
 * everything asserted here, because the screen's whole state on first paint
 * comes from the loader data handed in: what is ticked, which follow-up is
 * open, and whether the caution shows. A click is the one thing a static
 * render cannot do, so each case that a click would reach is driven by the
 * loader data a returning person arrives with instead.
 *
 * Every assertion below has a control that makes it fail: the "nothing is
 * preselected" case is the same assertion as the "the stored style is ticked"
 * case with the opposite fixture, and each conditional follow-up is asserted
 * present in one fixture and absent in another.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { z } from 'zod';
import { RouterProvider, createMemoryRouter } from 'react-router';

import { withI18n } from './trends-i18n-harness';
import { isHiddenLayer, outerElements } from './markup-elements';
import { StyleCautionNote, StyleStep, canShowStyleCaution } from '../../app/routes/onboarding';
import type { StyleStepData } from '../../app/routes/onboarding';
import { EATING_STYLE_IDS, STYLE_CAUTION_SOURCE_URL } from '../../app/lib/eating-style';
import type { EatingStyleId } from '../../app/lib/eating-style';
import type { ReproductiveStatus } from '../../app/lib/local-store/schema';

/** The loader fields `StyleStep` reads, flattened. Defaults are a first-run device: nothing stored. */
interface StyleStepFixture {
  eatingStyle: EatingStyleId | null;
  mainGoal: string | null;
  goalNetCarbsCeilingG: number | null;
  goalKcalTarget: number | null;
  goalProteinFloorG: number | null;
  reproductiveStatus: ReproductiveStatus | null;
}

function fixture(overrides: Partial<StyleStepFixture> = {}): StyleStepFixture {
  return {
    eatingStyle: null,
    mainGoal: null,
    goalNetCarbsCeilingG: null,
    goalKcalTarget: null,
    goalProteinFloorG: null,
    reproductiveStatus: null,
    ...overrides,
  };
}

/**
 * Renders the step inside a memory router, because it contains a `<Form>` and
 * a `useNavigation()` call, both of which need a data router in context.
 */
function renderStyleStep(data: StyleStepFixture): string {
  const loaderData: StyleStepData = {
    eatingStyle: data.eatingStyle,
    mainGoal: data.mainGoal,
    goalNetCarbsCeilingG: data.goalNetCarbsCeilingG,
    goalKcalTarget: data.goalKcalTarget,
    goalProteinFloorG: data.goalProteinFloorG,
    bodyMetrics: { reproductiveStatus: data.reproductiveStatus },
  };
  const element = createElement(StyleStep, { loaderData, errors: {} });
  const router = createMemoryRouter([{ path: '/onboarding', element: withI18n(element) }], {
    initialEntries: ['/onboarding?step=focus'],
  });
  return renderToStaticMarkup(createElement(RouterProvider, { router }));
}

/** Every `<input type="radio" name="eatingStyle" ...>` tag in the markup. */
function styleRadios(markup: string): string[] {
  return markup.match(/<input[^>]*name="eatingStyle"[^>]*>/g) ?? [];
}

/** The `checked` ATTRIBUTE. The word alone also stands in the class list, which draws a ticked mark in ink. */
function isTicked(tag: string): boolean {
  return /\schecked=""/.test(tag);
}

describe('the style list', () => {
  it('renders the five styles as one single-select group, in the table order', () => {
    const markup = renderStyleStep(fixture());
    const values = styleRadios(markup).map((tag) => /value="([^"]+)"/.exec(tag)?.[1]);
    assert.deepEqual(values, [...EATING_STYLE_IDS]);
  });

  it('names each style in the shipped English copy, so no raw key reaches a screen', () => {
    const markup = renderStyleStep(fixture());
    for (const label of ['Low-carb', 'Low-carb and calories', 'Calories', 'High protein', 'Just track']) {
      assert.ok(markup.includes(label), `missing style label: ${label}`);
    }
  });

  it('carries the "most people start here" hint, and only on low-carb', () => {
    const markup = renderStyleStep(fixture());
    const hints = markup.match(/Most people start here/g) ?? [];
    assert.equal(hints.length, 1);
    // The hint sits inside the low-carb card: after that card's radio, and
    // before the next style's.
    const hintAt = markup.indexOf('Most people start here');
    assert.ok(markup.indexOf('value="low-carb"') < hintAt);
    assert.ok(hintAt < markup.indexOf('value="low-carb-low-kcal"'));
  });

  // THE CONTROL THE SPEC NAMES. A first render ticks nothing, and the case
  // below proves this assertion can fail: the same count, taken from a
  // returning person's fixture, is 1.
  it('ticks nothing on a first run', () => {
    const checked = styleRadios(renderStyleStep(fixture())).filter((tag) => isTicked(tag));
    assert.deepEqual(checked, []);
  });

  it('ticks exactly the stored style for a returning person', () => {
    const checked = styleRadios(renderStyleStep(fixture({ eatingStyle: 'high-protein' }))).filter((tag) =>
      isTicked(tag),
    );
    assert.equal(checked.length, 1);
    assert.ok(checked[0]?.includes('value="high-protein"'));
  });

  it('ticks the style derived from the numbers when the profile predates the stored pick', () => {
    const checked = styleRadios(renderStyleStep(fixture({ goalNetCarbsCeilingG: 50 }))).filter((tag) =>
      isTicked(tag),
    );
    assert.equal(checked.length, 1);
    assert.ok(checked[0]?.includes('value="low-carb"'));
  });
});

/** Whether the 20/50/100 g sub step is on screen. */
function hasCarbSubStep(markup: string): boolean {
  return markup.includes('name="carbPreset"');
}

/** Whether the calorie target field is on screen. */
function hasKcalField(markup: string): boolean {
  return markup.includes('name="kcalTarget"');
}

describe('the two follow-up questions', () => {
  it('asks neither of them before a style is picked', () => {
    const markup = renderStyleStep(fixture());
    assert.equal(hasCarbSubStep(markup), false);
    assert.equal(hasKcalField(markup), false);
  });

  it('asks for a ceiling and nothing else on low-carb', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'low-carb' }));
    assert.equal(hasCarbSubStep(markup), true);
    assert.equal(hasKcalField(markup), false);
  });

  it('asks for both on low-carb-low-kcal', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'low-carb-low-kcal' }));
    assert.equal(hasCarbSubStep(markup), true);
    assert.equal(hasKcalField(markup), true);
  });

  it('asks for a target and nothing else on low-kcal', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'low-kcal' }));
    assert.equal(hasCarbSubStep(markup), false);
    assert.equal(hasKcalField(markup), true);
  });

  it('asks for neither on high-protein or just-track', () => {
    for (const style of ['high-protein', 'just-track'] as const) {
      const markup = renderStyleStep(fixture({ eatingStyle: style }));
      assert.equal(hasCarbSubStep(markup), false, `${style} must not ask for a ceiling`);
      assert.equal(hasKcalField(markup), false, `${style} must not ask for a target`);
    }
  });

  it('offers three ceilings, without "decide later"', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'low-carb' }));
    const chips = markup.match(/<input[^>]*name="carbPreset"[^>]*>/g) ?? [];
    assert.equal(chips.length, 3);
    assert.equal(markup.includes('value="later"'), false);
  });

  it('ticks no ceiling for a fresh carb pick, and the stored one for a returning person', () => {
    const fresh = (renderStyleStep(fixture({ eatingStyle: 'low-carb' })).match(
      /<input[^>]*name="carbPreset"[^>]*>/g,
    ) ?? []).filter((tag) => isTicked(tag));
    assert.deepEqual(fresh, []);
    const returning = (renderStyleStep(fixture({ eatingStyle: 'low-carb', goalNetCarbsCeilingG: 20 })).match(
      /<input[^>]*name="carbPreset"[^>]*>/g,
    ) ?? []).filter((tag) => isTicked(tag));
    assert.equal(returning.length, 1);
    assert.ok(returning[0]?.includes('value="keto"'));
  });
});

/** Renders the note on its own: it is presentational and needs no router. */
function renderCaution(style: EatingStyleId | null, reproductiveStatus: ReproductiveStatus | null): string {
  return renderToStaticMarkup(withI18n(createElement(StyleCautionNote, { style, reproductiveStatus })));
}

describe('the caution note', () => {
  /** The three styles that restrict energy or carbohydrate. */
  const CAUTIONED: readonly EatingStyleId[] = ['low-carb', 'low-carb-low-kcal', 'low-kcal'];

  it('shows for the three restricting styles when the person is pregnant or lactating', () => {
    for (const status of ['pregnant', 'lactating'] as const) {
      for (const style of CAUTIONED) {
        const markup = renderCaution(style, status);
        assert.ok(markup.includes(STYLE_CAUTION_SOURCE_URL), `${style}/${status} must link the source`);
        assert.ok(markup.includes('midwife'), `${style}/${status} must carry the note`);
      }
    }
  });

  // THE CONTROL. Same statuses, the other two styles: nothing at all. Without
  // it, a note that rendered unconditionally would satisfy the case above.
  it('stays away from the two styles it points people at', () => {
    for (const status of ['pregnant', 'lactating'] as const) {
      for (const style of ['high-protein', 'just-track'] as const) {
        assert.equal(renderCaution(style, status), '', `${style}/${status} must render nothing`);
      }
    }
  });

  it('stays away from every style when the status is not one of the two', () => {
    const quietStatuses: readonly (ReproductiveStatus | null)[] = [null, 'none'];
    for (const status of quietStatuses) {
      for (const style of EATING_STYLE_IDS) {
        assert.equal(renderCaution(style, status), '', `${style}/${String(status)} must render nothing`);
      }
    }
  });

  it('renders nothing before a style is picked', () => {
    assert.equal(renderCaution(null, 'pregnant'), '');
  });

  it('is muted text with a link, never a block or a number', () => {
    const markup = renderCaution('low-carb', 'pregnant');
    assert.ok(markup.includes('text-muted-foreground'));
    assert.equal(/\d/.test(markup.replace(/<a[^>]*>/g, '')), false, 'the note must carry no number');
  });
});

/**
 * The words the English catalog puts INSIDE the caution note's source link.
 * Read from the catalog, so a rewording does not redden this file, but a run
 * that stops landing inside the link does: a `<source>` tag is a void element
 * to the Trans parser, and with it the link was drawn empty while its words
 * sat after it as plain text.
 */
function cautionLinkWords(): string {
  const catalog = z
    .object({ onboarding: z.object({ style: z.object({ caution: z.string() }) }) })
    .parse(JSON.parse(readFileSync(fileURLToPath(new URL('../../app/i18n/locales/en/common.json', import.meta.url)), 'utf8')));
  const words = /<sourceLink>(.+?)<\/sourceLink>/.exec(catalog.onboarding.style.caution)?.[1];
  if (words === undefined) throw new Error('the caution sentence has no <sourceLink> run');
  return words;
}

/** The text inside the first `<a ...>` of the markup, or `null` when there is no link. */
function firstLinkText(markup: string): string | null {
  return /<a [^>]*>([^<]*)<\/a>/.exec(markup)?.[1] ?? null;
}

describe('the caution note source link', () => {
  it('carries the words the catalog puts inside it', () => {
    assert.equal(firstLinkText(renderCaution('low-carb', 'pregnant')), cautionLinkWords());
    // CONTROL: the empty link the void `<source>` tag produced fails the same check.
    assert.notEqual(firstLinkText('<p>Read <a href="x"></a>what the DGE advises.</p>'), cautionLinkWords());
  });
});

describe('the caution note on a first run', () => {
  // Not a wish, a consequence of the step order: the body step, where a
  // status is recorded, comes after this one. A first-run device therefore has
  // no status to caution about, and the settings style card is the surface
  // that carries the note for everyone else (M210 spec 04).
  it('cannot appear, because the style step comes before the body step', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'low-carb' }));
    assert.equal(markup.includes(STYLE_CAUTION_SOURCE_URL), false);
  });

  it('appears for someone who re-enters the wizard with a status already on file', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'low-carb', reproductiveStatus: 'pregnant' }));
    assert.ok(markup.includes(STYLE_CAUTION_SOURCE_URL));
  });
});

/** Every submit button in the markup that would post the `skip` intent. */
function skipSubmits(markup: string): string[] {
  return markup.match(/<button[^>]*value="skip"[^>]*>/g) ?? [];
}

describe('the step has no Skip', () => {
  // Skipping a step means "do not answer this". Every other step in the wizard
  // has that as a distinct outcome, but this one spells it out as an answer:
  // `just-track` IS the no-goal pick. A Skip link beside it would offer the
  // same decision twice, once writing a style and once writing nothing.
  it('offers Continue and no Skip on the style step', () => {
    const markup = renderStyleStep(fixture());
    assert.ok(markup.includes('Continue'), 'the primary action must still be there');
    assert.deepEqual(skipSubmits(markup), []);
    assert.equal(markup.includes('Skip for now'), false);
  });

  // THE CONTROL. The same two assertions over markup that DOES carry the link,
  // so neither can pass by matching a string the screen never renders.
  it('CONTROL: markup that still carries the Skip link fails both assertions', () => {
    const withSkip =
      renderStyleStep(fixture()) + '<button type="submit" name="_intent" value="skip">Skip for now</button>';
    assert.throws(() => assert.deepEqual(skipSubmits(withSkip), []));
    assert.throws(() => assert.equal(withSkip.includes('Skip for now'), false));
  });
});

/** Every `<input type="radio" name="mainGoal" ...>` tag in the markup. */
function mainGoalRadios(markup: string): string[] {
  return markup.match(/<input[^>]*name="mainGoal"[^>]*>/g) ?? [];
}

/** The value of the one ticked main goal radio, or `null`. */
function checkedMainGoal(markup: string): string | null {
  const checked = mainGoalRadios(markup).filter((tag) => isTicked(tag));
  if (checked.length > 1) throw new Error('more than one main goal is ticked');
  return /value="([^"]+)"/.exec(checked[0] ?? '')?.[1] ?? null;
}

describe('the main goal list', () => {
  // On screen from the first paint (owner report, 2026-10-01): appearing on
  // the first style pick pushed the actions down.
  it('is on screen before a style is picked, with nothing ticked', () => {
    const fresh = renderStyleStep(fixture());
    assert.equal(mainGoalRadios(fresh).length, 3);
    assert.equal(checkedMainGoal(fresh), null, 'nothing ticked, so nothing is submitted before a pick');
    // CONTROL: the same reader finds a tick once a style is on file.
    assert.equal(checkedMainGoal(renderStyleStep(fixture({ eatingStyle: 'low-carb' }))), 'net-carbs');
  });

  it("starts on the style's lens", () => {
    assert.equal(checkedMainGoal(renderStyleStep(fixture({ eatingStyle: 'low-carb' }))), 'net-carbs');
    assert.equal(checkedMainGoal(renderStyleStep(fixture({ eatingStyle: 'low-kcal' }))), 'calories');
    assert.equal(checkedMainGoal(renderStyleStep(fixture({ eatingStyle: 'high-protein' }))), 'protein');
    assert.equal(checkedMainGoal(renderStyleStep(fixture({ eatingStyle: 'just-track' }))), 'net-carbs');
  });

  it('starts on a stored pick over the lens, and ignores a stored value it does not know', () => {
    assert.equal(
      checkedMainGoal(renderStyleStep(fixture({ eatingStyle: 'low-carb', mainGoal: 'protein' }))),
      'protein',
    );
    assert.equal(checkedMainGoal(renderStyleStep(fixture({ eatingStyle: 'low-kcal', mainGoal: 'fiber' }))), 'calories');
  });
});

describe('the carb limit detail line', () => {
  it('draws every detail line from the first paint, and shows none until a chip is picked', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'low-carb' }));
    const detail = /<p data-slot="carb-preset-detail"[^>]*>([\s\S]*?)<\/p>/.exec(markup)?.[1] ?? '';
    const spans = detail.match(/<span[^>]*>[^<]*<\/span>/g) ?? [];
    assert.equal(spans.length, 3, 'one line per preset, stacked in one cell');
    assert.ok(
      spans.every((span) => span.includes('invisible')),
      'nothing picked, so every line holds its space and shows nothing',
    );
    // CONTROL: a stored ceiling ticks its chip, and exactly that line shows.
    const picked = renderStyleStep(fixture({ eatingStyle: 'low-carb', goalNetCarbsCeilingG: 50 }));
    const pickedDetail = /<p data-slot="carb-preset-detail"[^>]*>([\s\S]*?)<\/p>/.exec(picked)?.[1] ?? '';
    const visible = (pickedDetail.match(/<span[^>]*>[^<]*<\/span>/g) ?? []).filter(
      (span) => !span.includes('invisible'),
    );
    assert.equal(visible.length, 1);
    assert.ok(visible[0]?.includes('Under 50 g'));
  });
});

/** The attribute each slot of the follow-up cell carries. */
const FOLLOW_UP_SLOT = 'data-follow-up-slot=';

/** The follow-up slots in the markup, each as `key` plus whether a person can see it. */
function followUpSlots(markup: string): { key: string | undefined; isShown: boolean; markup: string }[] {
  return outerElements(markup, FOLLOW_UP_SLOT).map((slot) => ({
    key: /data-follow-up-slot="([^"]+)"/.exec(slot)?.[1],
    isShown: !isHiddenLayer(slot),
    markup: slot,
  }));
}

describe('the follow-up cell', () => {
  it('reserves a caution slot only for a status the note can apply to', () => {
    assert.equal(canShowStyleCaution(null), false);
    assert.equal(canShowStyleCaution('none'), false);
    // CONTROL: a pregnancy or a lactation on file reserves it.
    assert.equal(canShowStyleCaution('pregnant'), true);
    assert.equal(canShowStyleCaution('lactating'), true);
  });

  it('draws each slot once from the first paint, all hidden, and none of them submits', () => {
    const slots = followUpSlots(renderStyleStep(fixture()));
    assert.deepEqual(
      slots.map((slot) => slot.key),
      ['carbs', 'kcal'],
    );
    assert.ok(slots.every((slot) => !slot.isShown), 'before a pick every slot holds its space and shows nothing');
    for (const slot of slots) {
      const inputs = slot.markup.match(/<input[^>]*>/g) ?? [];
      assert.ok(inputs.length > 0, `${slot.key}: the reader found the slot's inputs`);
      assert.ok(
        inputs.every((input) => !input.includes(' name=') && input.includes(' disabled=""')),
        `${slot.key}: a hidden input is disabled and nameless`,
      );
      assert.ok(slot.markup.slice(0, slot.markup.indexOf('>')).includes('inert'), `${slot.key}: inert`);
    }
  });

  it('draws the calorie field exactly once, in its own place, for every style', () => {
    for (const style of EATING_STYLE_IDS) {
      const fields = renderStyleStep(fixture({ eatingStyle: style })).match(/<input[^>]*type="number"[^>]*>/g) ?? [];
      assert.equal(fields.length, 1, `${style}: one calorie field, so a switch cannot move it`);
    }
  });

  it("shows exactly the slots the picked style asks for, in the order caution, carbs, calories", () => {
    const expected = {
      'low-carb': ['carbs'],
      'low-carb-low-kcal': ['carbs', 'kcal'],
      'low-kcal': ['kcal'],
      'high-protein': [],
      'just-track': [],
    } satisfies Record<EatingStyleId, string[]>;
    for (const style of EATING_STYLE_IDS) {
      const shown = followUpSlots(renderStyleStep(fixture({ eatingStyle: style }))).filter((slot) => slot.isShown);
      assert.deepEqual(
        shown.map((slot) => slot.key),
        expected[style],
        `${style}: the shown slots`,
      );
    }
    const pregnant = followUpSlots(
      renderStyleStep(fixture({ eatingStyle: 'low-carb-low-kcal', reproductiveStatus: 'pregnant' })),
    );
    assert.deepEqual(
      pregnant.map((slot) => slot.key),
      ['caution', 'carbs', 'kcal'],
    );
  });

  it('holds the caution note hidden for a pregnant person on a style it does not apply to', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'high-protein', reproductiveStatus: 'pregnant' }));
    // Drawn, which reserves its height...
    assert.ok(markup.includes(STYLE_CAUTION_SOURCE_URL));
    // ...and read by nobody.
    assert.deepEqual(
      followUpSlots(markup).filter((slot) => slot.isShown),
      [],
    );
    // CONTROL: the same person on low-carb reads it.
    const lowCarb = followUpSlots(
      renderStyleStep(fixture({ eatingStyle: 'low-carb', reproductiveStatus: 'pregnant' })),
    ).filter((slot) => slot.isShown);
    assert.deepEqual(
      lowCarb.map((slot) => slot.key),
      ['caution', 'carbs'],
    );
    assert.ok(lowCarb[0]?.markup.includes(STYLE_CAUTION_SOURCE_URL));
  });
});

describe('the calorie target', () => {
  it('starts from the stored target, which the step holds so a style switch keeps a typed one', () => {
    const markup = renderStyleStep(fixture({ eatingStyle: 'low-kcal', goalKcalTarget: 1800 }));
    assert.ok(markup.includes('value="1800"'));
    // CONTROL: with nothing stored, the field carries no number.
    const blank = renderStyleStep(fixture({ eatingStyle: 'low-kcal' }));
    assert.equal(blank.includes('value="1800"'), false);
  });
});
