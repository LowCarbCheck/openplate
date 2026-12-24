/**
 * The two quiet links at the foot of the main menu, the project site and the
 * source code, in both places that carry them: the desktop sidebar's footer and
 * the bottom of the phone's More sheet. They replaced the X profile
 * (operator, 2026-12-24), and no address on x.com may come back.
 *
 * RENDERED, NOT READ. Each place is drawn to static markup and its anchors are
 * picked out, so a link that is removed, or that points anywhere else, fails
 * here. The addresses are written out and not rebuilt from `brand.ts`: a test
 * that asked the same function would agree with any mistake in it. The More
 * sheet is drawn through its body: the sheet itself lives in a Radix portal,
 * which `renderToStaticMarkup` draws as nothing.
 *
 * THE CONTROLS. `anchorsTo` is run again on the same markup with the anchors
 * cut out and must find none, and the x.com scan is run on a line that carries
 * the old address and must find it.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterProvider, createMemoryRouter } from 'react-router';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

import { SidebarProjectLinks } from '../../app/components/app-sidebar';
import { MoreSheetBody } from '../../app/components/more-sheet';
import { SidebarProvider } from '../../app/components/ui/sidebar';

const APP_DIR = fileURLToPath(new URL('../../app', import.meta.url));

/** No catalog is needed: a missing key prints as the key, and no assertion here reads a translated label. */
void i18next.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} }, de: { translation: {} }, tr: { translation: {} } },
  react: { useSuspense: false },
});

/** The More sheet's body inside a data router, which its page links need. */
function renderMoreSheetBody(): string {
  const element = createElement(MoreSheetBody, { activeHref: null });
  const router = createMemoryRouter([{ path: '*', element }], { initialEntries: ['/diary'] });
  return renderToStaticMarkup(createElement(RouterProvider, { router }));
}

/** The sidebar's links, inside the provider the sidebar gives them. */
function renderSidebarLinks(): string {
  return renderToStaticMarkup(createElement(SidebarProvider, null, createElement(SidebarProjectLinks)));
}

/** Every `<a ...>...</a>` whose `href` is the given address, tag and content. */
function anchorsTo(html: string, href: string): string[] {
  return [...html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)]
    .map((match) => match[0])
    .filter((anchor) => anchor.includes(`href="${href}"`));
}

/** The markup with every anchor, its tag and its content, cut out. */
function withoutAnchors(html: string): string {
  return html.replaceAll(/<a\b[\s\S]*?<\/a>/g, '');
}

/** Whether a text points anywhere on x.com or twitter.com, with or without a subdomain. */
function pointsAtX(text: string): boolean {
  return /https?:\/\/(?:[\w-]+\.)*(?:x|twitter)\.com\b/i.test(text);
}

/** Every source and catalog file under `app/`, recursively. */
function shippedFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return shippedFiles(path);
    return /\.(ts|tsx|json|css)$/.test(entry.name) ? [path] : [];
  });
}

const PLACES = [
  { place: 'the sidebar footer', render: renderSidebarLinks },
  { place: 'the More sheet body', render: renderMoreSheetBody },
];

const LINKS = [
  { href: 'https://openplate.de/en', label: 'openplate.de', icon: 'globe' },
  { href: 'https://github.com/LowCarbCheck/openplate', label: 'GitHub', icon: 'github' },
];

describe('the project links', () => {
  afterEach(async () => {
    await i18next.changeLanguage('en');
  });

  for (const { place, render } of PLACES) {
    for (const { href, label, icon } of LINKS) {
      it(`carries one quiet external link to ${label} in ${place}`, () => {
        const [anchor, ...more] = anchorsTo(render(), href);
        assert.ok(anchor !== undefined, `no link to ${href}`);
        assert.equal(more.length, 0, 'one link, never two');
        assert.match(anchor, /target="_blank"/);
        assert.match(anchor, /rel="noopener noreferrer"/);
        assert.match(anchor, new RegExp(`data-icon="${icon}"`));
        assert.match(anchor, new RegExp(`<span[^>]*>${label}</span>`));
        assert.match(anchor, /text-muted-foreground/, 'quiet: muted ink, not the ink of a destination');
      });

      it(`fails the same check when the link to ${label} is removed from ${place}`, () => {
        assert.deepEqual(anchorsTo(withoutAnchors(render()), href), []);
      });
    }

    it(`opens the site in the reader's language from ${place}`, async () => {
      await i18next.changeLanguage('de');
      assert.equal(anchorsTo(render(), 'https://openplate.de/').length, 1, 'German is the root of the site');
      await i18next.changeLanguage('tr');
      assert.equal(anchorsTo(render(), 'https://openplate.de/tr').length, 1);
    });
  }

  it('sits last in the More sheet, after the tile grid', () => {
    const html = renderMoreSheetBody();
    assert.ok(html.indexOf('data-slot="more-external"') > html.lastIndexOf('data-slot="more-tile"'));
  });

  it('left no address on x.com in the app', () => {
    const files = shippedFiles(APP_DIR);
    assert.ok(files.length > 500, 'the scan found the app');
    assert.deepEqual(
      files.filter((path) => pointsAtX(readFileSync(path, 'utf8'))).map((path) => path.slice(APP_DIR.length + 1)),
      [],
    );
  });

  it('CONTROL: the scan sees the address that was removed, and not a host that ends in x', () => {
    assert.equal(pointsAtX("export const URL = 'https://x.com/LowCarbCheckOrg';"), true);
    assert.equal(pointsAtX('https://www.twitter.com/a'), true);
    assert.equal(pointsAtX('https://netflix.com/a'), false);
  });
});
