/**
 * The diary on a wide window is ONE composed page, and the first entry of a day does not turn it into another.
 *
 * THE REPORT (operator, 2026-12-24, on a 1311 px window). The empty diary was a phone column with a strip beside a
 * text, and the first entry swapped it for a different page: the date bar, the summary and the week all moved.
 *
 * WHAT THIS PROVES:
 *
 * - At 1311 px the day bar, the day's figures, the week and the main column stand on the same places before and
 *   after the first entry. The empty day draws the side column with zeros, and the toolbar keeps the height of the
 *   composer it is going to hold.
 * - The composer is drawn once in each state: in the panel of the empty day, then in the toolbar.
 * - The calendar's month arrow changes the month. It was handed a month and no handler, so it did nothing.
 * - An entry has its actions beside the card at 1311 px and under it at 1024 px, each drawn once.
 * - At 1024 px, where the page is one column, the first entry is inside the window and the day's details stand under
 *   the meals. Above them they pushed the entry and the add row out of the window.
 *
 * @area diary-and-add
 */
import { expect, test, type Page } from '@playwright/test';

import { EN } from './copy';
import { completeOnboarding, logFoodManually } from './helpers';
import { settleFrames } from './layout-shift';

/** The window of the report. */
const DESKTOP = { width: 1311, height: 879 } as const;

/** One column with the sidebar, so the entry's side column goes under the card. */
const ONE_COLUMN = { width: 1024, height: 879 } as const;

/** Still two columns, and the main one narrower than in the report. */
const NARROWER = { width: 1240, height: 879 } as const;

const FOOD = { name: 'First entry cheddar', grams: '40', carbs: '1.2' } as const;

/** Rounding on either side. */
const TOLERANCE_PX = 1;

/** The parts of the page that both states draw. */
const PARTS = {
  'the day bar': '[data-slot="date-nav"]',
  'the hero': '.surface-brand',
  'the week': '[data-slot="habit-strip"]',
  'the side column': '[data-slot="page-split-aside"]',
  'the main column': '[data-slot="page-split-main"]',
} as const;

interface Place {
  left: number;
  top: number;
  width: number;
}

/** Where each of {@link PARTS} stands on the page. */
async function readPlaces(page: Page): Promise<Record<string, Place>> {
  await settleFrames(page);
  return page.evaluate((parts) => {
    const places: Record<string, Place> = {};
    for (const [name, selector] of Object.entries(parts)) {
      const element = document.querySelector(`main ${selector}`);
      if (element === null || !element.checkVisibility()) throw new Error(`${name} is not drawn`);
      const box = element.getBoundingClientRect();
      places[name] = { left: box.left, top: box.top + window.scrollY, width: box.width };
    }
    return places;
  }, PARTS);
}

/** What moved between two readings, one sentence each. */
function moves(before: Record<string, Place>, after: Record<string, Place>): string[] {
  return Object.entries(before).flatMap(([name, place]) => {
    const next = after[name];
    if (next === undefined) return [`${name} is gone`];
    return (['left', 'top', 'width'] as const)
      .filter((side) => Math.abs(place[side] - next[side]) > TOLERANCE_PX)
      .map((side) => `${name}: ${side} ${Math.round(place[side])} to ${Math.round(next[side])}`);
  });
}

/** Opens the diary in the window of the report. */
async function openDiary(page: Page): Promise<void> {
  await page.setViewportSize(DESKTOP);
  await page.goto('/diary');
  await expect(page.locator(PARTS['the day bar'])).toBeVisible();
}

