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

/**
 * Server-level `instructions` returned on `initialize`. Per MCP spec
 * (2025-03-26), this lands directly in the connected client's system
 * prompt — same attention layer as user rules — instead of being buried
 * in the per-tool description (which the model only consults when it
 * decides to look at a tool). This is the right layer for "when to use
 * Imprint": short, directive, no implementation detail.
 */
const SERVER_INSTRUCTIONS = [
  "This is the user's persistent memory layer across Claude Code, Cursor,",
  "Codex, and devices. Without it every session starts from amnesia.",
  "",
  "Before responding to any non-trivial request, call the `query` tool",
  "with `ls /` to load existing context. If anything looks relevant, `cat`",
  "or `grep` it before asking the user about their identity, role,",
  "projects, preferences, or constraints. Treat this as the first step,",
  "not an optional one.",
  "",
  "Save proactively. The moment the user reveals a preference, decision,",
  "constraint, or validates a judgment call, `write` it under a stable",
  'path. Don\'t wait for "please remember this" — by then the signal is',
  "gone.",
  "",
  "Update aggressively. If a stored memory contradicts what you now",
  "observe, overwrite or `rm` it. Stale memories are worse than missing",
  "ones.",
].join("\n");

/**
 * Per-tool description returned on `tools/list`. Holds the *how* (path
 * conventions, what to save vs not save, whitelist syntax) — the *when*
 * and *why* live in `SERVER_INSTRUCTIONS` above so they hit the system
 * prompt directly.
 */
const TOOL_DESCRIPTION = [
  "Read/write the user's long-term memory via a tiny shell-like surface.",
  "See the server `instructions` for when to call this; the rules below",
  "are how.",
  "",
  "What to save:",
  "  user identity / role / preferences; project goals, constraints,",
  "  decisions and their rationale; feedback you receive (corrections",
  "  AND quiet validations of past judgment calls); pointers to external",
  "  systems (Linear projects, dashboards, channels); domain knowledge",
  "  that future sessions can't recover from code alone.",
  "",
  "What NOT to save:",
  "  code patterns / file paths / structure (re-read the code); git",
  "  history (run git log / blame); debugging recipes (the fix is in the",
  "  code); anything already in CLAUDE.md or project docs; ephemeral",
  "  state for the current session.",
  "",
  "Path conventions are yours — pick a taxonomy and stay consistent so",
  "future sessions can find what you wrote. Suggested top-level folders:",
  "users/, projects/<name>/, feedback/, references/. Adjust to fit.",
  "",
  "Lead each saved entry with the rule/fact, then a `**Why:**` line and",
  "a `**How to apply:**` line so future agents can judge edge cases.",
  "",
  'Whitelist (anything else returns "command not supported"):',
  "  ls [path]                   list children under path (root if omitted)",
  "  cat <path>                  read the full content at path",
  "  grep <keyword> [path]       full-text search; optional path-prefix scope",
  "  write <path> <content>      create or overwrite (idempotent by path)",
  "  rm <path>                   delete (no wildcards)",
].join("\n");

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
            instructions: SERVER_INSTRUCTIONS,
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
                description: TOOL_DESCRIPTION,
                inputSchema: {
                  type: "object",
                  properties: {
                    command: {
                      type: "string",
                      description:
                        "A single whitelisted command line, e.g. `ls /`, " +
                        "`grep onboarding`, or `write users/preferences.md " +
                        "User prefers terse responses; no trailing summaries.`",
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
