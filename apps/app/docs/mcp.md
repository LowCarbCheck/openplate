# openplate MCP Server

openplate is an open, model-agnostic food, pantry, digestion, and personal symptom memory layer for AI agents.

**The quickest way in is the app itself.** Open `/settings/mcp` on your instance. The page shows
numbered steps for Claude Desktop, ChatGPT, Cursor, Goose and OpenClaw, with your instance's own
addresses filled in and a copy button on every block. It needs no account for the public endpoint
and the local bridge. The rest of this page is the reference behind it.

## 1. Public zero-account endpoint (Wave 1)

Connect any Streamable HTTP MCP client directly with no account and no API key:

- Endpoint: `https://app.openplate.de/api/mcp`, or `/api/mcp` on your own instance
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
pnpm --silent --dir apps/app mcp --backup ~/Downloads/openplate-backup.json
```

`--silent` matters. The agent reads the program's output as the protocol, and `pnpm` prints a banner
without it. The bridge runs from a checkout of this repository and needs Node.js 24 and `pnpm`.

Digestion, urine, and personal symptom check-ins are OFF by default. Pass `--include-checkins` only if you want your local agent to read them. The program can add a check-in to the file without the flag.

The program writes what the agent logs into the backup file, never into the app. A food lookup sends the name of the food to the food database (`FOOD_DB_API_URL`, `https://lowcarbcheck.org` by default).

## 3. Hosted MCP on a core server

A web agent cannot run the local bridge. Instead, openplate-core answers it at `POST /mcp`. An
operator enables this with `MCP_ENABLED=true`. The setting is **off by default**. Signed-in
accounts configure their agent view, scoped tokens, and write inbox merge/undo at `/settings/mcp`.

```mermaid
%% alt: The device publishes a readable slice of the diary to openplate-core. An AI agent reads that slice with a scoped token, and what the agent writes waits until the device collects it.
flowchart LR
  device["Your device"] -->|"Agent view, readable"| core["openplate-core"]
  core -->|"Write inbox"| device
  core -->|"answers"| agent["AI agent"]
  agent -->|"scoped token"| core
```

- **The agent view is not encrypted.** The device builds it and the server stores it readable,
  because an agent cannot read ciphertext. The diary key never reaches the server for this.
  Deleting the agent view removes it from the server's database at once.
- **What the agent view always contains.** Meals of the last 30 days (names, amounts, macros), the
  items of the person's own pantry, and the titles and status of experiments.
- **Three parts are a switch, each off by default.** `/settings/mcp` names the fields beside each one.
  - Digestion, urine and symptom check-ins.
  - The family profiles of the family vault: the name, the allergies, whether it is a child, and
    pregnancy or breastfeeding.
  - The shared pantry and the shared recipes of the family vault. The shared pantry then replaces the
    person's own pantry in the copy. The shopping list is never included.
- **A switch takes effect when the person publishes.** The page says so while the published copy and
  the switches differ. A copy from 0.74.0 can hold family profiles that nobody switched on. Its
  switches start off, and publishing again removes the profiles.
- **The copy holds one family vault.** A person who is in several picks one. Every household token of
  that person reads this one, and a new token names it.
- **Each kind of token reads its own part of the agent view.** A personal token reads the meals, the
  experiments and the included check-ins. A household token reads the pantry, and the included family
  profiles and shared recipes.
- **Pantry changes from an agent go into the person's own pantry.** They never change the shared one.
- **Check-ins need two switches.** Digestion, urine and symptom check-ins stay out unless the
  agent view includes them and the token has the `checkins:read` scope.
- **An agent never changes the diary.** What it writes waits in the write inbox, readable on the
  server, until the device collects it.
- **A token is personal or for the household, never both.** The server rejects tokens that mix
  these scopes. An agent reading a shared recipe cannot reach a private diary. The server stores
  a hash of the token and displays the token once.
- **The AI provider receives what the agent reads.** openplate cannot limit what the company that
  runs the agent does with that data. Its privacy rules apply.
- **A new token can only read.** `/settings/mcp` presets `diary:read`. Every other scope is a choice.
- **Every tool call is logged** with the token, the tool, the result and the time. It never logs
  what was read or written.

## 4. Client examples

Cursor reads `~/.cursor/mcp.json`. The first server needs no account. The second one opens your
vault with a token from `/settings/mcp`:

```json
{
  "mcpServers": {
    "openplate-public": {
      "url": "https://app.openplate.de/api/mcp"
    },
    "openplate-vault": {
      "url": "https://core.example.com/mcp",
      "headers": { "Authorization": "Bearer <paste-your-scoped-token>" }
    }
  }
}
```

- **Claude Desktop** adds a remote server under Customize, Connectors, not in a file. A token goes
  into the "Request headers" section, which Claude does not offer to every account yet.
- **ChatGPT** can use the public endpoint only. It cannot send a fixed token.
- **Claude and ChatGPT call the address from their own servers.** The address must use `https` and be
  reachable from the internet. Cursor, Goose and OpenClaw call it from your computer.

## 5. Non-diagnostic boundary

openplate is a personal wellness and food record-keeping tool. Pattern suggestions are framed strictly as "Worth a personal test", 30-day summaries report descriptive counts only, and Label Check never declares a product safe.
