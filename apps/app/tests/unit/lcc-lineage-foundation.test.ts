/**
 * The foundation of the lowcarbcheck restyle (M243 spec 01): the font roles and a graph-paper
 * utility. Since 2026-12-23 reading text is Inter and structure text is Victor Mono.
 *
 * Every rule below is read out of the source text, not rendered, because it is a
 * sentence about a few files: `app/root.tsx`, `app/app.css`, and the legal routes with the one
 * component they all draw through (`app/components/content-article.tsx`, M246).
 * The browser tier (`tests/e2e/lcc-lineage-foundation.spec.ts`) reads the computed and
 * the painted face off a real page. This file is the cheap half that fails in a second,
 * before a build.
 *
 * ── FONT ROLES, ONE LINE EACH ──
 * A screen asks for a role (`font-body`, `font-prose`, `font-display`), never for a face.
 * `--font-body` is the one line that decides the face of all reading text,
 * and the face names live nowhere else, so this file pins the roles and then pins
 * that no rule outside them names a face.
 *
 * ── EVERY ASSERTION HAS A CONTROL ──
 * A check that cannot fail is worse than no check. `className.includes('font-body')` would
 * match `sm:font-body` and `font-bodyish`, and a CSS grep would match a rule that lives only
 * inside a comment. So each predicate here works on WHOLE class tokens or on the
 * comment-stripped rule body, and each one is also run against a bad input that must make it
 * answer no: the old `font-sans` body, a `.prose` rule that names the body role, a grid that
 * paints a hex literal.
 *
 * ── WHAT IS NOT PINNED ──
 * WHERE `.surface-grid` is drawn. The landing hero section wears the class and the in-app hero
 * panel draws the same paper from `.surface-brand` (behind a fading band since 2026-10-11, see the
 * last block of this file), so a source count here would be the
 * weaker of two answers: `lcc-lineage-landing.spec.ts` and `lcc-lineage-hero.spec.ts` read what
 * a browser actually paints in each place.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import {
  BODY_STACK,
  BRAND_STACK,
  GRID_CELL_PX,
  GRID_LINE_ALPHA,
  HERO_BAND_FADE_END_PX,
  HERO_BAND_SOLID_PX,
  HERO_GRID_LINE_ALPHA,
  INTER_FALLBACK,
  LABEL_STACK,
  MONO_STACK,
  PROSE_STACK,
  TITLE_STACK,
  VICTOR_MONO_FALLBACK,
} from '../design-contract';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ROOT_SOURCE = readFileSync(join(ROOT, 'app/root.tsx'), 'utf8');
const APP_CSS = readFileSync(join(ROOT, 'app/app.css'), 'utf8');
const LEGAL_DIRECTORY = join(ROOT, 'app/routes/legal');
/** The one component every legal route draws its page through, and so the one `<article>` there is. */
const CONTENT_ARTICLE = readFileSync(join(ROOT, 'app/components/content-article.tsx'), 'utf8');

/** How many legal routes exist today. A tenth page must be added here on purpose. */
const LEGAL_ROUTE_COUNT = 9;

/** The class list of the first `<tag className="...">` in `source`, or null when there is none. */
function classListOfTag({ source, tag }: { source: string; tag: string }): string | null {
  const match = new RegExp(`<${tag}\\s+className="([^"]*)"`).exec(source);
  return match === null ? null : match[1];
}

/** Whether `classList` carries `token` as a whole class, so `sm:font-body` never counts. */
function hasClassToken({ classList, token }: { classList: string | null; token: string }): boolean {
  if (classList === null) return false;
  return classList.split(/\s+/).includes(token);
}

/** The stylesheet with every block comment removed, so a rule written only in prose is not a rule. */
function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * The stylesheet without its comments and without its `@font-face` blocks. A `font-family` inside
 * `@font-face` names the face that block DECLARES; it sets no element's face.
 */
function withoutFontFaces(css: string): string {
  return withoutComments(css).replace(/@font-face\s*\{[^}]*\}/g, '');
}

