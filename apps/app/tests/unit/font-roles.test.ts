/**
 * Which face draws what (operator decision, 2026-12-23, DESIGN.md section 4).
 *
 * Inter is read, Victor Mono is structure: titles, labels, the wordmark, code, and a figure that
 * stands alone with its unit. ONE LINE, ONE FACE (operator, 2026-12-24): a figure in a sentence, a
 * meta line, a chip, a button or a field is in the face of its words. Until then every figure was
 * mono, and this file pinned the opposite.
 *
 * `lcc-lineage-foundation.test.ts` pins what each role declares. This file pins who asks for it.
 * Every scanner has a control that makes it say no.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { FIGURE_CLASS } from '../../app/components/figures';
import { CHIP_NEUTRAL, DATA_ROW_VALUE_CLASS } from '../../app/components/list-row';
import { STAT_FIGURE_CLASS } from '../../app/components/trends/stat-tile';
import { SECTION_EYEBROW_CLASS } from '../../app/components/typography';
import { CardTitle } from '../../app/components/ui/card';
import { FIELD_CLASS } from '../../app/lib/field-class';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Comments and string literals in one pass, so a `/*` inside a string never opens a comment. */
const COMMENT_OR_LITERAL = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g;

function isComment(token: string): boolean {
  return token.startsWith('//') || token.startsWith('/*');
}

function literalsOf(source: string): string[] {
  return [...source.matchAll(COMMENT_OR_LITERAL)]
    .map(([token]) => token)
    .filter((token) => !isComment(token))
    .map((token) => token.slice(1, -1));
}

/** The class tokens of a literal. Variants are dropped, so `sm:font-mono` is not the bare role. */
function tokensOf(literal: string): string[] {
  return literal.split(/\s+/);
}

/** A class that asks for a structure role, with or without a variant in front. */
const MONO_ROLE = /(?<![\w-])font-(?:mono|title|label|brand|display)(?![\w-])/;

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

/** The source of one function, from its declaration to its closing brace in column one. */
function functionSource({ source, name }: { source: string; name: string }): string {
  const start = source.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`No function ${name}`);
  // A bare `}` line. A parameter list that is broken over lines closes with `}: Type`, and that is not the end.
  return source.slice(start, source.indexOf('\n}\n', start));
}

function classTokensOf(markup: string): string[] {
  const match = /class="([^"]*)"/.exec(markup);
  if (match === null) throw new Error(`No class attribute in: ${markup}`);
  return tokensOf(match[1]);
}

/** The `font-family` a flat rule for exactly `selector` sets inside `@layer base`, or null. */
function baseFaceOf({ css, selector }: { css: string; selector: string }): string | null {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const layers = [...code.matchAll(/@layer base\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)];
  for (const [, layer] of layers) {
    for (const [, selectors, body] of layer.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const names = selectors.split(',').map((name) => name.trim());
      const face = /(?:^|[\s;])font-family:\s*([^;]+);/.exec(body)?.[1];
      if (names.includes(selector) && face !== undefined) return face.trim();
    }
  }
  return null;
}

/** The class literals of a component file, or of one function in it. */
function literalsIn({ file, name }: { file: string; name?: string }): string[] {
  const source = read(file);
  return literalsOf(name === undefined ? source : functionSource({ source, name }));
}

