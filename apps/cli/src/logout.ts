import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { removeCredentials } from "./config.js";
import { CODEX_MARK_BEGIN, CODEX_MARK_END } from "./codex-markers.js";
import type { Tool } from "./install.js";

/**
 * Tear down everything `imprint install` ever wrote: the local
 * credentials cache AND the `mcpServers.imprint` entries it inserted
 * into per-tool config files. Previously `imprint logout` only
 * deleted `~/.imprint/credentials.json`, leaving IDE configs pointing
 * at a now-orphan token — Claude Code / Cursor / Codex would keep
 * authenticating as the old account until manually edited.
 */
export async function logout(): Promise<void> {
  await removeCredentials();
  console.log(`✓ Removed credentials file`);

  await cleanupJson(
    path.join(os.homedir(), ".claude.json"),
    "Claude Code (~/.claude.json)",
  );
  await cleanupJson(
    path.join(os.homedir(), ".claude", "settings.json"),
    "Claude legacy (~/.claude/settings.json)",
  );
  await cleanupJson(
    path.join(os.homedir(), ".cursor", "mcp.json"),
    "Cursor (~/.cursor/mcp.json)",
  );
  await cleanupCodex(path.join(os.homedir(), ".codex", "config.toml"));
}

/** Strip `mcpServers.imprint` from a JSON file in place, idempotently. */
async function cleanupJson(filePath: string, label: string): Promise<void> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    return;
  }
  if (raw.trim().length === 0) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;

  const obj = parsed as { mcpServers?: Record<string, unknown> };
  if (!obj.mcpServers || typeof obj.mcpServers !== "object") return;
  if (!("imprint" in obj.mcpServers)) return;

  delete obj.mcpServers.imprint;
  if (Object.keys(obj.mcpServers).length === 0) delete obj.mcpServers;

  await fs.writeFile(filePath, JSON.stringify(obj, null, 2) + "\n");
  console.log(`✓ Removed imprint from ${label}`);
}

/** Remove the managed `[mcp_servers.imprint]` block from Codex TOML. */
async function cleanupCodex(filePath: string): Promise<void> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch {
    return;
  }
  const startIdx = raw.indexOf(CODEX_MARK_BEGIN);
  const endIdx = raw.indexOf(CODEX_MARK_END);
  if (startIdx < 0 || endIdx <= startIdx) return;

  const before = raw.slice(0, startIdx).replace(/\s+$/, "");
  const after = raw
    .slice(endIdx + CODEX_MARK_END.length)
    .replace(/^\s+/, "");
  const next = [before, after].filter((s) => s.length > 0).join("\n\n");
  const final = next.length > 0 ? next + "\n" : "";

  await fs.writeFile(filePath, final);
  console.log(`✓ Removed imprint from Codex (~/.codex/config.toml)`);
}

/**
 * Detect which tools have an active `mcpServers.imprint` block. Used by
 * `imprint switch` to decide which tools to re-install after logout, so
 * the user doesn't have to remember whether they originally installed
 * one tool or three.
 */
export async function detectInstalledTools(): Promise<Tool[]> {
  const tools: Tool[] = [];
  if (await jsonHasImprint(path.join(os.homedir(), ".claude.json"))) {
    tools.push("claude-code");
  }
  if (await jsonHasImprint(path.join(os.homedir(), ".cursor", "mcp.json"))) {
    tools.push("cursor");
  }
  if (
    await fileContains(
      path.join(os.homedir(), ".codex", "config.toml"),
      CODEX_MARK_BEGIN,
    )
  ) {
    tools.push("codex");
  }
  return tools;
}

async function jsonHasImprint(filePath: string): Promise<boolean> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof parsed.mcpServers === "object" &&
      parsed.mcpServers !== null &&
      "imprint" in parsed.mcpServers
    );
  } catch {
    return false;
  }
}

async function fileContains(filePath: string, needle: string): Promise<boolean> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return raw.includes(needle);
  } catch {
    return false;
  }
}
