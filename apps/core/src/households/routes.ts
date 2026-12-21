/**
 * Shared Household Vault Express routes (`/v1/households/*`, M7 Spec 03, ADR-0011).
 *
 * Dark by default (`SYNC_HOUSEHOLDS` unset -> 404 terminator mounted before
 * bearer auth in `create-app.ts`). Never touches personal `/v1/sync` blobs or
 * key records. Enforces 6-member adult cap and mandatory `H_DEK` rotation on
 * adult removal.
 */
import express from 'express';
import type { Express, RequestHandler } from 'express';
import { MAX_BLOB_BYTES } from '../protocol.js';
import {
  asArray,
  asNumber,
  asObject,
  asPositiveInteger,
  asString,
  asTrimmedString,
  type JsonValue,
} from '../lib/json.js';
import { asyncHandler } from '../server/async-handler.js';
import { getRequestSession } from '../server/bearer-auth.js';
import { SHARE_WRAPPED_DEK_BYTES } from '../server/share-routes.js';
import type { HouseholdStore, RotatedMemberWrapInput } from './store.js';

export const HOUSEHOLDS_API_PREFIX = '/v1/households';
const HOUSEHOLD_META_BODY_LIMIT = 16 * 1024;
const HOUSEHOLD_BLOB_BODY_LIMIT = Math.ceil((MAX_BLOB_BYTES * 4) / 3) + 16_384;
const MAX_HOUSEHOLD_NAME_CHARS = 80;
const MAX_FINGERPRINT_CHARS = 128;

export interface HouseholdRoutesOptions {
  store: HouseholdStore;
  requireAuth: RequestHandler;
  requireConsent: RequestHandler;
  now: () => Date;
}

function parsePositiveId(raw: string | undefined): number | null {
  if (raw === undefined || !/^[1-9][0-9]{0,9}$/.test(raw)) return null;
  return Number(raw);
}

function parseWrappedKey(value: JsonValue | undefined): Uint8Array | null {
  const encoded = asString(value);
  if (encoded === null) return null;
  const bytes = new Uint8Array(Buffer.from(encoded, 'base64'));
  return bytes.byteLength === SHARE_WRAPPED_DEK_BYTES ? bytes : null;
}

function parseFingerprint(value: JsonValue | undefined): string | null {
  const trimmed = asTrimmedString(value);
  if (trimmed === null || trimmed.length > MAX_FINGERPRINT_CHARS) return null;
  return trimmed;
}

function parseCiphertext(value: JsonValue | undefined): Uint8Array | null {
  const encoded = asString(value);
  if (encoded === null) return null;
  return new Uint8Array(Buffer.from(encoded, 'base64'));
}

