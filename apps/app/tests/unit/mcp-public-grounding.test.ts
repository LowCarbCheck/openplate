/**
 * Unit tests for the Wave 1 public zero-account MCP grounding tools
 * (`lookup_food`, `ground_meal`, and prompts) in `app/lib/mcp/public-server.ts`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PUBLIC_MCP_TOOLS,
  handlePublicMcpRequest,
  type PublicFoodResolver,
} from '../../app/lib/mcp/public-server';
import { JSONRPC_INVALID_PARAMS, JSONRPC_METHOD_NOT_FOUND } from '../../app/lib/mcp/jsonrpc';
import type { FoodMatch } from '../../app/services/food-resolution/types';

const CHICKEN_MATCH: FoodMatch = {
  slug: 'chicken-breast',
  locale: 'en',
  title: 'Chicken breast',
  canonicalName: 'Chicken breast',
  url: 'https://lowcarbcheck.org/en/foods/chicken-breast',
  imageUrl: null,
  macrosPer100g: {
    kcal: 165,
    protein: 31,
    fat: 3.6,
    carbs: 0,
    fiber: 0,
    sugars: 0,
    polyols: 0,
  },
  netCarbsPer100g: 0,
  attribution: 'BLS 4.0, Max Rubner-Institut, CC BY 4.0',
  score: 0.96,
  origin: 'bls',
  portionSize: 150,
};

const BROCCOLI_MATCH: FoodMatch = {
  slug: 'broccoli',
  locale: 'en',
  title: 'Broccoli',
  canonicalName: 'Broccoli',
  url: 'https://lowcarbcheck.org/en/foods/broccoli',
  imageUrl: null,
  macrosPer100g: {
    kcal: 34,
    protein: 2.8,
    fat: 0.4,
    carbs: 6.6,
    fiber: 2.6,
    sugars: 1.7,
    polyols: null,
  },
  netCarbsPer100g: 4.0,
  attribution: 'Curated openplate catalog',
  score: 0.94,
  origin: 'curated',
  portionSize: 100,
};

const fakeResolver: PublicFoodResolver = async ({ names }) =>
  names.map((name) => {
    const lower = name.toLowerCase();
    if (lower.includes('chicken')) return [CHICKEN_MATCH];
    if (lower.includes('broccoli')) return [BROCCOLI_MATCH];
    return [];
  });

describe('public MCP server handshake and discovery', () => {
  it('answers initialize and tools/list with the three public grounding tools', async () => {
    const init = await handlePublicMcpRequest({
      request: { jsonrpc: '2.0', id: 1, method: 'initialize' },
      resolveFoods: fakeResolver,
    });
    assert.ok(init !== null && 'result' in init);

    const list = await handlePublicMcpRequest({
      request: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      resolveFoods: fakeResolver,
    });
    assert.ok(list !== null && 'result' in list);
    assert.deepEqual(
      PUBLIC_MCP_TOOLS.map((tool) => tool.name),
      ['lookup_food', 'ground_meal', 'check_label_text'],
    );
  });

  it('returns null for notifications/initialized and error for unknown methods', async () => {
    const notif = await handlePublicMcpRequest({
      request: { jsonrpc: '2.0', method: 'notifications/initialized' },
      resolveFoods: fakeResolver,
    });
    assert.equal(notif, null);

    const unknown = await handlePublicMcpRequest({
      request: { jsonrpc: '2.0', id: 3, method: 'resources/does_not_exist' },
      resolveFoods: fakeResolver,
    });
    assert.ok(unknown !== null && 'error' in unknown);
    assert.equal(unknown.error.code, JSONRPC_METHOD_NOT_FOUND);
  });
});

describe('lookup_food and ground_meal grounding', () => {
  it('returns curated per-100g macros and source attribution for lookup_food', async () => {
    const response = await handlePublicMcpRequest({
      request: {
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'lookup_food', arguments: { name: 'chicken breast', language: 'en' } },
      },
      resolveFoods: fakeResolver,
    });
    assert.ok(response !== null && 'result' in response);
    const payload = JSON.stringify(response.result);
    assert.ok(payload.includes('Chicken breast'));
    assert.ok(payload.includes('BLS 4.0'));
  });

  it('scales matched items and lists unmatched items explicitly without inventing zeros', async () => {
    const response = await handlePublicMcpRequest({
      request: {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'ground_meal',
          arguments: {
            items: [
              { name: 'chicken breast', grams: 200 },
              { name: 'broccoli', grams: 150 },
              { name: 'mystery sauce', grams: 30 },
            ],
          },
        },
      },
      resolveFoods: fakeResolver,
    });
    assert.ok(response !== null && 'result' in response);
    const payload = JSON.stringify(response.result);
    // 200g chicken (330 kcal, 62g protein) + 150g broccoli (51 kcal, 6g net carbs, 4.2g protein, 3.9g fiber)
    assert.ok(payload.includes('"kcal":381'));
    assert.ok(payload.includes('"netCarbsG":6'));
    assert.ok(payload.includes('"proteinG":66.2'));
    assert.ok(payload.includes('mystery sauce'));
  });

  it('rejects invalid ground_meal arguments cleanly with JSONRPC_INVALID_PARAMS (negative control)', async () => {
    const response = await handlePublicMcpRequest({
      request: {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'ground_meal',
          arguments: { items: [{ name: 'chicken', grams: -50 }] },
        },
      },
      resolveFoods: fakeResolver,
    });
    assert.ok(response !== null && 'error' in response);
    assert.equal(response.error.code, JSONRPC_INVALID_PARAMS);
  });
});
