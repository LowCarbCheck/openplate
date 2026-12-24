/**
 * The brand line icons, against the provenance `pnpm sync:brand-icons` left behind.
 *
 * The workspace rule: the mark and its drawings come from `openplate-brand` and are never drawn or
 * edited in a member. `app/components/brand-icons.tsx` is generated, and this is the local gate
 * that keeps it that way, the same idea as the app's `brand-assets.test.ts`. Three facts are
 * checked, and each has a control below that makes it fail:
 *
 *   1. every icon in `brand-icons.provenance.json` hashes to the sha256 the brand manifest published;
 *   2. the module hashes to the sha256 the sync recorded;
 *   3. the module is BYTE FOR BYTE what `renderBrandIconsModule` writes from those icons. This is the
 *      one that matters: a person who edits the module and then updates the recorded hash to match
 *      passes (2) and still fails here, because the provenance's icons do not draw what they wrote.
 *
 * A provenance written from a brand checkout with uncommitted changes is a PREVIEW: the commit it
 * names cannot reproduce the bytes, so it must not reach a push. The pre-push hook sets
 * `OPENPLATE_PUSH_GATE=1`, and there the check is an ordinary failure. In a local run it is a `todo`:
 * printed on every run and never red, so a preview can be built, tested and looked at first.
 *
 * ── WHY THIS DOES NOT REACH THE BRAND REPOSITORY ──
 * The reason the app's test gives: `openplate-brand` is private, this runs in the pre-push gate,
 * and the provenance already carries what the brand published. Refreshing it is the sync's job.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { z } from 'zod';

import { BRAND_ICON_NAMES as INSTALLED_NAMES, BrandIcon } from '../../app/components/brand-icons';
import {
  BRAND_ICON_NAMES,
  CANONICAL_ROOT,
  parseShippedIcon,
  renderBrandIconsModule,
  sha256Text,
} from '../../scripts/lib/brand-icons';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const MODULE_FILE = 'app/components/brand-icons.tsx';
const PROVENANCE_FILE = 'app/components/brand-icons.provenance.json';

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * The provenance as the sync writes it. Decoded rather than assumed: a provenance whose shape moved
 * must fail loudly, because the alternative is a loop over an empty `icons` that asserts nothing.
 */
const ProvenanceSchema = z.object({
  producedBy: z.literal('openplate-brand, scripts/ship.ts'),
  repo: z.string().regex(/openplate-brand/),
  ref: z.string().min(1),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  worktree: z.enum(['clean', 'modified']),
  generator: z.literal('scripts/sync-brand-icons.ts'),
  module: z.object({ file: z.literal(MODULE_FILE), sha256: Sha256 }),
  icons: z.record(z.string(), z.object({ meaning: z.string().min(1), sha256: Sha256, svg: z.string().min(1) })),
});

type Provenance = z.infer<typeof ProvenanceSchema>;

const moduleText = readFileSync(join(ROOT, MODULE_FILE), 'utf8');
const provenance = ProvenanceSchema.parse(JSON.parse(readFileSync(join(ROOT, PROVENANCE_FILE), 'utf8')));

/** True for a preview outside the push gate, where it is reported and not refused. */
const IS_LOCAL_PREVIEW = provenance.worktree === 'modified' && process.env['OPENPLATE_PUSH_GATE'] !== '1';

/** Every way a module and a provenance disagree, as sentences. Empty when the module is the one the sync wrote. */
function handEdits(options: { module: string; provenance: Provenance }): string[] {
  const problems: string[] = [];
  for (const [name, icon] of Object.entries(options.provenance.icons)) {
    if (sha256Text(icon.svg) !== icon.sha256)
      problems.push(`the ${name} icon is not the file the brand manifest published`);
  }
  if (sha256Text(options.module) !== options.provenance.module.sha256) {
    problems.push(`${MODULE_FILE} does not hash to the sha256 the sync recorded`);
  }
  const icons = Object.entries(options.provenance.icons).map(([name, icon]) => ({ name, svg: icon.svg }));
  if (renderBrandIconsModule(icons) !== options.module) {
    problems.push(`${MODULE_FILE} is not what the sync writes from the provenance`);
  }
  return problems;
}

