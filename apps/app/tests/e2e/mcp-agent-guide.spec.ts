/**
 * The "Connect your AI agent" guide on `/settings/mcp`, for a person with no
 * account: it is on the page, it opens on an app that can reach this address,
 * the copy button copies the text on the screen, and picking another way in or
 * another app moves nothing above it.
 *
 * @area settings
 */
import { expect, test, type Page } from '@playwright/test';

import { E2E_APP_URL } from './env';
import { completeOnboarding, PHONE_HEIGHT, PHONE_WIDTH } from './helpers';

const PUBLIC_URL = `${E2E_APP_URL}/api/mcp`;

/** The text of one block to copy. */
function blockText(page: Page, id: string) {
  return page.locator(`[data-slot="agent-copy-block"][data-block="${id}"] code`);
}

/** Where the row of apps starts, from the top of the page and not of the window: a click may scroll. */
async function tabsTop(page: Page): Promise<number> {
  return page
    .locator('[data-slot="agent-setup-guide"] [role="tablist"]')
    .evaluate((tabs) => Math.round(tabs.getBoundingClientRect().top + window.scrollY));
}

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: E2E_APP_URL });
  await page.setViewportSize({ width: PHONE_WIDTH, height: PHONE_HEIGHT });
  await completeOnboarding(page);
  await page.goto('/settings/mcp');
  await expect(page.locator('[data-slot="agent-setup-guide"]')).toBeVisible();
});

test('signed out, the guide names this instance and copies what it shows', async ({ page }) => {
  // This run is on a loopback address, which no app can call from the internet, so Cursor is the one shown first.
  await expect(page.locator('[data-slot="agent-client-cursor"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-slot="agent-address-warning"]')).toHaveCount(0);
  await expect(blockText(page, 'config')).toContainText(PUBLIC_URL);

  await page.locator('[data-slot="agent-copy-block"] [data-slot="copy-button"]').click();
  await expect(page.locator('[data-slot="copy-button"]').first()).toHaveAttribute('data-copied', 'true');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(copied)).toEqual({ mcpServers: { openplate: { url: PUBLIC_URL } } });
});

test('the vault text says which part to replace, and an app that cannot reach this address says so', async ({ page }) => {
  await page.locator('[data-slot="agent-source-vault"]').click();
  await expect(page.locator('[data-slot="agent-token-hint"]')).toContainText('<paste-your-scoped-token>');
  await expect(blockText(page, 'config')).toContainText('Bearer <paste-your-scoped-token>');

  await page.locator('[data-slot="agent-source-public"]').click();
  await expect(page.locator('[data-slot="agent-token-hint"]')).toHaveCount(0);
  await page.locator('[data-slot="agent-client-chatgpt"]').click();
  await expect(page.locator('[data-slot="agent-address-warning"]')).toBeVisible();
  // The steps stay folded, because they cannot work from here, and open on request.
  await expect(blockText(page, 'serverUrl')).toBeHidden();
  await page.locator('[data-slot="agent-folded-steps"] summary').click();
  await expect(blockText(page, 'serverUrl')).toHaveText(PUBLIC_URL);
  await expect(blockText(page, 'serverUrl')).toBeVisible();
});

test('every block fits a phone, and a change of app leaves the choices where they are', async ({ page }) => {
  await page.locator('[data-slot="agent-source-local"]').click();
  const topBefore = await tabsTop(page);

  for (const client of ['claude', 'cursor', 'goose', 'openclaw']) {
    await page.locator(`[data-slot="agent-client-${client}"]`).click();
    const hiddenPx = await page
      .locator('[data-slot="agent-copy-block"] pre')
      .evaluateAll((blocks) => blocks.map((block) => block.scrollWidth - block.clientWidth));
    expect(hiddenPx.length, client).toBeGreaterThan(1);
    expect(Math.max(...hiddenPx), `${client}: text is cut at the edge of its block`).toBe(0);
    expect(await tabsTop(page), client).toBe(topBefore);
  }
});
