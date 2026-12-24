/**
 * Shared Household Vault storage contract + Drizzle Postgres & in-memory
 * implementations (M7 Spec 03, ADR-0011).
 *
 * Strictly isolated from personal `sync_blobs` and `sync_key_records`.
 * Enforces the 6-member adult cap and atomic `keyVersion` rotation on member
 * removal so a removed adult immediately loses access to future vault updates.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { householdBlobs, householdMembers, households, mcpTokens } from '../db/schema.js';
import { sqlstate } from '../lib/storage-conflict.js';

export const MAX_HOUSEHOLD_MEMBERS = 6;
const POSTGRES_FOREIGN_KEY_VIOLATION_CODE = '23503';

export type HouseholdRole = 'owner' | 'adult';

export interface HouseholdMemberRecord {
  householdId: number;
  accountId: number;
  role: HouseholdRole;
  wrappedHouseholdDek: Uint8Array;
  keyVersion: number;
  recipientKeyFingerprint: string;
  joinedAt: Date;
  updatedAt: Date;
}

export interface HouseholdSummary {
  id: number;
  ownerAccountId: number;
  name: string;
  keyVersion: number;
  maxMembers: number;
  myRole: HouseholdRole;
  myWrappedHouseholdDek: Uint8Array;
  members: Array<{
    accountId: number;
    role: HouseholdRole;
    recipientKeyFingerprint: string;
    keyVersion: number;
    joinedAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface HouseholdBlobRecord {
  householdId: number;
  version: number;
  keyVersion: number;
  envelopeVersion: number;
  ciphertext: Uint8Array;
  sizeBytes: number;
  updatedByAccountId: number | null;
  updatedAt: Date;
}

export interface RotatedMemberWrapInput {
  accountId: number;
  wrappedHouseholdDek: Uint8Array;
  recipientKeyFingerprint: string;
}

export type AddMemberResult =
  | { ok: true; member: HouseholdMemberRecord }
  | { ok: false; reason: 'not-found' | 'forbidden' | 'member-limit-reached' | 'already-member' | 'no-such-account' };

export type RemoveMemberResult =
  | { ok: true; newKeyVersion: number; newBlobVersion: number }
  | { ok: false; reason: 'not-found' | 'forbidden' | 'owner-must-transfer' | 'incomplete-wraps' };

export type PushHouseholdBlobResult =
  | { ok: true; newVersion: number; keyVersion: number }
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'key-rotation-required'; currentKeyVersion: number }
  | { ok: false; reason: 'conflict'; currentVersion: number; currentKeyVersion: number };

export interface HouseholdStore {
  createHousehold(input: {
    ownerAccountId: number;
    name: string;
    wrappedHouseholdDek: Uint8Array;
    recipientKeyFingerprint: string;
    now: Date;
  }): Promise<HouseholdSummary>;
  listHouseholdsForAccount(accountId: number): Promise<HouseholdSummary[]>;
  addAdultMember(input: {
    householdId: number;
    actorAccountId: number;
    memberAccountId: number;
    wrappedHouseholdDek: Uint8Array;
    recipientKeyFingerprint: string;
    now: Date;
  }): Promise<AddMemberResult>;
  removeMemberAndRotate(input: {
    householdId: number;
    actorAccountId: number;
    targetAccountId: number;
    rotatedWraps: readonly RotatedMemberWrapInput[];
    rotatedCiphertext: Uint8Array | null;
    envelopeVersion: number;
    now: Date;
  }): Promise<RemoveMemberResult>;
  transferOwnership(input: {
    householdId: number;
    actorAccountId: number;
    newOwnerAccountId: number;
    now: Date;
  }): Promise<{ ok: true } | { ok: false; reason: 'not-found' | 'forbidden' | 'target-not-member' }>;
  dissolveHousehold(input: {
    householdId: number;
    actorAccountId: number;
  }): Promise<{ ok: true } | { ok: false; reason: 'not-found' | 'forbidden' }>;
  getHouseholdBlob(input: {
    householdId: number;
    actorAccountId: number;
  }): Promise<
    | { ok: true; keyVersion: number; myWrappedHouseholdDek: Uint8Array; blob: HouseholdBlobRecord | null }
    | { ok: false; reason: 'not-found' }
  >;
  pushHouseholdBlob(input: {
    householdId: number;
    actorAccountId: number;
    baseVersion: number;
    keyVersion: number;
    envelopeVersion: number;
    ciphertext: Uint8Array;
    now: Date;
  }): Promise<PushHouseholdBlobResult>;
}

export function createDrizzleHouseholdStore(db: Database): HouseholdStore {
  return {
    async createHousehold(input): Promise<HouseholdSummary> {
      return db.transaction(async (tx) => {
        const [created] = await tx
          .insert(households)
          .values({
            ownerAccountId: input.ownerAccountId,
            name: input.name,
            keyVersion: 1,
            maxMembers: MAX_HOUSEHOLD_MEMBERS,
            createdAt: input.now,
            updatedAt: input.now,
          })
          .returning();
        if (!created) throw new Error('Failed to insert household');

        const [ownerMember] = await tx
          .insert(householdMembers)
          .values({
            householdId: created.id,
            accountId: input.ownerAccountId,
            role: 'owner',
            wrappedHouseholdDek: Buffer.from(input.wrappedHouseholdDek),
            keyVersion: 1,
            recipientKeyFingerprint: input.recipientKeyFingerprint,
            joinedAt: input.now,
            updatedAt: input.now,
          })
          .returning();
        if (!ownerMember) throw new Error('Failed to insert owner member');

        return {
          id: created.id,
          ownerAccountId: created.ownerAccountId,
          name: created.name,
          keyVersion: created.keyVersion,
          maxMembers: created.maxMembers,
          myRole: 'owner',
          myWrappedHouseholdDek: new Uint8Array(ownerMember.wrappedHouseholdDek),
          members: [
            {
              accountId: ownerMember.accountId,
              role: ownerMember.role,
              recipientKeyFingerprint: ownerMember.recipientKeyFingerprint,
              keyVersion: ownerMember.keyVersion,
              joinedAt: ownerMember.joinedAt,
            },
          ],
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
        };
      });
    },

    async listHouseholdsForAccount(accountId: number): Promise<HouseholdSummary[]> {
      const memberships = await db.select().from(householdMembers).where(eq(householdMembers.accountId, accountId));
      const summaries: HouseholdSummary[] = [];
      for (const membership of memberships) {
        const [household] = await db.select().from(households).where(eq(households.id, membership.householdId));
        if (!household) continue;
        const allMembers = await db
          .select()
          .from(householdMembers)
          .where(eq(householdMembers.householdId, household.id));
        summaries.push({
          id: household.id,
          ownerAccountId: household.ownerAccountId,
          name: household.name,
          keyVersion: household.keyVersion,
          maxMembers: household.maxMembers,
          myRole: membership.role,
          myWrappedHouseholdDek: new Uint8Array(membership.wrappedHouseholdDek),
          members: allMembers.map((member) => ({
            accountId: member.accountId,
            role: member.role,
            recipientKeyFingerprint: member.recipientKeyFingerprint,
            keyVersion: member.keyVersion,
            joinedAt: member.joinedAt,
          })),
          createdAt: household.createdAt,
          updatedAt: household.updatedAt,
        });
      }
      return summaries;
    },

    async addAdultMember(input): Promise<AddMemberResult> {
      try {
        return await db.transaction(async (tx) => {
          const [household] = await tx.select().from(households).where(eq(households.id, input.householdId));
          if (!household) return { ok: false, reason: 'not-found' };
          if (household.ownerAccountId !== input.actorAccountId) return { ok: false, reason: 'forbidden' };

          const members = await tx
            .select()
            .from(householdMembers)
            .where(eq(householdMembers.householdId, input.householdId));
          if (members.some((member) => member.accountId === input.memberAccountId)) {
            return { ok: false, reason: 'already-member' };
          }
          if (members.length >= household.maxMembers) {
            return { ok: false, reason: 'member-limit-reached' };
          }

          const [inserted] = await tx
            .insert(householdMembers)
            .values({
              householdId: input.householdId,
              accountId: input.memberAccountId,
              role: 'adult',
              wrappedHouseholdDek: Buffer.from(input.wrappedHouseholdDek),
              keyVersion: household.keyVersion,
              recipientKeyFingerprint: input.recipientKeyFingerprint,
              joinedAt: input.now,
              updatedAt: input.now,
            })
            .returning();
          if (!inserted) throw new Error('Failed to insert household member');

          return {
            ok: true,
            member: {
              householdId: inserted.householdId,
              accountId: inserted.accountId,
              role: inserted.role,
              wrappedHouseholdDek: new Uint8Array(inserted.wrappedHouseholdDek),
              keyVersion: inserted.keyVersion,
              recipientKeyFingerprint: inserted.recipientKeyFingerprint,
              joinedAt: inserted.joinedAt,
              updatedAt: inserted.updatedAt,
            },
          };
        });
      } catch (error) {
        if (sqlstate(error) === POSTGRES_FOREIGN_KEY_VIOLATION_CODE) {
          return { ok: false, reason: 'no-such-account' };
        }
        throw error;
      }
    },

    async removeMemberAndRotate(input): Promise<RemoveMemberResult> {
      return db.transaction(async (tx) => {
        const [household] = await tx.select().from(households).where(eq(households.id, input.householdId));
        if (!household) return { ok: false, reason: 'not-found' };

        const members = await tx
          .select()
          .from(householdMembers)
          .where(eq(householdMembers.householdId, input.householdId));
        const target = members.find((member) => member.accountId === input.targetAccountId);
        if (!target) return { ok: false, reason: 'not-found' };

        const isOwner = household.ownerAccountId === input.actorAccountId;
        const isSelf = input.actorAccountId === input.targetAccountId;
        if (!isOwner && !isSelf) return { ok: false, reason: 'forbidden' };

        const remaining = members.filter((member) => member.accountId !== input.targetAccountId);
        if (target.role === 'owner' && remaining.length > 0) {
          return { ok: false, reason: 'owner-must-transfer' };
        }

        const wrapByAccount = new Map<number, RotatedMemberWrapInput>();
        for (const wrap of input.rotatedWraps) wrapByAccount.set(wrap.accountId, wrap);
        for (const survivor of remaining) {
          if (!wrapByAccount.has(survivor.accountId)) {
            return { ok: false, reason: 'incomplete-wraps' };
          }
        }

        const nextKeyVersion = household.keyVersion + 1;
        await tx
          .delete(householdMembers)
          .where(
            and(
              eq(householdMembers.householdId, input.householdId),
              eq(householdMembers.accountId, input.targetAccountId),
            ),
          );

        // Revoke any active household-scoped MCP tokens held by the removed
        // member for this household in the same transaction.
        await tx
          .update(mcpTokens)
          .set({ revokedAt: input.now })
          .where(
            and(
              eq(mcpTokens.accountId, input.targetAccountId),
              eq(mcpTokens.householdId, input.householdId),
              isNull(mcpTokens.revokedAt),
            ),
          );

        for (const survivor of remaining) {
          const wrap = wrapByAccount.get(survivor.accountId);
          if (wrap === undefined) continue;
          await tx
            .update(householdMembers)
            .set({
              wrappedHouseholdDek: Buffer.from(wrap.wrappedHouseholdDek),
              recipientKeyFingerprint: wrap.recipientKeyFingerprint,
              keyVersion: nextKeyVersion,
              updatedAt: input.now,
            })
            .where(
              and(
                eq(householdMembers.householdId, input.householdId),
                eq(householdMembers.accountId, survivor.accountId),
              ),
            );
        }

        await tx
          .update(households)
          .set({ keyVersion: nextKeyVersion, updatedAt: input.now })
          .where(eq(households.id, input.householdId));

        let nextBlobVersion = 0;
        const [existingBlob] = await tx
          .select()
          .from(householdBlobs)
          .where(eq(householdBlobs.householdId, input.householdId));
        if (input.rotatedCiphertext !== null) {
          nextBlobVersion = (existingBlob?.version ?? 0) + 1;
          if (existingBlob) {
            await tx
              .update(householdBlobs)
              .set({
                version: nextBlobVersion,
                keyVersion: nextKeyVersion,
                envelopeVersion: input.envelopeVersion,
                ciphertext: Buffer.from(input.rotatedCiphertext),
                sizeBytes: input.rotatedCiphertext.byteLength,
                updatedByAccountId: input.actorAccountId,
                updatedAt: input.now,
              })
              .where(eq(householdBlobs.householdId, input.householdId));
          } else {
            await tx.insert(householdBlobs).values({
              householdId: input.householdId,
              version: nextBlobVersion,
              keyVersion: nextKeyVersion,
              envelopeVersion: input.envelopeVersion,
              ciphertext: Buffer.from(input.rotatedCiphertext),
              sizeBytes: input.rotatedCiphertext.byteLength,
              updatedByAccountId: input.actorAccountId,
              updatedAt: input.now,
            });
          }
        } else if (existingBlob) {
          nextBlobVersion = existingBlob.version;
        }

        return { ok: true, newKeyVersion: nextKeyVersion, newBlobVersion: nextBlobVersion };
      });
    },

    async transferOwnership(input) {
      return db.transaction(async (tx) => {
        const [household] = await tx.select().from(households).where(eq(households.id, input.householdId));
        if (!household) return { ok: false, reason: 'not-found' };
        if (household.ownerAccountId !== input.actorAccountId) return { ok: false, reason: 'forbidden' };

        const [target] = await tx
          .select()
          .from(householdMembers)
          .where(
            and(
              eq(householdMembers.householdId, input.householdId),
              eq(householdMembers.accountId, input.newOwnerAccountId),
            ),
          );
        if (!target) return { ok: false, reason: 'target-not-member' };

        await tx
          .update(householdMembers)
          .set({ role: 'adult', updatedAt: input.now })
          .where(
            and(
              eq(householdMembers.householdId, input.householdId),
              eq(householdMembers.accountId, input.actorAccountId),
            ),
          );
        await tx
          .update(householdMembers)
          .set({ role: 'owner', updatedAt: input.now })
          .where(
            and(
              eq(householdMembers.householdId, input.householdId),
              eq(householdMembers.accountId, input.newOwnerAccountId),
            ),
          );
        await tx
          .update(households)
          .set({ ownerAccountId: input.newOwnerAccountId, updatedAt: input.now })
          .where(eq(households.id, input.householdId));
        return { ok: true };
      });
    },

    async dissolveHousehold(input) {
      const [household] = await db.select().from(households).where(eq(households.id, input.householdId));
      if (!household) return { ok: false, reason: 'not-found' };
      if (household.ownerAccountId !== input.actorAccountId) return { ok: false, reason: 'forbidden' };
      await db.delete(households).where(eq(households.id, input.householdId));
      return { ok: true };
    },

    async getHouseholdBlob(input) {
      const [membership] = await db
        .select()
        .from(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, input.householdId),
            eq(householdMembers.accountId, input.actorAccountId),
          ),
        );
      if (!membership) return { ok: false, reason: 'not-found' };

      const [household] = await db.select().from(households).where(eq(households.id, input.householdId));
      if (!household) return { ok: false, reason: 'not-found' };

      const [blob] = await db.select().from(householdBlobs).where(eq(householdBlobs.householdId, input.householdId));

      return {
        ok: true,
        keyVersion: household.keyVersion,
        myWrappedHouseholdDek: new Uint8Array(membership.wrappedHouseholdDek),
        blob: blob
          ? {
              householdId: blob.householdId,
              version: blob.version,
              keyVersion: blob.keyVersion,
              envelopeVersion: blob.envelopeVersion,
              ciphertext: new Uint8Array(blob.ciphertext),
              sizeBytes: blob.sizeBytes,
              updatedByAccountId: blob.updatedByAccountId,
              updatedAt: blob.updatedAt,
            }
          : null,
      };
    },

    async pushHouseholdBlob(input): Promise<PushHouseholdBlobResult> {
      return db.transaction(async (tx) => {
        const [membership] = await tx
          .select()
          .from(householdMembers)
          .where(
            and(
              eq(householdMembers.householdId, input.householdId),
              eq(householdMembers.accountId, input.actorAccountId),
            ),
          );
        if (!membership) return { ok: false, reason: 'not-found' };

        const [household] = await tx.select().from(households).where(eq(households.id, input.householdId));
        if (!household) return { ok: false, reason: 'not-found' };

        if (input.keyVersion !== household.keyVersion) {
          return { ok: false, reason: 'key-rotation-required', currentKeyVersion: household.keyVersion };
        }

        const [existing] = await tx
          .select()
          .from(householdBlobs)
          .where(eq(householdBlobs.householdId, input.householdId));
        const currentVersion = existing?.version ?? 0;
        if (input.baseVersion !== currentVersion) {
          return {
            ok: false,
            reason: 'conflict',
            currentVersion,
            currentKeyVersion: household.keyVersion,
          };
        }

        const nextVersion = currentVersion + 1;
        if (existing) {
          await tx
            .update(householdBlobs)
            .set({
              version: nextVersion,
              keyVersion: household.keyVersion,
              envelopeVersion: input.envelopeVersion,
              ciphertext: Buffer.from(input.ciphertext),
              sizeBytes: input.ciphertext.byteLength,
              updatedByAccountId: input.actorAccountId,
              updatedAt: input.now,
            })
            .where(eq(householdBlobs.householdId, input.householdId));
        } else {
          await tx.insert(householdBlobs).values({
            householdId: input.householdId,
            version: nextVersion,
            keyVersion: household.keyVersion,
            envelopeVersion: input.envelopeVersion,
            ciphertext: Buffer.from(input.ciphertext),
            sizeBytes: input.ciphertext.byteLength,
            updatedByAccountId: input.actorAccountId,
            updatedAt: input.now,
          });
        }

        return { ok: true, newVersion: nextVersion, keyVersion: household.keyVersion };
      });
    },
  };
}

interface StoredHousehold {
  id: number;
  ownerAccountId: number;
  name: string;
  keyVersion: number;
  maxMembers: number;
  createdAt: Date;
  updatedAt: Date;
  members: Map<number, HouseholdMemberRecord>;
  blob: HouseholdBlobRecord | null;
}

function toInMemoryHouseholdSummary(row: StoredHousehold, viewerAccountId: number): HouseholdSummary {
  const mine = row.members.get(viewerAccountId);
  if (!mine) throw new Error('Viewer is not a member');
  return {
    id: row.id,
    ownerAccountId: row.ownerAccountId,
    name: row.name,
    keyVersion: row.keyVersion,
    maxMembers: row.maxMembers,
    myRole: mine.role,
    myWrappedHouseholdDek: new Uint8Array(mine.wrappedHouseholdDek),
    members: [...row.members.values()].map((member) => ({
      accountId: member.accountId,
      role: member.role,
      recipientKeyFingerprint: member.recipientKeyFingerprint,
      keyVersion: member.keyVersion,
      joinedAt: member.joinedAt,
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Deterministic in-memory `HouseholdStore` for fast HTTP/unit verification without Postgres. */
export function createInMemoryHouseholdStore(): HouseholdStore {
  let nextId = 1;
  const rows = new Map<number, StoredHousehold>();

  return {
    async createHousehold(input) {
      const id = nextId;
      nextId += 1;
      const ownerRecord: HouseholdMemberRecord = {
        householdId: id,
        accountId: input.ownerAccountId,
        role: 'owner',
        wrappedHouseholdDek: new Uint8Array(input.wrappedHouseholdDek),
        keyVersion: 1,
        recipientKeyFingerprint: input.recipientKeyFingerprint,
        joinedAt: input.now,
        updatedAt: input.now,
      };
      const row: StoredHousehold = {
        id,
        ownerAccountId: input.ownerAccountId,
        name: input.name,
        keyVersion: 1,
        maxMembers: MAX_HOUSEHOLD_MEMBERS,
        createdAt: input.now,
        updatedAt: input.now,
        members: new Map([[input.ownerAccountId, ownerRecord]]),
        blob: null,
      };
      rows.set(id, row);
      return toInMemoryHouseholdSummary(row, input.ownerAccountId);
    },

    async listHouseholdsForAccount(accountId) {
      const list: HouseholdSummary[] = [];
      for (const row of rows.values()) {
        if (row.members.has(accountId)) list.push(toInMemoryHouseholdSummary(row, accountId));
      }
      return list;
    },

    async addAdultMember(input) {
      const row = rows.get(input.householdId);
      if (!row) return { ok: false, reason: 'not-found' };
      if (row.ownerAccountId !== input.actorAccountId) return { ok: false, reason: 'forbidden' };
      if (row.members.has(input.memberAccountId)) return { ok: false, reason: 'already-member' };
      if (row.members.size >= row.maxMembers) return { ok: false, reason: 'member-limit-reached' };
      const member: HouseholdMemberRecord = {
        householdId: row.id,
        accountId: input.memberAccountId,
        role: 'adult',
        wrappedHouseholdDek: new Uint8Array(input.wrappedHouseholdDek),
        keyVersion: row.keyVersion,
        recipientKeyFingerprint: input.recipientKeyFingerprint,
        joinedAt: input.now,
        updatedAt: input.now,
      };
      row.members.set(input.memberAccountId, member);
      return { ok: true, member };
    },

    async removeMemberAndRotate(input) {
      const row = rows.get(input.householdId);
      if (!row) return { ok: false, reason: 'not-found' };
      const target = row.members.get(input.targetAccountId);
      if (!target) return { ok: false, reason: 'not-found' };
      const isOwner = row.ownerAccountId === input.actorAccountId;
      const isSelf = input.actorAccountId === input.targetAccountId;
      if (!isOwner && !isSelf) return { ok: false, reason: 'forbidden' };
      const remaining = [...row.members.values()].filter((m) => m.accountId !== input.targetAccountId);
      if (target.role === 'owner' && remaining.length > 0) return { ok: false, reason: 'owner-must-transfer' };

      const wrapByAccount = new Map<number, RotatedMemberWrapInput>();
      for (const wrap of input.rotatedWraps) wrapByAccount.set(wrap.accountId, wrap);
      for (const survivor of remaining) {
        if (!wrapByAccount.has(survivor.accountId)) return { ok: false, reason: 'incomplete-wraps' };
      }

      row.members.delete(input.targetAccountId);
      row.keyVersion += 1;
      row.updatedAt = input.now;
      for (const survivor of remaining) {
        const wrap = wrapByAccount.get(survivor.accountId);
        if (!wrap) continue;
        row.members.set(survivor.accountId, {
          ...survivor,
          wrappedHouseholdDek: new Uint8Array(wrap.wrappedHouseholdDek),
          recipientKeyFingerprint: wrap.recipientKeyFingerprint,
          keyVersion: row.keyVersion,
          updatedAt: input.now,
        });
      }

      let nextBlobVersion = row.blob?.version ?? 0;
      if (input.rotatedCiphertext !== null) {
        nextBlobVersion += 1;
        row.blob = {
          householdId: row.id,
          version: nextBlobVersion,
          keyVersion: row.keyVersion,
          envelopeVersion: input.envelopeVersion,
          ciphertext: new Uint8Array(input.rotatedCiphertext),
          sizeBytes: input.rotatedCiphertext.byteLength,
          updatedByAccountId: input.actorAccountId,
          updatedAt: input.now,
        };
      }
      return { ok: true, newKeyVersion: row.keyVersion, newBlobVersion: nextBlobVersion };
    },

    async transferOwnership(input) {
      const row = rows.get(input.householdId);
      if (!row) return { ok: false, reason: 'not-found' };
      if (row.ownerAccountId !== input.actorAccountId) return { ok: false, reason: 'forbidden' };
      const target = row.members.get(input.newOwnerAccountId);
      if (!target) return { ok: false, reason: 'target-not-member' };
      const currentOwner = row.members.get(input.actorAccountId);
      if (currentOwner) {
        row.members.set(input.actorAccountId, { ...currentOwner, role: 'adult', updatedAt: input.now });
      }
      row.members.set(input.newOwnerAccountId, { ...target, role: 'owner', updatedAt: input.now });
      row.ownerAccountId = input.newOwnerAccountId;
      row.updatedAt = input.now;
      return { ok: true };
    },

    async dissolveHousehold(input) {
      const row = rows.get(input.householdId);
      if (!row) return { ok: false, reason: 'not-found' };
      if (row.ownerAccountId !== input.actorAccountId) return { ok: false, reason: 'forbidden' };
      rows.delete(input.householdId);
      return { ok: true };
    },

    async getHouseholdBlob(input) {
      const row = rows.get(input.householdId);
      if (!row) return { ok: false, reason: 'not-found' };
      const member = row.members.get(input.actorAccountId);
      if (!member) return { ok: false, reason: 'not-found' };
      return {
        ok: true,
        keyVersion: row.keyVersion,
        myWrappedHouseholdDek: new Uint8Array(member.wrappedHouseholdDek),
        blob: row.blob ? { ...row.blob, ciphertext: new Uint8Array(row.blob.ciphertext) } : null,
      };
    },

    async pushHouseholdBlob(input) {
      const row = rows.get(input.householdId);
      if (!row || !row.members.has(input.actorAccountId)) return { ok: false, reason: 'not-found' };
      if (input.keyVersion !== row.keyVersion) {
        return { ok: false, reason: 'key-rotation-required', currentKeyVersion: row.keyVersion };
      }
      const currentVersion = row.blob?.version ?? 0;
      if (input.baseVersion !== currentVersion) {
        return { ok: false, reason: 'conflict', currentVersion, currentKeyVersion: row.keyVersion };
      }
      const nextVersion = currentVersion + 1;
      row.blob = {
        householdId: row.id,
        version: nextVersion,
        keyVersion: row.keyVersion,
        envelopeVersion: input.envelopeVersion,
        ciphertext: new Uint8Array(input.ciphertext),
        sizeBytes: input.ciphertext.byteLength,
        updatedByAccountId: input.actorAccountId,
        updatedAt: input.now,
      };
      return { ok: true, newVersion: nextVersion, keyVersion: row.keyVersion };
    },
  };
}
