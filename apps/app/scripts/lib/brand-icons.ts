/**
 * The brand line icons, as this app installs them: the allowlist, a parser for the canonical file
 * `openplate-brand` ships, and the writer of `app/components/brand-icons.tsx`.
 *
 * PURE, and imported by two callers: `scripts/sync-brand-icons.ts`, which writes the module, and
 * `tests/unit/brand-icons.test.ts`, which writes it again from the committed provenance and compares
 * bytes. One writer for both is the whole point: a test with its own copy of the template would
 * prove that two templates agree, not that the committed file is what the sync produces.
 *
 * ── THE PARSER IS STRICTER THAN THE BRAND'S ──
 * `openplate-brand/scripts/icons.ts` checks a hand-written source against the drawing contract and
 * ships a CANONICAL copy: the root exactly as the contract, then one self-closing element per line,
 * then `</svg>`. This parser accepts that form and nothing else, so it is a second, independent
 * check of the contract at the point the bytes enter this app. A value may hold letters, digits,
 * spaces, dots, commas and minus signs only, which keeps a `#`, a quote and a brace out of the JSX
 * this file writes, whatever the brand repository ships.
 *
 * The website keeps its own copy of this file with a shorter allowlist. The two members share no
 * package, so the copy is on purpose, and each has its own test.
 */
import { createHash } from 'node:crypto';

/**
 * Every brand icon this app installs, in the order the module lists them. THIS is the allowlist
 * the sync enforces: an icon `openplate-brand` ships under any other name does not reach this app,
 * and adding one here is the way to install it.
 */
export const BRAND_ICON_NAMES = [
  'scan',
  'diary',
  'trends',
  'manual-entry',
  'fasting',
  'pantry',
  'self-host',
  'open-source',
  'privacy',
  'device',
  'check',
  'minus',
  'arrow-right',
  'overview',
  'recipes',
  'shopping-list',
  'nutrients',
  'goals',
  'check-in',
  'label-check',
  'experiments',
  'household',
  'mcp',
  'clinician-brief',
  'clinician',
  'settings',
  'more',
  'account',
  'plan',
  'meal',
  'food',
  'saved',
  'health',
  'award',
  'add',
  'search',
  'edit',
  'trash',
  'copy',
  'copy-day',
  'undo',
  'refresh',
  'sync',
  'repeat',
  'share',
  'print',
  'download',
  'upload',
  'send',
  'connect',
  'camera',
  'mic',
  'text',
  'external-link',
  'log-in',
  'log-out',
  'sliders',
  'arrow-left',
  'arrow-up',
  'arrow-down',
  'chevron-left',
  'chevron-right',
  'chevron-up',
  'chevron-down',
  'chevrons-right',
  'check-circle',
  'close',
  'alert',
  'alert-circle',
  'info',
  'loader',
  'update',
  'bell',
  'clock',
  'history',
  'calendar',
  'flame',
  'tag',
  'star',
  'sparkles',
  'activity',
  'chart',
  'gauge',
  'lock',
  'key',
  'fingerprint',
  'shield',
  'shield-check',
  'shield-alert',
  'shield-question',
  'shield-off',
  'eye',
  'eye-off',
  'wifi-off',
  'server-off',
  'storage',
  'sun',
  'moon',
  'monitor',
  'sidebar',
  'user',
  'user-plus',
  'users',
  'child',
  'organization',
  'mail',
  'mail-check',
  'document',
  'document-off',
  'image',
  'image-off',
  'qr-code',
  'feedback',
  'announcement',
  'globe',
  'github',
  'terminal',
  'inbox',
] as const;

export type BrandIconName = (typeof BRAND_ICON_NAMES)[number];

/** The root every shipped icon opens with, byte for byte. The brand's `ICON_ROOT`, written out. */
export const CANONICAL_ROOT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';