/** The body of every `@font-face` block, comments ignored, in file order. */
function fontFaceBodiesOf(css: string): string[] {
  return [...withoutComments(css).matchAll(/@font-face\s*\{([^}]*)\}/g)].map((match) => match[1]);
}

/** Escapes a string for use inside a RegExp. */
function escapeForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The declarations of every flat rule for exactly `selector`, in file order. */
function ruleBodiesOf({ css, selector }: { css: string; selector: string }): string[] {
  const pattern = new RegExp(`(?:^|[\\s{}])${escapeForPattern(selector)}\\s*\\{([^}]*)\\}`, 'g');
  return [...withoutComments(css).matchAll(pattern)].map((match) => match[1]);
}

/** The declarations of the first flat rule for exactly `selector`, or null when there is none. */
function ruleBodyOf({ css, selector }: { css: string; selector: string }): string | null {
  return ruleBodiesOf({ css, selector })[0] ?? null;
}

/** Every value a custom property or property is declared with, in file order, comments ignored. */
function valuesOf({ css, property }: { css: string; property: string }): string[] {
  const pattern = new RegExp(`(?:^|[\\s;{])${escapeForPattern(property)}:\\s*([^;}]*)[;}]`, 'g');
  return [...withoutComments(css).matchAll(pattern)].map((match) => match[1].trim());
}

/** How many times `needle` appears in `text`. */
function occurrencesOf({ text, needle }: { text: string; needle: string }): number {
  return text.split(needle).length - 1;
}

/** Whether the body asks for the body font role, by the class token the body carries. */
function bodyAsksForBodyRole(source: string): boolean {
  return hasClassToken({ classList: classListOfTag({ source, tag: 'body' }), token: 'font-body' });
}

/** Whether `--font-body` is declared exactly once, and as `stack`. */
function bodyRoleIs({ css, stack }: { css: string; stack: string }): boolean {
  const declared = valuesOf({ css, property: '--font-body' });
  return declared.length === 1 && declared[0] === stack;
}

/** Whether some `body` rule turns ligatures off. */
function bodyTurnsLigaturesOff(css: string): boolean {
  return ruleBodiesOf({ css, selector: 'body' }).some((body) => /(?:^|[\s;])font-variant-ligatures:\s*none\b/.test(body));
}

/** Whether `.prose` opts back into the prose role, and into nothing else. */
function proseAsksForProseRole(css: string): boolean {
  const body = ruleBodyOf({ css, selector: '.prose' });
  if (body === null) return false;
  return /(?:^|[\s;])font-family:\s*var\(--font-prose\)\s*;?\s*$/.test(body);
}

/** The grid rule's body, or null when `.surface-grid` is not a rule. */
function gridBodyOf(css: string): string | null {
  return ruleBodyOf({ css, selector: '.surface-grid' });
}

/** Whether both grid layers read the themed border token at the contract alpha, and there are exactly two. */
function gridReadsBorderToken(css: string): boolean {
  const body = gridBodyOf(css);
  if (body === null) return false;
  const layers = occurrencesOf({ text: body, needle: 'linear-gradient(' });
  const reads = occurrencesOf({ text: body, needle: `hsl(var(--border) / ${GRID_LINE_ALPHA})` });
  return layers === 2 && reads === 2;
}

/** Whether the grid rule is free of any `#` colour literal. */
function gridHasNoHexLiteral(css: string): boolean {
  const body = gridBodyOf(css);
  return body !== null && !body.includes('#');
}

/** The hero panel's rule body, or null when `.surface-brand` is not a rule. */
function heroBodyOf(css: string): string | null {
  return ruleBodyOf({ css, selector: '.surface-brand' });
}

/** One declaration's value out of a rule body, whitespace collapsed to single spaces, or null. */
function declarationOf({ body, property }: { body: string; property: string }): string | null {
  const match = new RegExp(`(?:^|[\\s;])${escapeForPattern(property)}:\\s*([^;]*);`).exec(body);
  return match === null ? null : match[1].replace(/\s+/g, ' ').trim();
}

/** The cover layer the hero lists FIRST: clear to the solid height, opaque card at the fade end. */
const HERO_COVER_LAYER =
  `linear-gradient(to bottom, transparent 0, transparent ${HERO_BAND_SOLID_PX}px, ` +
  `hsl(var(--card)) ${HERO_BAND_FADE_END_PX}px)`;

