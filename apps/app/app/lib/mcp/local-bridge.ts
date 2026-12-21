/**
 * Wave 1 Local Zero-Knowledge MCP Bridge (M7 Spec 04).
 *
 * Runs locally on the user's machine against their on-device openplate JSON
 * backup/vault with ZERO new server trust. Supports:
 *   - Public grounding tools (`lookup_food`, `ground_meal`, `check_label_text`)
 *   - Personal read tools (`get_food_log`, `get_pantry`, `get_recipes`,
 *     `get_patterns_worth_testing`, `get_active_experiment`,
 *     `get_thirty_day_summary`, plus `get_body_checkins` ONLY when explicitly
 *     enabled via `includeCheckins: true`)
 *   - Agent-Vision-In grounded write tools (`log_meal`, `log_body_checkin`,
 *     `update_pantry`, `log_experiment_day`) at zero model cost to openplate
 *   - Built-in MCP prompts (`cook-from-fridge`, `weekly-gut-audit`,
 *     `pattern-check`, `thirty-day-summary`)
 */
import { z } from 'zod';
import {
  BODY_SYMPTOMS,
  BRISTOL_SCALES,
  GI_TAGS,
  GUT_COMFORT_SCALES,
  STOOL_EASES,
  URINE_COLORS,
  URINE_SMELLS,
  type LocalBodyCheckin,
  type LocalFoodLog,
  type LocalPantryItem,
  type LocalStoreSnapshot,
} from '#app/lib/local-store/schema';
import { PANTRY_CATEGORIES, PANTRY_UNITS } from '#app/services/vision';
import { findPatternWorthTesting } from '#app/lib/pattern-finder';
import { buildPrintableThirtyDaySummary, summarizeSelfExperiment } from '#app/lib/self-experiments';
import { buildCopyForMyAiDigest } from '#app/lib/ai-digest';
import { randomUuid } from '#app/lib/uuid';
import {
  JSONRPC_INVALID_PARAMS,
  JSONRPC_METHOD_NOT_FOUND,
  MCP_PROTOCOL_VERSION,
  jsonObjectSchema,
  jsonRpcError,
  jsonRpcSuccess,
  mcpTextResult,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpPromptDefinition,
  type McpPromptResult,
  type McpToolDefinition,
} from './jsonrpc';
import {
  PUBLIC_MCP_PROMPTS,
  PUBLIC_MCP_TOOLS,
  getPublicMcpPrompt,
  handlePublicMcpToolCall,
  type PublicFoodResolver,
} from './public-server';

export interface LocalBridgeStorage {
  readSnapshot: () => Promise<LocalStoreSnapshot>;
  writeSnapshot: (snapshot: LocalStoreSnapshot) => Promise<void>;
}

export interface LocalBridgeConfig {
  storage: LocalBridgeStorage;
  resolveFoods: PublicFoodResolver;
  /** Stool, urine, and symptom check-ins stay OFF by default unless explicitly opted in. */
  includeCheckins?: boolean;
  /** Clock override for deterministic testing. */
  nowMs?: () => number;
}

const LOCAL_BRIDGE_SERVER_INFO = {
  name: 'openplate-local-bridge',
  version: '1.0.0',
} as const;

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

