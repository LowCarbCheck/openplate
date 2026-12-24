/**
 * One frame on a desktop: the title, the Back link and the page start on the same x (2026-12-24).
 *
 * THE REPORT. The operator looked at `/diary` on a 1311 px window: "this is a bit off on desktop the dimensions and
 * sizes of the items dont make sense", "the wrapper conflicts, elements are glued". Measured, the title started at
 * x 333, a page column at 440 (or 505 at 1440 px) and the dashboard at 280, and the diary's date bar hung off the
 * header with no gap.
 *
 * WHAT THIS PROVES, in a browser, at four desktop widths:
 *
 * - The page's own outer element starts where the title starts, on every page walked, and the avatar ends on the
 *   frame's right edge. The x is one number per width, not one per page.
 * - A page ends on the frame's right edge, or far enough before it to read as a margin. At 1024 px the 672 px column
 *   ended 17 px before the avatar did, which reads as a mistake.
 * - The Back link stands on that x too, 32 px under the header and 16 px over the page, with no band behind it.
 * - The row in the diary's sticky bar stands 32 px under the header at rest, follows the page up, and stops 12 px
 *   under the header. It never goes back down on the way, so there is no jump. The bar draws no box.
 * - On a phone the page keeps the 16 px it had on both sides.
 *
 * THE CONTROL. The reader is pointed at a page that centres itself in the frame, which is the old layout, and it must
 * report another x.
 *
 * @area shell
 */
import { expect, test, type Page } from '@playwright/test';

import { completeOnboarding, HEADER_HEIGHT, logFoodManually, PHONE_HEIGHT, PHONE_WIDTH } from './helpers';
import { settleFrames } from './layout-shift';

test.use({ isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

/** A small laptop, the window of the report, a laptop and a full HD screen. */
const DESKTOP_WIDTHS = [1024, 1311, 1440, 1920] as const;
const DESKTOP_HEIGHT = 879;

/** Low enough that one entry makes the diary scroll. */
const SHORT_DESKTOP_HEIGHT = 480;

/** One entry, so Insights draws its wide page and the diary is long enough to scroll. */
const FOOD = { name: 'Frame walk cheddar', grams: '40', carbs: '1.2' };

/** Pages of every width, and one element that only the finished page draws, never its loading line. */
const PAGES = [
  { path: '/diary', drawn: '[data-slot="sticky-subheader"]' },
  { path: '/dashboard', drawn: 'a[href="/check-in"]' },
  { path: '/trends', drawn: '[data-slot="insights-page"]' },
  { path: '/settings', drawn: 'a[href="/settings/profile"]' },
  { path: '/settings/nutrition', drawn: 'form' },
] as const;

/** The distances of DESIGN.md section 5, in px. */
const HEADER_TO_CONTENT_PX = 32;
const BACK_LINK_TO_PAGE_PX = 16;
const PINNED_ROW_PX = 12;
const PHONE_GUTTER_PX = 16;

/** The least that may be left beside a page that does not fill the frame (`--container-reading` in app.css). */
const LEAST_MARGIN_PX = 80;

/** Rounding on either side. */
const EDGE_TOLERANCE_PX = 0.5;

/** What one page says about the frame. */
interface FrameReading {
  title: number;
  page: number;
  pageRight: number;
  pageTop: number;
  frameRight: number;
  avatarRight: number;
}

/** Reads the title, the page's outer element and the frame's right edge. */
async function readFrame(page: Page): Promise<FrameReading> {
  await settleFrames(page);
  return page.evaluate(() => {
    const title = document.querySelector('header.sticky h1');
    const avatar = document.querySelector('[data-slot="avatar-menu-circle"]');
    const frame = document.querySelector('[data-slot="page-frame"]');
    if (title === null || avatar === null || frame === null) throw new Error('the shell is not on this page');
    const outer = [...frame.children].find((child) => child.getBoundingClientRect().height > 0);
    if (outer === undefined) throw new Error('the page is empty');
    const box = outer.getBoundingClientRect();
    return {
      title: title.getBoundingClientRect().left,
      page: box.left,
      pageRight: box.right,
      pageTop: box.top,
      frameRight: frame.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(frame).paddingRight),
      avatarRight: avatar.getBoundingClientRect().right,
    };
  });
}

/** Opens a page and waits for the page itself. */
async function open(page: Page, { path, drawn }: { path: string; drawn: string }): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main').locator(drawn).first(), `${path} must be drawn`).toBeVisible();
  // A status message takes the title's place for a few seconds, for example the one about a first entry.
  await expect(page.locator('header.sticky h1'), `${path} must show its title`).toBeVisible({ timeout: 10_000 });
}

