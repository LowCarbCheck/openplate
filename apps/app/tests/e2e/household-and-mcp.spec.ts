/**
 * End-to-end browser verification for Shared Family Vault (`/household`),
 * Wave 2 Household Label Check (`/label-check`), and Hosted MCP UI
 * (`/settings/mcp`) (M7 Specs 03, 04, 07).
 *
 * @area settings
 */
import { expect, test } from '@playwright/test';

import { E2E_CORE_URL } from './env';
import { completeOnboarding, PHONE_HEIGHT, PHONE_WIDTH, signInFixtureAccount } from './helpers';
import { installShiftObserver, readShiftEntries, settleFrames, shiftScoreAfter } from './layout-shift';

test('creates an encrypted household vault, checks child allergy in label-check, and runs hosted MCP inbox flow', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: PHONE_WIDTH, height: PHONE_HEIGHT });
  await completeOnboarding(page);
  await signInFixtureAccount(page);

  // 1. Open /household and create encrypted family vault with zero CLS.
  await installShiftObserver(page);
  await page.goto('/household');
  await expect(page.locator('[data-slot="household-privacy-notice"]')).toBeVisible();
  await expect(page.locator('[data-slot="household-name-input"]')).toBeVisible();
  await settleFrames(page);
  const beforeHouseholdSettle = (await readShiftEntries(page)).length;
  await settleFrames(page);
  expect(shiftScoreAfter(await readShiftEntries(page), beforeHouseholdSettle)).toBe(0);

  await page.locator('[data-slot="household-name-input"]').fill('Family Kitchen');
  await page.locator('[data-slot="household-create-submit"]').click();
  await expect(page.locator('[data-slot="household-active-name"]')).toHaveText('Family Kitchen');

  // 2. Add shared pantry item, recipe, shopping item, and dependent child allergy profile.
  await page.locator('[data-slot="household-pantry-name"]').fill('Greek yoghurt');
  await page.locator('[data-slot="household-pantry-add"]').click();
  await expect(page.locator('[data-slot="household-pantry-list"]')).toContainText('Greek yoghurt');

  await page.locator('[data-slot="household-tab-recipes"]').click();
  await page.locator('[data-slot="household-recipe-title"]').fill('Sheet-pan salmon');
  await page.locator('[data-slot="household-recipe-ingredients"]').fill('Salmon, broccoli, olive oil');
  await page.locator('[data-slot="household-recipe-add"]').click();
  await expect(page.locator('[data-slot="household-recipes-list"]')).toContainText('Sheet-pan salmon');

  await page.locator('[data-slot="household-tab-shopping"]').click();
  await page.locator('[data-slot="household-shopping-input"]').fill('Olive oil');
  await page.locator('[data-slot="household-shopping-add"]').click();
  await expect(page.locator('[data-slot="household-shopping-list"]')).toContainText('Olive oil');

  await page.locator('[data-slot="household-tab-allergies"]').click();
  await page.locator('[data-slot="household-allergy-name"]').fill('Leo (child)');
  await page.locator('[data-slot="household-allergen-peanuts"]').click();
  await page.locator('[data-slot="household-allergy-add"]').click();
  await expect(page.locator('[data-slot="household-allergies-list"]')).toContainText('Leo (child)');

  // Reload /household to prove encrypted server round-trip decrypts cleanly.
  await page.reload();
  await expect(page.locator('[data-slot="household-active-name"]')).toHaveText('Family Kitchen');
  await expect(page.locator('[data-slot="household-pantry-list"]')).toContainText('Greek yoghurt');

  // 3. Open /label-check and verify cached household dependent child allergy fires (and toggles off cleanly).
  await page.goto('/label-check');
  await expect(page.locator('[data-slot="label-check-household-box"]')).toBeVisible();
  await page.locator('[data-slot="label-ingredients-input"]').fill('Roasted peanuts, sea salt');
  await expect(page.locator('[data-slot="label-check-verdict"]')).toContainText('Leo (child)');

  await page.locator('[data-slot="label-check-household-switch"]').click();
  await expect(page.locator('[data-slot="label-check-verdict"]')).not.toContainText('Leo (child)');

  // 4. Open /settings/mcp, publish Agent View (check-ins OFF by default), mint tokens, queue & merge inbox + undo.
  await page.goto('/settings/mcp');
  await expect(page.locator('[data-slot="mcp-agent-view-card"]')).toBeVisible();
  await expect(page.locator('[data-slot="mcp-include-checkins-switch"]')).toHaveAttribute('aria-checked', 'false');
  await page.locator('[data-slot="mcp-publish-view"]').click();
  await expect(page.locator('[data-slot="mcp-feedback"]')).toBeVisible();

  await page.locator('[data-slot="mcp-token-label-input"]').fill('Claude Desktop');
  await page.locator('[data-slot="mcp-create-token-submit"]').click();
  const createdBox = page.locator('[data-slot="mcp-created-token"] code');
  await expect(createdBox).toBeVisible();
  const personalToken = (await createdBox.innerText()).trim();
  expect(personalToken.startsWith('op_mcp_')).toBe(true);

  // Mint a separate household kitchen token.
  await page.locator('[data-slot="mcp-family-household"]').click();
  await page.locator('[data-slot="mcp-token-label-input"]').fill('Kitchen Agent');
  await page.locator('[data-slot="mcp-create-token-submit"]').click();
  await expect(page.locator('[data-slot="mcp-tokens-list"]')).toContainText('Kitchen Agent');

  // Queue a meal into the Write Inbox via Hosted MCP JSON-RPC.
  const mcpResp = await request.post(`${E2E_CORE_URL}/mcp`, {
    headers: {
      authorization: `Bearer ${personalToken}`,
      'content-type': 'application/json',
    },
    data: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'log_meal',
        arguments: {
          dayKey: '2026-12-22',
          items: [{ name: 'Avocado', grams: 100, kcal: 160, fat: 15 }],
        },
      },
    },
  });
  expect(mcpResp.ok()).toBe(true);

  await page.reload();
  await expect(page.locator('[data-slot="mcp-merge-inbox"]')).toBeVisible();
  await page.locator('[data-slot="mcp-merge-inbox"]').click();
  await expect(page.locator('[data-slot="mcp-undo-banner"]')).toBeVisible();
  await page.locator('[data-slot="mcp-undo-banner"] button').click();
  await expect(page.locator('[data-slot="mcp-undo-banner"]')).toHaveCount(0);
});
