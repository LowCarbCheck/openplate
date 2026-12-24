/**
 * Hosted MCP UI actions (`/settings/mcp`, M7 Spec 04, ADR-0012).
 *
 * Manages:
 *  - Opted-in Agent View publication & deletion (check-ins, family profiles
 *    and the shared pantry OFF by default; master sync DEK never touches MCP)
 *  - Scoped token minting & revocation with hard personal vs household separation
 *  - Write Inbox merge into TinyBase local store with one-tap undo
 *  - Recent tool audit log display
 */
import {
  deleteLocalBodyCheckin,
  deleteLocalFoodLog,
  exportBackup,
  getLocalProfileGoals,
  listLocalPantryItems,
  putLocalBodyCheckin,
  putLocalFoodLog,
  replaceLocalPantry,
  resolveLocalTimezone,
} from '#app/lib/local-store';
import {
  buildPublishedPayload,
  takesFromHousehold,
  type AgentViewChoice,
} from '#app/lib/mcp/agent-view-choice';
import { shiftDate, todayInTimezone } from '#app/lib/user-days';
import type {
  CreateHostedMcpTokenHttpResult,
  HostedMcpAgentViewSnapshot,
  HostedMcpAuditWireEntry,
  HostedMcpInboxWireItem,
  HostedMcpTokenSummary,
  HouseholdSummary,
  SurfaceRead,
} from './engine/client/http-client';
import {
  buildAgentViewProjection,
  mergeMcpWriteInbox,
  type HostedMcpInboxItem,
  type InboxMergeResult,
} from './hosted-mcp-client';
import { openHouseholdVault, type OpenedHouseholdVault } from './household-actions';
import { markSyncPending, syncNow } from './sync-actions';
import { getSyncVault, type SyncVault } from './sync-session';

export const PERSONAL_MCP_SCOPES = [
  'diary:read',
  'diary:write',
  'checkins:read',
  'checkins:write',
  'experiments:read',
  'experiments:write',
] as const;

export const HOUSEHOLD_MCP_SCOPES = [
  'pantry:read',
  'pantry:write',
  'recipes:read',
  'household:read',
] as const;

export type PersonalMcpScope = (typeof PERSONAL_MCP_SCOPES)[number];
export type HouseholdMcpScope = (typeof HOUSEHOLD_MCP_SCOPES)[number];

export interface HostedMcpState {
  agentView: HostedMcpAgentViewSnapshot | null;
  tokens: HostedMcpTokenSummary[];
  inbox: HostedMcpInboxWireItem[];
  audit: HostedMcpAuditWireEntry[];
}

function requireVault(operation: string): SyncVault {
  const vault = getSyncVault();
  if (vault === null) throw new Error(`${operation} called without an open sync session`);
  return vault;
}

/** Loads tokens, Agent View status, Write Inbox, and audit log; returns `unavailable` when `MCP_ENABLED` is off. */
export async function loadHostedMcpState(): Promise<SurfaceRead<HostedMcpState>> {
  const vault = requireVault('loadHostedMcpState');
  const tokensRead = await vault.http.listMcpTokens();
  if (tokensRead.status === 'unavailable') return { status: 'unavailable' };

  const [viewRead, inboxRead, auditRead] = await Promise.all([
    vault.http.getMcpAgentView(),
    vault.http.listMcpInbox(),
    vault.http.listMcpAuditLogs(),
  ]);

  return {
    status: 'available',
    value: {
      agentView: viewRead.status === 'available' ? viewRead.value : null,
      tokens: tokensRead.value,
      inbox: inboxRead.status === 'available' ? inboxRead.value : [],
      audit: auditRead.status === 'available' ? auditRead.value : [],
    },
  };
}

export type PublishAgentViewOutcome =
  | SurfaceRead<{ includesCheckins: boolean; updatedAt: string }>
  /** The family vault the person chose from is gone or closed to them. Nothing was published. */
  | { status: 'household-unavailable' };

/**
 * Builds and publishes the opted-in Agent View projection from on-device state.
 *
 * The family parts are read fresh from the family vault, and the vault is opened
 * only when the person turned one of them on. If it does not open, nothing is
 * published: a copy that silently lacks what somebody just ticked is worse than
 * a sentence that says so.
 *
 * @param input.choice - the switches, each one off unless the person turned it on (ADR-0012).
 * @param input.household - the family vault `choice.householdId` names, or null for none.
 */
