import { readCredentials, resolveApiBase } from "./config.js";
import { detectInstalledTools } from "./logout.js";
import { login } from "./login.js";
import {
  bootstrapUsageDoc,
  installToolByName,
  printIdentity,
  type Tool,
} from "./install.js";

/**
 * Switch the locally-bound account end-to-end.
 *
 * Order matters: we run a *fresh* OAuth flow FIRST and only then
 * overwrite IDE configs. If the browser step fails (Logto error, user
 * cancels, network flake) the user's existing setup is untouched and
 * a plain retry works.
 *
 * The earlier logout-first order had a nasty failure mode: a half-
 * completed switch would wipe credentials AND every `mcpServers.imprint`
 * entry, leaving the user with nothing to re-install and no way to
 * even detect what they had. Avoid that.
 *
 * Cleanup-on-success is implicit: `installToolByName` uses merging
 * writers that replace the existing `imprint` entry in place, so the
 * old token is gone the moment the new install lands.
 */
export async function switchAccount(_args: string[]): Promise<void> {
  const detected = await detectInstalledTools();
  if (detected.length === 0) {
    console.log(
      "No installed tools detected. Run 'imprint install --tool <claude-code|cursor|codex>' instead.",
    );
    return;
  }
  console.log(`Will re-install for: ${detected.join(", ")}\n`);
  console.log("Log in with the account you want to switch to.");
  console.log(
    "(On the confirmation page, click \"Switch Account\" if it shows the wrong email.)\n",
  );

  // `login()` runs the OAuth round-trip and writes the new credentials
  // file. If it throws, nothing else has been touched yet.
  await login();
  const creds = await readCredentials();
  if (!creds) throw new Error("login completed but credentials still missing");

  const apiBase = await resolveApiBase();
  for (const tool of detected as Tool[]) {
    await installToolByName(tool, creds.token, apiBase);
  }

  await bootstrapUsageDoc(creds.token, apiBase);
  await printIdentity(creds.token, apiBase);
}
