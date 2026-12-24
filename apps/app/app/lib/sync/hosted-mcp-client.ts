/**
 * Wave 2 Hosted MCP Agent View projection & Write Inbox merge helpers
 * (M7 Spec 04, ADR-0012).
 *
 * Pure client logic:
 *  - `buildAgentViewProjection`: creates the bounded opted-in JSON projection
 *    pushed to `PUT /v1/mcp/agent-view` (check-ins OFF by default, master sync
 *    DEK and private share/research keys NEVER included!).
 *  - `mergeMcpWriteInbox`: applies queued agent writes from `GET /v1/mcp/inbox`
 *    into a `LocalStoreSnapshot` and returns a reversible undo record.
 */
import type {
  LocalBodyCheckin,
  LocalFoodLog,
  LocalPantryItem,
  LocalStoreSnapshot,
} from '#app/lib/local-store/schema';
import { randomUuid } from '#app/lib/uuid';
import { z } from 'zod';

export interface AgentViewProjection {
  includesCheckins: boolean;
  payload: {
    foodLogs: Array<{
      dayKey: string;
      name: string;
      quantityGrams: number;
      kcal: number | null;
      protein: number | null;
      carbs: number | null;
      fiber: number | null;
      fat: number | null;
    }>;
    pantryItems: Array<{ name: string; amount: number | null; unit: string | null }>;
    selfExperiments: Array<{ id: string; title: string; mode: string; status: string }>;
    bodyCheckins?: Array<{
      dayKey: string;
      bristolScale: number | null;
      stoolEase: string | null;
      urineColor: string | null;
      urineSmell: string | null;
      gutComfort: number | null;
      giTags: string[];
      symptoms: string[];
    }>;
  };
}

/**
 * Builds the opted-in hosted MCP Agent View projection from the local snapshot.
 * Never exports private share/research keys or master sync secrets, and omits
 * `bodyCheckins` unless `includeCheckins` is explicitly true.
 */
export function buildAgentViewProjection({
  snapshot,
  fromDayKey,
  includeCheckins = false,
}: {
  snapshot: LocalStoreSnapshot;
  fromDayKey: string;
  includeCheckins?: boolean;
}): AgentViewProjection {
  const recentLogs = snapshot.foodLogs
    .filter((log) => log.dayKey >= fromDayKey)
    .map((log) => ({
      dayKey: log.dayKey,
      name: log.name,
      quantityGrams: log.quantityGrams,
      kcal: log.macros.kcal,
      protein: log.macros.protein,
      carbs: log.macros.carbs,
      fiber: log.macros.fiber,
      fat: log.macros.fat,
    }));

  const payload: AgentViewProjection['payload'] = {
    foodLogs: recentLogs,
    pantryItems: snapshot.pantryItems.map((item) => ({
      name: item.name,
      amount: item.amount,
      unit: item.unit,
    })),
    selfExperiments: (snapshot.selfExperiments ?? []).map((exp) => ({
      id: exp.id,
      title: exp.title,
      mode: exp.mode,
      status: exp.status,
    })),
  };

  if (includeCheckins) {
    payload.bodyCheckins = (snapshot.bodyCheckins ?? [])
      .filter((entry) => entry.dayKey >= fromDayKey)
      .map((entry) => ({
        dayKey: entry.dayKey,
        bristolScale: entry.bristolScale,
        stoolEase: entry.stoolEase,
        urineColor: entry.urineColor,
        urineSmell: entry.urineSmell,
        gutComfort: entry.gutComfort,
        giTags: [...entry.giTags],
        symptoms: [...entry.symptoms],
      }));
  }

  return { includesCheckins: includeCheckins, payload };
}

export interface HostedMcpInboxItem {
  id: string;
  kind: 'meal' | 'body_checkin' | 'pantry' | 'experiment_day';
  payload: object;
  createdAt: string;
}