/** One paper layer of the hero, on the border token at the hero alpha. */
function heroPaperLayer(direction: string): string {
  return `linear-gradient(${direction}, hsl(var(--border) / ${HERO_GRID_LINE_ALPHA}) 1px, transparent 1px)`;
}

/** A `.surface-brand` rule around a body, so a control can rebuild or break the real one. */
function heroRule(body: string): string {
  return `.surface-brand { ${body} }`;
}

/**
 * Whether the hero is graph paper behind a fading band: the cover first, then the two paper layers
 * on the border token at the hero alpha, the cover sized to the whole panel and not repeated, no
 * mask on the panel, and no pseudo-element carrying the paper.
 */
function heroFadesOverTheBand(css: string): boolean {
  const body = heroBodyOf(css);
  if (body === null) return false;
  const image = declarationOf({ body, property: 'background-image' });
  if (image === null) return false;
  const expected = [HERO_COVER_LAYER, heroPaperLayer('to right'), heroPaperLayer('to bottom')].join(', ');
  const size = declarationOf({ body, property: 'background-size' });
  const repeat = declarationOf({ body, property: 'background-repeat' });
  const hasMask = /(?:^|[\s;-])mask(?:-image)?:/.test(body);
  const hasPseudo = ruleBodiesOf({ css, selector: '.surface-brand::before' }).length > 0;
  const hasFill = declarationOf({ body, property: 'background-color' }) === 'hsl(var(--card))';
  return (
    image === expected &&
    size === `100% 100%, ${GRID_CELL_PX}px ${GRID_CELL_PX}px, ${GRID_CELL_PX}px ${GRID_CELL_PX}px` &&
    repeat === 'no-repeat, repeat, repeat' &&
    hasFill &&
    !hasMask &&
    !hasPseudo
  );
}

/** Every `.tsx` file directly under the legal routes, as `[name, source]` pairs. */
function legalSources(): [string, string][] {
  return readdirSync(LEGAL_DIRECTORY)
    .filter((name) => name.endsWith('.tsx'))
    .map((name): [string, string] => [name, readFileSync(join(LEGAL_DIRECTORY, name), 'utf8')]);
}

/** Whether a legal page's `<article>` container asks for the prose role. */
function articleAsksForProseRole(source: string): boolean {
  return hasClassToken({ classList: classListOfTag({ source, tag: 'article' }), token: 'font-prose' });
}

describe('the body face', () => {
  it('asks for the body font role: <body> carries the font-body token', () => {
    assert.equal(bodyAsksForBodyRole(ROOT_SOURCE), true, 'root.tsx <body> must carry font-body');
  });

  it('names no face on the body directly', () => {
    const classList = classListOfTag({ source: ROOT_SOURCE, tag: 'body' });
    for (const token of ['font-sans', 'font-mono', 'font-display']) {
      assert.equal(hasClassToken({ classList, token }), false, `the body must not carry ${token}`);
    }
  });

  it('CONTROL: the old sans body, a responsive variant and a longer token all answer no', () => {
    assert.equal(bodyAsksForBodyRole('<body className="font-sans">'), false, 'the old body must fail');
    assert.equal(bodyAsksForBodyRole('<body className="font-mono">'), false, 'a face token is not the role');
    assert.equal(bodyAsksForBodyRole('<body className="sm:font-body">'), false, 'a responsive variant is not the body');
    assert.equal(bodyAsksForBodyRole('<body className="font-bodyish">'), false, 'a longer token is not font-body');
    assert.equal(bodyAsksForBodyRole('<div className="font-body">'), false, 'a class on another element is not the body');
    assert.equal(bodyAsksForBodyRole('<body className="antialiased font-body">'), true, 'the token is found after another');
  });
});

