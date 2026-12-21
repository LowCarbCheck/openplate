/**
 * Daily gut, urine, and personal symptom check-ins (`/check-in`, M7 Spec 02).
 *
 * Verifies the 4-tap default check-in flow, 1-tap expansion for neutral urine
 * smell, GI tags, and symptoms, persistence across a full reload, and zero
 * layout shift during 4-tap interactions.
 *
 * @area diary-and-add
 */
import { expect, test } from '@playwright/test';

import { completeOnboarding, PHONE_HEIGHT, PHONE_WIDTH } from './helpers';
import { installShiftObserver, readShiftEntries, settleFrames, shiftScoreAfter } from './layout-shift';

test('logs a 4-tap check-in with zero layout shift and persists across reload', async ({ page }) => {
  await page.setViewportSize({ width: PHONE_WIDTH, height: PHONE_HEIGHT });
  await installShiftObserver(page);
  await completeOnboarding(page);

  await page.goto('/check-in');
  await expect(page.locator('[data-slot="check-in-page"]')).toBeVisible();
  await settleFrames(page);
  const since = (await readShiftEntries(page)).length;

  // 4-tap default check-in must cause zero layout shift.
  await page.locator('[data-slot="bristol-4"]').click();
  await page.locator('[data-slot="ease-effortless"]').click();
  await page.locator('[data-slot="urine-color-pale"]').click();
  await page.locator('[data-slot="gut-comfort-5"]').click();
  await settleFrames(page);

  const afterFourTaps = await readShiftEntries(page);
  expect(shiftScoreAfter(afterFourTaps, since)).toBe(0);

  // 1-tap expand for neutral smell, GI tag, and personal symptom.
  await page.locator('[data-slot="toggle-more-details"]').click();
  await expect(page.locator('[data-slot="expanded-checkin-fields"]')).toBeVisible();
  await page.locator('[data-slot="urine-smell-normal"]').click();
  await page.locator('[data-slot="gi-tag-bloated"]').click();
  await page.locator('[data-slot="symptom-fatigue"]').click();

  await page.locator('[data-slot="save-checkin"]').click();
  await expect(page.locator('[data-slot="recent-checkins"] li')).toHaveCount(1);

  // Persists across full reload on-device.
  await page.reload();
  await expect(page.locator('[data-slot="recent-checkins"] li')).toHaveCount(1);
});
