/**
 * The main menu stands on a surface of its own, on a phone and on a computer, and ends in two quiet
 * links out of the app (operator, 2026-12-24).
 *
 * THE REPORT: "main menu is also not optimal, the background is the same as the main wrappers making
 * it hard to read", and "let's remove the x.com link instead add a subtle link to website and github."
 *
 * WHAT THIS PROVES, in a browser and in both themes:
 *
 * - The More sheet, a tile in it, the desktop sidebar and the avatar menu each paint a colour that is
 *   not the colour of what is behind them. The sheet used to paint the page's own background.
 * - The quiet words and the teal on that surface clear 4.5:1 AS PAINTED. The first draft of
 *   `.surface-menu` redefined `--primary` and not `--color-primary`, which Tailwind resolves once at
 *   the root: the tokens measured well and the screen still wore the page's colours.
 * - The two links stand in the sidebar's footer on one line, and on the collapsed icon rail as two
 *   icons, one above the other, inside the rail and each with its name.
 * - The toggle is in the panel: right of the wordmark while it is open, the first item under the mark on the rail,
 *   and it keeps the focus. Collapsing moves nothing else: the mark and every icon but the second link stay where
 *   they are, to the pixel.
 *
 * WHAT IT DOES NOT PROVE: how far apart the surfaces are. `tests/unit/menu-surface-contrast.test.ts`
 * measures that from the tokens. The phone's own two links are walked in `three-tab-bar.spec.ts`.
 *
 * @area shell
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

import { REPO_URL, projectSiteUrl } from '#app/lib/brand';
import { BOTTOM_BAR } from './clip-baseline';
import { EN } from './copy';
import { completeOnboarding } from './helpers';
import { settleAnimations } from './layout-shift';

const THEMES = ['light', 'dark'] as const;
const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;

/** `--sidebar-width-icon`, the collapsed rail: 3.75rem, a 36 px button with 12 px on each side. */
const RAIL_WIDTH_PX = 60;

/** The site in the test's language, then the source code. */
const LINK_HREFS = [projectSiteUrl('en', '/'), REPO_URL] as const;

