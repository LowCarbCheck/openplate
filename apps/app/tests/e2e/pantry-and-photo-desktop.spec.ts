/**
 * The pantry and the photo page on a wide window: a list that edits in place, and one box for the picture.
 *
 * THE REPORT (operator, 2026-12-24, on a 1311 px window). The pantry was a phone form stretched over the desktop,
 * three heavy boxes a line with full width buttons under them, and the photo page a phone card with two bars.
 *
 * WHAT THIS PROVES, at 1311 px:
 *
 * - A pantry line is one row: name, amount and unit stand on one height. At rest no field draws an edge, and the
 *   field with the cursor does. The control reads the same field at 390 px, where the edge is always drawn.
 * - "Add an item" is drawn once, puts its line at the top, where the button is, and the cursor into the name.
 * - The save button is on the screen while the list is longer than the window.
 * - The photo box keeps its place and its height when a picture is chosen, so nothing under it moves. The control
 *   is the same reader on a box made 8 px taller by hand.
 *
 * THE AI IS FAKED at this app's own origin, as `connectStubAiProvider` explains. Nothing leaves the machine.
 *
 * @area scan
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

import { EN } from './copy';
import {
  completeOnboarding,
  connectStubAiProvider,
  pantryRowNames,
  pantryRows,
  PHONE_HEIGHT,
  PHONE_WIDTH,
} from './helpers';
import { settleAnimations, settleFrames } from './layout-shift';

/** The window of the report. */
const DESKTOP = { width: 1311, height: 879 } as const;

// A MOUSE, not the tier's finger: a touch screen has no hover to find a field with, so there the edges stay drawn.
test.use({ isMobile: false, hasTouch: false });

/** Enough lines to be taller than {@link DESKTOP}. */
const SHELF = Array.from({ length: 24 }, (_, index) => `Desktop shelf item ${index + 1}`);

/** Rounding on either side. */
const TOLERANCE_PX = 1;

/** How far the control changes the photo box. */
const CONTROL_PX = 8;

/** A valid 1 x 1 PNG. */
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const PICTURE = { name: 'picture.png', mimeType: 'image/png', buffer: PIXEL_PNG };

/** What the pantry task answers with: every field present, because the schema is all-required-nullable. */
const PANTRY_ANSWER = {
  items: SHELF.map((name) => ({ name, amount: 6, unit: 'piece', category: 'other', confidence: 'high' })),
  notes: null,
};

/** The fake provider's identify call, on whatever address `connectStubAiProvider` gave the app. */
const CHAT_COMPLETIONS = '**/e2e-stub-provider/v1/chat/completions';

/** Whether the field paints its own edge. */
async function drawsAnEdge(field: Locator): Promise<boolean> {
  return field.evaluate((element) => {
    const { borderTopColor, borderTopWidth } = getComputedStyle(element);
    return Number.parseFloat(borderTopWidth) > 0 && !/[,/]\s*0\)$|^transparent$/u.test(borderTopColor);
  });
}

/** An element's place on the page, rounded to the pixel. */
async function placeOf(target: Locator): Promise<{ top: number; height: number }> {
  return target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { top: Math.round(box.top + window.scrollY), height: Math.round(box.height) };
  });
}

/** Puts {@link SHELF} into the pantry through its own photo path, in the window of the report. */
async function fillThePantry(page: Page): Promise<void> {
  await page.route(CHAT_COMPLETIONS, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(PANTRY_ANSWER) } }],
        usage: { prompt_tokens: 1000, completion_tokens: 200 },
      }),
    }),
  );
  await page.setViewportSize(DESKTOP);
  await page.goto('/pantry');
  await page.locator('main [data-slot="pantry-page"] input[type="file"][capture]').setInputFiles(PICTURE);
  await expect(page.getByText(EN.pantry.review.title)).toBeVisible();
  await page.getByRole('button', { name: EN.pantry.review.confirm }).click();
  await expect(page.getByRole('button', { name: EN.pantry.review.saveList })).toBeVisible();
  await expect(pantryRows(page)).toHaveCount(SHELF.length);
}

test('a pantry line is one row that edits in place', async ({ page }) => {
  await completeOnboarding(page);
  await connectStubAiProvider(page);
  await fillThePantry(page);

  const name = pantryRows(page).first();
  const amount = page.locator('main input[id^="pantry-amount-"]').first();
  const unit = page.locator('main [id^="pantry-unit-"]').first();
  const tops = await Promise.all([name, amount, unit].map(async (field) => (await placeOf(field)).top));
  expect(Math.max(...tops) - Math.min(...tops), `the fields stand at ${tops.join(', ')}`).toBeLessThanOrEqual(
    TOLERANCE_PX,
  );

  await page.mouse.move(0, 0);
  await settleAnimations(page);
  expect(await drawsAnEdge(amount), 'at rest the list is words and not boxes').toBe(false);
  await amount.focus();
  await settleAnimations(page);
  expect(await drawsAnEdge(amount), 'the field with the cursor shows its edge').toBe(true);

  // THE CONTROL: the phone keeps its boxes, so the reader must see an edge there without the cursor.
  await amount.blur();
  await page.setViewportSize({ width: PHONE_WIDTH, height: PHONE_HEIGHT });
  await settleAnimations(page);
  expect(await drawsAnEdge(amount), 'CONTROL: the same reader sees the box of the phone').toBe(true);
});

test('an added pantry line stands at the top with the cursor in it, and the save button stays on the screen', async ({
  page,
}) => {
  await completeOnboarding(page);
  await connectStubAiProvider(page);
  await fillThePantry(page);

  const save = page.getByRole('button', { name: EN.pantry.review.saveList });
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
    'the list must be longer than the window, or the next check proves nothing',
  ).toBeGreaterThan(0);
  await expect(save, 'the save button is on the screen before any scroll').toBeInViewport({ ratio: 1 });

  const add = page.getByRole('button', { name: EN.pantry.review.addLine });
  await expect(add, 'one button adds a line').toHaveCount(1);
  await add.click();
  await expect(pantryRows(page)).toHaveCount(SHELF.length + 1);
  const newLine = pantryRows(page).first();
  await expect(newLine).toHaveValue('');
  await expect(newLine).toBeFocused();

  // Typing keeps the cursor and does not touch the line below.
  await page.keyboard.type('Desktop lemon');
  expect((await pantryRowNames(page)).slice(0, 2)).toEqual(['Desktop lemon', SHELF[0]]);
});

test('a chosen picture takes the place of the empty photo box', async ({ page }) => {
  await completeOnboarding(page);
  await connectStubAiProvider(page);
  // Never answered: the reading is taken while the picture stands in the box.
  await page.route(CHAT_COMPLETIONS, () => new Promise<void>(() => undefined));
  await page.setViewportSize(DESKTOP);
  await page.goto('/add/photo');

  const box = page.locator('[data-slot="photo-drop"]');
  await expect(box).toBeVisible();
  await settleAnimations(page);
  const empty = await placeOf(box);

  await page.locator('main input[type="file"]:not([capture])').setInputFiles(PICTURE);
  await expect(page.getByRole('img', { name: EN.scan.capture.previewAlt })).toBeVisible();
  await settleFrames(page);
  expect(await placeOf(box), 'the picture changed the box').toEqual(empty);

  await box.evaluate((element, px) => {
    element.style.height = `${element.getBoundingClientRect().height + px}px`;
  }, CONTROL_PX);
  expect((await placeOf(box)).height - empty.height, 'CONTROL: the reader sees a taller box').toBe(CONTROL_PX);
});
