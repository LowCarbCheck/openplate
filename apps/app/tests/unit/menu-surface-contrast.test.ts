/**
 * The menu surface against the page behind it, in both themes (operator,
 * 2026-12-24: "main menu is also not optimal, the background is the same as the
 * main wrappers making it hard to read").
 *
 * The sidebar, the phone's More sheet and the avatar menu stand on one surface,
 * `--sidebar`. It used to be one or two points of lightness from the page. Three
 * things are measured here, from the declared tokens:
 *
 * 1. **The step.** The panel differs from the page, and the lifted tile from the
 *    panel, by a contrast ratio of at least 1.2. That is not a WCAG number: it is
 *    about eight points of lightness here, and the old panel measured 1.02 in the
 *    light theme and 1.05 in the dark one, which the last test proves would fail.
 * 2. **The ink.** Menu words clear 7:1 on the panel and on the tile. The quiet
 *    words and the teal clear 4.5:1 on both, which the page's own teal does not:
 *    `.surface-menu` redefines them for this ground.
 * 3. **The two copies agree.** `app.css` declares the sidebar tokens twice, as
 *    triples and as `hsl()` values, and only the second one paints.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CSS = readFileSync(fileURLToPath(new URL('../../app/app.css', import.meta.url)), 'utf8');

/** The smallest ratio that reads as another surface, for two large plain areas side by side. */
const SURFACE_STEP = 1.2;
const AA_TEXT = 4.5;
const AAA_TEXT = 7;

/** Hue in degrees, saturation and lightness in percent, as `app.css` writes them. */
type HslTriple = readonly [hue: number, saturation: number, lightness: number];

/** WCAG relative luminance of a CSS `hsl()` colour. */
function luminance([hue, saturation, lightness]: HslTriple): number {
  const s = saturation / 100;
  const l = lightness / 100;
  const reach = s * Math.min(l, 1 - l);
  const channel = (offset: number): number => {
    const k = (offset + hue / 30) % 12;
    const value = l - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}

/** WCAG contrast ratio, order independent. */
function contrast(a: HslTriple, b: HslTriple): number {
  const [darker, lighter] = [luminance(a), luminance(b)].toSorted((first, second) => first - second);
  if (darker === undefined || lighter === undefined) throw new Error('two colours give two luminances');
  return (lighter + 0.05) / (darker + 0.05);
}

/** The body of the first rule at or after `from` whose selector line is exactly `selector`. */
function ruleBody(selector: string, from = 0): string {
  const start = CSS.indexOf(`\n${selector} {`, from);
  if (start === -1) throw new Error(`app.css has no rule "${selector}"`);
  return CSS.slice(start, CSS.indexOf('\n}', start));
}

/** One declared colour, written as a bare triple or inside `hsl()`. */
function readToken(body: string, name: string): HslTriple {
  const match = new RegExp(`--${name}:\\s*(?:hsl\\()?([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%\\)?;`).exec(body);
  if (match === null) throw new Error(`no --${name} in this rule`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** The two theme blocks with the bare triples, split at the one `.dark {` inside the base layer. */
const DARK_BASE = CSS.indexOf('  .dark {');
/** Where the `hsl()` copies start: the first unindented `:root` after the base layer. */
const COPIES = CSS.indexOf('\n:root {', DARK_BASE);

const THEMES = [
  { theme: 'light', base: CSS.slice(0, DARK_BASE), copy: ruleBody(':root', COPIES), scope: ruleBody('.surface-menu') },
  { theme: 'dark', base: CSS.slice(DARK_BASE, COPIES), copy: ruleBody('.dark', COPIES), scope: ruleBody('.dark .surface-menu') },
];

const COPIED = ['foreground', 'primary', 'primary-foreground', 'accent', 'accent-foreground', 'border', 'ring'];

describe('the menu surface', () => {
  for (const { theme, base, copy, scope } of THEMES) {
    const page = readToken(base, 'background');
    const panel = readToken(copy, 'sidebar');
    const tile = readToken(copy, 'sidebar-accent');

    it(`stands apart from the page, and its tiles from it, in the ${theme} theme`, () => {
      assert.ok(contrast(panel, page) >= SURFACE_STEP, `panel on page: ${contrast(panel, page).toFixed(2)}`);
      assert.ok(contrast(tile, panel) >= SURFACE_STEP, `tile on panel: ${contrast(tile, panel).toFixed(2)}`);
    });

    it(`keeps its words readable on the panel and on a tile in the ${theme} theme`, () => {
      const inks = [
        { name: 'ink', ink: readToken(copy, 'sidebar-foreground'), floor: AAA_TEXT },
        { name: 'quiet words', ink: readToken(scope, 'muted-foreground'), floor: AA_TEXT },
        { name: 'teal', ink: readToken(scope, 'primary'), floor: AA_TEXT },
      ];
      for (const { name, ink, floor } of inks) {
        for (const [ground, fill] of [['panel', panel], ['tile', tile]] as const) {
          const ratio = contrast(ink, fill);
          assert.ok(ratio >= floor, `${name} on the ${ground}: ${ratio.toFixed(2)}, floor ${floor}`);
        }
      }
    });

    it(`declares the same values in both copies in the ${theme} theme`, () => {
      assert.deepEqual(readToken(base, 'sidebar-background'), panel);
      for (const name of COPIED) {
        assert.deepEqual(readToken(copy, `sidebar-${name}`), readToken(base, `sidebar-${name}`), name);
      }
    });
  }

  it('CONTROL: the panel this replaced fails the step in both themes', () => {
    assert.ok(contrast([192, 30, 97], [192, 34, 96]) < SURFACE_STEP);
    assert.ok(contrast([192, 20, 8.5], [192, 22, 6.5]) < SURFACE_STEP);
  });

  it('CONTROL: the teal of the page is too light for words on this panel', () => {
    assert.ok(contrast([179, 92, 25], readToken(ruleBody(':root', COPIES), 'sidebar')) < AA_TEXT);
  });
});
