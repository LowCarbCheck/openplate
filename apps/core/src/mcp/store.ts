/**
 * Hosted MCP storage contract + Drizzle Postgres & in-memory implementations
 * (M7 Spec 04, ADR-0012).
 *
 * Strictly isolated from `sync_blobs` and `sync_key_records`: hosted MCP reads
 * only the user's opted-in Agent View (`mcp_agent_views`) and appends agent
 * writes into `mcp_write_inbox` for client-side merge with undo.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { accounts, mcpAgentViews, mcpAuditLogs, mcpTokens, mcpWriteInbox } from '../db/schema.js';
import type { JsonObject } from '../lib/json.js';
import type { McpScope, McpScopeFamily } from './scopes.js';

export type McpInboxKind = 'meal' | 'body_checkin' | 'pantry' | 'experiment_day';
export type McpAuditOutcome = 'ok' | 'denied' | 'error';

export interface McpTokenRecord {
  id: string;
  accountId: number;
  householdId: number | null;
  label: string;
  scopeFamily: McpScopeFamily;
  scopes: McpScope[];
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export interface McpAgentViewRecord {
  accountId: number;
  payload: JsonObject;
  includesCheckins: boolean;
  updatedAt: Date;
}

export interface McpInboxItemRecord {
  id: string;
  accountId: number;
  tokenId: string | null;
  kind: McpInboxKind;
  payload: JsonObject;
  createdAt: Date;
}

export interface McpAuditRecord {
  id: number;
  accountId: number;
  tokenId: string | null;
  toolName: string;
  scopeFamily: McpScopeFamily;
  outcome: McpAuditOutcome;
  createdAt: Date;
}

export interface McpStore {
  putAgentView(input: {
    accountId: number;
    payload: JsonObject;
    includesCheckins: boolean;
    now: Date;
  }): Promise<McpAgentViewRecord>;
  getAgentView(accountId: number): Promise<McpAgentViewRecord | null>;
  deleteAgentView(accountId: number): Promise<void>;

  createToken(input: {
    accountId: number;
    householdId: number | null;
    label: string;
    scopeFamily: McpScopeFamily;
    scopes: readonly McpScope[];
    now: Date;
  }): Promise<{ rawToken: string; token: McpTokenRecord }>;
  resolveActiveToken(rawToken: string, now: Date): Promise<McpTokenRecord | null>;
  listTokens(accountId: number): Promise<McpTokenRecord[]>;
  revokeToken(input: { accountId: number; tokenId: string; now: Date }): Promise<boolean>;

  appendInboxItem(input: {
    accountId: number;
    tokenId: string | null;
    kind: McpInboxKind;
    payload: JsonObject;
    now: Date;
  }): Promise<McpInboxItemRecord>;
  listInboxItems(accountId: number): Promise<McpInboxItemRecord[]>;
  deleteInboxItem(input: { accountId: number; itemId: string }): Promise<boolean>;

  appendAuditLog(input: {
    accountId: number;
    tokenId: string | null;
    toolName: string;
    scopeFamily: McpScopeFamily;
    outcome: McpAuditOutcome;
    now: Date;
  }): Promise<void>;
  listAuditLogs(accountId: number, limit?: number): Promise<McpAuditRecord[]>;
}

function hashMcpToken(rawToken: string, pepper: string): string {
  return createHmac('sha256', pepper).update(rawToken).digest('hex');
}

function mintOpaqueMcpToken(): string {
  return `op_mcp_${randomBytes(24).toString('base64url')}`;
}

function toTypedScopes(raw: readonly string[]): McpScope[] {
  const result: McpScope[] = [];
  const allowed: readonly McpScope[] = [
    'diary:read',
    'diary:write',
    'checkins:read',
    'checkins:write',
    'experiments:read',
    'experiments:write',
    'pantry:read',
    'pantry:write',
    'recipes:read',
    'household:read',
  ];
  for (const item of raw) {
    const match = allowed.find((scope) => scope === item);
    if (match !== undefined) result.push(match);
  }
  return result;
}

export function createDrizzleMcpStore(db: Database, tokenPepper: string): McpStore {
  return {
    async putAgentView(input) {
      const [row] = await db
        .insert(mcpAgentViews)
        .values({
          accountId: input.accountId,
          payload: input.payload,
          includesCheckins: input.includesCheckins,
          updatedAt: input.now,
        })
        .onConflictDoUpdate({
          target: mcpAgentViews.accountId,
          set: {
            payload: input.payload,
            includesCheckins: input.includesCheckins,
            updatedAt: input.now,
          },
        })
        .returning();
      if (!row) throw new Error('Failed to write Agent View');
      return {
        accountId: row.accountId,
        payload: row.payload,
        includesCheckins: row.includesCheckins,
        updatedAt: row.updatedAt,
      };
    },

    async getAgentView(accountId) {
      const [row] = await db.select().from(mcpAgentViews).where(eq(mcpAgentViews.accountId, accountId));
      if (!row) return null;
      return {
        accountId: row.accountId,
        payload: row.payload,
        includesCheckins: row.includesCheckins,
        updatedAt: row.updatedAt,
      };
    },

    async deleteAgentView(accountId) {
      await db.delete(mcpAgentViews).where(eq(mcpAgentViews.accountId, accountId));
    },

    async createToken(input) {
      const rawToken = mintOpaqueMcpToken();
      const id = randomUUID();
      const [row] = await db
        .insert(mcpTokens)
        .values({
          id,
          accountId: input.accountId,
          householdId: input.householdId,
          label: input.label,
          tokenHash: hashMcpToken(rawToken, tokenPepper),
          scopeFamily: input.scopeFamily,
          scopes: [...input.scopes],
          revokedAt: null,
          lastUsedAt: null,
          createdAt: input.now,
        })
        .returning();
      if (!row) throw new Error('Failed to mint MCP token');
      return {
        rawToken,
        token: {
          id: row.id,
          accountId: row.accountId,
          householdId: row.householdId,
          label: row.label,
          scopeFamily: row.scopeFamily,
          scopes: toTypedScopes(row.scopes),
          revokedAt: row.revokedAt,
          lastUsedAt: row.lastUsedAt,
          createdAt: row.createdAt,
        },
      };
    },

    async resolveActiveToken(rawToken, now) {
      const digest = hashMcpToken(rawToken, tokenPepper);
      // Join `accounts` and require `suspendedAt IS NULL` as defense in depth so
      // a suspended account can never read its Agent View or write to its inbox,
      // even if a token row was left unrevoked before suspension enforcement.
      const [row] = await db
        .select({ token: mcpTokens })
        .from(mcpTokens)
        .innerJoin(accounts, eq(mcpTokens.accountId, accounts.id))
        .where(and(eq(mcpTokens.tokenHash, digest), isNull(mcpTokens.revokedAt), isNull(accounts.suspendedAt)));
      if (!row) return null;
      const tokenRow = row.token;
      await db.update(mcpTokens).set({ lastUsedAt: now }).where(eq(mcpTokens.id, tokenRow.id));
      return {
        id: tokenRow.id,
        accountId: tokenRow.accountId,
        householdId: tokenRow.householdId,
        label: tokenRow.label,
        scopeFamily: tokenRow.scopeFamily,
        scopes: toTypedScopes(tokenRow.scopes),
        revokedAt: tokenRow.revokedAt,
        lastUsedAt: now,
        createdAt: tokenRow.createdAt,
      };
    },

    async listTokens(accountId) {
      const rows = await db
        .select()
        .from(mcpTokens)
        .where(eq(mcpTokens.accountId, accountId))
        .orderBy(desc(mcpTokens.createdAt));
      return rows.map((row) => ({
        id: row.id,
        accountId: row.accountId,
        householdId: row.householdId,
        label: row.label,
        scopeFamily: row.scopeFamily,
        scopes: toTypedScopes(row.scopes),
        revokedAt: row.revokedAt,
        lastUsedAt: row.lastUsedAt,
        createdAt: row.createdAt,
      }));
    },

    async revokeToken(input) {
      const [row] = await db
        .update(mcpTokens)
        .set({ revokedAt: input.now })
        .where(and(eq(mcpTokens.id, input.tokenId), eq(mcpTokens.accountId, input.accountId)))
        .returning({ id: mcpTokens.id });
      return row !== undefined;
    },

    async appendInboxItem(input) {
      const id = randomUUID();
      const [row] = await db
        .insert(mcpWriteInbox)
        .values({
          id,
          accountId: input.accountId,
          tokenId: input.tokenId,
          kind: input.kind,
          payload: input.payload,
          createdAt: input.now,
        })
        .returning();
      if (!row) throw new Error('Failed to insert MCP write inbox item');
      return {
        id: row.id,
        accountId: row.accountId,
        tokenId: row.tokenId,
        kind: row.kind,
        payload: row.payload,
        createdAt: row.createdAt,
      };
    },

    async listInboxItems(accountId) {
      const rows = await db.select().from(mcpWriteInbox).where(eq(mcpWriteInbox.accountId, accountId));
      return rows.map((row) => ({
        id: row.id,
        accountId: row.accountId,
        tokenId: row.tokenId,
        kind: row.kind,
        payload: row.payload,
        createdAt: row.createdAt,
      }));
    },

    async deleteInboxItem(input) {
      const [row] = await db
        .delete(mcpWriteInbox)
        .where(and(eq(mcpWriteInbox.id, input.itemId), eq(mcpWriteInbox.accountId, input.accountId)))
        .returning({ id: mcpWriteInbox.id });
      return row !== undefined;
    },

    async appendAuditLog(input) {
      await db.insert(mcpAuditLogs).values({
        accountId: input.accountId,
        tokenId: input.tokenId,
        toolName: input.toolName,
        scopeFamily: input.scopeFamily,
        outcome: input.outcome,
        createdAt: input.now,
      });
    },

    async listAuditLogs(accountId, limit = 50) {
      const rows = await db
        .select()
        .from(mcpAuditLogs)
        .where(eq(mcpAuditLogs.accountId, accountId))
        .orderBy(desc(mcpAuditLogs.createdAt))
        .limit(limit);
      return rows.map((row) => ({
        id: row.id,
        accountId: row.accountId,
        tokenId: row.tokenId,
        toolName: row.toolName,
        scopeFamily: row.scopeFamily,
        outcome: row.outcome,
        createdAt: row.createdAt,
      }));
    },
  };
}

/** Deterministic in-memory `McpStore` for fast HTTP/unit tests without Postgres. */
export function createInMemoryMcpStore(tokenPepper = 'test-mcp-pepper'): McpStore {
  const views = new Map<number, McpAgentViewRecord>();
  const tokensByHash = new Map<string, McpTokenRecord>();
  const tokensById = new Map<string, McpTokenRecord>();
  const inbox = new Map<string, McpInboxItemRecord>();
  const audits: McpAuditRecord[] = [];
  let nextAuditId = 1;

  return {
    async putAgentView(input) {
      const record: McpAgentViewRecord = {
        accountId: input.accountId,
        payload: input.payload,
        includesCheckins: input.includesCheckins,
        updatedAt: input.now,
      };
      views.set(input.accountId, record);
      return record;
    },

    async getAgentView(accountId) {
      return views.get(accountId) ?? null;
    },

    async deleteAgentView(accountId) {
      views.delete(accountId);
    },

    async createToken(input) {
      const rawToken = mintOpaqueMcpToken();
      const digest = hashMcpToken(rawToken, tokenPepper);
      const token: McpTokenRecord = {
        id: randomUUID(),
        accountId: input.accountId,
        householdId: input.householdId,
        label: input.label,
        scopeFamily: input.scopeFamily,
        scopes: [...input.scopes],
        revokedAt: null,
        lastUsedAt: null,
        createdAt: input.now,
      };
      tokensByHash.set(digest, token);
      tokensById.set(token.id, token);
      return { rawToken, token };
    },

    async resolveActiveToken(rawToken, now) {
      const digest = hashMcpToken(rawToken, tokenPepper);
      const token = tokensByHash.get(digest);
      if (!token || token.revokedAt !== null) return null;
      token.lastUsedAt = now;
      return token;
    },

    async listTokens(accountId) {
      return [...tokensById.values()].filter((t) => t.accountId === accountId);
    },

    async revokeToken(input) {
      const token = tokensById.get(input.tokenId);
      if (!token || token.accountId !== input.accountId) return false;
      token.revokedAt = input.now;
      return true;
    },

    async appendInboxItem(input) {
      const item: McpInboxItemRecord = {
        id: randomUUID(),
        accountId: input.accountId,
        tokenId: input.tokenId,
        kind: input.kind,
        payload: input.payload,
        createdAt: input.now,
      };
      inbox.set(item.id, item);
      return item;
    },

    async listInboxItems(accountId) {
      return [...inbox.values()].filter((item) => item.accountId === accountId);
    },

    async deleteInboxItem(input) {
      const item = inbox.get(input.itemId);
      if (!item || item.accountId !== input.accountId) return false;
      inbox.delete(input.itemId);
      return true;
    },

    async appendAuditLog(input) {
      audits.push({
        id: nextAuditId,
        accountId: input.accountId,
        tokenId: input.tokenId,
        toolName: input.toolName,
        scopeFamily: input.scopeFamily,
        outcome: input.outcome,
        createdAt: input.now,
      });
      nextAuditId += 1;
    },

    async listAuditLogs(accountId, limit = 50) {
      return audits
        .filter((entry) => entry.accountId === accountId)
        .slice(-limit)
        .toReversed();
    },
  };
}