describe('the font roles', () => {
  it('declares the body role once, as Inter, its fallback, then the device sans', () => {
    assert.equal(bodyRoleIs({ css: APP_CSS, stack: BODY_STACK }), true, `--font-body must be exactly: ${BODY_STACK}`);
  });

  it('declares prose as Inter, and title, label, mono and brand as Victor Mono', () => {
    assert.deepEqual(valuesOf({ css: APP_CSS, property: '--font-prose' }), [PROSE_STACK]);
    assert.deepEqual(valuesOf({ css: APP_CSS, property: '--font-sans' }), [BODY_STACK]);
    assert.deepEqual(valuesOf({ css: APP_CSS, property: '--font-title' }), [TITLE_STACK]);
    assert.deepEqual(valuesOf({ css: APP_CSS, property: '--font-label' }), [LABEL_STACK]);
    assert.deepEqual(valuesOf({ css: APP_CSS, property: '--font-mono' }), [MONO_STACK]);
    assert.deepEqual(valuesOf({ css: APP_CSS, property: '--font-brand' }), [BRAND_STACK]);
  });

  it('keeps `font-display` as an alias of the brand role, so there is one line that names the wordmark face', () => {
    assert.deepEqual(valuesOf({ css: APP_CSS, property: '--font-display' }), ['var(--font-brand)']);
  });

  it('lets no rule name a face: every font-family declaration reads a role', () => {
    const families = valuesOf({ css: withoutFontFaces(APP_CSS), property: 'font-family' });
    // The figure fields and their placeholder, h1 to h3, then th, in the base layer, then `.prose`.
    assert.deepEqual(families, [
      'var(--font-mono)',
      'var(--font-body)',
      'var(--font-title)',
      'var(--font-label)',
      'var(--font-prose)',
    ]);
  });

  it('declares only the two fallback faces the stacks name, with every metric override, in its @font-face blocks', () => {
    const bodies = fontFaceBodiesOf(APP_CSS);
    // One regular and one bold face of each fallback, and a medium one of Inter, whose letters get
    // wider with the weight. Victor Mono's do not.
    assert.deepEqual(
      bodies.flatMap((body) => valuesOf({ css: body, property: 'font-family' })),
      [VICTOR_MONO_FALLBACK, VICTOR_MONO_FALLBACK, INTER_FALLBACK, INTER_FALLBACK, INTER_FALLBACK].map(
        (family) => `'${family}'`,
      ),
    );
    for (const body of bodies) {
      for (const descriptor of ['size-adjust', 'ascent-override', 'descent-override', 'line-gap-override']) {
        assert.equal(valuesOf({ css: body, property: descriptor }).length, 1, `the fallback face needs ${descriptor}`);
      }
    }
  });

  it('CONTROL: a face set on an element next to an @font-face is still seen, and the declared face is not', () => {
    const css = `@font-face { font-family: 'X'; src: local('Y'); }\n.a { font-family: 'Z'; }`;
    assert.deepEqual(valuesOf({ css: withoutFontFaces(css), property: 'font-family' }), ["'Z'"]);
    assert.deepEqual(fontFaceBodiesOf(`/* @font-face { font-family: 'X'; } */`), [], 'a block in a comment is not a block');
  });

  it('turns ligatures off on the body, so ->, <= and != typed in a food name are drawn as typed', () => {
    assert.equal(bodyTurnsLigaturesOff(APP_CSS), true);
  });

  it('CONTROL: a mono stack, a doubled declaration, a comment-only line and a ligature-on body all answer no', () => {
    assert.equal(
      bodyRoleIs({ css: `@theme { --font-body: ${MONO_STACK}; }`, stack: BODY_STACK }),
      false,
      'a body role that flipped back to Victor Mono must fail',
    );
    assert.equal(
      bodyRoleIs({ css: `@theme { --font-body: ${BODY_STACK}; --font-body: ${BODY_STACK}; }`, stack: BODY_STACK }),
      false,
      'two declarations are two places to flip',
    );
    assert.equal(
      bodyRoleIs({ css: `@theme { /* --font-body: ${BODY_STACK}; */ }`, stack: BODY_STACK }),
      false,
      'a declaration written only in a comment is not a declaration',
    );
    assert.equal(bodyTurnsLigaturesOff('body { color: red; }'), false, 'a body without the property must fail');
    assert.equal(
      bodyTurnsLigaturesOff('body { font-variant-ligatures: normal; }'),
      false,
      'a body that turns ligatures on must fail',
    );
    assert.deepEqual(
      valuesOf({ css: 'body { font-family: "Victor Mono Variable"; }', property: 'font-family' }),
      ['"Victor Mono Variable"'],
      'the sweep above would see a face named outside the roles',
    );
  });
});