describe('one line, one face', () => {
  /** What stands in a line of words, so it takes that line's face: Inter (operator, 2026-12-24). */
  const READ_IN_A_LINE = [
    { name: 'Figures', literals: literalsIn({ file: 'app/components/figures.tsx' }) },
    { name: 'Badge', literals: literalsIn({ file: 'app/components/ui/badge.tsx' }) },
    { name: 'CHIP_NEUTRAL', literals: [CHIP_NEUTRAL] },
    { name: 'ChoiceChip', literals: literalsIn({ file: 'app/components/choice-chip.tsx' }) },
    { name: 'chips and switches', literals: literalsIn({ file: 'app/lib/choice-class.ts' }) },
    { name: 'FIELD_CLASS', literals: [FIELD_CLASS] },
    ...['button', 'input', 'textarea', 'native-select', 'select', 'label', 'calendar'].map((file) => ({
      name: file,
      literals: literalsIn({ file: `app/components/ui/${file}.tsx` }),
    })),
    {
      name: 'AlertDialogDescription',
      literals: literalsIn({ file: 'app/components/ui/alert-dialog.tsx', name: 'AlertDialogDescription' }),
    },
    {
      name: 'SheetDescription',
      literals: literalsIn({ file: 'app/components/ui/sheet.tsx', name: 'SheetDescription' }),
    },
  ];

  /** A figure with a box or a column of its own. It keeps the mono face, its unit with it. */
  const STANDS_ALONE = [
    { name: 'STAT_FIGURE_CLASS', literal: STAT_FIGURE_CLASS },
    { name: 'DATA_ROW_VALUE_CLASS', literal: DATA_ROW_VALUE_CLASS },
  ];

  it('names no mono role on a figure, a chip, a control or a description', () => {
    const offenders = READ_IN_A_LINE.filter(({ literals }) => literals.some((literal) => MONO_ROLE.test(literal)));
    assert.deepEqual(
      offenders.map(({ name }) => name),
      [],
    );
  });

  it('keeps the mono role, and one width per digit, on a figure that stands alone', () => {
    for (const { name, literal } of STANDS_ALONE) {
      assert.ok(tokensOf(literal).includes('font-mono'), name);
      assert.ok(tokensOf(literal).includes('tabular-nums'), name);
    }
  });

  it('gives every digit one width in both kinds', () => {
    for (const literal of [FIGURE_CLASS, CHIP_NEUTRAL]) assert.ok(tokensOf(literal).includes('tabular-nums'), literal);
  });

  it('CONTROL: every list reads something, and each mono role is seen, with a variant too', () => {
    for (const { name, literals } of READ_IN_A_LINE) assert.ok(literals.length > 0, `${name} gave no literal`);
    for (const token of ['font-mono', 'md:font-title', 'font-label', 'font-brand', 'font-display']) {
      assert.match(token, MONO_ROLE);
    }
    assert.doesNotMatch('font-body font-sans font-prose font-medium', MONO_ROLE);
    assert.deepEqual(
      literalsOf("// 'font-mono' in a comment\nconst a = 'image/*';\nconst b = 'font-mono';"),
      ['image/*', 'font-mono'],
      'a comment is not a class, and a slash and star in a string open none',
    );
  });
});

/**
 * WHO MAY ASK FOR THE FIGURE FACE, over the whole of `app/`. The lists above name the shared parts. A screen that
 * writes `font-mono` on a line of its own is caught here: a new file has to be added, under what it draws there.
 */
