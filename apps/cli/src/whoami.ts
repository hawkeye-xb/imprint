import {
  credentialsPath,
  readCredentials,
  resolveApiBase,
} from "./config.js";

/**
 * Show which account the locally-stored PAT belongs to by asking the
 * backend `/api/v1/whoami`. Replaces the old behavior that just printed
 * the credentials file path (kept available via `--path`).
 */
export async function whoami(args: string[]): Promise<void> {
  if (args.includes("--path")) {
    console.log(credentialsPath());
    return;
  }

  const creds = await readCredentials();
  if (!creds) {
    console.log("(not logged in — run 'imprint login')");
    console.log(`  Would store at: ${credentialsPath()}`);
    return;
  }

  const apiBase = await resolveApiBase();
  try {
    const res = await fetch(`${apiBase}/api/v1/whoami`, {
      headers: { Authorization: `Bearer ${creds.token}` },
    });
    if (!res.ok) {
      console.log(`(token rejected by ${apiBase}: HTTP ${res.status})`);
      console.log(`  Stored at: ${credentialsPath()}`);
      console.log(`  Try 'imprint login' to re-authenticate.`);
      return;
    }
    const body = (await res.json()) as {
      email?: string | null;
      userId?: string;
    };
    const label = body.email || body.userId || "(unknown)";
    console.log(`Logged in as: ${label}`);
    console.log(`  Token stored at: ${credentialsPath()}`);
    console.log(`  API: ${apiBase}`);
  } catch (err) {
    console.log(`(could not reach ${apiBase}: ${(err as Error).message})`);
    console.log(`  Stored at: ${credentialsPath()}`);
  }
}