/** The computed fill of one element. It must be opaque, or it says nothing about what is seen. */
async function fillOf(target: Locator): Promise<string> {
  const fill = await target.first().evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(fill, 'a surface must paint an opaque fill').toMatch(/^rgb\(/u);
  return fill;
}

/** The AA floor for text of this size. */
const AA_TEXT = 4.5;

/** WCAG relative luminance of a computed `rgb(r, g, b)`. */
function luminance(colour: string): number {
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/u.exec(colour);
  if (channels === null) throw new Error(`not an opaque rgb() colour: ${colour}`);
  const [red = 0, green = 0, blue = 0] = channels.slice(1).map((channel) => {
    const value = Number(channel) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The contrast of an element's painted ink against a painted fill. */
async function inkContrast(target: Locator, fill: string): Promise<number> {
  const ink = await target.first().evaluate((element) => getComputedStyle(element).color);
  const [darker = 0, lighter = 0] = [luminance(ink), luminance(fill)].toSorted((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}

/** The page's own background, read off the body. */
function pageFill(page: Page): Promise<string> {
  return fillOf(page.locator('body'));
}

/** The desktop sidebar's painted panel. */
function sidebarPanel(page: Page): Locator {
  return page.locator('[data-slot="sidebar-inner"]');
}

/** One link's address and box, in the order they are drawn. */
interface LinkReading {
  href: string | null;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The two project links in the sidebar's footer. */
function readSidebarLinks(page: Page): Promise<LinkReading[]> {
  return page.locator('[data-slot="sidebar-project-links"] a').evaluateAll((links) =>
    links.map((link) => {
      const { left, right, top, bottom } = link.getBoundingClientRect();
      return { href: link.getAttribute('href'), left, right, top, bottom };
    }),
  );
}

/**
 * The middle of the mark and of every icon in the panel, by the address it leads to, as `x,y` in whole pixels. The
 * source code link is left out: it goes under the other one on the rail, on purpose.
 */
function readIconPlaces(page: Page): Promise<Record<string, string>> {
  return sidebarPanel(page)
    .locator('a')
    .evaluateAll(
      (links, movingHref) =>
        Object.fromEntries(
          links
            .filter((link) => link.getAttribute('href') !== movingHref)
            .flatMap((link) => {
              // The version has no icon and is not on the rail.
              const picture = link.querySelector('img, svg')?.getBoundingClientRect();
              if (picture === undefined) return [];
              const place = [picture.left + picture.width / 2, picture.top + picture.height / 2].map(Math.round);
              const isMark = link.querySelector('img') !== null;
              return [[`${isMark ? 'mark' : 'icon'} ${link.getAttribute('href') ?? ''}`, place.join(',')]];
            }),
        ),
      REPO_URL,
    );
}

/** The toggle's box. */
async function toggleBox(page: Page): Promise<{ left: number; right: number; top: number; bottom: number }> {
  return page.locator('[data-slot="sidebar-trigger"]').evaluate((button) => {
    const { left, right, top, bottom } = button.getBoundingClientRect();
    return { left, right, top, bottom };
  });
}

test.beforeEach(async ({ page }) => {
  await completeOnboarding(page);
});

test('on a phone the More sheet is not the colour of the page, and its tiles are not the colour of the sheet', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  for (const colorScheme of THEMES) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/diary');
    await page.locator(BOTTOM_BAR).getByRole('button', { name: EN.nav.more, exact: true }).tap();
    const sheet = page.getByRole('dialog', { name: EN.nav.more, exact: true });
    await expect(sheet).toBeVisible();
    await settleAnimations(page);

    const fills = [await pageFill(page), await fillOf(sheet), await fillOf(sheet.locator('[data-slot="more-tile"]'))];
    expect(new Set(fills).size, `${colorScheme}: page, sheet and tile are three colours: ${fills.join(' | ')}`).toBe(3);
    const quiet = await inkContrast(sheet.locator('[data-slot="more-external"]'), await fillOf(sheet));
    expect(quiet, `${colorScheme}: the quiet links on the sheet`).toBeGreaterThanOrEqual(AA_TEXT);
  }
});

test('on a computer the sidebar and the avatar menu are not the colour of the page', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  for (const colorScheme of THEMES) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/diary');
    const behind = await pageFill(page);
    const panel = await fillOf(sidebarPanel(page));
    expect(panel, `${colorScheme}: the sidebar`).not.toBe(behind);
    const words = [
      { name: 'the quiet links', ink: page.locator('[data-slot="sidebar-project-links"] a') },
      { name: 'the teal of the wordmark', ink: sidebarPanel(page).locator('.text-primary') },
    ];
    for (const { name, ink } of words) {
      expect(await inkContrast(ink, panel), `${colorScheme}: ${name} on the sidebar`).toBeGreaterThanOrEqual(AA_TEXT);
    }

    await page.locator('header.sticky').getByRole('button', { name: EN.chrome.deviceMenuLabel, exact: true }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    expect(await fillOf(menu), `${colorScheme}: the avatar menu`).not.toBe(behind);
    await page.keyboard.press('Escape');
  }
});

test('the sidebar ends in the site and the source code, on one line and on the collapsed rail', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/diary');
  await expect(sidebarPanel(page)).toBeVisible();

  const wide = await readSidebarLinks(page);
  expect(wide.map(({ href }) => href), 'the site, then the source code').toEqual([...LINK_HREFS]);
  expect(new Set(wide.map(({ top }) => top)).size, 'expanded: both on one line').toBe(1);
  const placesBefore = await readIconPlaces(page);
  const word = await sidebarPanel(page)
    .locator('a:has(img) > span')
    .evaluate((element) => element.getBoundingClientRect().right);
  const openToggle = await toggleBox(page);
  expect(openToggle.left, 'open: the toggle is right of the wordmark').toBeGreaterThan(word);

  await page.locator('[data-slot="sidebar-trigger"]').click();
  await expect(page.locator('[data-slot="sidebar"][data-state="collapsed"]')).toHaveCount(1);
  await settleAnimations(page);
  await expect(page.locator('[data-slot="sidebar-trigger"]'), 'one button, so the focus stays on it').toBeFocused();

  const [site, source, ...more] = await readSidebarLinks(page);
  if (site === undefined || source === undefined) throw new Error('the collapsed rail lost a link');
  expect(more, 'two links and no third').toEqual([]);
  expect(source.top, 'collapsed: one above the other').toBeGreaterThanOrEqual(site.bottom);
  const logo = await sidebarPanel(page)
    .locator('img')
    .evaluate((picture) => picture.getBoundingClientRect());
  expect(Math.abs(logo.left + logo.width / 2 - RAIL_WIDTH_PX / 2), 'the logo stands in the middle of the rail').toBeLessThanOrEqual(1);
  for (const { href, left, right } of [site, source]) {
    expect(left, `${href} starts inside the rail`).toBeGreaterThanOrEqual(0);
    expect(right, `${href} ends inside the rail`).toBeLessThanOrEqual(RAIL_WIDTH_PX);
  }
  for (const [name, href] of [['openplate.de', LINK_HREFS[0]], ['GitHub', LINK_HREFS[1]]] as const) {
    const link = sidebarPanel(page).getByRole('link', { name, exact: true });
    await expect(link, `${name} keeps its name on the rail`).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
  }

  // The toggle takes the line of the section label, so no row makes room for it.
  const railToggle = await toggleBox(page);
  const firstRow = await page
    .locator('[data-slot="sidebar-content"] a')
    .first()
    .evaluate((row) => row.getBoundingClientRect().top);
  expect(railToggle.top, 'on the rail the toggle is under the mark').toBeGreaterThanOrEqual(logo.bottom);
  expect(railToggle.bottom, 'and over the first row').toBeLessThanOrEqual(firstRow);
  expect(railToggle.right, 'and inside the rail').toBeLessThanOrEqual(RAIL_WIDTH_PX);
  expect(Object.keys(placesBefore).length, 'CONTROL: the mark, the rows and the site were read').toBeGreaterThan(8);
  expect(await readIconPlaces(page), 'collapsing moves no icon').toEqual(placesBefore);
});
