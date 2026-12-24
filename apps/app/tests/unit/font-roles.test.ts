/**
 * Which face draws what (operator decision, 2026-12-23, DESIGN.md section 4).
 *
 * Inter is read, Victor Mono is structure: titles, labels, figures, the wordmark and code.
 * `lcc-lineage-foundation.test.ts` pins what each role declares. This file pins who asks for it:
 * a figure, a title, a label and a control. Every scanner has a control that makes it say no.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { SECTION_EYEBROW_CLASS } from '../../app/components/typography';
import { Badge } from '../../app/components/ui/badge';
import { CardTitle } from '../../app/components/ui/card';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const APP = join(ROOT, 'app');

/** Literals that carry `tabular-nums` without `font-mono`, as `path: literal`, each with its reason. */
const FIGURE_EXCEPTIONS: ReadonlyMap<string, string> = new Map();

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

function codeOf(source: string): string {
  return source.replace(COMMENT_OR_LITERAL, (token) => (isComment(token) ? ' ' : token));
}

/** The class tokens of a literal. Variants are dropped, so `sm:font-mono` is not the bare role. */
function tokensOf(literal: string): string[] {
  return literal.split(/\s+/);
}

function isProportionalFigure(literal: string): boolean {
  const tokens = tokensOf(literal);
  return tokens.includes('tabular-nums') && !tokens.includes('font-mono');
}

function countOf(text: string): number {
  return text.split('tabular-nums').length - 1;
}

/** A class that asks for a structure role, with or without a variant in front. */
const MONO_ROLE = /(?<![\w-])font-(?:mono|title|label|brand|display)(?![\w-])/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

/** The source of one function, from its declaration to its closing brace in column one. */
function functionSource({ source, name }: { source: string; name: string }): string {
  const start = source.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`No function ${name}`);
  return source.slice(start, source.indexOf('\n}', start));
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

describe('every figure is in the mono role', () => {
  const files = sourceFiles(APP).map((path) => ({
    name: relative(ROOT, path),
    source: readFileSync(path, 'utf8'),
  }));

  it('walks the tree, and reads every tabular-nums outside a comment as part of a literal', () => {
    assert.ok(files.length > 300, `expected the whole app tree, walked ${files.length} files`);
    const unread = files.filter(
      ({ source }) => countOf(codeOf(source)) !== countOf(literalsOf(source).join('\n')),
    );
    assert.deepEqual(unread.map(({ name }) => name), []);
    assert.ok(files.some(({ source }) => literalsOf(source).some((literal) => literal.includes('tabular-nums'))));
  });

  it('finds no literal with tabular-nums and without font-mono', () => {
    const offenders = files.flatMap(({ name, source }) =>
      literalsOf(source)
        .filter(isProportionalFigure)
        .map((literal) => `${name}: ${literal}`)
        .filter((offender) => !FIGURE_EXCEPTIONS.has(offender)),
    );
    assert.deepEqual(offenders, [], 'a figure is drawn in Victor Mono: add font-mono');
  });

  it('CONTROL: a bare figure and a variant-only role are caught, a comment is not', () => {
    const source = [
      "// 'tabular-nums' in a comment",
      "const accept = 'image/*';",
      "const a = 'text-sm tabular-nums';",
      'const b = `font-mono tabular-nums ${x}`;',
      "const c = 'sm:font-mono tabular-nums';",
    ].join('\n');
    assert.deepEqual(literalsOf(source).filter(isProportionalFigure), [
      'text-sm tabular-nums',
      'sm:font-mono tabular-nums',
    ]);
  });
});

describe('titles and labels ask for their role', () => {
  it('CardTitle is in the title role, the eyebrow and the badge in the label role', () => {
    assert.ok(classTokensOf(renderToStaticMarkup(createElement(CardTitle, {}, 'x'))).includes('font-title'));
    assert.equal(tokensOf(SECTION_EYEBROW_CLASS)[0], 'font-label');
    assert.ok(classTokensOf(renderToStaticMarkup(createElement(Badge, {}, 'x'))).includes('font-label'));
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

describe('controls and descriptions are reading text', () => {
  const parts = [
    { name: 'Button', source: read('app/components/ui/button.tsx') },
    { name: 'Input', source: read('app/components/ui/input.tsx') },
    { name: 'Label', source: read('app/components/ui/label.tsx') },
    ...[
      { file: 'alert-dialog', name: 'AlertDialogDescription' },
      { file: 'sheet', name: 'SheetDescription' },
    ].map(({ file, name }) => ({
      name,
      source: functionSource({ source: read(`app/components/ui/${file}.tsx`), name }),
    })),
  ];

  it('names no mono role on a button, an input, a label or a dialog description', () => {
    const offenders = parts.filter(({ source }) => literalsOf(source).some((literal) => MONO_ROLE.test(literal)));
    assert.deepEqual(offenders.map(({ name }) => name), []);
  });

  it('CONTROL: each mono role is seen, with a variant too, and the reading roles are not', () => {
    for (const token of ['font-mono', 'md:font-title', 'font-label', 'font-brand', 'font-display']) {
      assert.match(token, MONO_ROLE);
    }
    assert.doesNotMatch('font-body font-sans font-prose font-medium', MONO_ROLE);
  });
});