describe('.prose', () => {
  it('opts back into the prose role', () => {
    assert.equal(proseAsksForProseRole(APP_CSS), true, 'app.css needs .prose { font-family: var(--font-prose); }');
  });

  it('CONTROL: the body role, a face token, a comment-only rule, a missing rule and a longer selector all answer no', () => {
    assert.equal(proseAsksForProseRole('.prose { font-family: var(--font-body); }'), false, 'the body role must fail');
    assert.equal(proseAsksForProseRole('.prose { font-family: var(--font-sans); }'), false, 'a face token bypasses the role');
    assert.equal(
      proseAsksForProseRole('/* .prose { font-family: var(--font-prose); } */'),
      false,
      'a rule that exists only in a comment is not a rule',
    );
    assert.equal(proseAsksForProseRole('.other { color: red; }'), false, 'no .prose rule must fail');
    assert.equal(
      proseAsksForProseRole('.prose-zinc { font-family: var(--font-prose); }'),
      false,
      'a longer selector is a different rule',
    );
    assert.equal(
      proseAsksForProseRole('.a { top: 0 }\n.prose { font-family: var(--font-prose); }'),
      true,
      'a real rule passes',
    );
  });
});

describe('.surface-grid', () => {
  it('is a rule in app.css', () => {
    assert.notEqual(gridBodyOf(APP_CSS), null, 'app.css needs a .surface-grid rule');
  });

  it('paints two gradient layers, both from the themed border token at the contract alpha', () => {
    assert.equal(gridReadsBorderToken(APP_CSS), true);
  });

  it('writes no # colour literal', () => {
    assert.equal(gridHasNoHexLiteral(APP_CSS), true);
  });

  it('uses the contract cell size', () => {
    const body = gridBodyOf(APP_CSS);
    const cell = `background-size:\\s*${GRID_CELL_PX}px ${GRID_CELL_PX}px`;
    assert.ok(body !== null && new RegExp(cell).test(body), `the cell size is ${GRID_CELL_PX}px by ${GRID_CELL_PX}px`);
  });

  it('CONTROL: a brand-token grid, a one-layer grid and a hex grid all answer no', () => {
    const brandTokenGrid =
      `.surface-grid { background-image: linear-gradient(to right, hsl(var(--primary) / ${GRID_LINE_ALPHA}) 1px, transparent 1px), ` +
      `linear-gradient(to bottom, hsl(var(--primary) / ${GRID_LINE_ALPHA}) 1px, transparent 1px); }`;
    const oneLayerGrid = `.surface-grid { background-image: linear-gradient(to right, hsl(var(--border) / ${GRID_LINE_ALPHA}) 1px, transparent 1px); }`;
    const hexGrid =
      `.surface-grid { background-image: linear-gradient(to right, hsl(var(--border) / ${GRID_LINE_ALPHA}) 1px, transparent 1px), ` +
      'linear-gradient(to bottom, #cccccc 1px, transparent 1px); }';
    assert.equal(gridReadsBorderToken(brandTokenGrid), false, 'a grid on the brand token must fail');
    assert.equal(gridReadsBorderToken(oneLayerGrid), false, 'a single layer is not a grid');
    assert.equal(gridReadsBorderToken(hexGrid), false, 'a layer that skips the token must fail');
    assert.equal(gridHasNoHexLiteral(hexGrid), false, 'a hex literal in the rule must fail');
    assert.equal(gridHasNoHexLiteral('.other { color: red; }'), false, 'a missing rule must not pass as clean');
  });
});

