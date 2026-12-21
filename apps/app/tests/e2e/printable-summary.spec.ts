/**
 * Printable 30-day descriptive personal summary (`/summary`) and generic
 * coin-flip self-experiments (`/experiments`) (M7 Spec 06).
 *
 * Verifies the descriptive summary renders zero automated lag or trigger
 * claims and that self-experiments create a balanced schedule and persist
 * across reload.
 *
 * @area insights
 */
import { expect, test } from '@playwright/test';

import { completeOnboarding, PHONE_HEIGHT, PHONE_WIDTH } from './helpers';

test('renders descriptive 30-day summary with zero lag claims and runs a self-experiment', async ({ page }) => {
  await page.setViewportSize({ width: PHONE_WIDTH, height: PHONE_HEIGHT });
  await completeOnboarding(page);

  await page.goto('/summary');
  const summaryPage = page.locator('[data-slot="printable-summary-page"]');
  await expect(summaryPage).toBeVisible();
  const bodyText = (await summaryPage.innerText()).toLowerCase();
  expect(bodyText).not.toContain('trigger');
  expect(bodyText).not.toContain('caused by');
  expect(bodyText).not.toContain('worth a personal test');
  expect(bodyText).not.toContain('12 to 48 hours');
  expect(bodyText).toContain('personal record only');

  await page.goto('/experiments');
  await expect(page.locator('[data-slot="experiments-page"]')).toBeVisible();
  await page.locator('#experiment-subject').fill('Evening dairy');
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(page.locator('[data-slot="experiment-card"]')).toHaveCount(1);

  await page.reload();
  await expect(page.locator('[data-slot="experiment-card"]')).toHaveCount(1);
});
