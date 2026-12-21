/**
 * Unit tests for the Wave 1 MCP `check_label_text` tool (M7 Spec 07).
 *
 * Verifies deterministic text-only checking, two-state contract (never "safe"),
 * German compound matching, and rejection of unexpected fields like imageUrl.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { handlePublicMcpRequest, type PublicFoodResolver } from '../../app/lib/mcp/public-server';
import { JSONRPC_INVALID_PARAMS } from '../../app/lib/mcp/jsonrpc';

const unusedResolver: PublicFoodResolver = async () => [];

describe('MCP check_label_text tool', () => {
  it('flags German compound allergen words and polyol watch-list entries', async () => {
    const response = await handlePublicMcpRequest({
      request: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'check_label_text',
          arguments: {
            ingredientsText: 'Zutaten: Vollmilchpulver, Kakaobutter, Maltitol, Aroma',
            allergens: ['milk'],
            watchList: ['maltitol'],
          },
        },
      },
      resolveFoods: unusedResolver,
    });
    assert.ok(response !== null && 'result' in response);
    const json = JSON.stringify(response.result);
    assert.ok(json.includes('"kind":"found"'));
    assert.ok(json.includes('milk'));
    assert.ok(json.includes('maltitol'));
  });

  it('returns none_found_unchecked and never claims a food is safe when nothing matches', async () => {
    const response = await handlePublicMcpRequest({
      request: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'check_label_text',
          arguments: {
            ingredientsText: 'Water, sea salt, citric acid',
            allergens: ['peanuts', 'milk'],
            watchList: ['sorbitol'],
          },
        },
      },
      resolveFoods: unusedResolver,
    });
    assert.ok(response !== null && 'result' in response);
    const json = JSON.stringify(response.result);
    assert.ok(json.includes('"kind":"none_found_unchecked"'));
    assert.ok(json.includes('not a safety check'));
    assert.ok(!json.toLowerCase().includes('"safe"'));
  });

  it('rejects non-text image payload fields strictly (text-only MCP contract control)', async () => {
    const response = await handlePublicMcpRequest({
      request: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'check_label_text',
          arguments: {
            ingredientsText: 'Water',
            imageUrl: 'https://example.test/label.jpg',
          },
        },
      },
      resolveFoods: unusedResolver,
    });
    assert.ok(response !== null && 'error' in response);
    assert.equal(response.error.code, JSONRPC_INVALID_PARAMS);
  });
});
