import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { readCredentials, resolveApiBase } from "./config.js";
import { login } from "./login.js";

type Tool = "claude-code" | "cursor" | "codex";
const SUPPORTED: Tool[] = ["claude-code", "cursor", "codex"];

export async function install(args: string[]): Promise<void> {
  const tool = parseTool(args);

  let creds = await readCredentials();
  if (!creds) {
    console.log("No credentials found — running login first.\n");
    await login();
    creds = await readCredentials();
    if (!creds) throw new Error("login completed but credentials still missing");
  }

  const apiBase = await resolveApiBase();

  switch (tool) {
    case "claude-code":
      await installClaudeCode(creds.token, apiBase);
      break;
    case "cursor":
      await installCursor(creds.token, apiBase);
      break;
    case "codex":
      await installCodex(creds.token, apiBase);
      break;
  }
}

function parseTool(args: string[]): Tool {
  const idx = args.indexOf("--tool");
  if (idx >= 0) {
    const v = args[idx + 1];
    if (!v) throw new Error("--tool requires a value");
    if (!SUPPORTED.includes(v as Tool)) {
      throw new Error(
        `unsupported tool: ${v}. Supported: ${SUPPORTED.join(", ")}`,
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
  const settingsPath = path.join(os.homedir(), ".claude", "settings.json");
  await mergeJsonMcpServer(settingsPath, "imprint", {
    type: "http",
    url: `${apiBase}/mcp`,
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log(`✓ Claude Code: wrote mcpServers.imprint to ${settingsPath}`);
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

const CODEX_MARK_BEGIN =
  "# === imprint:begin (managed — do not edit between markers) ===";
const CODEX_MARK_END = "# === imprint:end ===";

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