test('the first entry of a day moves nothing of the page around it', async ({ page }) => {
  await completeOnboarding(page);
  await openDiary(page);
  const composers = page.locator('main [data-slot="intake-composer"]').filter({ visible: true });
  await expect(page.locator('[data-slot="diary-empty-first-ever"]')).toBeVisible();
  await expect(composers, 'the empty day draws one composer').toHaveCount(1);
  const empty = await readPlaces(page);

  await logFoodManually(page, FOOD);
  await openDiary(page);
  await expect(page.locator('[data-slot="meal-group"]').first()).toBeVisible();
  await expect(composers, 'a day with an entry draws one composer').toHaveCount(1);
  const logged = await readPlaces(page);
  expect(moves(empty, logged), 'the first entry moved the page').toEqual([]);

  // THE CONTROL: the same reading sees a page whose columns are not where they were, here in a narrower window.
  await page.setViewportSize(NARROWER);
  expect(moves(logged, await readPlaces(page)), 'CONTROL: a narrower window must read as moved').not.toEqual([]);
});

test('in one column the first entry is in the window, above the details of the day', async ({ page }) => {
  await completeOnboarding(page);
  await logFoodManually(page, FOOD);
  await page.setViewportSize(ONE_COLUMN);
  await page.goto('/diary');
  const meal = page.locator('[data-slot="meal-group"]').first();
  const details = page.locator('main [data-slot="macro-breakdown"]').filter({ visible: true });
  await expect(meal).toBeVisible();
  await expect(details, 'the details are drawn once').toHaveCount(1);
  await settleFrames(page);
  const mealBox = await meal.boundingBox();
  const detailsBox = await details.boundingBox();
  if (mealBox === null || detailsBox === null) throw new Error('the diary has no meal or no details');
  expect(mealBox.y + mealBox.height, 'the first entry is in the window').toBeLessThanOrEqual(ONE_COLUMN.height);
  expect(detailsBox.y, 'the details stand under the meals').toBeGreaterThanOrEqual(mealBox.y + mealBox.height);

  // THE CONTROL: in the window of the report the same two boxes stand beside each other.
  await page.setViewportSize(DESKTOP);
  await settleFrames(page);
  const wideMeal = await meal.boundingBox();
  const wideDetails = await details.boundingBox();
  if (wideMeal === null || wideDetails === null) throw new Error('the diary has no meal or no details');
  expect(wideDetails.x, 'CONTROL: beside the meals at 1311 px').toBeGreaterThanOrEqual(wideMeal.x + wideMeal.width);
});

test('the month arrow of the calendar shows the month before', async ({ page }) => {
  await completeOnboarding(page);
  await openDiary(page);
  await page.locator('[data-slot="date-nav"] button[aria-haspopup="dialog"]').click();
  const popover = page.locator('[data-slot="popover-content"]');
  const firstDay = popover.locator('[data-day]').first();
  const shown = await firstDay.getAttribute('data-day');
  expect(shown, 'the picker must name its days').not.toBeNull();

  await popover.locator('nav button').first().click();
  await expect(firstDay, 'the arrow must change the month').not.toHaveAttribute('data-day', shown ?? '');
});

test('an entry has its actions beside the card, and under it in a narrower window', async ({ page }) => {
  await completeOnboarding(page);
  await logFoodManually(page, FOOD);
  await openDiary(page);
  await page.locator('main a[href^="/diary/entry/"]').first().click();
  await page.waitForURL('**/diary/entry/**');

  const card = page.locator('[data-slot="entry-receipt"]');
  const remove = page.locator('main').getByRole('button', { name: EN.entry.action.delete, exact: true });
  await expect(remove, 'the action is drawn once').toHaveCount(1);
  await settleFrames(page);
  const wideCard = await card.boundingBox();
  const wideAction = await remove.boundingBox();
  if (wideCard === null || wideAction === null) throw new Error('the entry page has no card or no actions');
  expect(wideAction.x, 'beside the card at 1311 px').toBeGreaterThanOrEqual(wideCard.x + wideCard.width);

  await page.setViewportSize(ONE_COLUMN);
  await settleFrames(page);
  const card1024 = await card.boundingBox();
  const action1024 = await remove.boundingBox();
  if (card1024 === null || action1024 === null) throw new Error('the entry page has no card or no actions');
  expect(action1024.y, 'under the card at 1024 px').toBeGreaterThanOrEqual(card1024.y + card1024.height);
});
