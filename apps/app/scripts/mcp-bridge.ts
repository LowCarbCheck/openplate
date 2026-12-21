#!/usr/bin/env tsx
/**
 * Local Zero-Knowledge MCP stdio bridge (M7 Spec 04, Wave 1).
 *
 * Speaks newline-delimited JSON-RPC 2.0 MCP over stdin/stdout against a local
 * openplate JSON backup file, so desktop agents (Claude Desktop, Cursor,
 * Claude Code, OpenClaw, Goose) can read and log food, pantry, and opted-in
 * check-ins with ZERO server trust.
 *
 * Usage:
 *   pnpm mcp --backup ./openplate-backup.json [--include-checkins]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import readline from 'node:readline';

import {
  migrateEnvelopeForward,
  parseBackupEnvelope,
  serializeBackup,
  type BackupEnvelope,
} from '../app/lib/local-store/backup';
import { SCHEMA_VERSION, type LocalStoreSnapshot } from '../app/lib/local-store/schema';
import { foodResolutionOptions, resolveIdentifiedFoods } from '../app/services/food-resolution';
import {
  JSONRPC_INVALID_REQUEST,
  JSONRPC_PARSE_ERROR,
  jsonRpcError,
  jsonRpcRequestSchema,
} from '../app/lib/mcp/jsonrpc';
import { createLocalMcpBridge } from '../app/lib/mcp/local-bridge';

const args = process.argv.slice(2);
const backupIndex = args.indexOf('--backup');
const backupArg = backupIndex >= 0 ? args[backupIndex + 1] : process.env.OPENPLATE_MCP_BACKUP;
const includeCheckins = args.includes('--include-checkins') || process.env.OPENPLATE_MCP_INCLUDE_CHECKINS === '1';

if (backupArg === undefined || backupArg.trim() === '') {
  process.stderr.write('openplate MCP bridge: pass --backup <path-to-openplate-backup.json> or set OPENPLATE_MCP_BACKUP.\n');
  process.exit(1);
}

const backupPath = resolve(backupArg);

function emptySnapshot(): LocalStoreSnapshot {
  return {
    foods: [],
    foodLogs: [],
    weightEntries: [],
    profile: null,
    fasts: [],
    fastingSettings: null,
    savedMeals: [],
    pantryItems: [],
    bodyCheckins: [],
    selfExperiments: [],
    activityMarks: [],
    awards: [],
    shareIdentity: null,
    sharePeers: [],
    researchIdentity: null,
    studyEnrolments: [],
  };
}

const bridge = createLocalMcpBridge({
  includeCheckins,
  storage: {
    readSnapshot: async () => {
      if (!existsSync(backupPath)) return emptySnapshot();
      const raw = readFileSync(backupPath, 'utf8');
      const envelope = migrateEnvelopeForward(parseBackupEnvelope(raw));
      return envelope.data;
    },
    writeSnapshot: async (snapshot) => {
      const envelope: BackupEnvelope = {
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        data: snapshot,
      };
      writeFileSync(backupPath, serializeBackup(envelope), 'utf8');
    },
  },
  resolveFoods: async ({ names, language }) => {
    const options = foodResolutionOptions(language);
    return resolveIdentifiedFoods(
      names.map((name) => ({ name })),
      options,
    );
  },
});

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (trimmed === '') return;
  void (async () => {
    let raw: unknown;
    try {
      raw = JSON.parse(trimmed);
    } catch {
      process.stdout.write(`${JSON.stringify(jsonRpcError(null, JSONRPC_PARSE_ERROR, 'Invalid JSON line.'))}\n`);
      return;
    }
    const parsed = jsonRpcRequestSchema.safeParse(raw);
    if (!parsed.success) {
      process.stdout.write(`${JSON.stringify(jsonRpcError(null, JSONRPC_INVALID_REQUEST, 'Invalid JSON-RPC 2.0 request.'))}\n`);
      return;
    }
    const response = await bridge.handleRequest(parsed.data);
    if (response !== null) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  })();
});
