import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { isMap, parseDocument } from "yaml";
import { readCredentials, resolveApiBase, type Credentials } from "./config.js";
import { login } from "./login.js";
import { CODEX_MARK_BEGIN, CODEX_MARK_END } from "./codex-markers.js";

export type Tool = "claude-code" | "cursor" | "codex" | "hermes";
export const SUPPORTED_TOOLS: Tool[] = ["claude-code", "cursor", "codex", "hermes"];

export async function install(args: string[]): Promise<void> {
  const spec = parseTool(args);
  const creds = await ensureLoggedIn();
  const apiBase = await resolveApiBase();

  const tools: Tool[] = spec === "all" ? await detectPresentTools() : [spec];
  if (tools.length === 0) {
    console.log("No supported AI tools detected on this machine.");
    console.log(
      `Install one of (${SUPPORTED_TOOLS.join(", ")}) first, then re-run.`,
    );
    return;
  }

  for (const tool of tools) {
    await installToolByName(tool, creds.token, apiBase);
  }

  await bootstrapUsageDoc(creds.token, apiBase);
  await printIdentity(creds.token, apiBase);

  if (tools.length > 1) {
    console.log(
      `\n✓ Installed imprint into ${tools.length} agents: ${tools.join(", ")}`,
    );
  }
}

/**
 * Detect which supported AI agents are *present* on this machine — i.e.
 * which ones the user already has installed independent of imprint. Used
 * by `imprint install --tool all` so a single command sets up every
 * agent the user actually has.
 *
 * Sibling but distinct from `detectInstalledTools()` in logout.ts which
 * detects which agents *already have an imprint entry* (used by switch).
 * This one detects which agents are *installable into*, even if imprint
 * has never touched them.
 */
async function detectPresentTools(): Promise<Tool[]> {
  const home = os.homedir();
  // Each entry: tool name + paths that, if any exist, indicate the agent
  // is installed on this machine. We never *create* these paths — only
  // probe with fs.access — so we don't mis-detect by triggering side effects.
  const checks: Array<[Tool, string[]]> = [
    [
      "claude-code",
      [path.join(home, ".claude.json"), path.join(home, ".claude")],
    ],
    ["cursor", [path.join(home, ".cursor")]],
    ["codex", [path.join(home, ".codex")]],
    ["hermes", [path.join(home, ".hermes")]],
  ];

  const present: Tool[] = [];
  for (const [tool, candidates] of checks) {
    for (const candidate of candidates) {
      try {
        await fs.access(candidate);
        present.push(tool);
        break;
      } catch {
        /* not present at this candidate path — keep checking */
      }
    }
  }
  return present;
}

export async function ensureLoggedIn(): Promise<Credentials> {
  let creds = await readCredentials();
  if (!creds) {
    console.log("No credentials found — running login first.\n");
    await login();
    creds = await readCredentials();
    if (!creds) throw new Error("login completed but credentials still missing");
  }
  return creds;
}

export async function installToolByName(
  tool: Tool,
  token: string,
  apiBase: string,
): Promise<void> {
  switch (tool) {
    case "claude-code":
      await installClaudeCode(token, apiBase);
      await migrateLegacyClaudeSettings();
      break;
    case "cursor":
      await installCursor(token, apiBase);
      break;
    case "codex":
      await installCodex(token, apiBase);
      break;
    case "hermes":
      await installHermes(token, apiBase);
      break;
  }
}

/**
 * Print the email the PAT is bound to, so the user can spot
 * cross-account mistakes immediately instead of finding out later that
 * memories landed under the wrong identity. Non-fatal: any failure here
 * silently downgrades to no-op — install itself already succeeded.
 */