const LOCAL_ONLY_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'get_food_log',
    description: 'Read food logs from the local openplate vault for a date range (YYYY-MM-DD).',
    inputSchema: {
      type: 'object',
      properties: {
        fromDayKey: { type: 'string' },
        toDayKey: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_body_checkins',
    description:
      'Read digestion, urine, and personal symptom check-ins from the local vault (requires explicit opt-in flag).',
    inputSchema: {
      type: 'object',
      properties: {
        fromDayKey: { type: 'string' },
        toDayKey: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_pantry',
    description: 'List current pantry and fridge items stored in the local openplate vault.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_recipes',
    description: 'List saved meals and recipe bundles stored in the local openplate vault.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_patterns_worth_testing',
    description:
      'Run openplate two-bucket (0-12h vs 12-48h) pattern finder on local meals and check-ins. Returns at most one candidate framed as "Worth a personal test", never a diagnosis.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_active_experiment',
    description: 'Read active N=1 self-experiments with raw descriptive test vs control day tallies.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_thirty_day_summary',
    description: 'Build a strictly descriptive 30-day personal summary (raw counts only, zero lag claims).',
    inputSchema: {
      type: 'object',
      properties: {
        endDayKey: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'log_meal',
    description:
      'Agent-Vision-In meal write: log one or more foods into the local openplate vault with macros grounded by the agent or openplate lookup.',
    inputSchema: {
      type: 'object',
      properties: {
        dayKey: { type: 'string' },
        mealType: { type: 'string', enum: [...MEAL_TYPES] },
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              quantityGrams: { type: 'number', exclusiveMinimum: 0 },
              kcal: { type: 'number', minimum: 0 },
              carbs: { type: 'number', minimum: 0 },
              fiber: { type: 'number', minimum: 0 },
              protein: { type: 'number', minimum: 0 },
              fat: { type: 'number', minimum: 0 },
              polyols: { type: 'number', minimum: 0 },
            },
            required: ['name', 'quantityGrams'],
            additionalProperties: false,
          },
        },
      },
      required: ['items'],
      additionalProperties: false,
    },
  },
  {
    name: 'log_body_checkin',
    description: 'Write a daily stool, urine, gut comfort, or personal symptom check-in to the local vault.',
    inputSchema: {
      type: 'object',
      properties: {
        dayKey: { type: 'string' },
        bristolScale: { type: 'number', enum: [...BRISTOL_SCALES] },
        stoolEase: { type: 'string', enum: [...STOOL_EASES] },
        urineColor: { type: 'string', enum: [...URINE_COLORS] },
        urineSmell: { type: 'string', enum: [...URINE_SMELLS] },
        gutComfort: { type: 'number', enum: [...GUT_COMFORT_SCALES] },
        giTags: { type: 'array', items: { type: 'string', enum: [...GI_TAGS] } },
        symptoms: { type: 'array', items: { type: 'string', enum: [...BODY_SYMPTOMS] } },
        note: { type: 'string', maxLength: 280 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'update_pantry',
    description: 'Add or replace pantry items in the local openplate vault.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['append', 'replace'] },
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              amount: { type: 'number', exclusiveMinimum: 0 },
              unit: { type: 'string', enum: [...PANTRY_UNITS] },
              category: { type: 'string', enum: [...PANTRY_CATEGORIES] },
            },
            required: ['name'],
            additionalProperties: false,
          },
        },
      },
      required: ['items'],
      additionalProperties: false,
    },
  },
  {
    name: 'log_experiment_day',
    description: 'Mark daily adherence ("followed" or "skipped") on a local N=1 self-experiment.',
    inputSchema: {
      type: 'object',
      properties: {
        experimentId: { type: 'string' },
        dayKey: { type: 'string' },
        adherence: { type: 'string', enum: ['followed', 'skipped'] },
      },
      required: ['experimentId', 'dayKey', 'adherence'],
      additionalProperties: false,
    },
  },
];

const LOCAL_ONLY_PROMPTS: readonly McpPromptDefinition[] = [
  {
    name: 'cook-from-fridge',
    description: 'Suggest meals from the current pantry respecting allergens and remaining daily targets.',
    arguments: [],
  },
  {
    name: 'weekly-gut-audit',
    description: 'Review recent meals and check-ins descriptively without diagnosing.',
    arguments: [],
  },
  {
    name: 'pattern-check',
    description: 'Check whether openplate surfaces a candidate pattern worth testing in a coin-flip self-experiment.',
    arguments: [],
  },
  {
    name: 'thirty-day-summary',
    description: 'Generate a printable 30-day descriptive personal summary for a clinician or dietitian.',
    arguments: [],
  },
];

const dayKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const dateRangeArgsSchema = z
  .object({
    fromDayKey: dayKeySchema.optional(),
    toDayKey: dayKeySchema.optional(),
  })
  .strict();

const logMealArgsSchema = z
  .object({
    dayKey: dayKeySchema.optional(),
    mealType: z.enum(MEAL_TYPES).optional().default('snack'),
    items: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(160),
            quantityGrams: z.number().positive().max(5000),
            kcal: z.number().min(0).optional(),
            carbs: z.number().min(0).optional(),
            fiber: z.number().min(0).optional(),
            protein: z.number().min(0).optional(),
            fat: z.number().min(0).optional(),
            polyols: z.number().min(0).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

const bristolSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
]);

const gutComfortSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]);

const logBodyCheckinArgsSchema = z
  .object({
    dayKey: dayKeySchema.optional(),
    bristolScale: bristolSchema.optional(),
    stoolEase: z.enum(STOOL_EASES).optional(),
    urineColor: z.enum(URINE_COLORS).optional(),
    urineSmell: z.enum(URINE_SMELLS).optional(),
    gutComfort: gutComfortSchema.optional(),
    giTags: z.array(z.enum(GI_TAGS)).optional().default([]),
    symptoms: z.array(z.enum(BODY_SYMPTOMS)).optional().default([]),
    note: z.string().trim().max(280).optional(),
  })
  .strict();