describe('.surface-brand, the hero panel', () => {
  it('is a rule in app.css', () => {
    assert.notEqual(heroBodyOf(APP_CSS), null, 'app.css needs a .surface-brand rule');
  });

  it('is graph paper behind a fading band: a cover layer first, then the paper at the hero alpha', () => {
    assert.equal(heroFadesOverTheBand(APP_CSS), true);
  });

  it('draws the hero stronger than the page grid, which keeps its own alpha', () => {
    assert.ok(HERO_GRID_LINE_ALPHA > GRID_LINE_ALPHA, 'the operator chose a stronger line for the band');
    assert.ok(HERO_BAND_FADE_END_PX > HERO_BAND_SOLID_PX, 'the fade needs room to fade in');
  });

  it('CONTROL: a mask, a pseudo-element, the old alpha, a cover on the bottom and a wrong fade all answer no', () => {
    const real = heroBodyOf(APP_CSS);
    assert.notEqual(real, null);
    const body = real ?? '';
    const withMask = heroRule(`${body} mask-image: linear-gradient(to bottom, #000, transparent);`);
    const withPseudo = `${heroRule(body)}\n.surface-brand::before { content: ''; }`;
    const oldAlpha = heroRule(body.replaceAll(`/ ${HERO_GRID_LINE_ALPHA})`, `/ ${GRID_LINE_ALPHA})`));
    const coverLast = heroRule(
      body.replace(HERO_COVER_LAYER + ',', '').replace(
        'transparent 1px);',
        `transparent 1px), ${HERO_COVER_LAYER};`,
      ),
    );
    const fadeEarly = heroRule(body.replace(`${HERO_BAND_FADE_END_PX}px)`, `${HERO_BAND_SOLID_PX + 1}px)`));
    const noFill = heroRule(body.replace('background-color: hsl(var(--card));', ''));
    assert.equal(heroFadesOverTheBand(withMask), false, 'a mask on the panel masks its children');
    assert.equal(heroFadesOverTheBand(withPseudo), false, 'the paper is not a pseudo-element');
    assert.equal(heroFadesOverTheBand(oldAlpha), false, 'seven tenths is the page grid, not the hero');
    assert.equal(heroFadesOverTheBand(coverLast), false, 'a cover under the paper hides nothing');
    assert.equal(heroFadesOverTheBand(fadeEarly), false, 'the fade must end at the contract height');
    assert.equal(heroFadesOverTheBand(noFill), false, 'the card fill stays under the layers');
    assert.equal(heroFadesOverTheBand('.other { color: red; }'), false, 'a missing rule must not pass');
    // The reader itself: the real body, put back into a rule, still answers yes.
    assert.equal(heroFadesOverTheBand(heroRule(body)), true, 'the control rebuilds the real rule, so it can pass');
  });
});

describe('the legal pages', () => {
  it('finds every legal route, so the sweep below is not empty', () => {
    // CONTROL for the sweep: a walk over zero files would pass it while proving nothing.
    assert.equal(legalSources().length, LEGAL_ROUTE_COUNT, 'a legal route was added or removed: update the count');
  });

  it('draws every legal route through the one content article, so the next check covers them all', () => {
    // Since M246 no route writes its own <article>: the text is a mounted file and
    // `ContentArticle` (directly, or inside `ContentPageView`) is the only container.
    const offenders = legalSources()
      .filter(([, source]) => !/<Content(?:Article|PageView)\b/.test(source) || /<article\b/.test(source))
      .map(([name]) => name);
    assert.deepEqual(offenders, [], `these legal routes do not draw through ContentArticle: ${offenders.join(', ')}`);
  });

  it('gives the content <article> container the font-prose token', () => {
    assert.equal(articleAsksForProseRole(CONTENT_ARTICLE), true, 'legal pages would not ask for the prose role');
  });

  it('CONTROL: the old container, a face token and a responsive-only container answer no', () => {
    assert.equal(
      articleAsksForProseRole('<article className="prose prose-zinc dark:prose-invert max-w-none">'),
      false,
      'the container as it was must fail',
    );
    assert.equal(articleAsksForProseRole('<article className="font-sans prose">'), false, 'a face token must fail');
    assert.equal(articleAsksForProseRole('<article className="sm:font-prose prose">'), false, 'a responsive variant must fail');
    assert.equal(articleAsksForProseRole('<article className="font-prose prose">'), true, 'the token itself passes');
  });
});