/** Where the bar's row is under the header, and what the bar paints. */
async function readBar(page: Page): Promise<{ gap: number; next: number; borders: number; isGround: boolean }> {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-slot="sticky-subheader"]');
    const row = bar?.firstElementChild;
    const next = bar?.nextElementSibling;
    const header = document.querySelector('header.sticky');
    if (!bar || !row || !next || header === null) throw new Error('the diary has no bar');
    const style = getComputedStyle(bar);
    const rowBox = row.getBoundingClientRect();
    return {
      gap: rowBox.top - header.getBoundingClientRect().bottom,
      next: next.getBoundingClientRect().top - rowBox.bottom,
      borders: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]
        .map((width) => Number.parseFloat(width))
        .reduce((sum, width) => sum + width, 0),
      isGround: style.backgroundColor === getComputedStyle(document.body).backgroundColor,
    };
  });
}

test('the title and every page start on one x, and the avatar ends on the frame', async ({ page }) => {
  await completeOnboarding(page);
  await logFoodManually(page, FOOD);

  for (const width of DESKTOP_WIDTHS) {
    await page.setViewportSize({ width, height: DESKTOP_HEIGHT });
    const starts = new Map<string, number>();
    for (const target of PAGES) {
      await open(page, target);
      const reading = await readFrame(page);
      const where = `${target.path} at ${width} px`;
      expect(Math.abs(reading.page - reading.title), `${where}: page ${reading.page}, title ${reading.title}`).toBeLessThanOrEqual(
        EDGE_TOLERANCE_PX,
      );
      expect(Math.abs(reading.avatarRight - reading.frameRight), `${where}: the avatar and the frame`).toBeLessThanOrEqual(
        EDGE_TOLERANCE_PX,
      );
      const beside = reading.frameRight - reading.pageRight;
      expect(
        Math.abs(beside) <= EDGE_TOLERANCE_PX || beside >= LEAST_MARGIN_PX,
        `${where}: ${beside} px beside the page is a near miss`,
      ).toBe(true);
      starts.set(target.path, reading.title);
    }
    expect(new Set(starts.values()).size, `${width} px: ${JSON.stringify([...starts])}`).toBe(1);
  }
});

test('CONTROL: a page that centres itself in the frame is seen', async ({ page }) => {
  await completeOnboarding(page);
  await page.setViewportSize({ width: 1440, height: DESKTOP_HEIGHT });
  // A page on the reading column: one that fills the frame, like the settings hub, has no room to be centred in.
  await open(page, { path: '/settings/about', drawn: 'section' });
  await page.evaluate(() => {
    const outer = [...(document.querySelector('[data-slot="page-frame"]')?.children ?? [])].find(
      (child) => child.getBoundingClientRect().height > 0,
    );
    if (!(outer instanceof HTMLElement)) throw new Error('the page is empty');
    outer.style.marginInline = 'auto';
  });
  const reading = await readFrame(page);
  expect(reading.page - reading.title, 'CONTROL: the old column is far from the title').toBeGreaterThan(100);
});

test('the Back link stands on the frame, 32 px under the header and 16 px over the page, with no band', async ({
  page,
}) => {
  await completeOnboarding(page);
  await page.setViewportSize({ width: 1311, height: DESKTOP_HEIGHT });
  await open(page, { path: '/settings/nutrition', drawn: 'form' });
  const { title, pageTop } = await readFrame(page);
  const link = page.locator('[data-slot="back-link"]');
  const box = await link.boundingBox();
  if (box === null) throw new Error('the Back link has no box');

  expect(Math.abs(box.x - title), 'the link and the title').toBeLessThanOrEqual(EDGE_TOLERANCE_PX);
  expect(Math.round(box.y - HEADER_HEIGHT), 'under the header').toBe(HEADER_TO_CONTENT_PX);
  expect(Math.round(pageTop - (box.y + box.height)), 'over the page').toBe(BACK_LINK_TO_PAGE_PX);
  const band = await link.locator('xpath=../..').evaluate((element) => {
    const style = getComputedStyle(element);
    return { fill: style.backgroundColor, rule: Number.parseFloat(style.borderBottomWidth) };
  });
  expect(band, 'no fill and no rule behind the link').toEqual({ fill: 'rgba(0, 0, 0, 0)', rule: 0 });
});

