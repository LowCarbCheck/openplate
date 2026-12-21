/**
 * Public Wave 1 Streamable HTTP MCP endpoint (`/api/mcp`, M7 Spec 04).
 *
 * Zero account required, zero personal data, zero AI model calls. Exposes
 * curated food lookup, meal grounding, and deterministic text-only Label Check
 * so any MCP client (Claude, ChatGPT, Cursor, Goose, OpenClaw) can connect in
 * one click on day 1.
 */
import type { Route } from './+types/api.mcp';
import { DailyCallLimitExceededError } from '#app/lib/food-db-daily-budget';
import { reserveFoodDbCalls } from '#app/lib/food-db-daily-budget.server';
import { foodMatchesRateLimitKey } from '#app/lib/food-matches-rate-limit.server';
import { checkRateLimit, RateLimitExceededError } from '#app/lib/rate-limit.server';
import { foodResolutionOptions, resolveIdentifiedFoods, uncachedNameCount } from '#app/services/food-resolution';
import {
  JSONRPC_INVALID_REQUEST,
  JSONRPC_PARSE_ERROR,
  JSONRPC_RATE_LIMITED,
  MCP_PROTOCOL_VERSION,
  jsonRpcError,
  jsonRpcRequestSchema,
} from '#app/lib/mcp/jsonrpc';
import {
  PUBLIC_MCP_PROMPTS,
  PUBLIC_MCP_SERVER_INFO,
  PUBLIC_MCP_TOOLS,
  handlePublicMcpRequest,
} from '#app/lib/mcp/public-server';

const MCP_RATE_LIMIT_WINDOW_MS = 3 * 60 * 1000;
const MCP_RATE_LIMIT_MAX_REQUESTS = 40;

const MCP_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id',
  'Cache-Control': 'no-store',
};

export async function loader({ request }: Route.LoaderArgs): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: MCP_HEADERS });
  }
  return Response.json(
    {
      serverInfo: PUBLIC_MCP_SERVER_INFO,
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: 'streamable-http',
      auth: 'none',
      tools: PUBLIC_MCP_TOOLS.map((tool) => tool.name),
      prompts: PUBLIC_MCP_PROMPTS.map((prompt) => prompt.name),
    },
    { headers: MCP_HEADERS },
  );
}

export async function action({ request }: Route.ActionArgs): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: MCP_HEADERS });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json(jsonRpcError(null, JSONRPC_PARSE_ERROR, 'Invalid JSON body.'), {
      status: 400,
      headers: MCP_HEADERS,
    });
  }

  const parsed = jsonRpcRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(jsonRpcError(null, JSONRPC_INVALID_REQUEST, 'Invalid JSON-RPC 2.0 request.'), {
      status: 400,
      headers: MCP_HEADERS,
    });
  }

  const rateLimitKey = `mcp:${foodMatchesRateLimitKey(request)}`;
  try {
    checkRateLimit(rateLimitKey, {
      windowMs: MCP_RATE_LIMIT_WINDOW_MS,
      max: MCP_RATE_LIMIT_MAX_REQUESTS,
    });
  } catch (error) {
    if (!(error instanceof RateLimitExceededError)) throw error;
    return Response.json(
      jsonRpcError(parsed.data.id ?? null, JSONRPC_RATE_LIMITED, 'Rate limit exceeded. Try again shortly.', {
        retryAfterMs: error.retryAfterMs,
      }),
      { status: 429, headers: MCP_HEADERS },
    );
  }

  try {
    const response = await handlePublicMcpRequest({
      request: parsed.data,
      resolveFoods: async ({ names, language }) => {
        const options = foodResolutionOptions(language);
        const upstreamCalls = uncachedNameCount([...names], options);
        if (upstreamCalls > 0) {
          reserveFoodDbCalls(upstreamCalls);
        }
        return resolveIdentifiedFoods(
          names.map((name) => ({ name })),
          options,
        );
      },
    });
    if (response === null) {
      return new Response(null, { status: 202, headers: MCP_HEADERS });
    }
    return Response.json(response, { headers: MCP_HEADERS });
  } catch (error) {
    if (error instanceof DailyCallLimitExceededError) {
      return Response.json(
        jsonRpcError(parsed.data.id ?? null, JSONRPC_RATE_LIMITED, 'Food database daily cap reached.', {
          retryAfterMs: error.retryAfterMs,
        }),
        { status: 429, headers: MCP_HEADERS },
      );
    }
    throw error;
  }
}
