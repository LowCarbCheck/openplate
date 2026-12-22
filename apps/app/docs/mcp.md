# openplate MCP Server

openplate is an open, model-agnostic food, pantry, digestion, and personal symptom memory layer for AI agents.

## 1. Public zero-account endpoint (Wave 1)

Connect any Streamable HTTP MCP client directly with no account and no API key:

- Endpoint: `https://app.openplate.de/api/mcp`
- Tools:
  - `lookup_food`: curated per-100g nutrition and source attribution
  - `ground_meal`: scale a list of `{ name, grams }` items against the curated food database
  - `check_label_text`: deterministic EU-14 allergen, life-phase, and watch-list ingredient check (text only, two-state verdict, never returns a "safe" badge)
- Prompts:
  - `ground-meal-from-photo`
  - `check-ingredients-label`

## 2. Local zero-knowledge MCP bridge (Wave 1)

Run locally against an exported openplate JSON backup file so personal food logs, pantry items, and opted-in check-ins never leave your machine in plaintext:

```bash
pnpm --dir apps/app mcp --backup ~/Downloads/openplate-backup.json
```

Digestion, urine, and personal symptom check-ins are OFF by default. Pass `--include-checkins` only if you want your local agent to read them.

## 3. Hosted MCP on a core server

A web agent cannot run the local bridge. Instead, openplate-core answers it at `POST /mcp`. An
operator enables this with `MCP_ENABLED=true`. The setting is **off by default**. The server
side is in place, but the app has no screen for it yet. Nobody can publish a diary from the app
today.

```mermaid
%% alt: The device publishes a readable slice of the diary to openplate-core. An AI agent reads that slice with a scoped token, and what the agent writes waits until the device collects it.
flowchart LR
  device["Your device"] -->|"Agent View, readable"| core["openplate-core"]
  core -->|"Write Inbox"| device
  core -->|"answers"| agent["AI agent"]
  agent -->|"scoped token"| core
```

- **The Agent View is not encrypted.** The device builds it from the chosen diary parts. The
  server stores it readable, because an agent cannot read ciphertext. The diary key never reaches
  the server for this. Deleting the Agent View removes it from the server's database at once.
- **Check-ins need two switches.** Digestion, urine and symptom check-ins stay out unless the
  Agent View includes them and the token has the `checkins:read` scope.
- **An agent never changes the diary.** What it writes waits in the Write Inbox, readable on the
  server, until the device collects it.
- **A token is personal or for the household, never both.** The server rejects tokens that mix
  these scopes. An agent reading a shared recipe cannot reach a private diary. The server stores
  a hash of the token and displays the token once.
- **Every tool call is logged** with the token, the tool, the result and the time. It never logs
  what was read or written.

## 4. Claude Desktop / Cursor config example

```json
{
  "mcpServers": {
    "openplate-public": {
      "url": "https://app.openplate.de/api/mcp"
    }
  }
}
```

## 5. Non-diagnostic boundary

openplate is a personal wellness and food record-keeping tool. Pattern suggestions are framed strictly as "Worth a personal test", 30-day summaries report descriptive counts only, and Label Check never declares a product safe.
