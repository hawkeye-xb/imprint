/**
 * Minimal MCP Streamable-HTTP server (2025-03-26 spec, JSON response mode).
 *
 * We implement just enough of the protocol to expose a single `query` tool:
 *   - initialize / notifications/initialized
 *   - tools/list
 *   - tools/call
 *
 * Stateless: no Mcp-Session-Id needed; each POST is self-contained.
 *
 * Why hand-rolled instead of @modelcontextprotocol/sdk: the SDK's transports
 * assume Node streams; this is ~150 LOC with no Worker compat surprises.
 */

import { runQuery } from "./query.js";

const PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = { name: "imprint", version: "0.0.1" } as const;

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: unknown;
}

type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; error: { code: number; message: string; data?: unknown } };

export interface McpEnv {
  db: D1Database;
  userId: string;
  ftsAvailable: boolean;
}

export async function handleMcpRequest(
  body: unknown,
  env: McpEnv,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(body)) {
    const out: JsonRpcResponse[] = [];
    for (const item of body) {
      const r = await handleSingle(item, env);
      if (r) out.push(r);
    }
    return out.length ? out : null;
  }
  return handleSingle(body, env);
}

async function handleSingle(
  raw: unknown,
  env: McpEnv,
): Promise<JsonRpcResponse | null> {
  if (!isJsonRpcRequest(raw)) {
    return errorResponse(null, -32600, "invalid request");
  }
  const req = raw;
  const id = req.id ?? null;
  const isNotification = req.id === undefined;

  try {
    switch (req.method) {
      case "initialize": {
        if (isNotification) return null;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        };
      }

      case "notifications/initialized":
      case "notifications/cancelled":
        // Notifications expect no response.
        return null;

      case "ping":
        if (isNotification) return null;
        return { jsonrpc: "2.0", id, result: {} };

      case "tools/list": {
        if (isNotification) return null;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: [
              {
                name: "query",
                description:
                  "Run a single command against your Imprint memory store. " +
                  "Whitelist: ls [path], cat <path>, grep <keyword> [path], " +
                  "write <path> <content>, rm <path>. " +
                  "Use ls / at the start of each session to see what's stored.",
                inputSchema: {
                  type: "object",
                  properties: {
                    command: {
                      type: "string",
                      description: "Single command line, e.g. `ls /` or `write dev/xisper Swift app for macOS`.",
                    },
                  },
                  required: ["command"],
                  additionalProperties: false,
                },
              },
            ],
          },
        };
      }

      case "tools/call": {
        if (isNotification) return null;
        const params = req.params as { name?: unknown; arguments?: unknown } | undefined;
        if (!params || params.name !== "query") {
          return errorResponse(id, -32602, `unknown tool: ${String(params?.name)}`);
        }
        const args = params.arguments;
        if (
          !args ||
          typeof args !== "object" ||
          typeof (args as { command?: unknown }).command !== "string"
        ) {
          return errorResponse(id, -32602, "tools/call requires arguments.command (string)");
        }
        const text = await runQuery((args as { command: string }).command, env);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text }],
            isError: false,
          },
        };
      }

      default:
        if (isNotification) return null;
        return errorResponse(id, -32601, `method not found: ${req.method}`);
    }
  } catch (err) {
    return errorResponse(id, -32603, "internal error: " + (err as Error).message);
  }
}

function errorResponse(
  id: string | number | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function isJsonRpcRequest(v: unknown): v is JsonRpcRequest {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return o.jsonrpc === "2.0" && typeof o.method === "string";
}