export interface InboxMergeResult {
  nextSnapshot: LocalStoreSnapshot;
  addedFoodLogIds: string[];
  addedBodyCheckinIds: string[];
  addedPantryIds: string[];
  appliedInboxIds: string[];
}

const mealInboxPayloadSchema = z.object({
  dayKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(
    z.object({
      name: z.string().trim().min(1),
      grams: z.number().positive(),
      kcal: z.number().min(0).optional(),
      protein: z.number().min(0).optional(),
      carbs: z.number().min(0).optional(),
      fiber: z.number().min(0).optional(),
      fat: z.number().min(0).optional(),
    }),
  ),
});

const pantryInboxPayloadSchema = z.object({
  items: z.array(z.object({ name: z.string().trim().min(1) })),
});

const bodyCheckinInboxPayloadSchema = z.object({
  dayKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  bristolScale: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
    z.literal(7),
  ]).nullable().optional(),
  stoolEase: z.enum(['effortless', 'normal', 'straining', 'painful', 'none']).nullable().optional(),
  urineColor: z.enum(['clear', 'pale', 'yellow', 'amber', 'dark']).nullable().optional(),
  urineSmell: z.enum(['normal', 'strong', 'unusual']).nullable().optional(),
  gutComfort: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).nullable().optional(),
  giTags: z.array(z.enum(['bloated', 'cramps', 'urgent', 'reflux'])).optional(),
  symptoms: z
    .array(z.enum(['joint_stiffness', 'skin_flare', 'brain_fog', 'headache', 'fatigue', 'low_energy', 'poor_sleep']))
    .optional(),
  note: z.string().max(400).nullable().optional(),
});

/** One food of a queued meal, with its place in the meal: the same food can be in it twice. */
interface ReadableInboxFood {
  position: number;
  name: string;
  grams: number;
  kcal: number | null;
}

/** What a queued write says, for the person who has to decide about it. */
export type ReadableInboxItem =
  | { status: 'meal'; dayKey: string; foods: ReadableInboxFood[] }
  | { status: 'pantry'; names: string[] }
  | { status: 'body_checkin'; dayKey: string }
  | { status: 'unreadable' };

/**
 * Reads a queued write with the same schemas the merge uses, so the list never
 * promises an entry the merge would then skip.
 */
export function readInboxItem(item: Pick<HostedMcpInboxItem, 'kind' | 'payload'>): ReadableInboxItem {
  if (item.kind === 'meal') {
    const parsed = mealInboxPayloadSchema.safeParse(item.payload);
    if (!parsed.success) return { status: 'unreadable' };
    const foods = parsed.data.items.map(({ name, grams, kcal }, index) => ({
      position: index + 1,
      name,
      grams,
      kcal: kcal ?? null,
    }));
    return { status: 'meal', dayKey: parsed.data.dayKey, foods };
  }
  if (item.kind === 'pantry') {
    const parsed = pantryInboxPayloadSchema.safeParse(item.payload);
    if (!parsed.success) return { status: 'unreadable' };
    return { status: 'pantry', names: parsed.data.items.map((row) => row.name) };
  }
  if (item.kind === 'body_checkin') {
    const parsed = bodyCheckinInboxPayloadSchema.safeParse(item.payload);
    if (!parsed.success) return { status: 'unreadable' };
    return { status: 'body_checkin', dayKey: parsed.data.dayKey };
  }
  return { status: 'unreadable' };
}

/**
 * Merges pending hosted MCP Write Inbox items into the local snapshot and
 * returns the exact added IDs so the user can undo an agent batch in one tap.
 */
