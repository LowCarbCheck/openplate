# ADR-0012: Hosted MCP Agent View and Write Inbox

- **Status:** accepted
- **Date:** 2026-12-21
- **Amends:** `PROTOCOL.md` (adds optional `MCP_ENABLED` surface under `/v1/mcp/*` and Streamable HTTP `POST /mcp`).
- **Discloses:** Plaintext reading of the opted-in Agent View slice by the hosted MCP process (explicitly recorded in DPIA and Art. 9 consent).

## Context

Web and mobile AI clients (Claude.ai Connectors, ChatGPT Apps, Gemini extensions, mobile assistants) cannot run a local stdio subprocess on a user's machine; they require a hosted Streamable HTTP MCP endpoint authenticated by OAuth or scoped bearer tokens.

A zero-knowledge server holding only ciphertext cannot answer `get_pantry` or `get_food_log` for a remote MCP client without plaintext access to whatever data the agent is permitted to read. Pretending hosted MCP is "zero-knowledge" would be dishonest.

## Decision

Hosted MCP is strictly opt-in and uses a **two-lane split** that keeps the user's master diary DEK off the MCP server at all times:

1. **Opted-in Agent View (`mcp_agent_views`):** When a user enables hosted MCP in the app, the client device explicitly builds and pushes a curated, bounded JSON projection (`PUT /v1/mcp/agent-view`) containing ONLY the categories the user switched on (for example recent meals, pantry items, targets, allergies, active experiments).
   - **Plaintext disclosure:** Hosted MCP reads this Agent View in plaintext to answer authorized MCP tool calls. This is stated plainly in this ADR, the privacy notice, the DPIA (`openplate-billing/legal/dpia.md`), and the Art. 9 consent prompt before enabling hosted MCP.
   - **Digestion, urine, and symptom check-ins are OFF by default:** The app omits `bodyCheckins` from the Agent View unless the user flips an explicit second switch ("Share digestion and symptom check-ins with connected AI agents").
   - **Master diary DEK never touches MCP:** The user's personal sync DEK and full encrypted diary blob are never unwrapped by or shared with the MCP server. Deleting the Agent View (`DELETE /v1/mcp/agent-view`) removes all server-side plaintext immediately.
2. **Server-side Write Inbox (`mcp_write_inbox`):** When an authorized agent calls a write tool (`log_meal`, `log_body_checkin`, `update_pantry`, `log_experiment_day`), hosted MCP validates the payload against strict JSON schemas and appends a pending item to `mcp_write_inbox`. The user's app pulls and merges inbox items into the local TinyBase store on next open (with one-tap undo) and acknowledges (`DELETE /v1/mcp/inbox/:id`). Hosted MCP NEVER mutates `/v1/sync/blob`.
3. **Hard scope isolation (anti prompt-injection boundary):** Every hosted MCP token carries explicit scopes from two mutually exclusive families:
   - **Personal scopes:** `diary:read`, `diary:write`, `checkins:read`, `checkins:write`, `experiments:read`, `experiments:write`
   - **Household scopes:** `pantry:read`, `pantry:write`, `recipes:read`, `household:read`
     Token issuance and request authorization HARD-REJECT any token that combines a household scope with a personal scope (`400 scope-mix-forbidden`). An agent reading a shared household recipe or grocery note contributed by another adult can therefore never exfiltrate a member's private diary or stool/symptom check-ins in the same session.
4. **Dark by default:** When `MCP_ENABLED` is unset, `/v1/mcp/*` and `/mcp` answer the ordinary unknown-path 404 before bearer auth.

## Prohibitions

1. Hosted MCP MUST NEVER receive, store, or unwrap a user's personal sync DEK or household DEK.
2. Hosted MCP MUST NEVER issue or accept a token containing both a personal scope and a household scope.
3. Hosted MCP MUST NEVER return `bodyCheckins` unless both the Agent View contains them AND the token carries `checkins:read`.
4. Hosted MCP MUST NEVER write directly to `sync_blobs` or `household_blobs`; all agent writes land in `mcp_write_inbox` for client merge with undo.
5. Every hosted MCP tool call MUST write an audit entry (account, token id, tool name, scope class, timestamp; never raw sensitive body notes) visible to the user so any token can be revoked in one tap.
