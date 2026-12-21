/**
 * Hosted MCP Agent View, Write Inbox, Token Management, and Streamable HTTP
 * `/mcp` routes (M7 Spec 04, ADR-0012).
 *
 * Dark by default (`MCP_ENABLED` unset -> 404 terminator ahead of auth).
 * Guarantees:
 *  - Never touches `sync_blobs` or `sync_key_records` (master DEK never leaves device).
 *  - Hard-rejects any token mixing household scopes with personal scopes.
 *  - Stool/urine/symptom check-ins are OFF by default (stripped unless `includesCheckins: true`
 *    AND token carries `checkins:read`).
 *  - All agent writes land in `mcp_write_inbox` for client merge with undo.
 */
import express from 'express';
import type { Express, RequestHandler } from 'express';
import {
  asArray,
  asBoolean,
  asObject,
  asPositiveInteger,
  asString,
  asTrimmedString,
  type JsonObject,
  type JsonValue,
} from '../lib/json.js';
import { asyncHandler } from '../server/async-handler.js';
import { getRequestSession } from '../server/bearer-auth.js';
import { validateMcpScopes, type McpScope } from './scopes.js';
import type { McpInboxKind, McpStore } from './store.js';

export const MCP_API_PREFIX = '/v1/mcp';
export const MCP_HTTP_PATH = '/mcp';

const MCP_PROTOCOL_VERSION = '2025-03-26';
const MCP_BODY_LIMIT = 512 * 1024;
const MAX_LABEL_CHARS = 80;

export interface McpRoutesOptions {
  store: McpStore;
  requireAuth: RequestHandler;
  requireConsent: RequestHandler;
  now: () => Date;
}

interface HostedToolMeta {
  name: string;
  requiredScope: McpScope;
  description: string;
}

const HOSTED_MCP_TOOLS: readonly HostedToolMeta[] = [
  {
    name: 'get_food_log',
    requiredScope: 'diary:read',
    description: 'Read recent food logs from the opted-in Agent View.',
  },
  {
    name: 'get_body_checkins',
    requiredScope: 'checkins:read',
    description: 'Read digestion, urine, and personal symptom check-ins when opted in.',
  },
  {
    name: 'get_active_experiment',
    requiredScope: 'experiments:read',
    description: 'Read active N=1 self-experiments from the opted-in Agent View.',
  },
  {
    name: 'get_experiments',
    requiredScope: 'experiments:read',
    description: 'Read active N=1 self-experiments from the opted-in Agent View.',
  },
  {
    name: 'get_pantry',
    requiredScope: 'pantry:read',
    description: 'Read pantry items from the opted-in household Agent View.',
  },
  {
    name: 'get_recipes',
    requiredScope: 'recipes:read',
    description: 'Read shared recipes from the opted-in household Agent View.',
  },
  {
    name: 'get_household_allergies',
    requiredScope: 'household:read',
    description: 'Read household allergy and life-phase constraints from the opted-in Agent View.',
  },
  {
    name: 'log_meal',
    requiredScope: 'diary:write',
    description: 'Queue an Agent-Vision-In meal entry into the Write Inbox for client merge.',
  },
  {
    name: 'log_body_checkin',
    requiredScope: 'checkins:write',
    description: 'Queue a daily check-in into the Write Inbox for client merge.',
  },
  {
    name: 'update_pantry',
    requiredScope: 'pantry:write',
    description: 'Queue a pantry update into the Write Inbox for client merge.',
  },
  {
    name: 'log_experiment_day',
    requiredScope: 'experiments:write',
    description: 'Queue a self-experiment adherence mark into the Write Inbox for client merge.',
  },
];

function stripCheckinsFromPayload(payload: JsonObject): JsonObject {
  const cleaned: Record<string, JsonValue | undefined> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'bodyCheckins') continue;
    cleaned[key] = value;
  }
  return cleaned;
}