const updatePantryArgsSchema = z
  .object({
    mode: z.enum(['append', 'replace']).optional().default('append'),
    items: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(120),
            amount: z.number().positive().optional(),
            unit: z.enum(PANTRY_UNITS).optional(),
            category: z.enum(PANTRY_CATEGORIES).optional().default('other'),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

const logExperimentDayArgsSchema = z
  .object({
    experimentId: z.string().min(1),
    dayKey: dayKeySchema,
    adherence: z.enum(['followed', 'skipped']),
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

function todayUtcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function getLocalPrompt(name: string, args: Record<string, string>): McpPromptResult | null {
  const publicPrompt = getPublicMcpPrompt({ name, args });
  if (publicPrompt !== null) return publicPrompt;

  if (name === 'cook-from-fridge') {
    return {
      description: 'Propose meals from the local pantry respecting allergies and targets.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Call "get_pantry" and "get_food_log" for today, then suggest two simple meals I can cook using what I already have while respecting my allergies and remaining daily targets.',
          },
        },
      ],
    };
  }
  if (name === 'weekly-gut-audit') {
    return {
      description: 'Descriptive 7-day summary of meals and check-ins.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Call "get_food_log" and "get_body_checkins" for the last 7 days. Summarize my food patterns and logged stool, urine, and comfort entries descriptively without making medical diagnoses.',
          },
        },
      ],
    };
  }
  if (name === 'pattern-check') {
    return {
      description: 'Review candidate patterns worth testing in a personal self-experiment.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Call "get_patterns_worth_testing" and "get_active_experiment". Present any candidate pattern strictly as "Worth a personal test" without claiming causation or pre-test effect size.',
          },
        },
      ],
    };
  }
  if (name === 'thirty-day-summary') {
    return {
      description: 'Produce a descriptive 30-day personal record.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Call "get_thirty_day_summary" and present the raw counts and daily timeline cleanly for printing or sharing with a dietitian. Do not add lag or trigger claims.',
          },
        },
      ],
    };
  }
  return null;
}

