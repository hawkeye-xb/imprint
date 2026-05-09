import { pathSchema } from "./schemas.js";
import type { QueryCommand } from "./types.js";

export class QueryParseError extends Error {
  constructor(
    message: string,
    readonly code: "unsupported" | "missing_arg" | "invalid_arg" | "wildcard",
  ) {
    super(message);
    this.name = "QueryParseError";
  }
}

const WHITELIST = ["ls", "cat", "grep", "write", "rm"] as const;
type WhitelistCommand = (typeof WHITELIST)[number];

function isWhitelisted(s: string): s is WhitelistCommand {
  return (WHITELIST as readonly string[]).includes(s);
}

/**
 * Parse a single MCP query command. Whitelisted commands only —
 * any other input throws QueryParseError("unsupported").
 *
 * Grammar:
 *   ls [path]
 *   cat <path>
 *   grep <keyword> [path]      keyword may be "double quoted"
 *   write <path> <content>     content is the remainder of the line
 *   rm <path>                  no wildcards
 */
export function parseQuery(input: string): QueryCommand {
  const trimmed = input.trim();
  if (trimmed === "") {
    throw new QueryParseError("empty command", "missing_arg");
  }

  const firstSpace = trimmed.search(/\s/);
  const cmd = firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace);
  const rest = firstSpace === -1 ? "" : trimmed.slice(firstSpace + 1).trim();

  if (!isWhitelisted(cmd)) {
    throw new QueryParseError(`command not supported: ${cmd}`, "unsupported");
  }

  switch (cmd) {
    case "ls":
      return { type: "ls", path: normalizeLsPath(rest) };

    case "cat": {
      if (!rest) throw new QueryParseError("cat requires <path>", "missing_arg");
      return { type: "cat", path: assertPath(rest) };
    }

    case "rm": {
      if (!rest) throw new QueryParseError("rm requires <path>", "missing_arg");
      if (rest.includes("*") || rest.includes("?")) {
        throw new QueryParseError("rm does not support wildcards", "wildcard");
      }
      return { type: "rm", path: assertPath(rest) };
    }

    case "grep": {
      if (!rest) throw new QueryParseError("grep requires <keyword>", "missing_arg");
      const { keyword, after } = takeKeyword(rest);
      const pathArg = after.trim();
      const path = pathArg === "" ? null : assertPath(pathArg);
      return { type: "grep", keyword, path };
    }

    case "write": {
      if (!rest) throw new QueryParseError("write requires <path> <content>", "missing_arg");
      const sep = rest.search(/\s/);
      if (sep === -1) {
        throw new QueryParseError("write requires <path> <content>", "missing_arg");
      }
      const path = assertPath(rest.slice(0, sep));
      const content = rest.slice(sep + 1).trim();
      if (!content) throw new QueryParseError("write requires <content>", "missing_arg");
      return { type: "write", path, content };
    }
  }
}

function normalizeLsPath(s: string): string {
  const t = s.trim();
  if (t === "" || t === "/") return "";
  // accept "dev/" → "dev"
  return assertPath(t.replace(/\/+$/, ""));
}

function assertPath(s: string): string {
  const result = pathSchema.safeParse(s);
  if (!result.success) {
    throw new QueryParseError(
      `invalid path: ${result.error.issues[0]?.message ?? "validation failed"}`,
      "invalid_arg",
    );
  }
  return result.data;
}

/** Pull the first token off `s`, supporting "double quoted" tokens. */
function takeKeyword(s: string): { keyword: string; after: string } {
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1);
    if (end === -1) {
      throw new QueryParseError("unterminated quoted keyword", "invalid_arg");
    }
    return { keyword: s.slice(1, end), after: s.slice(end + 1) };
  }
  const m = s.match(/^(\S+)(.*)$/);
  if (!m) throw new QueryParseError("missing keyword", "missing_arg");
  return { keyword: m[1]!, after: m[2] ?? "" };
}