/** `text` with its first `needle` replaced, refusing a needle that is not there, so a control cannot pass vacuously. */
function edited(options: { text: string; needle: string; replacement: string }): string {
  assert.ok(options.text.includes(options.needle), `the control's needle "${options.needle}" is gone; pick another`);
  return options.text.replace(options.needle, options.replacement);
}

const HEX = /#[0-9a-f]{3,8}\b/i;

/** Every `.ts` and `.tsx` file under `app/`, the generated module left out. */
function appSources(): Array<{ path: string; text: string }> {
  return readdirSync(join(ROOT, 'app'), { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.tsx?$/.test(path) && path !== join('components', 'brand-icons.tsx'))
    .map((path) => ({ path, text: readFileSync(join(ROOT, 'app', path), 'utf8') }));
}

/** The installed names no source file writes as a string, so the bundle carries them for nobody. */
function unusedIcons(sources: ReadonlyArray<{ text: string }>): string[] {
  const text = sources.map((source) => source.text).join('\n');
  return BRAND_ICON_NAMES.filter((name) => !text.includes(`'${name}'`) && !text.includes(`"${name}"`));
}

describe('the app draws the brand set and no other', () => {
  it('imports no icon package anywhere under app/', () => {
    const importers = appSources().filter(({ text }) => /from '(?:lucide|@radix-ui\/react-icons|react-icons)/.test(text));
    assert.deepEqual(importers.map(({ path }) => path), []);
  });

  it('installs no icon that no screen draws', () => {
    assert.deepEqual(unusedIcons(appSources()), [], 'drop the name from BRAND_ICON_NAMES and sync again');
  });

  it('control: an icon nobody names is reported', () => {
    assert.equal(unusedIcons([{ text: '' }]).length, BRAND_ICON_NAMES.length);
  });
});

describe('brand-icons.provenance.json', () => {
  it('names exactly the icons on the allowlist, in its order', () => {
    assert.deepEqual(Object.keys(provenance.icons), [...BRAND_ICON_NAMES]);
    assert.deepEqual([...INSTALLED_NAMES], [...BRAND_ICON_NAMES]);
  });

  it('was synced from a committed brand tree, not a preview', { todo: IS_LOCAL_PREVIEW }, () => {
    assert.equal(
      provenance.worktree,
      'clean',
      `the icons came from a brand checkout with uncommitted changes, so commit ${provenance.commit.slice(0, 12)} ` +
        'cannot reproduce them. Commit in openplate-brand, then run `pnpm sync:brand-icons` here again.',
    );
  });
});

describe('the installed icons', () => {
  it('are the files the brand published, and the module is what the sync writes from them', () => {
    assert.deepEqual(
      handEdits({ module: moduleText, provenance }),
      [],
      'brand-icons.tsx is generated. Change an icon in openplate-brand, ship and commit it there, then run `pnpm sync:brand-icons`.',
    );
  });

  it('control: one changed byte in the module fails twice, by hash and by regeneration', () => {
    const tampered = edited({ text: moduleText, needle: 'M3 8V4', replacement: 'M3 8V5' });
    assert.equal(handEdits({ module: tampered, provenance }).length, 2);
  });

  it('control: a hand edit whose recorded hash was updated to match still fails by regeneration', () => {
    const tampered = edited({ text: moduleText, needle: 'M3 8V4', replacement: 'M3 8V5' });
    const covered = { ...provenance, module: { ...provenance.module, sha256: sha256Text(tampered) } };
    assert.deepEqual(handEdits({ module: tampered, provenance: covered }), [
      `${MODULE_FILE} is not what the sync writes from the provenance`,
    ]);
  });

  it('control: an icon swapped in the provenance fails by its published hash', () => {
    const icon = provenance.icons['check'];
    assert.ok(icon !== undefined, 'the check icon is missing from the provenance');
    const swapped = { ...icon, svg: edited({ text: icon.svg, needle: 'M4.5', replacement: 'M4' }) };
    const problems = handEdits({
      module: moduleText,
      provenance: { ...provenance, icons: { ...provenance.icons, check: swapped } },
    });
    assert.ok(problems.includes('the check icon is not the file the brand manifest published'), problems.join('; '));
  });
});

/** One shipped icon file around the lines a case draws. */
function shipped(...lines: string[]): string {
  return `${CANONICAL_ROOT}\n${lines.map((line) => `  ${line}\n`).join('')}</svg>\n`;
}

/** A soft shape at any opacity, so a case can write the ones the contract refuses. */
function soft(opacity: string): string {
  return `<path d="M4 4h16" fill="currentColor" fill-opacity="${opacity}"/>`;
}

describe('the soft shape of a shipped icon', () => {
  it('is accepted at the one tone of the set', () => {
    assert.equal(parseShippedIcon(shipped(soft('0.18'), '<path d="M4 8h16"/>')).length, 2);
  });

  for (const opacity of ['0.2', '.18', '0.5', '1', '18%']) {
    it(`is refused at ${opacity}`, () => {
      assert.throws(() => parseShippedIcon(shipped(soft(opacity))), /not the soft tone of the set/);
    });
  }

  it('is refused twice in one icon', () => {
    assert.throws(() => parseShippedIcon(shipped(soft('0.18'), soft('0.18'))), /2 soft shapes/);
  });

  it('is the only opacity: opacity and stroke-opacity are refused', () => {
    for (const name of ['opacity', 'stroke-opacity']) {
      assert.throws(() => parseShippedIcon(shipped(`<path d="M4 4h16" ${name}="0.18"/>`)), /drawing contract does not allow/);
    }
  });
});

describe('BrandIcon', () => {
  it('is decorative by default: hidden from assistive technology, 24 pixels, painted with currentColor', () => {
    const markup = renderToStaticMarkup(createElement(BrandIcon, { name: 'check' }));
    assert.match(markup, /aria-hidden="true"/);
    assert.match(markup, /width="24" height="24"/);
    assert.match(markup, /stroke="currentColor"/);
    assert.match(markup, /data-icon="check"/);
    assert.doesNotMatch(markup, /role=/);
  });

  it('becomes a named image when it gets a label, and takes a size and a class', () => {
    const markup = renderToStaticMarkup(
      createElement(BrandIcon, { name: 'minus', label: 'Not included', size: 20, className: 'text-muted-foreground' }),
    );
    assert.match(markup, /role="img"/);
    assert.match(markup, /aria-label="Not included"/);
    assert.doesNotMatch(markup, /aria-hidden/);
    assert.match(markup, /width="20" height="20"/);
    assert.match(markup, /class="shrink-0 [^"]*text-muted-foreground"/);
  });

  it('gives a product icon its soft shape, and leaves an arrow a plain line', () => {
    assert.match(renderToStaticMarkup(createElement(BrandIcon, { name: 'diary' })), /fill="currentColor" fill-opacity="0\.18"/);
    assert.doesNotMatch(renderToStaticMarkup(createElement(BrandIcon, { name: 'arrow-right' })), /<[^>]+ fill-opacity=/);
  });

  it('turns the soft shape solid under fill-current, so a switched-on star does not look switched off', () => {
    const markup = renderToStaticMarkup(createElement(BrandIcon, { name: 'star', className: 'fill-current' }));
    assert.match(markup, /class="[^"]*\[&amp;\.fill-current&gt;\*\]:\[fill-opacity:1\] fill-current"/);
  });

  for (const name of BRAND_ICON_NAMES) {
    it(`draws ${name} with every element of its brand file, and no colour literal`, () => {
      const icon = provenance.icons[name];
      assert.ok(icon !== undefined, `${name} is missing from the provenance`);
      const markup = renderToStaticMarkup(createElement(BrandIcon, { name }));
      const drawn = markup.match(/<(?:path|circle|ellipse|rect|line|polyline|polygon)\b/g) ?? [];
      assert.equal(drawn.length, parseShippedIcon(icon.svg).length);
      assert.doesNotMatch(markup, HEX);
    });
  }

  it('control: the colour scan sees a hex value', () => {
    assert.match('<path fill="#069A9D"/>', HEX);
  });
});