function parseRotatedWraps(value: JsonValue | undefined): RotatedMemberWrapInput[] | null {
  const items = asArray(value);
  if (items === null) return null;
  const out: RotatedMemberWrapInput[] = [];
  for (const item of items) {
    const obj = asObject(item);
    if (obj === null) return null;
    const accountId = asPositiveInteger(obj.accountId);
    const wrappedHouseholdDek = parseWrappedKey(obj.wrappedHouseholdDek);
    const recipientKeyFingerprint = parseFingerprint(obj.recipientKeyFingerprint);
    if (accountId === null || wrappedHouseholdDek === null || recipientKeyFingerprint === null) return null;
    out.push({ accountId, wrappedHouseholdDek, recipientKeyFingerprint });
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

export function registerHouseholdRoutes(app: Express, options: HouseholdRoutesOptions): void {
  const router = express.Router();
  const parseMetaJson = express.json({ limit: HOUSEHOLD_META_BODY_LIMIT });
  const parseBlobJson = express.json({ limit: HOUSEHOLD_BLOB_BODY_LIMIT });

  router.post(
    HOUSEHOLDS_API_PREFIX,
    options.requireAuth,
    options.requireConsent,
    parseMetaJson,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const body = asObject(req.body) ?? {};
      const name = asTrimmedString(body.name);
      const wrappedHouseholdDek = parseWrappedKey(body.wrappedHouseholdDek);
      const recipientKeyFingerprint = parseFingerprint(body.recipientKeyFingerprint);
      if (
        name === null ||
        name.length > MAX_HOUSEHOLD_NAME_CHARS ||
        wrappedHouseholdDek === null ||
        recipientKeyFingerprint === null
      ) {
        res.status(400).json({ error: 'invalid request body' });
        return;
      }

      const created = await options.store.createHousehold({
        ownerAccountId: session.accountId,
        name,
        wrappedHouseholdDek,
        recipientKeyFingerprint,
        now: options.now(),
      });
      res.status(201).json({
        id: created.id,
        ownerAccountId: created.ownerAccountId,
        name: created.name,
        keyVersion: created.keyVersion,
        maxMembers: created.maxMembers,
        myRole: created.myRole,
        myWrappedHouseholdDek: toBase64(created.myWrappedHouseholdDek),
        members: created.members.map((m) => ({
          accountId: m.accountId,
          role: m.role,
          recipientKeyFingerprint: m.recipientKeyFingerprint,
          keyVersion: m.keyVersion,
          joinedAt: m.joinedAt.toISOString(),
        })),
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      });
    }),
  );

  router.get(
    HOUSEHOLDS_API_PREFIX,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const list = await options.store.listHouseholdsForAccount(session.accountId);
      res.status(200).json({
        households: list.map((item) => ({
          id: item.id,
          ownerAccountId: item.ownerAccountId,
          name: item.name,
          keyVersion: item.keyVersion,
          maxMembers: item.maxMembers,
          myRole: item.myRole,
          myWrappedHouseholdDek: toBase64(item.myWrappedHouseholdDek),
          members: item.members.map((m) => ({
            accountId: m.accountId,
            role: m.role,
            recipientKeyFingerprint: m.recipientKeyFingerprint,
            keyVersion: m.keyVersion,
            joinedAt: m.joinedAt.toISOString(),
          })),
          createdAt: item.createdAt.toISOString(),
          updatedAt: item.updatedAt.toISOString(),
        })),
      });
    }),
  );

  router.post(
    `${HOUSEHOLDS_API_PREFIX}/:id/members`,
    options.requireAuth,
    options.requireConsent,
    parseMetaJson,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const householdId = parsePositiveId(asString(req.params.id) ?? undefined);
      const body = asObject(req.body) ?? {};
      const memberAccountId = asPositiveInteger(body.accountId);
      const wrappedHouseholdDek = parseWrappedKey(body.wrappedHouseholdDek);
      const recipientKeyFingerprint = parseFingerprint(body.recipientKeyFingerprint);
      if (
        householdId === null ||
        memberAccountId === null ||
        wrappedHouseholdDek === null ||
        recipientKeyFingerprint === null
      ) {
        res.status(400).json({ error: 'invalid request body' });
        return;
      }

      const result = await options.store.addAdultMember({
        householdId,
        actorAccountId: session.accountId,
        memberAccountId,
        wrappedHouseholdDek,
        recipientKeyFingerprint,
        now: options.now(),
      });
      if (!result.ok) {
        if (result.reason === 'not-found' || result.reason === 'no-such-account') {
          res.status(404).json({ error: 'no such household' });
          return;
        }
        if (result.reason === 'forbidden') {
          res.status(403).json({ error: 'only the household owner may add members' });
          return;
        }
        res.status(409).json({ error: result.reason });
        return;
      }
      res.status(201).json({
        householdId: result.member.householdId,
        accountId: result.member.accountId,
        role: result.member.role,
        keyVersion: result.member.keyVersion,
        recipientKeyFingerprint: result.member.recipientKeyFingerprint,
        joinedAt: result.member.joinedAt.toISOString(),
      });
    }),
  );

  router.delete(
    `${HOUSEHOLDS_API_PREFIX}/:id/members/:accountId`,
    options.requireAuth,
    options.requireConsent,
    parseBlobJson,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const householdId = parsePositiveId(asString(req.params.id) ?? undefined);
      const targetAccountId = parsePositiveId(asString(req.params.accountId) ?? undefined);
      const body = asObject(req.body) ?? {};
      const rotatedWraps = parseRotatedWraps(body.rotatedWraps);
      const envelopeVersion = asPositiveInteger(body.envelopeVersion) ?? 1;
      const rotatedCiphertext =
        body.rotatedCiphertext === undefined || body.rotatedCiphertext === null
          ? null
          : parseCiphertext(body.rotatedCiphertext);
      if (
        householdId === null ||
        targetAccountId === null ||
        rotatedWraps === null ||
        (body.rotatedCiphertext !== undefined && body.rotatedCiphertext !== null && rotatedCiphertext === null)
      ) {
        res.status(400).json({ error: 'invalid request body' });
        return;
      }
      if (rotatedCiphertext !== null && rotatedCiphertext.byteLength > MAX_BLOB_BYTES) {
        res.status(413).json({ error: `blob exceeds the maximum of ${MAX_BLOB_BYTES} bytes` });
        return;
      }

      const result = await options.store.removeMemberAndRotate({
        householdId,
        actorAccountId: session.accountId,
        targetAccountId,
        rotatedWraps,
        rotatedCiphertext,
        envelopeVersion,
        now: options.now(),
      });
      if (!result.ok) {
        if (result.reason === 'not-found') {
          res.status(404).json({ error: 'no such household' });
          return;
        }
        if (result.reason === 'forbidden') {
          res.status(403).json({ error: 'forbidden' });
          return;
        }
        res.status(409).json({ error: result.reason });
        return;
      }
      res.status(200).json({
        newKeyVersion: result.newKeyVersion,
        newBlobVersion: result.newBlobVersion,
      });
    }),
  );

  router.post(
    `${HOUSEHOLDS_API_PREFIX}/:id/transfer`,
    options.requireAuth,
    options.requireConsent,
    parseMetaJson,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const householdId = parsePositiveId(asString(req.params.id) ?? undefined);
      const body = asObject(req.body) ?? {};
      const newOwnerAccountId = asPositiveInteger(body.newOwnerAccountId);
      if (householdId === null || newOwnerAccountId === null) {
        res.status(400).json({ error: 'invalid request body' });
        return;
      }
      const result = await options.store.transferOwnership({
        householdId,
        actorAccountId: session.accountId,
        newOwnerAccountId,
        now: options.now(),
      });
      if (!result.ok) {
        if (result.reason === 'not-found') {
          res.status(404).json({ error: 'no such household' });
          return;
        }
        if (result.reason === 'forbidden') {
          res.status(403).json({ error: 'forbidden' });
          return;
        }
        res.status(409).json({ error: result.reason });
        return;
      }
      res.status(200).json({ ownerAccountId: newOwnerAccountId });
    }),
  );

  router.delete(
    `${HOUSEHOLDS_API_PREFIX}/:id`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const householdId = parsePositiveId(asString(req.params.id) ?? undefined);
      if (householdId === null) {
        res.status(400).json({ error: 'invalid household id' });
        return;
      }
      const result = await options.store.dissolveHousehold({
        householdId,
        actorAccountId: session.accountId,
      });
      if (!result.ok) {
        if (result.reason === 'not-found') {
          res.status(404).json({ error: 'no such household' });
          return;
        }
        res.status(403).json({ error: 'forbidden' });
        return;
      }
      res.status(204).end();
    }),
  );

  router.get(
    `${HOUSEHOLDS_API_PREFIX}/:id/blob`,
    options.requireAuth,
    options.requireConsent,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const householdId = parsePositiveId(asString(req.params.id) ?? undefined);
      if (householdId === null) {
        res.status(400).json({ error: 'invalid household id' });
        return;
      }
      const result = await options.store.getHouseholdBlob({
        householdId,
        actorAccountId: session.accountId,
      });
      if (!result.ok) {
        res.status(404).json({ error: 'no such household' });
        return;
      }
      res.status(200).json({
        keyVersion: result.keyVersion,
        myWrappedHouseholdDek: toBase64(result.myWrappedHouseholdDek),
        blob: result.blob
          ? {
              version: result.blob.version,
              keyVersion: result.blob.keyVersion,
              envelopeVersion: result.blob.envelopeVersion,
              ciphertext: toBase64(result.blob.ciphertext),
              sizeBytes: result.blob.sizeBytes,
              updatedAt: result.blob.updatedAt.toISOString(),
            }
          : null,
      });
    }),
  );

  router.post(
    `${HOUSEHOLDS_API_PREFIX}/:id/blob`,
    options.requireAuth,
    options.requireConsent,
    parseBlobJson,
    asyncHandler(async (req, res) => {
      const session = getRequestSession(req);
      if (session === null) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      const householdId = parsePositiveId(asString(req.params.id) ?? undefined);
      const body = asObject(req.body) ?? {};
      const baseVersion = asNumber(body.baseVersion);
      const keyVersion = asPositiveInteger(body.keyVersion);
      const envelopeVersion = asPositiveInteger(body.envelopeVersion);
      const ciphertext = parseCiphertext(body.ciphertext);
      if (
        householdId === null ||
        baseVersion === null ||
        !Number.isInteger(baseVersion) ||
        baseVersion < 0 ||
        keyVersion === null ||
        envelopeVersion === null ||
        ciphertext === null
      ) {
        res.status(400).json({ error: 'invalid request body' });
        return;
      }
      if (ciphertext.byteLength > MAX_BLOB_BYTES) {
        res.status(413).json({ error: `blob exceeds the maximum of ${MAX_BLOB_BYTES} bytes` });
        return;
      }
      const result = await options.store.pushHouseholdBlob({
        householdId,
        actorAccountId: session.accountId,
        baseVersion,
        keyVersion,
        envelopeVersion,
        ciphertext,
        now: options.now(),
      });
      if (!result.ok) {
        if (result.reason === 'not-found') {
          res.status(404).json({ error: 'no such household' });
          return;
        }
        if (result.reason === 'key-rotation-required') {
          res.status(409).json({
            error: 'key-rotation-required',
            currentKeyVersion: result.currentKeyVersion,
          });
          return;
        }
        res.status(409).json({
          error: 'conflict',
          currentVersion: result.currentVersion,
          currentKeyVersion: result.currentKeyVersion,
        });
        return;
      }
      res.status(200).json({
        newVersion: result.newVersion,
        keyVersion: result.keyVersion,
      });
    }),
  );

  app.use(router);
}
