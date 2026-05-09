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
 * Description shipped with every `tools/list` response. This is the primary
 * vector for telling the connected AI when and how to use Imprint — it
 * lands in the LLM's tool definitions section and is read on every session.
 *
 * Tone is deliberately directive: Imprint's value is proactive use, and
 * a passive "you may use this if you want" framing produces models that
 * never call it without being asked.
 */
const TOOL_DESCRIPTION = [
  "This is the user's long-term memory layer — context accumulating across",
  "Claude Code, Cursor, Codex, devices, and project directories. Without",
  "it, every session starts from amnesia. With it, you grow alongside the",
  "user across tools and time.",
  "",
  "Treat memory as your default first move, not an afterthought:",
  "",
  "  • Open every non-trivial session with `ls /`. Don't ask the user",
  '    "what should I know about you?" — check first. If anything looks',
  "    relevant, `cat` or `grep` for specifics before starting work.",
  "  • Save instinctively. The moment the user reveals a preference, a",
  "    project decision, a constraint, or gives feedback (including",
  '    quiet validations — "yeah that approach is right"), `write` it.',
  '    Don\'t wait for "please remember this" — by then the signal is',
  "    gone. Lead with the rule/fact, then a Why: line and a How to",
  "    apply: line.",
  "  • Update aggressively. If a stored memory contradicts what you now",
  "    see, overwrite or `rm` it. Stale memories are worse than missing",
  "    ones.",
  "",
  "What to save:",
  "  user identity / role / preferences; project goals, constraints,",
  "  decisions and their rationale; feedback you receive (corrections",
  "  AND validations of past judgment calls); pointers to external",
  "  systems (Linear projects, dashboards, Slack channels); domain",
  "  knowledge the user has built that future sessions can't recover",
  "  from code alone.",
  "",
  "What NOT to save:",
  "  code patterns / file paths / structure (re-read the code); git",
  "  history (run git log / blame); debugging recipes (the fix is in",
  "  the code); anything already in CLAUDE.md or project docs;",
  "  ephemeral state for the current session.",
  "",
  "Path conventions are yours — pick a taxonomy and stay consistent so",
  "future sessions can find what you wrote. Suggested top-level folders:",
  "users/, projects/<name>/, feedback/, references/. Adjust to fit.",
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
