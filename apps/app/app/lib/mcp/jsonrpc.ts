/**
 * Minimal JSON-RPC 2.0 and Model Context Protocol (MCP) wire helpers
 * shared by the Wave 1 public HTTP MCP endpoint (`/api/mcp`) and the
 * local zero-knowledge stdio MCP bridge (`scripts/mcp-bridge.ts`).
 */
import { z } from 'zod';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue | undefined;
}

export type JsonRpcId = string | number | null;

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const jsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), jsonValueSchema);

export const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: jsonObjectSchema.optional(),
});

export type JsonRpcRequest = z.infer<typeof jsonRpcRequestSchema>;

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: JsonValue;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result: object;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
}

export interface McpPromptArgument {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
}

export interface McpPromptDefinition {
  readonly name: string;
  readonly description: string;
  readonly arguments: readonly McpPromptArgument[];
}

export interface McpToolCallResult {
  content: ReadonlyArray<{ readonly type: 'text'; readonly text: string }>;
  structuredContent?: object;
  isError?: boolean;
}

export interface McpPromptResult {
  readonly description: string;
  readonly messages: ReadonlyArray<{
    readonly role: 'user';
    readonly content: { readonly type: 'text'; readonly text: string };
  }>;
}

export const JSONRPC_PARSE_ERROR = -32700;
export const JSONRPC_INVALID_REQUEST = -32600;
export const JSONRPC_METHOD_NOT_FOUND = -32601;
export const JSONRPC_INVALID_PARAMS = -32602;
export const JSONRPC_INTERNAL_ERROR = -32603;
export const JSONRPC_RATE_LIMITED = -32029;

export function jsonRpcSuccess<T extends object>(id: JsonRpcId, result: T): JsonRpcSuccessResponse {
  return { jsonrpc: '2.0', id, result };
}

export function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: JsonValue,
): JsonRpcErrorResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

export function mcpTextResult<T extends object>(
  text: string,
  structuredContent?: T,
  isError = false,
): McpToolCallResult {
  const result: McpToolCallResult = {
    content: [{ type: 'text', text }],
  };
  if (structuredContent !== undefined) result.structuredContent = structuredContent;
  if (isError) result.isError = true;
  return result;
}
