/**
 * Wave 1 Public Zero-Account Grounding MCP Server (M7 Spec 04 & Spec 07).
 *
 * Exposes three stateless, zero-account, zero-model-cost tools over MCP:
 *   1. `lookup_food` — search curated nutrition rows with provenance/attribution
 *   2. `ground_meal` — resolve a list of `{ name, grams }` into grounded totals
 *   3. `check_label_text` — deterministic two-state ingredient check (text-only)
 *
 * Pure and injectable: `resolveFoods` is passed in so unit tests verify every
 * MCP response and edge case without touching the network.
 */
import { z } from 'zod';
import { ALLERGENS } from '#app/services/vision/schema';
import type { ReproductiveStatus } from '#app/lib/local-store/schema';
import { evaluateLabelText } from '#app/lib/label-check';

const REPRODUCTIVE_STATUS_VALUES = [
  'none',
  'pregnant',
  'lactating',
] as const satisfies readonly ReproductiveStatus[];
import type { FoodMatch } from '#app/services/food-resolution/types';
import { isLanguageCode, type LanguageCode } from '#app/i18n/language-prefs';
import {
  JSONRPC_INVALID_PARAMS,
  JSONRPC_METHOD_NOT_FOUND,
  MCP_PROTOCOL_VERSION,
  jsonObjectSchema,
  jsonRpcError,
  jsonRpcSuccess,
  mcpTextResult,
  type JsonObject,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpPromptDefinition,
  type McpPromptResult,
  type McpToolDefinition,
} from './jsonrpc';

export type PublicFoodResolver = (input: {
  names: readonly string[];
  language: LanguageCode;
}) => Promise<FoodMatch[][]>;

export const PUBLIC_MCP_SERVER_INFO = {
  name: 'openplate-public',
  version: '1.0.0',
} as const;

export const PUBLIC_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'lookup_food',
    description:
      'Search openplate curated nutrition database by food name and return per-100g macros, net carbs, and source attribution. Zero account required.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Food name to search (for example "chicken breast" or "Haferflocken").' },
        language: { type: 'string', enum: ['en', 'de', 'fr', 'it', 'es', 'tr'], description: 'Preferred catalog language.' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'ground_meal',
    description:
      'Ground a list of meal items with weights in grams against the curated nutrition catalog, returning scaled macros and attribution without guessing missing foods.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              grams: { type: 'number', exclusiveMinimum: 0, maximum: 5000 },
            },
            required: ['name', 'grams'],
            additionalProperties: false,
          },
        },
        language: { type: 'string', enum: ['en', 'de', 'fr', 'it', 'es', 'tr'] },
      },
      required: ['items'],
      additionalProperties: false,
    },
  },
  {
    name: 'check_label_text',
    description:
      'Deterministic text-only ingredient check against EU-14 allergens, reproductive life phase, and custom watch-list words. Returns strictly two states: found or none_found_unchecked (never "safe").',
    inputSchema: {
      type: 'object',
      properties: {
        ingredientsText: { type: 'string', description: 'Printed ingredient list text (text only, never images).' },
        allergens: { type: 'array', items: { type: 'string', enum: [...ALLERGENS] } },
        reproductiveStatus: { type: 'string', enum: [...REPRODUCTIVE_STATUS_VALUES] },
        watchList: { type: 'array', items: { type: 'string' } },
      },
      required: ['ingredientsText'],
      additionalProperties: false,
    },
  },
];

export const PUBLIC_MCP_PROMPTS: readonly McpPromptDefinition[] = [
  {
    name: 'ground-meal-from-photo',
    description: 'Identify foods and gram weights from a user photo and ground macros via openplate.',
    arguments: [
      { name: 'language', description: 'Preferred catalog language (en, de, fr, it, es, tr).', required: false },
    ],
  },
  {
    name: 'check-ingredients-label',
    description: 'Transcribe printed ingredients from a package and run openplate deterministic Label Check.',
    arguments: [],
  },
];

const lookupFoodArgsSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    language: z.string().optional(),
  })
  .strict();

const groundMealArgsSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(120),
            grams: z.number().positive().max(5000),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    language: z.string().optional(),
  })
  .strict();

const checkLabelTextArgsSchema = z
  .object({
    ingredientsText: z.string().min(1).max(10_000),
    allergens: z.array(z.enum(ALLERGENS)).optional().default([]),
    reproductiveStatus: z.enum(REPRODUCTIVE_STATUS_VALUES).optional().default('none'),
    watchList: z.array(z.string().trim().min(1).max(80)).max(50).optional().default([]),
  })
  .strict();

const toolCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: jsonObjectSchema.optional().default({}),
});

const promptGetParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.string()).optional().default({}),
});

