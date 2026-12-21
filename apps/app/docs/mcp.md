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

## 3. Claude Desktop / Cursor config example

```json
{
  "mcpServers": {
    "openplate-public": {
      "url": "https://app.openplate.de/api/mcp"
    }
  }
}
```

## 4. Non-diagnostic boundary

openplate is a personal wellness and food record-keeping tool. Pattern suggestions are framed strictly as "Worth a personal test", 30-day summaries report descriptive counts only, and Label Check never declares a product safe.
