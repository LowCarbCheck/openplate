/**
 * Clinician invite link (`/connect-clinician`) onboarding & security check
 * (M7 Spec 08).
 *
 * Verifies:
 *  - Valid fragment-carried 65-byte SEC1 invite links render cleanly without
 *    rejection and with zero layout shift.
 *  - Query-string-leaked keys are loudly refused and immediately stripped from
 *    the browser address bar.
 *
 * @area settings
 */
import { expect, test } from '@playwright/test';

import { PHONE_HEIGHT, PHONE_WIDTH } from './helpers';
import { installShiftObserver, readShiftEntries, settleFrames, shiftScoreAfter } from './layout-shift';

// 65-byte SEC1 uncompressed P-256 public key (0x04 tag + 64 bytes) encoded as unpadded base64url.
const VALID_SEC1_PUBLIC_KEY = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 0x11)]).toString('base64url');

test('renders clinician fragment invite cleanly with zero CLS and refuses query-string key leaks', async ({
  page,
}) => {
  await page.setViewportSize({ width: PHONE_WIDTH, height: PHONE_HEIGHT });
  await installShiftObserver(page);

  // 1. Valid fragment link parses cleanly (signed-out CTA shown, not invalid-link card) with zero CLS.
  await page.goto(`/connect-clinician#k=${VALID_SEC1_PUBLIC_KEY}&a=7&n=Dr.+Weber`);
  await expect(page.getByText('Connect a clinician')).toBeVisible();
  await expect(page.getByText('This link does not look right')).toHaveCount(0);
  await expect(page.locator('a[href="/settings/account"]')).toBeVisible();
  await settleFrames(page);
  const sinceFragment = (await readShiftEntries(page)).length;
  await settleFrames(page);
  expect(shiftScoreAfter(await readShiftEntries(page), sinceFragment)).toBe(0);

  // 2. Query-string key leak is refused loudly and stripped from the browser address bar.
  await page.goto(`/connect-clinician?k=${VALID_SEC1_PUBLIC_KEY}&a=7`);
  await expect(page.locator('[role="alert"]')).toBeVisible();
  const currentSearch = await page.evaluate(() => window.location.search);
  expect(currentSearch).toBe('');
});