test('the portion step has one way back, where the shell draws its own', async ({ page }) => {
  await completeOnboarding(page);
  await logFoodManually(page, FOOD);
  await page.setViewportSize({ width: 1311, height: DESKTOP_HEIGHT });
  await open(page, { path: '/add/search', drawn: '[data-slot="search-result-row"]' });
  const shellLink = page.locator('[data-slot="back-link"]');
  const shellBox = await shellLink.boundingBox();

  await page.locator('[data-slot="search-result-row"]').first().click();
  const stepLink = page.locator('[data-slot="portion-step"] > button').first();
  await expect(stepLink).toBeVisible();
  // It stood 96 px under a link that says the same and leaves for the diary.
  await expect(shellLink).toBeHidden();
  const stepBox = await stepLink.boundingBox();
  if (shellBox === null || stepBox === null) throw new Error('one of the two links has no box');
  expect({ x: Math.round(stepBox.x), y: Math.round(stepBox.y) }, 'the same place').toEqual({
    x: Math.round(shellBox.x),
    y: Math.round(shellBox.y),
  });

  await stepLink.click();
  await expect(shellLink).toBeVisible();
  await expect(page.locator('[data-slot="search-result-row"]').first()).toBeVisible();
});

test('the row of the diary bar rests 32 px under the header, pins 12 px under it, and never jumps', async ({ page }) => {
  await completeOnboarding(page);
  await logFoodManually(page, FOOD);
  await page.setViewportSize({ width: 1311, height: SHORT_DESKTOP_HEIGHT });
  await open(page, { path: '/diary', drawn: '[data-slot="sticky-subheader"]' });
  await settleFrames(page);

  const rest = await readBar(page);
  expect(Math.round(rest.gap), 'at rest').toBe(HEADER_TO_CONTENT_PX);
  expect(Math.round(rest.next), 'to the next section').toBe(HEADER_TO_CONTENT_PX);
  expect(rest.borders, 'the bar draws no box').toBe(0);
  expect(rest.isGround, 'the bar paints the page ground').toBe(true);

  const gaps = [rest.gap];
  for (const top of [8, 16, 24, 48, 120]) {
    await page.evaluate((value) => window.scrollTo(0, value), top);
    await expect.poll(() => page.evaluate(() => window.scrollY), { message: 'the diary must scroll' }).toBe(top);
    await settleFrames(page);
    const { gap } = await readBar(page);
    expect(Math.round(gap), `scrolled by ${top} px`).toBe(Math.max(HEADER_TO_CONTENT_PX - top, PINNED_ROW_PX));
    gaps.push(gap);
  }
  expect(gaps, 'the row only ever goes up').toEqual(gaps.toSorted((a, b) => b - a));
});

test('on a phone the page keeps 16 px on both sides', async ({ page }) => {
  await completeOnboarding(page);
  await logFoodManually(page, FOOD);
  await page.setViewportSize({ width: PHONE_WIDTH, height: PHONE_HEIGHT });
  for (const target of PAGES) {
    await open(page, target);
    const reading = await readFrame(page);
    expect(Math.round(reading.page), `${target.path}: the left gutter`).toBe(PHONE_GUTTER_PX);
    // The header and not the viewport: a desktop browser keeps the room of a scrollbar beside it.
    const headerRight = await page
      .locator('header.sticky')
      .evaluate((header) => header.getBoundingClientRect().right);
    expect(Math.round(headerRight - reading.frameRight), `${target.path}: the right gutter`).toBe(PHONE_GUTTER_PX);
  }
});
