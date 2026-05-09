import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

export const DASHBOARD_URL =
  process.env.IMPRINT_DASHBOARD_URL?.replace(/\/+$/, "") ??
  "https://imprint.hawkeye-xb.com";
export const API_BASE =
  process.env.IMPRINT_API_BASE?.replace(/\/+$/, "") ??
  "https://imprint-api.hawkeye-xb.com";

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

export async function writeCredentials(token: string): Promise<void> {
  await fs.mkdir(CRED_DIR, { recursive: true, mode: 0o700 });
  const payload: Credentials = {
    token,
    savedAt: Math.floor(Date.now() / 1000),
    endpoint: API_BASE,
  };
  await fs.writeFile(CRED_FILE, JSON.stringify(payload, null, 2), {
    mode: 0o600,
  });
}

export async function removeCredentials(): Promise<void> {
  await fs.rm(CRED_FILE, { force: true });
}