function resolveLanguage(raw: string | undefined): LanguageCode {
  return raw !== undefined && isLanguageCode(raw) ? raw : 'en';
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function scaleMacro(per100g: number | null, grams: number): number | null {
  if (per100g === null) return null;
  return round1((per100g * grams) / 100);
}

export interface GroundedMealItemOutput {
  requestedName: string;
  grams: number;
  matched: boolean;
  title: string | null;
  slug: string | null;
  attribution: string | null;
  kcal: number | null;
  netCarbsG: number | null;
  carbsG: number | null;
  proteinG: number | null;
  fatG: number | null;
  fiberG: number | null;
  polyolsG: number | null;
}

export async function handlePublicMcpToolCall({
  name,
  rawArgs,
  resolveFoods,
}: {
  name: string;
  rawArgs: JsonObject;
  resolveFoods: PublicFoodResolver;
}) {
  if (name === 'lookup_food') {
    const parsed = lookupFoodArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return { ok: false as const, code: JSONRPC_INVALID_PARAMS, message: 'Invalid lookup_food arguments.' };
    }
    const language = resolveLanguage(parsed.data.language);
    const [matches = []] = await resolveFoods({ names: [parsed.data.name], language });
    const topMatches = matches.slice(0, 5).map((match) => ({
      slug: match.slug,
      title: match.title,
      canonicalName: match.canonicalName,
      score: match.score,
      macrosPer100g: match.macrosPer100g,
      netCarbsPer100g: match.netCarbsPer100g,
      portionSize: match.portionSize,
      origin: match.origin,
      attribution: match.attribution,
      url: match.url,
    }));
    const summary =
      topMatches.length === 0
        ? `No curated food match found for "${parsed.data.name}".`
        : topMatches
            .map(
              (item) =>
                `${item.title}: ${item.macrosPer100g.kcal ?? '?'} kcal, ${item.netCarbsPer100g ?? '?'}g net carbs, ${item.macrosPer100g.protein ?? '?'}g protein per 100g${item.attribution ? ` (${item.attribution})` : ''}`,
            )
            .join('\n');
    return {
      ok: true as const,
      result: mcpTextResult(summary, { query: parsed.data.name, language, matches: topMatches }),
    };
  }

  if (name === 'ground_meal') {
    const parsed = groundMealArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return { ok: false as const, code: JSONRPC_INVALID_PARAMS, message: 'Invalid ground_meal arguments.' };
    }
    const language = resolveLanguage(parsed.data.language);
    const allMatches = await resolveFoods({
      names: parsed.data.items.map((item) => item.name),
      language,
    });

    const groundedItems: GroundedMealItemOutput[] = [];
    const unmatchedItems: string[] = [];
    let totalKcal = 0;
    let totalNetCarbsG = 0;
    let totalProteinG = 0;
    let totalFatG = 0;
    let totalFiberG = 0;

    for (let index = 0; index < parsed.data.items.length; index += 1) {
      const requested = parsed.data.items[index];
      if (requested === undefined) continue;
      const top = allMatches[index]?.[0];
      if (top === undefined) {
        unmatchedItems.push(requested.name);
        groundedItems.push({
          requestedName: requested.name,
          grams: requested.grams,
          matched: false,
          title: null,
          slug: null,
          attribution: null,
          kcal: null,
          netCarbsG: null,
          carbsG: null,
          proteinG: null,
          fatG: null,
          fiberG: null,
          polyolsG: null,
        });
        continue;
      }
      const kcal = scaleMacro(top.macrosPer100g.kcal, requested.grams);
      const netCarbsG = scaleMacro(top.netCarbsPer100g, requested.grams);
      const carbsG = scaleMacro(top.macrosPer100g.carbs, requested.grams);
      const proteinG = scaleMacro(top.macrosPer100g.protein, requested.grams);
      const fatG = scaleMacro(top.macrosPer100g.fat, requested.grams);
      const fiberG = scaleMacro(top.macrosPer100g.fiber, requested.grams);
      const polyolsG = scaleMacro(top.macrosPer100g.polyols, requested.grams);

      if (kcal !== null) totalKcal += kcal;
      if (netCarbsG !== null) totalNetCarbsG += netCarbsG;
      if (proteinG !== null) totalProteinG += proteinG;
      if (fatG !== null) totalFatG += fatG;
      if (fiberG !== null) totalFiberG += fiberG;

      groundedItems.push({
        requestedName: requested.name,
        grams: requested.grams,
        matched: true,
        title: top.title,
        slug: top.slug,
        attribution: top.attribution,
        kcal,
        netCarbsG,
        carbsG,
        proteinG,
        fatG,
        fiberG,
        polyolsG,
      });
    }

    const totals = {
      kcal: round1(totalKcal),
      netCarbsG: round1(totalNetCarbsG),
      proteinG: round1(totalProteinG),
      fatG: round1(totalFatG),
      fiberG: round1(totalFiberG),
    };
    const summaryLines = [
      `Grounded totals (${groundedItems.length - unmatchedItems.length}/${groundedItems.length} items matched): ${totals.kcal} kcal, ${totals.netCarbsG}g net carbs, ${totals.proteinG}g protein, ${totals.fatG}g fat, ${totals.fiberG}g fiber.`,
    ];
    if (unmatchedItems.length > 0) {
      summaryLines.push(`Unmatched items (not added to totals): ${unmatchedItems.join(', ')}.`);
    }
    return {
      ok: true as const,
      result: mcpTextResult(summaryLines.join('\n'), {
        language,
        totals,
        items: groundedItems,
        unmatchedItems,
      }),
    };
  }

  if (name === 'check_label_text') {
    const parsed = checkLabelTextArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return { ok: false as const, code: JSONRPC_INVALID_PARAMS, message: 'Invalid check_label_text arguments.' };
    }
    const verdict = evaluateLabelText({
      ingredientsText: parsed.data.ingredientsText,
      allergens: parsed.data.allergens,
      reproductiveStatus: parsed.data.reproductiveStatus,
      watchList: parsed.data.watchList,
    });
    return {
      ok: true as const,
      result: mcpTextResult(verdict.summary, {
        kind: verdict.kind,
        matches: verdict.matches,
        summary: verdict.summary,
      }),
    };
  }

  return { ok: false as const, code: JSONRPC_METHOD_NOT_FOUND, message: `Unknown tool: ${name}` };
}