export async function publishHostedAgentView({
  choice,
  household,
}: {
  choice: AgentViewChoice;
  household: HouseholdSummary | null;
}): Promise<PublishAgentViewOutcome> {
  const vault = requireVault('publishHostedAgentView');
  const opened = takesFromHousehold(choice) ? await openChosenHousehold(household) : null;
  if (opened?.status === 'unavailable') return { status: 'household-unavailable' };

  const [backup, goals] = await Promise.all([exportBackup(), getLocalProfileGoals()]);
  const today = todayInTimezone(resolveLocalTimezone(goals));
  const projection = buildAgentViewProjection({
    snapshot: backup.data,
    fromDayKey: shiftDate(today, -30),
    includeCheckins: choice.includesCheckins,
  });

  return vault.http.putMcpAgentView({
    payload: buildPublishedPayload({
      projection: projection.payload,
      choice,
      household: opened === null ? null : { id: opened.value.household.id, vault: opened.value.payload },
    }),
    includesCheckins: projection.includesCheckins,
  });
}

async function openChosenHousehold(household: HouseholdSummary | null): Promise<SurfaceRead<OpenedHouseholdVault>> {
  if (household === null) return { status: 'unavailable' };
  return openHouseholdVault(household);
}

/** Immediately deletes the server-side Agent View plaintext slice. */
export async function removeHostedAgentView(): Promise<SurfaceRead<boolean>> {
  const vault = requireVault('removeHostedAgentView');
  return vault.http.deleteMcpAgentView();
}

/** Mints a single-family MCP token (either personal OR household, never mixed). */
export async function mintHostedMcpToken({
  label,
  scopes,
  householdId = null,
}: {
  label: string;
  scopes: readonly string[];
  householdId?: number | null;
}): Promise<CreateHostedMcpTokenHttpResult> {
  const vault = requireVault('mintHostedMcpToken');
  return vault.http.createMcpToken({ label: label.trim(), scopes, householdId });
}

/** Revokes an MCP token immediately. */
export async function revokeHostedMcpToken(tokenId: string): Promise<SurfaceRead<boolean>> {
  const vault = requireVault('revokeHostedMcpToken');
  return vault.http.revokeMcpToken(tokenId);
}

/**
 * Merges pending Write Inbox items into the on-device TinyBase store, deletes
 * applied items from `/v1/mcp/inbox/:id`, triggers encrypted sync, and returns
 * the exact IDs added so the UI can offer a 1-tap Undo.
 */
export async function applyHostedInboxItems(
  items: readonly HostedMcpInboxWireItem[],
): Promise<InboxMergeResult> {
  const vault = requireVault('applyHostedInboxItems');
  const backup = await exportBackup();
  const inboxItems: HostedMcpInboxItem[] = items.map((item) => ({
    id: item.id,
    kind: item.kind,
    payload: item.payload,
    createdAt: item.createdAt,
  }));
  const merged = mergeMcpWriteInbox({ snapshot: backup.data, items: inboxItems });

  const addedLogSet = new Set(merged.addedFoodLogIds);
  for (const log of merged.nextSnapshot.foodLogs) {
    if (addedLogSet.has(log.id)) await putLocalFoodLog(log);
  }
  const addedCheckinSet = new Set(merged.addedBodyCheckinIds);
  for (const checkin of merged.nextSnapshot.bodyCheckins ?? []) {
    if (addedCheckinSet.has(checkin.id)) await putLocalBodyCheckin(checkin);
  }
  if (merged.addedPantryIds.length > 0) {
    await replaceLocalPantry(merged.nextSnapshot.pantryItems);
  }

  for (const inboxId of merged.appliedInboxIds) {
    await vault.http.deleteMcpInboxItem(inboxId);
  }

  if (merged.appliedInboxIds.length > 0) {
    markSyncPending();
    await syncNow();
  }
  return merged;
}

/** One-tap undo removing every local food log, check-in, and pantry row introduced by a Write Inbox merge. */
export async function undoAppliedHostedInbox(
  merged: Pick<InboxMergeResult, 'addedFoodLogIds' | 'addedBodyCheckinIds' | 'addedPantryIds'>,
): Promise<void> {
  for (const id of merged.addedFoodLogIds) {
    await deleteLocalFoodLog(id);
  }
  for (const id of merged.addedBodyCheckinIds) {
    await deleteLocalBodyCheckin(id);
  }
  if (merged.addedPantryIds.length > 0) {
    const dropIds = new Set(merged.addedPantryIds);
    const currentPantry = await listLocalPantryItems();
    await replaceLocalPantry(currentPantry.filter((item) => !dropIds.has(item.id)));
  }
  markSyncPending();
  await syncNow();
}

/** Dismisses a pending Write Inbox item without merging it. */
export async function dismissHostedInboxItem(itemId: string): Promise<SurfaceRead<boolean>> {
  const vault = requireVault('dismissHostedInboxItem');
  return vault.http.deleteMcpInboxItem(itemId);
}