describe('the figure face has a guest list', () => {
  /** Code a person compares or copies letter by letter: a key, a link, a token, a command, a version. */
  const CODE = [
    'app/components/admin/invite-result.tsx',
    'app/components/build-stamp.tsx',
    'app/components/mcp/activity-log-list.tsx',
    'app/components/mcp/agent-privacy-facts.tsx',
    'app/components/mcp/agent-setup-guide.tsx',
    'app/components/mcp/created-token.tsx',
    'app/components/mcp/scope-options.tsx',
    'app/components/share-identity-card.tsx',
    'app/components/share-invite-link-card.tsx',
    'app/components/study-key-card.tsx',
    'app/routes/connect-clinician.tsx',
    'app/routes/household.tsx',
    'app/routes/join-study.tsx',
    'app/routes/settings.about.tsx',
    'app/routes/settings.mcp.tsx',
    'app/routes/settings.research.tsx',
    'app/routes/study._index.tsx',
  ];

  /** A figure with a box or a column of its own, or a mark on an axis. */
  const FIGURE = [
    'app/components/admin/stats-row.tsx',
    'app/components/day-budget-lead.tsx',
    'app/components/day-budget-rows.tsx',
    'app/components/fasting/fasting-stats-row.tsx',
    'app/components/gamification/award-tile.tsx',
    'app/components/list-row.ts',
    'app/components/plans/tier-list.tsx',
    'app/components/pulse-tile.tsx',
    'app/components/settings/yazio-import-section.tsx',
    'app/components/settings/yazio-remove-section.tsx',
    'app/components/trends/slot-averages-card.tsx',
    'app/components/trends/snack-share-card.tsx',
    'app/components/trends/stat-tile.tsx',
    'app/components/trends/trend-chart.tsx',
    'app/components/ui/sidebar.tsx',
    'app/components/weight/weight-entry-list.tsx',
    'app/components/weight/weight-trend-chart.tsx',
    'app/routes/dashboard.tsx',
    'app/routes/diary.entry.$id.tsx',
    'app/routes/diary.tsx',
    'app/routes/fasting.tsx',
    'app/routes/landing-open.tsx',
    'app/routes/summary.tsx',
  ];

  const FIGURE_FACE = /(?<![\w-])font-mono(?![\w-])/;

  /** The class literals of a source that ask for the figure face. */
  const monoLiteralsOf = (source: string): string[] => literalsOf(source).filter((literal) => FIGURE_FACE.test(literal));

  const sources = readdirSync(join(ROOT, 'app'), { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.tsx?$/.test(path))
    .map((path) => `app/${path.replaceAll('\\', '/')}`)
    .map((path) => ({ path, literals: monoLiteralsOf(read(path)) }));

  it('is asked for by the files below and by no other', () => {
    const asking = sources.filter(({ literals }) => literals.length > 0).map(({ path }) => path);
    assert.deepEqual(asking.toSorted(), [...CODE, ...FIGURE].toSorted());
  });

  it('gives every digit one width wherever it draws a figure', () => {
    const loose = sources
      .filter(({ path }) => FIGURE.includes(path))
      .flatMap(({ path, literals }) => literals.map((literal) => ({ path, literal })))
      .filter(({ literal }) => !tokensOf(literal).includes('tabular-nums'));
    assert.deepEqual(loose, []);
  });

  it('CONTROL: the walk reads the app, and a class is seen where a comment is not', () => {
    assert.ok(sources.length > 200, `the walk read ${sources.length} files`);
    assert.deepEqual(monoLiteralsOf('// "font-mono"\n<p className="md:font-mono text-xs" />'), ['md:font-mono text-xs']);
    assert.deepEqual(monoLiteralsOf('<p className="font-monospace" />'), []);
  });
});

describe('titles and labels ask for their role', () => {
  it('CardTitle is in the title role, the eyebrow in the label role', () => {
    assert.ok(classTokensOf(renderToStaticMarkup(createElement(CardTitle, {}, 'x'))).includes('font-title'));
    assert.equal(tokensOf(SECTION_EYEBROW_CLASS)[0], 'font-label');
  });

  it('CONTROL: the class reader does not invent a role', () => {
    assert.equal(classTokensOf('<div class="text-lg font-titles">').includes('font-title'), false);
  });

  it('the base layer gives h1 to h3 the title role and th the label role', () => {
    const css = read('app/app.css');
    for (const selector of ['h1', 'h2', 'h3']) {
      assert.equal(baseFaceOf({ css, selector }), 'var(--font-title)', selector);
    }
    assert.equal(baseFaceOf({ css, selector: 'th' }), 'var(--font-label)');
  });

  it('CONTROL: a rule outside the base layer, a comment and a longer selector answer null', () => {
    const rule = 'h1 { font-family: var(--font-title); }';
    assert.equal(baseFaceOf({ css: rule, selector: 'h1' }), null);
    assert.equal(baseFaceOf({ css: `/* @layer base { ${rule} } */`, selector: 'h1' }), null);
    assert.equal(baseFaceOf({ css: `@layer base { ${rule} }`, selector: 'h' }), null);
    assert.equal(baseFaceOf({ css: `@layer base { ${rule} }`, selector: 'h1' }), 'var(--font-title)');
  });
});
