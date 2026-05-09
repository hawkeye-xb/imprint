import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

export const DASHBOARD_URL =
  process.env.IMPRINT_DASHBOARD_URL?.replace(/\/+$/, "") ??
  "https://imprint.hawkeye-xb.com";

const HARDCODED_API_BASE_FALLBACK = "https://imprint-api.hawkeye-xb.com";

let _resolvedApiBase: string | null = null;

/**
 * Resolve the worker API base URL.
 *
 * Priority:
 *   1. IMPRINT_API_BASE env override
 *   2. <DASHBOARD_URL>/.well-known/imprint.json -> api_base
 *   3. Hardcoded fallback (only fires if both env is unset and the dashboard
 *      lookup fails — keeps the CLI working in the worst case)
 *
 * The well-known lookup means we can change the worker URL (e.g. when the
 * user binds a custom domain) by editing one JSON file in the dashboard
 * repo and redeploying — published CLI tarballs keep working.
 */
export async function resolveApiBase(): Promise<string> {
  if (_resolvedApiBase) return _resolvedApiBase;

  const envOverride = process.env.IMPRINT_API_BASE?.replace(/\/+$/, "");
  if (envOverride) {
    _resolvedApiBase = envOverride;
    return envOverride;
  }

  try {
    const url = new URL("/.well-known/imprint.json", DASHBOARD_URL + "/");
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const parsed = (await res.json()) as { api_base?: unknown };
      if (typeof parsed.api_base === "string" && parsed.api_base.length > 0) {
        _resolvedApiBase = parsed.api_base.replace(/\/+$/, "");
        return _resolvedApiBase;
      }
    }
  } catch {
    /* fall through to hardcoded fallback */
  }

  _resolvedApiBase = HARDCODED_API_BASE_FALLBACK;
  return _resolvedApiBase;
}

const CRED_DIR = path.join(os.homedir(), ".imprint");
const CRED_FILE = path.join(CRED_DIR, "credentials.json");

export function credentialsPath(): string {
  return CRED_FILE;
}

export interface Credentials {
  token: string;
  savedAt: number;
  endpoint: string;
}

export async function readCredentials(): Promise<Credentials | null> {
  try {
    const raw = await fs.readFile(CRED_FILE, "utf8");
    const parsed = JSON.parse(raw) as Credentials;
    if (typeof parsed.token !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function writeCredentials(
  token: string,
  apiBase: string,
): Promise<void> {
  await fs.mkdir(CRED_DIR, { recursive: true, mode: 0o700 });
  const payload: Credentials = {
    token,
    savedAt: Math.floor(Date.now() / 1000),
    endpoint: apiBase,
  };
  await fs.writeFile(CRED_FILE, JSON.stringify(payload, null, 2), {
    mode: 0o600,
  });
}

export async function removeCredentials(): Promise<void> {
  await fs.rm(CRED_FILE, { force: true });
}