export async function printIdentity(token: string, apiBase: string): Promise<void> {
  try {
    const res = await fetch(`${apiBase}/api/v1/whoami`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const body = (await res.json()) as { email?: string | null; userId?: string };
    const label = body.email || body.userId || "(unknown account)";
    console.log(`\n✓ Authorized as: ${label}`);
    if (!body.email) {
      console.log(
        `  (no email on file — if this is the wrong account, re-run` +
          ` 'imprint install' and use "Switch Account" on the confirmation page.)`,
      );
    }
  } catch {
    /* whoami is informational — never fail install on it */
  }
}

/**
 * Older CLI versions (≤0.2.0) wrote the MCP config to
 * `~/.claude/settings.json`, which is the Claude *Desktop* format —
 * Claude Code never reads `mcpServers` from there. Clean it up so users
 * don't end up with a dead duplicate entry pointing at a stale token.
 */
async function migrateLegacyClaudeSettings(): Promise<void> {
  const legacyPath = path.join(os.homedir(), ".claude", "settings.json");
  let raw: string;
  try {
    raw = await fs.readFile(legacyPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    return; // any other read error: leave alone
  }
  if (raw.trim().length === 0) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return; // not JSON we recognise — don't touch
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;

  const obj = parsed as { mcpServers?: Record<string, unknown> };
  if (!obj.mcpServers || typeof obj.mcpServers !== "object") return;
  if (!("imprint" in obj.mcpServers)) return;

  delete obj.mcpServers.imprint;
  if (Object.keys(obj.mcpServers).length === 0) delete obj.mcpServers;

  await fs.writeFile(legacyPath, JSON.stringify(obj, null, 2) + "\n");
  console.log(`✓ Cleaned legacy mcpServers.imprint from ${legacyPath}`);
}

/**
 * Seed `users/_imprint-usage.md` on first install so any agent that runs
 * `ls /` immediately sees a primer on how the user expects Imprint to be
 * used. Idempotent: if the doc already exists we leave it alone (user
 * may have customized it). Failures are non-fatal — bootstrap is a
 * nice-to-have, never the reason install fails.
 */
const USAGE_DOC_PATH = "users/_imprint-usage.md";

const USAGE_DOC = `# How to use Imprint (auto-seeded)

This file was created by \`imprint install\` on first run as a primer for any AI agent that connects to this user's Imprint memory. Edit or \`rm\` it freely — it will only be re-seeded if missing.

## Triggers

- **Session start**: run \`ls /\` to see what context exists. Then \`cat\` or \`grep\` anything that might be relevant before asking the user identity questions.
- **User reveals a preference / decision / constraint**: \`write\` it. Don't wait for explicit "remember this".
- **Stored memory contradicts current observation**: overwrite or \`rm\` it. Stale memories are worse than missing ones.

## Path taxonomy

- \`users/<topic>.md\` — identity, working style, preferences, principles
- \`projects/<name>/<topic>.md\` — per-project goals, constraints, decisions
- \`feedback/<topic>.md\` — corrections received, validated approaches
- \`references/<topic>.md\` — pointers to external systems (Linear, Slack, dashboards)

## Entry shape

Lead with the rule or fact in one line, then:

- **Why:** the reason it matters (often a past incident, deadline, or stated preference)
- **How to apply:** when this should change behavior in future sessions

Knowing *why* lets future agents handle edge cases instead of mechanically following the rule.

## Privacy

Don't persist employer names, work emails, or any identifier that could leak day-job context unless the user has explicitly said it's safe. When in doubt, abstract ("a tech company") or omit.
`;

export async function bootstrapUsageDoc(token: string, apiBase: string): Promise<void> {
  const url = `${apiBase}/api/v1/memories/${USAGE_DOC_PATH}`;
  try {
    const head = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (head.status === 200) return; // user already has it; don't clobber edits
    if (head.status !== 404) {
      console.warn(`  (skipped seeding ${USAGE_DOC_PATH}: HTTP ${head.status})`);
      return;
    }
    const res = await fetch(`${apiBase}/api/v1/memories`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path: USAGE_DOC_PATH, content: USAGE_DOC }),
    });
    if (res.ok) {
      console.log(`✓ Seeded ${USAGE_DOC_PATH} (visible on first \`ls /\`)`);
    } else {
      console.warn(`  (skipped seeding ${USAGE_DOC_PATH}: HTTP ${res.status})`);
    }
  } catch (err) {
    console.warn(
      `  (skipped seeding ${USAGE_DOC_PATH}: ${(err as Error).message})`,
    );
  }
}

export type ToolSpec = Tool | "all";

export function parseTool(args: string[]): ToolSpec {
  const idx = args.indexOf("--tool");
  if (idx >= 0) {
    const v = args[idx + 1];
    if (!v) throw new Error("--tool requires a value");
    if (v === "all") return "all";
    if (!SUPPORTED_TOOLS.includes(v as Tool)) {
      throw new Error(
        `unsupported tool: ${v}. Supported: ${SUPPORTED_TOOLS.join(", ")}, all`,
      );
    }
    return v as Tool;
  }
  return "claude-code";
}

interface JsonConfig {
  mcpServers?: Record<string, unknown>;
  [k: string]: unknown;
}

async function mergeJsonMcpServer(
  filePath: string,
  serverName: string,
  serverConfig: Record<string, unknown>,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });

  let config: JsonConfig = {};
  try {
    const raw = await fs.readFile(filePath, "utf8");
    if (raw.trim().length > 0) config = JSON.parse(raw);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    throw new Error(`${filePath} is not a JSON object`);
  }

  const mcpServers = (config.mcpServers ?? {}) as Record<string, unknown>;
  mcpServers[serverName] = serverConfig;
  config.mcpServers = mcpServers;

  await fs.writeFile(filePath, JSON.stringify(config, null, 2) + "\n");
}