/** Creates a stateful local zero-knowledge MCP JSON-RPC handler over `LocalBridgeStorage`. */
export function createLocalMcpBridge(config: LocalBridgeConfig) {
  const includeCheckins = config.includeCheckins ?? false;
  const now = config.nowMs ?? (() => Date.now());

  const exposedTools: readonly McpToolDefinition[] = [
    ...PUBLIC_MCP_TOOLS,
    ...LOCAL_ONLY_TOOLS.filter((tool) => includeCheckins || tool.name !== 'get_body_checkins'),
  ];
  const exposedPrompts: readonly McpPromptDefinition[] = [...PUBLIC_MCP_PROMPTS, ...LOCAL_ONLY_PROMPTS];

  async function handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = request.id ?? null;

    if (request.method === 'notifications/initialized') return null;
    if (request.method === 'ping') return jsonRpcSuccess(id, {});
    if (request.method === 'initialize') {
      return jsonRpcSuccess(id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          prompts: { listChanged: false },
        },
        serverInfo: LOCAL_BRIDGE_SERVER_INFO,
      });
    }
    if (request.method === 'tools/list') {
      return jsonRpcSuccess(id, { tools: exposedTools });
    }
    if (request.method === 'prompts/list') {
      return jsonRpcSuccess(id, { prompts: exposedPrompts });
    }
    if (request.method === 'prompts/get') {
      const parsed = promptGetParamsSchema.safeParse(request.params ?? {});
      if (!parsed.success) return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid prompts/get parameters.');
      const prompt = getLocalPrompt(parsed.data.name, parsed.data.arguments);
      if (prompt === null) return jsonRpcError(id, JSONRPC_METHOD_NOT_FOUND, `Unknown prompt: ${parsed.data.name}`);
      return jsonRpcSuccess(id, prompt);
    }

    if (request.method !== 'tools/call') {
      return jsonRpcError(id, JSONRPC_METHOD_NOT_FOUND, `Method not found: ${request.method}`);
    }

    const parsedCall = toolCallParamsSchema.safeParse(request.params ?? {});
    if (!parsedCall.success) {
      return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid tools/call parameters.');
    }

    const { name, arguments: rawArgs } = parsedCall.data;

    if (name === 'lookup_food' || name === 'ground_meal' || name === 'check_label_text') {
      const publicOutcome = await handlePublicMcpToolCall({
        name,
        rawArgs,
        resolveFoods: config.resolveFoods,
      });
      if (!publicOutcome.ok) return jsonRpcError(id, publicOutcome.code, publicOutcome.message);
      return jsonRpcSuccess(id, publicOutcome.result);
    }

    const snapshot = await config.storage.readSnapshot();

    if (name === 'get_food_log') {
      const parsed = dateRangeArgsSchema.safeParse(rawArgs);
      if (!parsed.success) return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid date range.');
      const filtered = snapshot.foodLogs.filter((entry) => {
        if (parsed.data.fromDayKey !== undefined && entry.dayKey < parsed.data.fromDayKey) return false;
        if (parsed.data.toDayKey !== undefined && entry.dayKey > parsed.data.toDayKey) return false;
        return true;
      });
      return jsonRpcSuccess(
        id,
        mcpTextResult(`Found ${filtered.length} food log entries.`, { count: filtered.length, entries: filtered }),
      );
    }

    if (name === 'get_body_checkins') {
      if (!includeCheckins) {
        return jsonRpcSuccess(
          id,
          mcpTextResult(
            'Digestion, urine, and symptom check-ins are disabled by default. Restart the bridge with --include-checkins to allow agent reads.',
            { allowed: false },
            true,
          ),
        );
      }
      const parsed = dateRangeArgsSchema.safeParse(rawArgs);
      if (!parsed.success) return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid date range.');
      const allCheckins = snapshot.bodyCheckins ?? [];
      const filtered = allCheckins.filter((entry) => {
        if (parsed.data.fromDayKey !== undefined && entry.dayKey < parsed.data.fromDayKey) return false;
        if (parsed.data.toDayKey !== undefined && entry.dayKey > parsed.data.toDayKey) return false;
        return true;
      });
      return jsonRpcSuccess(
        id,
        mcpTextResult(`Found ${filtered.length} body check-ins.`, { count: filtered.length, checkins: filtered }),
      );
    }

    if (name === 'get_pantry') {
      return jsonRpcSuccess(
        id,
        mcpTextResult(`Found ${snapshot.pantryItems.length} pantry items.`, { items: snapshot.pantryItems }),
      );
    }

    if (name === 'get_recipes') {
      return jsonRpcSuccess(
        id,
        mcpTextResult(`Found ${snapshot.savedMeals.length} saved meals.`, { savedMeals: snapshot.savedMeals }),
      );
    }

    if (name === 'get_patterns_worth_testing') {
      if (!includeCheckins) {
        return jsonRpcSuccess(
          id,
          mcpTextResult(
            'Pattern checking requires access to check-ins. Restart the bridge with --include-checkins to opt in.',
            { allowed: false },
            true,
          ),
        );
      }
      const result = findPatternWorthTesting({
        foodLogs: snapshot.foodLogs,
        bodyCheckins: snapshot.bodyCheckins ?? [],
      });
      return jsonRpcSuccess(
        id,
        mcpTextResult(result.suggestion !== null ? result.suggestion.prompt : result.note, {
          suggestion: result.suggestion,
          checkedDays: result.checkedDays,
          coverage: result.coverage,
          note: result.note,
        }),
      );
    }

    if (name === 'get_active_experiment' || name === 'get_active_experiments') {
      const checkins = includeCheckins ? (snapshot.bodyCheckins ?? []) : [];
      const active = (snapshot.selfExperiments ?? []).filter((entry) => entry.status === 'active');
      const tallies = active.map((experiment) => summarizeSelfExperiment({ experiment, bodyCheckins: checkins }));
      const text =
        tallies.length === 0 ? 'No active self-experiments.' : tallies.map((item) => item.shareCardLine).join('\n');
      return jsonRpcSuccess(id, mcpTextResult(text, { experiments: active, tallies }));
    }

    if (name === 'get_thirty_day_summary') {
      const endDayKey =
        dayKeySchema.safeParse(rawArgs.endDayKey).data ?? todayUtcDayKey(now());
      const checkins = includeCheckins ? (snapshot.bodyCheckins ?? []) : [];
      const summary = buildPrintableThirtyDaySummary({
        foodLogs: snapshot.foodLogs,
        bodyCheckins: checkins,
        endDayKey,
        windowDays: 30,
      });
      const markdown = buildCopyForMyAiDigest({
        snapshot,
        endDayKey,
        windowDays: 30,
        includeCheckins,
        includePantry: true,
      });
      return jsonRpcSuccess(id, mcpTextResult(markdown, { summary }));
    }

    if (name === 'log_meal') {
      const parsed = logMealArgsSchema.safeParse(rawArgs);
      if (!parsed.success) return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid log_meal arguments.');
      const timestamp = now();
      const dayKey = parsed.data.dayKey ?? todayUtcDayKey(timestamp);
      const batchId = randomUuid();
      const added: LocalFoodLog[] = parsed.data.items.map((item) => ({
        id: randomUuid(),
        foodId: null,
        name: item.name,
        quantityGrams: item.quantityGrams,
        macros: {
          carbs: item.carbs ?? null,
          fiber: item.fiber ?? null,
          sugars: null,
          polyols: item.polyols ?? null,
          protein: item.protein ?? null,
          fat: item.fat ?? null,
          kcal: item.kcal ?? null,
        },
        carbBasis: 'available',
        mealType: parsed.data.mealType,
        source: 'manual',
        aiEstimated: true,
        curatedSource: null,
        loggedAt: timestamp,
        dayKey,
        logBatchId: batchId,
        createdAt: timestamp,
        updatedAt: timestamp,
      }));
      await config.storage.writeSnapshot({
        ...snapshot,
        foodLogs: [...snapshot.foodLogs, ...added],
      });
      return jsonRpcSuccess(
        id,
        mcpTextResult(`Logged ${added.length} item(s) on ${dayKey}.`, {
          dayKey,
          loggedIds: added.map((entry) => entry.id),
        }),
      );
    }

    if (name === 'log_body_checkin') {
      const parsed = logBodyCheckinArgsSchema.safeParse(rawArgs);
      if (!parsed.success) return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid log_body_checkin arguments.');
      const timestamp = now();
      const dayKey = parsed.data.dayKey ?? todayUtcDayKey(timestamp);
      const entry: LocalBodyCheckin = {
        id: randomUuid(),
        dayKey,
        recordedAt: timestamp,
        bristolScale: parsed.data.bristolScale ?? null,
        stoolEase: parsed.data.stoolEase ?? null,
        giTags: parsed.data.giTags,
        urineColor: parsed.data.urineColor ?? null,
        urineSmell: parsed.data.urineSmell ?? null,
        gutComfort: parsed.data.gutComfort ?? null,
        symptoms: parsed.data.symptoms,
        note: parsed.data.note ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await config.storage.writeSnapshot({
        ...snapshot,
        bodyCheckins: [...(snapshot.bodyCheckins ?? []), entry],
      });
      return jsonRpcSuccess(id, mcpTextResult(`Saved check-in on ${dayKey}.`, { id: entry.id, dayKey }));
    }

    if (name === 'update_pantry') {
      const parsed = updatePantryArgsSchema.safeParse(rawArgs);
      if (!parsed.success) return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid update_pantry arguments.');
      const timestamp = now();
      const newItems: LocalPantryItem[] = parsed.data.items.map((item) => ({
        id: randomUuid(),
        name: item.name,
        amount: item.amount ?? null,
        unit: item.unit ?? null,
        category: item.category,
        source: 'text',
        createdAt: timestamp,
        updatedAt: timestamp,
      }));
      const nextPantry =
        parsed.data.mode === 'replace' ? newItems : [...snapshot.pantryItems, ...newItems];
      await config.storage.writeSnapshot({
        ...snapshot,
        pantryItems: nextPantry,
      });
      return jsonRpcSuccess(
        id,
        mcpTextResult(`Updated pantry (${nextPantry.length} items total).`, { count: nextPantry.length }),
      );
    }

    if (name === 'log_experiment_day') {
      const parsed = logExperimentDayArgsSchema.safeParse(rawArgs);
      if (!parsed.success) return jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid log_experiment_day arguments.');
      const existing = snapshot.selfExperiments ?? [];
      const target = existing.find((item) => item.id === parsed.data.experimentId);
      if (target === undefined) {
        return jsonRpcSuccess(id, mcpTextResult(`Experiment ${parsed.data.experimentId} not found.`, {}, true));
      }
      const updated: typeof existing = [];
      for (const item of existing) {
        if (item.id === target.id) {
          updated.push({
            ...item,
            adherence: { ...item.adherence, [parsed.data.dayKey]: parsed.data.adherence },
            updatedAt: now(),
          });
        } else {
          updated.push(item);
        }
      }
      await config.storage.writeSnapshot({
        ...snapshot,
        selfExperiments: updated,
      });
      return jsonRpcSuccess(
        id,
        mcpTextResult(`Marked ${parsed.data.dayKey} as ${parsed.data.adherence} on "${target.title}".`, {
          experimentId: target.id,
          dayKey: parsed.data.dayKey,
          adherence: parsed.data.adherence,
        }),
      );
    }

    return jsonRpcError(id, JSONRPC_METHOD_NOT_FOUND, `Unknown tool: ${name}`);
  }

  return { handleRequest, exposedTools, exposedPrompts };
}
