import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { API_BASE, readCredentials } from "./config.js";
import { login } from "./login.js";

type Tool = "claude-code";
const SUPPORTED: Tool[] = ["claude-code"];

export async function install(args: string[]): Promise<void> {
  const tool = parseTool(args);

  let creds = await readCredentials();
  if (!creds) {
    console.log("No credentials found — running login first.\n");
    await login();
    creds = await readCredentials();
    if (!creds) throw new Error("login completed but credentials still missing");
  }

  switch (tool) {
    case "claude-code":
      await installClaudeCode(creds.token);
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

interface ClaudeCodeSettings {
  mcpServers?: Record<string, unknown>;
  [k: string]: unknown;
}

async function installClaudeCode(token: string): Promise<void> {
  const settingsPath = path.join(os.homedir(), ".claude", "settings.json");
  await fs.mkdir(path.dirname(settingsPath), { recursive: true });

  let settings: ClaudeCodeSettings = {};
  try {
    const raw = await fs.readFile(settingsPath, "utf8");
    if (raw.trim().length > 0) settings = JSON.parse(raw);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  if (typeof settings !== "object" || settings === null) {
    throw new Error(`${settingsPath} is not a JSON object`);
  }

  const mcpServers = (settings.mcpServers ?? {}) as Record<string, unknown>;
  mcpServers.imprint = {
    type: "http",
    url: `${API_BASE}/mcp`,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  };
  settings.mcpServers = mcpServers;

  await fs.writeFile(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  console.log(`✓ Wrote MCP server "imprint" to ${settingsPath}`);
  console.log(`  Restart Claude Code to pick up the new server.`);
}
