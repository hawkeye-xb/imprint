/**
 * Execute a single MCP `query` command, returning a string suitable for
 * the AI client to read back. All paths bind to `userId` from auth context.
 */

import { parseQuery, QueryParseError, type QueryCommand } from "@imprint/shared";
import {
  deleteMemory,
  listIndex,
  readMemory,
  searchMemories,
  upsertMemory,
} from "../db/memories.js";

export interface QueryEnv {
  db: D1Database;
  userId: string;
  /** True after the FTS5 self-test passed. False → fall back to LIKE. */
  ftsAvailable: boolean;
}

export async function runQuery(input: string, env: QueryEnv): Promise<string> {
  let cmd: QueryCommand;
  try {
    cmd = parseQuery(input);
  } catch (err) {
    if (err instanceof QueryParseError) return err.message;
    throw err;
  }

  switch (cmd.type) {
    case "ls":
      return formatLs(await listIndex(env.db, env.userId, cmd.path), cmd.path);

    case "cat": {
      const memory = await readMemory(env.db, env.userId, cmd.path);
      if (!memory) return `not found: ${cmd.path}`;
      return memory.content;
    }

    case "grep": {
      const results = await searchMemories(
        env.db,
        env.userId,
        cmd.keyword,
        cmd.path,
        env.ftsAvailable,
      );
      return formatGrep(results, cmd.keyword);
    }

    case "write": {
      await upsertMemory(env.db, env.userId, cmd.path, cmd.content);
      return `ok: wrote ${cmd.path} (${cmd.content.length} chars)`;
    }

    case "rm": {
      const removed = await deleteMemory(env.db, env.userId, cmd.path);
      return removed ? `ok: removed ${cmd.path}` : `not found: ${cmd.path}`;
    }
  }
}

function formatLs(
  entries: { path: string; count: number; lastUpdated: number }[],
  pathPrefix: string,
): string {
  if (entries.length === 0) {
    return pathPrefix === ""
      ? "(empty — no memories yet. Try: write <path> <content>)"
      : `(empty under ${pathPrefix}/)`;
  }
  const now = Math.floor(Date.now() / 1000);
  const rows = entries.map((e) => {
    const ago = humanizeAgo(now - e.lastUpdated);
    const count = `${e.count} item${e.count === 1 ? "" : "s"}`;
    return `${e.path.padEnd(32)} ${count.padEnd(10)} ${ago}`;
  });
  return rows.join("\n");
}

function formatGrep(
  results: { path: string; content: string }[],
  keyword: string,
): string {
  if (results.length === 0) return `no matches for "${keyword}"`;
  return results
    .map((m) => {
      const snippet = excerpt(m.content, keyword);
      return `${m.path}\n  ${snippet}`;
    })
    .join("\n\n");
}

function excerpt(content: string, keyword: string, radius = 80): string {
  const idx = content.toLowerCase().indexOf(keyword.toLowerCase());
  if (idx === -1) {
    return content.length > radius * 2 ? content.slice(0, radius * 2) + "…" : content;
  }
  const start = Math.max(0, idx - radius);
  const end = Math.min(content.length, idx + keyword.length + radius);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < content.length ? "…" : "";
  return prefix + content.slice(start, end).replace(/\s+/g, " ") + suffix;
}

function humanizeAgo(seconds: number): string {
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d ago`;
  return `${Math.floor(seconds / 86400 / 30)}mo ago`;
}