export function getPublicMcpPrompt({
  name,
  args,
}: {
  name: string;
  args: Record<string, string>;
}): McpPromptResult | null {
  if (name === 'ground-meal-from-photo') {
    const language = resolveLanguage(args.language);
    return {
      description: 'Identify plate foods and ground them with openplate curated macros.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Inspect the meal photo I provide, estimate each distinct food item and its portion in grams, and call the openplate tool "ground_meal" with language "${language}". Report the curated totals and clearly list any unmatched items without inventing numbers.`,
          },
        },
      ],
    };
  }
  if (name === 'check-ingredients-label') {
    return {
      description: 'Transcribe ingredients and run deterministic Label Check without claiming safety.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Transcribe the printed ingredients list from the package I provide verbatim and call "check_label_text" with my allergens and watch-list. Report any matched items clearly. If nothing matches, state verbatim that nothing was found in what could be read and that this is not a safety check.',
          },
        },
      ],
    };
  }
  return null;
}

/** Handles one JSON-RPC 2.0 MCP message for the Wave 1 public endpoint. */
export async function handlePublicMcpRequest({
  request,
  resolveFoods,
}: {
  request: JsonRpcRequest;
  resolveFoods: PublicFoodResolver;
}): Promise<JsonRpcResponse | null> {
  const id = request.id ?? null;

  if (request.method === 'notifications/initialized') {
    return null;
  }

  if (request.method === 'ping') {
    return jsonRpcSuccess(id, {});
  }

  if (request.method === 'initialize') {
    return jsonRpcSuccess(id, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false },
        prompts: { listChanged: false },
      },
      serverInfo: PUBLIC_MCP_SERVER_INFO,
    });
  }

  if (request.method === 'tools/list') {
    return jsonRpcSuccess(id, { tools: PUBLIC_MCP_TOOLS });
  }

  if (request.method === 'prompts/list') {
    return jsonRpcSuccess(id, { prompts: PUBLIC_MCP_PROMPTS });
  }

  if (request.method === 'prompts/get') {
    const parsed = promptGetParamsSchema.safeParse(request.params ?? {});
    if (!parsed.success) {
      return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid prompts/get parameters.');
    }
    const prompt = getPublicMcpPrompt({ name: parsed.data.name, args: parsed.data.arguments });
    if (prompt === null) {
      return jsonRpcError(id, JSONRPC_METHOD_NOT_FOUND, `Unknown prompt: ${parsed.data.name}`);
    }
    return jsonRpcSuccess(id, prompt);
  }

  if (request.method === 'tools/call') {
    const parsed = toolCallParamsSchema.safeParse(request.params ?? {});
    if (!parsed.success) {
      return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid tools/call parameters.');
    }
    const outcome = await handlePublicMcpToolCall({
      name: parsed.data.name,
      rawArgs: parsed.data.arguments,
      resolveFoods,
    });
    if (!outcome.ok) {
      return jsonRpcError(id, outcome.code, outcome.message);
    }
    return jsonRpcSuccess(id, outcome.result);
  }

  return jsonRpcError(id, JSONRPC_METHOD_NOT_FOUND, `Method not found: ${request.method}`);
}