function parseScopeStrings(value: JsonValue | undefined): string[] | null {
  const arr = asArray(value);
  if (arr === null) return null;
  const out: string[] = [];
  for (const entry of arr) {
    const str = asString(entry);
    if (str === null) return null;
    out.push(str);
  }
  return out;
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (authHeader === undefined) return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

const WRITE_TOOL_TO_INBOX_KIND = {
  log_meal: 'meal',
  log_body_checkin: 'body_checkin',
  update_pantry: 'pantry',
  log_experiment_day: 'experiment_day',
} as const satisfies Record<string, McpInboxKind>;

function inboxKindForWriteTool(toolName: string): McpInboxKind | null {
  if (toolName === 'log_meal') return WRITE_TOOL_TO_INBOX_KIND.log_meal;
  if (toolName === 'log_body_checkin') return WRITE_TOOL_TO_INBOX_KIND.log_body_checkin;
  if (toolName === 'update_pantry') return WRITE_TOOL_TO_INBOX_KIND.update_pantry;
  if (toolName === 'log_experiment_day') return WRITE_TOOL_TO_INBOX_KIND.log_experiment_day;
  return null;
}

export function registerMcpRoutes(app: Express, options: McpRoutesOptions): void {
  const router = express.Router();
  const parseJson = express.json({ limit: MCP_BODY_LIMIT });

  // ---------------------------------------------------------------------------
  // Account management surface (`/v1/mcp/*`), behind account bearer + consent
  // ---------------------------------------------------------------------------

  router.put(
    `${MCP_API_PREFIX}/agent-view`,
    options.requireAuth,
    options.requireConsent,
    parseJson,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const body = asObject(req.body);
      const payload = asObject(body?.payload);
      const includesCheckins = asBoolean(body?.includesCheckins) ?? false;
      if (payload === null) {
        res.status(400).json({ error: 'invalid agent view payload' });
        return;
      }
      // Enforce default-OFF privacy: drop any accidental `bodyCheckins` unless explicitly opted in.
      const sanitizedPayload = includesCheckins ? payload : stripCheckinsFromPayload(payload);
      const saved = await options.store.putAgentView({
        accountId: session.accountId,
        payload: sanitizedPayload,
        includesCheckins,
        now: options.now(),
      });
      res.status(200).json({
        includesCheckins: saved.includesCheckins,
        updatedAt: saved.updatedAt.toISOString(),
      });
    }),
  );

  router.get(
    `${MCP_API_PREFIX}/agent-view`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const view = await options.store.getAgentView(session.accountId);
      if (view === null) {
        res.status(404).json({ error: 'no agent view published' });
        return;
      }
      res.status(200).json({
        includesCheckins: view.includesCheckins,
        payload: view.payload,
        updatedAt: view.updatedAt.toISOString(),
      });
    }),
  );

  router.delete(
    `${MCP_API_PREFIX}/agent-view`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      await options.store.deleteAgentView(session.accountId);
      res.status(204).end();
    }),
  );

  router.get(
    `${MCP_API_PREFIX}/inbox`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const items = await options.store.listInboxItems(session.accountId);
      res.status(200).json({
        items: items.map((item) => ({
          id: item.id,
          kind: item.kind,
          payload: item.payload,
          tokenId: item.tokenId,
          createdAt: item.createdAt.toISOString(),
        })),
      });
    }),
  );

  router.delete(
    `${MCP_API_PREFIX}/inbox/:id`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const itemId = asTrimmedString(req.params.id);
      if (itemId === null) {
        res.status(400).json({ error: 'invalid inbox item id' });
        return;
      }
      const removed = await options.store.deleteInboxItem({
        accountId: session.accountId,
        itemId,
      });
      if (!removed) {
        res.status(404).json({ error: 'inbox item not found' });
        return;
      }
      res.status(204).end();
    }),
  );

  router.post(
    `${MCP_API_PREFIX}/tokens`,
    options.requireAuth,
    options.requireConsent,
    parseJson,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const body = asObject(req.body);
      const label = asTrimmedString(body?.label);
      const rawScopes = parseScopeStrings(body?.scopes);
      const householdId =
        body?.householdId === undefined || body.householdId === null ? null : asPositiveInteger(body.householdId);
      if (
        label === null ||
        label.length > MAX_LABEL_CHARS ||
        rawScopes === null ||
        (body?.householdId !== undefined && body.householdId !== null && householdId === null)
      ) {
        res.status(400).json({ error: 'invalid request body' });
        return;
      }

      const validated = validateMcpScopes(rawScopes);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      if (validated.family === 'personal' && householdId !== null) {
        res.status(400).json({ error: 'scope-mix-forbidden' });
        return;
      }

      const created = await options.store.createToken({
        accountId: session.accountId,
        householdId,
        label,
        scopeFamily: validated.family,
        scopes: validated.scopes,
        now: options.now(),
      });
      res.status(201).json({
        token: created.rawToken,
        id: created.token.id,
        label: created.token.label,
        scopeFamily: created.token.scopeFamily,
        scopes: created.token.scopes,
        householdId: created.token.householdId,
        createdAt: created.token.createdAt.toISOString(),
      });
    }),
  );

  router.get(
    `${MCP_API_PREFIX}/tokens`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const tokens = await options.store.listTokens(session.accountId);
      res.status(200).json({
        tokens: tokens.map((token) => ({
          id: token.id,
          label: token.label,
          scopeFamily: token.scopeFamily,
          scopes: token.scopes,
          householdId: token.householdId,
          revokedAt: token.revokedAt ? token.revokedAt.toISOString() : null,
          lastUsedAt: token.lastUsedAt ? token.lastUsedAt.toISOString() : null,
          createdAt: token.createdAt.toISOString(),
        })),
      });
    }),
  );

  router.delete(
    `${MCP_API_PREFIX}/tokens/:id`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const tokenId = asTrimmedString(req.params.id);
      if (tokenId === null) {
        res.status(400).json({ error: 'invalid token id' });
        return;
      }
      const revoked = await options.store.revokeToken({
        accountId: session.accountId,
        tokenId,
        now: options.now(),
      });
      if (!revoked) {
        res.status(404).json({ error: 'token not found' });
        return;
      }
      res.status(204).end();
    }),
  );

  router.get(
    `${MCP_API_PREFIX}/audit`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const entries = await options.store.listAuditLogs(session.accountId);
      res.status(200).json({
        entries: entries.map((entry) => ({
          id: entry.id,
          tokenId: entry.tokenId,
          toolName: entry.toolName,
          scopeFamily: entry.scopeFamily,
          outcome: entry.outcome,
          createdAt: entry.createdAt.toISOString(),
        })),
      });
    }),
  );

  // ---------------------------------------------------------------------------
  // Hosted Streamable HTTP MCP endpoint (`POST /mcp`), scoped token auth ONLY
  // ---------------------------------------------------------------------------

  router.post(
    MCP_HTTP_PATH,
    parseJson,
    asyncHandler(async (req, res) => {
      const rawToken = extractBearerToken(req.headers.authorization);
      if (rawToken === null) {
        res.status(401).json({ error: 'missing mcp bearer token' });
        return;
      }

      const now = options.now();
      const token = await options.store.resolveActiveToken(rawToken, now);
      if (token === null) {
        res.status(401).json({ error: 'invalid or revoked mcp token' });
        return;
      }

      // Defensive scope-mix guard at request time as well as issuance time.
      const scopeCheck = validateMcpScopes(token.scopes);
      if (!scopeCheck.ok) {
        res.status(403).json({ error: scopeCheck.error });
        return;
      }

      const rpc = asObject(req.body);
      const jsonrpc = asString(rpc?.jsonrpc);
      const method = asString(rpc?.method);
      const id = rpc?.id ?? null;
      if (jsonrpc !== '2.0' || method === null) {
        res
          .status(400)
          .json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } });
        return;
      }

      if (method === 'notifications/initialized') {
        res.status(202).end();
        return;
      }
      if (method === 'ping') {
        res.status(200).json({ jsonrpc: '2.0', id, result: {} });
        return;
      }
      if (method === 'initialize') {
        res.status(200).json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'openplate-hosted-mcp', version: '1.0.0' },
          },
        });
        return;
      }

      const tokenScopeSet = new Set<McpScope>(token.scopes);
      if (method === 'tools/list') {
        const visibleTools = HOSTED_MCP_TOOLS.filter((tool) => tokenScopeSet.has(tool.requiredScope)).map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: { type: 'object', additionalProperties: true },
        }));
        res.status(200).json({ jsonrpc: '2.0', id, result: { tools: visibleTools } });
        return;
      }

      if (method !== 'tools/call') {
        res.status(200).json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
        return;
      }

      const params = asObject(rpc?.params);
      const toolName = asString(params?.name);
      const toolArgs = asObject(params?.arguments) ?? {};
      if (toolName === null) {
        res.status(200).json({
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing tool name' },
        });
        return;
      }

      const toolMeta = HOSTED_MCP_TOOLS.find((tool) => tool.name === toolName);
      if (toolMeta === undefined || !tokenScopeSet.has(toolMeta.requiredScope)) {
        await options.store.appendAuditLog({
          accountId: token.accountId,
          tokenId: token.id,
          toolName,
          scopeFamily: token.scopeFamily,
          outcome: 'denied',
          now,
        });
        res.status(200).json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: `Scope denied for tool "${toolName}".` }],
          },
        });
        return;
      }

      const writeKind = inboxKindForWriteTool(toolName);
      if (writeKind !== null) {
        const queued = await options.store.appendInboxItem({
          accountId: token.accountId,
          tokenId: token.id,
          kind: writeKind,
          payload: toolArgs,
          now,
        });
        await options.store.appendAuditLog({
          accountId: token.accountId,
          tokenId: token.id,
          toolName,
          scopeFamily: token.scopeFamily,
          outcome: 'ok',
          now,
        });
        res.status(200).json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: `Queued ${writeKind} entry (${queued.id}) in Write Inbox.` }],
            structuredContent: { inboxId: queued.id, kind: writeKind },
          },
        });
        return;
      }

      // Read tools read strictly from the opted-in Agent View (NEVER from `sync_blobs`).
      const view = await options.store.getAgentView(token.accountId);
      if (view === null) {
        await options.store.appendAuditLog({
          accountId: token.accountId,
          tokenId: token.id,
          toolName,
          scopeFamily: token.scopeFamily,
          outcome: 'error',
          now,
        });
        res.status(200).json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: 'No Agent View is published for this account.' }],
          },
        });
        return;
      }

      if (toolName === 'get_body_checkins' && !view.includesCheckins) {
        await options.store.appendAuditLog({
          accountId: token.accountId,
          tokenId: token.id,
          toolName,
          scopeFamily: token.scopeFamily,
          outcome: 'denied',
          now,
        });
        res.status(200).json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'Digestion, urine, and symptom check-ins are disabled in this account Agent View.',
              },
            ],
          },
        });
        return;
      }

      const sectionKeyByTool = {
        get_food_log: 'foodLogs',
        get_body_checkins: 'bodyCheckins',
        get_active_experiment: 'selfExperiments',
        get_experiments: 'selfExperiments',
        get_pantry: 'pantryItems',
        get_recipes: 'recipes',
        get_household_allergies: 'householdAllergies',
      } as const;

      const sectionKey =
        toolName === 'get_food_log'
          ? sectionKeyByTool.get_food_log
          : toolName === 'get_body_checkins'
            ? sectionKeyByTool.get_body_checkins
            : toolName === 'get_active_experiment' || toolName === 'get_experiments'
              ? sectionKeyByTool.get_active_experiment
              : toolName === 'get_pantry'
                ? sectionKeyByTool.get_pantry
                : toolName === 'get_recipes'
                  ? sectionKeyByTool.get_recipes
                  : sectionKeyByTool.get_household_allergies;

      const data = view.payload[sectionKey] ?? [];
      await options.store.appendAuditLog({
        accountId: token.accountId,
        tokenId: token.id,
        toolName,
        scopeFamily: token.scopeFamily,
        outcome: 'ok',
        now,
      });
      res.status(200).json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data) }],
          structuredContent: { [sectionKey]: data },
        },
      });
    }),
  );

  app.use(router);
}