export function mergeMcpWriteInbox({
  snapshot,
  items,
  nowMs = Date.now(),
}: {
  snapshot: LocalStoreSnapshot;
  items: readonly HostedMcpInboxItem[];
  nowMs?: number;
}): InboxMergeResult {
  const addedLogs: LocalFoodLog[] = [];
  const addedCheckins: LocalBodyCheckin[] = [];
  const addedPantry: LocalPantryItem[] = [];
  const appliedInboxIds: string[] = [];

  for (const item of items) {
    if (item.kind === 'meal') {
      const parsed = mealInboxPayloadSchema.safeParse(item.payload);
      if (!parsed.success) continue;
      const batchId = randomUuid();
      for (const food of parsed.data.items) {
        addedLogs.push({
          id: randomUuid(),
          foodId: null,
          name: food.name,
          quantityGrams: food.grams,
          macros: {
            carbs: food.carbs ?? null,
            fiber: food.fiber ?? null,
            sugars: null,
            polyols: null,
            protein: food.protein ?? null,
            fat: food.fat ?? null,
            kcal: food.kcal ?? null,
          },
          carbBasis: 'available',
          mealType: 'snack',
          source: 'manual',
          aiEstimated: true,
          curatedSource: null,
          loggedAt: nowMs,
          dayKey: parsed.data.dayKey,
          logBatchId: batchId,
          createdAt: nowMs,
        });
      }
      appliedInboxIds.push(item.id);
    } else if (item.kind === 'pantry') {
      const parsed = pantryInboxPayloadSchema.safeParse(item.payload);
      if (!parsed.success) continue;
      for (const row of parsed.data.items) {
        addedPantry.push({
          id: randomUuid(),
          name: row.name,
          amount: null,
          unit: null,
          category: 'other',
          source: 'text',
          createdAt: nowMs,
          updatedAt: nowMs,
        });
      }
      appliedInboxIds.push(item.id);
    } else if (item.kind === 'body_checkin') {
      const parsed = bodyCheckinInboxPayloadSchema.safeParse(item.payload);
      if (!parsed.success) continue;
      addedCheckins.push({
        id: randomUuid(),
        dayKey: parsed.data.dayKey,
        recordedAt: nowMs,
        bristolScale: parsed.data.bristolScale ?? null,
        stoolEase: parsed.data.stoolEase ?? null,
        giTags: parsed.data.giTags ?? [],
        urineColor: parsed.data.urineColor ?? null,
        urineSmell: parsed.data.urineSmell ?? null,
        gutComfort: parsed.data.gutComfort ?? null,
        symptoms: parsed.data.symptoms ?? [],
        note: parsed.data.note ?? null,
        createdAt: nowMs,
        updatedAt: nowMs,
      });
      appliedInboxIds.push(item.id);
    }
  }

  return {
    nextSnapshot: {
      ...snapshot,
      foodLogs: [...snapshot.foodLogs, ...addedLogs],
      bodyCheckins: [...(snapshot.bodyCheckins ?? []), ...addedCheckins],
      pantryItems: [...snapshot.pantryItems, ...addedPantry],
    },
    addedFoodLogIds: addedLogs.map((row) => row.id),
    addedBodyCheckinIds: addedCheckins.map((row) => row.id),
    addedPantryIds: addedPantry.map((row) => row.id),
    appliedInboxIds,
  };
}

/** One-tap undo helper removing every row introduced by a `mergeMcpWriteInbox` batch. */
export function undoMcpInboxMerge({
  snapshot,
  merged,
}: {
  snapshot: LocalStoreSnapshot;
  merged: Pick<InboxMergeResult, 'addedFoodLogIds' | 'addedBodyCheckinIds' | 'addedPantryIds'>;
}): LocalStoreSnapshot {
  const dropLogs = new Set(merged.addedFoodLogIds);
  const dropCheckins = new Set(merged.addedBodyCheckinIds);
  const dropPantry = new Set(merged.addedPantryIds);
  return {
    ...snapshot,
    foodLogs: snapshot.foodLogs.filter((row) => !dropLogs.has(row.id)),
    bodyCheckins: (snapshot.bodyCheckins ?? []).filter((row) => !dropCheckins.has(row.id)),
    pantryItems: snapshot.pantryItems.filter((row) => !dropPantry.has(row.id)),
  };
}
