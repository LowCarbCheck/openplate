/**
 * End-to-end browser verification for Shared Family Vault (`/household`),
 * Wave 2 Household Label Check (`/label-check`), and Hosted MCP UI
 * (`/settings/mcp`) (M7 Specs 03, 04, 07).
 *
 * @area settings
 */
import { expect, test, type Page } from '@playwright/test';

import { E2E_CORE_URL } from './env';
import { completeOnboarding, PHONE_HEIGHT, PHONE_WIDTH, signInFixtureAccount } from './helpers';
import { installShiftObserver, readShiftEntries, settleFrames, shiftScoreAfter } from './layout-shift';

/** Presses Publish and answers the exact body that left the device: the server can read every word of it. */
async function publishAgentView(page: Page): Promise<string> {
  const sent = page.waitForRequest(
    (request) => request.url() === `${E2E_CORE_URL}/v1/mcp/agent-view` && request.method() === 'PUT',
  );
  await page.locator('[data-slot="mcp-publish-view"]').click();
  const body = (await sent).postData() ?? '';
  await expect(page.locator('[data-slot="mcp-feedback"]')).toBeVisible();
  // CONTROL: this is the copy, so what the assertions look for could be in it.
  expect(body).toContain('foodLogs');
  return body;
}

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

  // The family vault is open on this device and full. With its switches off, none of it leaves.
  const profilesSwitch = page.locator('[data-slot="mcp-include-family-profiles-switch"]');
  const sharedSwitch = page.locator('[data-slot="mcp-include-shared-pantry-switch"]');
  const differs = page.locator('[data-slot="mcp-agent-view-differs"]');
  await expect(profilesSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(sharedSwitch).toHaveAttribute('aria-checked', 'false');
  const firstCopy = await publishAgentView(page);
  expect(firstCopy).not.toMatch(/Leo \(child\)|Sheet-pan salmon|Greek yoghurt|householdAllergies|recipes/u);

  // A switch publishes nothing. It says that the copy differs, in a line that was there all along.
  await expect(differs).toBeHidden();
  await settleFrames(page);
  const beforeSwitches = (await readShiftEntries(page)).length;
  await profilesSwitch.click();
  await sharedSwitch.click();
  await expect(differs).toBeVisible();
  await settleFrames(page);
  expect(shiftScoreAfter(await readShiftEntries(page), beforeSwitches), 'a switch moved the page').toBe(0);

  const fullCopy = await publishAgentView(page);
  expect(fullCopy).toMatch(/"label":"Leo \(child\)","isDependent":true,"allergens":\["peanuts"\]/u);
  expect(fullCopy).toContain('Sheet-pan salmon');
  expect(fullCopy).toContain('Greek yoghurt');
  expect(fullCopy, 'no switch names the shopping list').not.toContain('Olive oil');
  await expect(differs).toBeHidden();

  // The copy is the memory: a reload shows what is published, and switching off takes it out again.
  await page.reload();
  await expect(profilesSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(sharedSwitch).toHaveAttribute('aria-checked', 'true');
  await profilesSwitch.click();
  await sharedSwitch.click();
  expect(await publishAgentView(page)).not.toMatch(/Leo \(child\)|Sheet-pan salmon|Greek yoghurt/u);

  // Reading only is the preset, so writing is a box the person ticks.
  await expect(page.locator('[data-slot="mcp-scope-diary:read"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-slot="mcp-scope-diary:write"]')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('[data-slot="mcp-scope-diary:write"]').click();
  await page.locator('[data-slot="mcp-token-label-input"]').fill('Claude Desktop');
  await page.locator('[data-slot="mcp-create-token-submit"]').click();
  const createdBox = page.locator('[data-slot="mcp-created-token"] code');
  await expect(createdBox).toBeVisible();

  // The token opens as dots, in its own box and in the guide's blocks, until the person asks to see it.
  // Claude Desktop is picked by hand: on a local address the guide opens on an app that can reach it,
  // and folds the steps of one that cannot.
  await expect(createdBox).toHaveText(/^op_mcp_•+$/u);
  await page.locator('[data-slot="agent-client-claude"]').click();
  await page.locator('[data-slot="agent-folded-steps"] summary').click();
  const authBlock = page.locator('[data-slot="agent-copy-block"][data-block="authHeader"] code');
  await expect(authBlock).toBeVisible();
  await expect(authBlock).toHaveText(/^Bearer op_mcp_•+$/u);
  await page.locator('[data-slot="mcp-token-reveal"]').click();
  const personalToken = (await createdBox.innerText()).trim();
  expect(personalToken).toMatch(/^op_mcp_[^•]+$/u);
  await expect(authBlock).toHaveText(`Bearer ${personalToken}`);

  // Mint a separate household kitchen token.
  await page.locator('[data-slot="mcp-family-household"]').click();
  await page.locator('[data-slot="mcp-token-label-input"]').fill('Kitchen Agent');
  const minted = page.waitForRequest(
    (sent) => sent.url() === `${E2E_CORE_URL}/v1/mcp/tokens` && sent.method() === 'POST',
  );
  await page.locator('[data-slot="mcp-create-token-submit"]').click();
  // Nobody is asked which family vault: the token names the one the copy is made from.
  expect((await minted).postData()).toMatch(/"householdId":\d+/u);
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
