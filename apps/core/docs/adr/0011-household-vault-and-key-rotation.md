# ADR-0011: Shared household vault and mandatory key rotation

- **Status:** accepted
- **Date:** 2026-12-21
- **Amends:** `PROTOCOL.md` (adds optional `SYNC_HOUSEHOLDS` endpoint family under `/v1/households`, separate from owner-only `/v1/sync` blobs).
- **Extends:** ADR-0002's asymmetric wrap discipline and ADR-0001's dark-by-default gating.

## Context

Families want a shared kitchen experience: pantry and fridge snapshots, recipes, a shared shopping list, and a household allergy and life-phase matrix so any adult or connected household agent can answer "what can we cook tonight that is safe for everyone at the table?".

Putting household items inside one person's personal diary blob breaks privacy in two directions:

1. Sharing one person's diary DEK exposes their private food logs, weight entries, fasting history, and daily stool, urine, and symptom check-ins to every adult in the household.
2. Creating child login accounts triggers GDPR Art. 8 verifiable parental consent obligations and unnecessary email collection for minors.

## Decision

A household gets its own opaque encrypted blob (`household_blobs`) encrypted under a dedicated **Household DEK** (`H_DEK`), completely separate from every member's personal diary DEK.

1. **Separate key boundary:** Each adult member (up to 6 total members per household) holds an asymmetric wrap of the current `H_DEK` (`household_member_wraps`), using the same X25519/P-256 ECDH + AES-256-GCM construction already proven in ADR-0002. The server stores only ciphertext and wrapped keys; it never sees `H_DEK` in plaintext.
2. **Strict data scope inside the household vault:** The household blob holds ONLY shared kitchen and household records:
   - shared pantry/fridge inventory
   - shared recipes and meal ideas
   - shared shopping list
   - household allergy and life-phase matrix (including parent-owned dependent child profiles)
     Personal food logs, weight logs, fasts, daily stool/urine/symptom check-ins, and personal watch-lists NEVER enter the household blob.
3. **Children are parent-owned dependent profiles, never accounts:** Parents store dependent child names/nicknames and allergy or dietary rules inside the encrypted household blob. Minors do not receive accounts, emails, credentials, or auth sessions, keeping openplate outside GDPR Art. 8 child-account processing.
4. **Mandatory `H_DEK` rotation on adult removal:** Removing an adult member or revoking an invite deletes their wrap row AND requires the remaining adult(s) to push a rotated `keyVersion = current + 1` with fresh wraps for remaining members only and re-encrypted household ciphertext. The server rejects any blob push whose `keyVersion` does not match the household's active `keyVersion`, preventing a removed adult's stale device from writing or reading future updates.
5. **Dark by default:** When `SYNC_HOUSEHOLDS` is unset, every `/v1/households*` route answers the ordinary unknown-path 404 before bearer auth so self-hosters who do not enable households see no extra surface.

## Prohibitions

1. The server MUST NEVER allow a household member to read or write another member's personal `/v1/sync/blob` or `/v1/sync/key-records`.
2. Removing a member MUST increment `key_version` and invalidate the removed member's wrap atomically so they immediately receive 404/403 on all household endpoints.
3. A household MUST NEVER exceed 6 adult members (enforced server-side inside the member-insert transaction).
4. Owner dissolution or ownership transfer MUST be explicit; the last remaining owner cannot orphan a household with active members.
5. No endpoint in `/v1/households` may accept or persist child email addresses or create child rows in `accounts`.