async function installClaudeCode(token: string, apiBase: string): Promise<void> {
  // Claude Code reads MCP config from ~/.claude.json (user scope), not
  // ~/.claude/settings.json (which is Claude Desktop format and ignored).
  // See https://code.claude.com/docs/en/mcp#configure-mcp-servers
  const configPath = path.join(os.homedir(), ".claude.json");
  await mergeJsonMcpServer(configPath, "imprint", {
    type: "http",
    url: `${apiBase}/mcp`,
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log(`✓ Claude Code: wrote mcpServers.imprint to ${configPath}`);
  console.log(`  This is user-scoped — imprint will be available from any directory.`);
  console.log(`  Restart Claude Code to pick up the new server.`);
}

async function installCursor(token: string, apiBase: string): Promise<void> {
  const settingsPath = path.join(os.homedir(), ".cursor", "mcp.json");
  // Cursor auto-detects transport from `url`; no explicit type field needed.
  await mergeJsonMcpServer(settingsPath, "imprint", {
    url: `${apiBase}/mcp`,
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log(`✓ Cursor: wrote mcpServers.imprint to ${settingsPath}`);
  console.log(`  Reload Cursor (or its MCP server list in Settings) to pick it up.`);
}

async function installCodex(token: string, apiBase: string): Promise<void> {
  const configPath = path.join(os.homedir(), ".codex", "config.toml");
  await fs.mkdir(path.dirname(configPath), { recursive: true });

  let existing = "";
  try {
    existing = await fs.readFile(configPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  const block = [
    CODEX_MARK_BEGIN,
    "[mcp_servers.imprint]",
    `url = "${apiBase}/mcp"`,
    "",
    "[mcp_servers.imprint.headers]",
    `Authorization = "Bearer ${token}"`,
    CODEX_MARK_END,
  ].join("\n");

  const startIdx = existing.indexOf(CODEX_MARK_BEGIN);
  const endIdx = existing.indexOf(CODEX_MARK_END);

  let next: string;
  if (startIdx >= 0 && endIdx > startIdx) {
    // Replace previous managed block in place.
    const before = existing.slice(0, startIdx).replace(/\s+$/, "");
    const after = existing
      .slice(endIdx + CODEX_MARK_END.length)
      .replace(/^\s+/, "");
    next = [before, block, after].filter((s) => s.length > 0).join("\n\n");
  } else if (existing.trim().length === 0) {
    next = block;
  } else {
    next = existing.replace(/\s+$/, "") + "\n\n" + block;
  }
  if (!next.endsWith("\n")) next += "\n";

  await fs.writeFile(configPath, next);
  console.log(`✓ Codex: wrote [mcp_servers.imprint] to ${configPath}`);
  console.log(`  Restart Codex CLI to pick it up.`);
  console.log(
    `  Note: Codex's HTTP MCP transport support varies by version —` +
      ` if it doesn't appear, please report and we'll add a stdio bridge.`,
  );
}

/**
 * YAML twin of `mergeJsonMcpServer`. Hermes uses snake_case `mcp_servers`.
 *
 * Uses the `yaml` package's Document API (not js-yaml's load/dump round
 * trip) because the target — `~/.hermes/config.yaml` — is a large
 * hand-maintained file with custom indentation, native unicode, and
 * long multi-line strings. The Document API mutates in place: only the
 * keys we touch get rewritten. With `lineWidth: 0` we avoid re-folding
 * the user's strings at our preferred width; with `indentSeq: false`
 * we preserve the un-indented sequence style Hermes ships with.
 *
 * Exported for unit tests; not intended as a public API.
 */
export async function mergeYamlMcpServer(
  filePath: string,
  serverName: string,
  serverConfig: Record<string, unknown>,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });

  let raw = "";
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  const doc = parseDocument(raw);
  // An empty document parses with `contents === null`; setIn() will
  // create the root map automatically. A populated document must be a
  // map at the root — fail loudly on anything else (a YAML sequence
  // or scalar would mean the user's file is structurally not the kind
  // Hermes expects).
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new Error(`${filePath} is not a YAML object`);
  }
  doc.setIn(["mcp_servers", serverName], serverConfig);

  await fs.writeFile(
    filePath,
    doc.toString({ lineWidth: 0, indentSeq: false }),
  );
}

async function installHermes(token: string, apiBase: string): Promise<void> {
  // Hermes reads MCP servers from ~/.hermes/config.yaml under snake_case
  // `mcp_servers`. Verified empirically — see hermes-integration-plan.md.
  const configPath = path.join(os.homedir(), ".hermes", "config.yaml");
  await mergeYamlMcpServer(configPath, "imprint", {
    url: `${apiBase}/mcp`,
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log(`✓ Hermes: wrote mcp_servers.imprint to ${configPath}`);
  console.log(`  Restart Hermes to pick up the new server.`);
}