/** The element kinds the contract allows, and the geometry each one takes. */
const PART_GEOMETRY = {
  path: ['d'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  line: ['x1', 'y1', 'x2', 'y2'],
  polyline: ['points'],
  polygon: ['points'],
} as const satisfies Record<string, readonly string[]>;

type PartTag = keyof typeof PART_GEOMETRY;

const PAINTS = new Set(['fill', 'stroke']);
const PAINT_VALUES = new Set(['none', 'currentColor']);
/**
 * The one opacity an icon may carry, on its one soft shape. The brand's `ICON_SOFT_OPACITY`, written
 * out, so a second tone cannot arrive here even if the brand repository's own check let it through.
 */
export const SOFT_OPACITY = '0.18';
const SAFE_VALUE = /^[A-Za-z0-9 .,-]+$/;
const PART_LINE = /^ {2}<([a-z]+)((?: [a-z0-9-]+="[^"]*")+)\/>$/;
const ATTRIBUTE = / ([a-z0-9-]+)="([^"]*)"/g;

/** One drawn element of an icon, its attributes in the order the brand wrote them. */
export interface IconPart {
  tag: PartTag;
  attributes: ReadonlyArray<readonly [string, string]>;
}

/** The provenance the sync writes beside the module, and the gate reads back. */
export interface BrandIconsProvenance {
  producedBy: string;
  repo: string;
  ref: string;
  commit: string;
  /** `modified` when the brand checkout had uncommitted changes. The gate refuses that. */
  worktree: 'clean' | 'modified';
  generator: string;
  module: { file: string; sha256: string };
  /** The canonical file per icon, as received, with the sha256 the brand manifest published for it. */
  icons: Record<string, { meaning: string; sha256: string; svg: string }>;
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function isPartTag(tag: string): tag is PartTag {
  return Object.hasOwn(PART_GEOMETRY, tag);
}

function parsePart(line: string): IconPart {
  const match = PART_LINE.exec(line);
  if (match === null) throw new Error(`"${line.trim()}" is not one self-closing element on its own line.`);
  const [, tag = '', attributeText = ''] = match;
  if (!isPartTag(tag)) throw new Error(`<${tag}> is not an element the drawing contract allows.`);
  const geometry: readonly string[] = PART_GEOMETRY[tag];

  const attributes = [...attributeText.matchAll(ATTRIBUTE)].map(([, name = '', value = '']) => {
    if (PAINTS.has(name)) {
      if (!PAINT_VALUES.has(value))
        throw new Error(`<${tag} ${name}="${value}"> paints with something other than none or currentColor.`);
      return [name, value] as const;
    }
    if (name === 'fill-opacity') {
      if (value !== SOFT_OPACITY)
        throw new Error(`<${tag} ${name}="${value}"> is not the soft tone of the set, ${name}="${SOFT_OPACITY}".`);
      return [name, value] as const;
    }
    if (!geometry.includes(name))
      throw new Error(`<${tag}> carries ${name}, which the drawing contract does not allow.`);
    if (!SAFE_VALUE.test(value)) throw new Error(`<${tag} ${name}="${value}"> holds a character no geometry needs.`);
    return [name, value] as const;
  });
  return { tag, attributes };
}

/**
 * The drawn elements of one shipped icon, or an error that says what is wrong with it.
 *
 * The file is three parts and nothing else: the canonical root, one element per line, and `</svg>`
 * with a final newline. A brand repository that shipped anything looser has not run its own check.
 */
export function parseShippedIcon(svg: string): IconPart[] {
  const lines = svg.split('\n');
  if (lines[0] !== CANONICAL_ROOT)
    throw new Error('its <svg> root is not the canonical one this app was written against.');
  if (lines.at(-1) !== '' || lines.at(-2) !== '</svg>') throw new Error('it does not end in </svg> and a newline.');
  const body = lines.slice(1, -2);
  if (body.length === 0) throw new Error('it draws nothing.');
  const parts = body.map(parsePart);
  const soft = parts.filter((part) => part.attributes.some(([name]) => name === 'fill-opacity'));
  if (soft.length > 1) throw new Error(`it has ${soft.length} soft shapes, and an icon has one.`);
  return parts;
}

function quoteKey(name: string): string {
  return /^[a-z]+$/.test(name) ? name : `'${name}'`;
}

/** React's name for a shipped attribute. `fill-opacity` is the only one the contract hyphenates. */
function jsxName(name: string): string {
  return name === 'fill-opacity' ? 'fillOpacity' : name;
}

function renderPart(part: IconPart): string {
  const attributes = part.attributes.map(([name, value]) => `${jsxName(name)}="${value}"`).join(' ');
  return `      <${part.tag} ${attributes} />`;
}

const HEADER = `/**
 * GENERATED by \`scripts/sync-brand-icons.ts\` from \`openplate-brand\`. Do not edit this file.
 *
 * The line icons the brand repository draws once for every member, installed here by sync like the
 * mark. \`brand-icons.provenance.json\` beside this file names the ref and commit they came from, and
 * \`tests/unit/brand-icons.test.ts\` writes this module again from that provenance and compares bytes,
 * so a hand edit fails the push. To change an icon, change it in \`openplate-brand\`, ship it there,
 * commit it, and run \`pnpm sync:brand-icons\` here. To install another one, add its name to
 * \`BRAND_ICON_NAMES\` in \`scripts/lib/brand-icons.ts\` and sync.
 *
 * ── HOW AN ICON BEHAVES ──
 * Colour is \`currentColor\`, so an icon takes the colour of the text around it and a class such as
 * \`text-primary\` recolours it; no colour is ever passed. \`size\` sets the width and height in pixels,
 * 24 by default, and a size class such as \`size-5\` wins over it. An icon is decorative and hidden
 * from assistive technology unless it gets a \`label\`, which makes it an image with that name: give
 * one when the icon is the only thing saying something, such as a check or a minus in a plan matrix.
 * It never shrinks in a flex row (\`shrink-0\` is built in). \`data-icon\` carries its name, which is
 * how a test finds it. A loader turns only when the caller adds \`animate-spin\`.
 *
 * A product icon carries one soft shape, \`currentColor\` at ${SOFT_OPACITY}, so it follows the text colour like
 * the outline does. \`fill-current\` on the icon makes that shape solid, which is how a switched-on
 * star or bookmark looks.
 *
 * The drawing contract (24 grid, 2 unit round stroke, one soft shape, the mark's portions solid) is
 * the brand's, in \`openplate-brand\` README, "Line icons".
 */
import type { JSX } from 'react';

import { cn } from '#app/lib/utils';
`;

/** The whole module for a set of icons, byte for byte. The only writer of `brand-icons.tsx`. */
export function renderBrandIconsModule(icons: ReadonlyArray<{ name: string; svg: string }>): string {
  const names = icons.map((icon) => `  '${icon.name}',`).join('\n');
  const drawings = icons
    .map((icon) => {
      const body = parseShippedIcon(icon.svg).map(renderPart).join('\n');
      return `  ${quoteKey(icon.name)}: (\n    <>\n${body}\n    </>\n  ),`;
    })
    .join('\n');

  return `${HEADER}
/** Every brand icon this app installs, by its name in \`openplate-brand\`. */
export const BRAND_ICON_NAMES = [
${names}
] as const;

export type BrandIconName = (typeof BRAND_ICON_NAMES)[number];

export interface BrandIconProps {
  name: BrandIconName;
  /** Width and height, in pixels or any CSS length. A class that sets a size wins over it. */
  size?: number | string;
  className?: string;
  /** Words for a screen reader. Without one the icon is decorative and hidden from it. */
  label?: string;
}

/** Each icon's drawing, inside the root \`BrandIcon\` draws for all of them. */
const DRAWINGS = {
${drawings}
} satisfies Record<BrandIconName, JSX.Element>;

export function BrandIcon({ name, size = 24, className, label }: BrandIconProps): JSX.Element {
  const naming = label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable={false}
      className={cn('shrink-0 [&.fill-current>*]:[fill-opacity:1]', className)}
      data-icon={name}
      {...naming}
    >
      {DRAWINGS[name]}
    </svg>
  );
}
`;
}
