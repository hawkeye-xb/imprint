import { resolveApiBase } from "./config.js";
import { detectInstalledTools, logout } from "./logout.js";
import {
  bootstrapUsageDoc,
  ensureLoggedIn,
  installToolByName,
  printIdentity,
  type Tool,
} from "./install.js";

/**
 * Switch the locally-bound account end-to-end. This is the command
 * users actually want when they've installed imprint with the wrong
 * account: a single step that clears every previously-written token,
 * re-runs the OAuth flow, and re-installs imprint into the same set
 * of tools the user originally chose — no need to remember whether
 * they ran `--tool cursor` last week.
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

  await logout();

  console.log("\nLog in with the account you want to switch to.\n");
  const creds = await ensureLoggedIn();
  const apiBase = await resolveApiBase();

  for (const tool of detected as Tool[]) {
    await installToolByName(tool, creds.token, apiBase);
  }

  await bootstrapUsageDoc(creds.token, apiBase);
  await printIdentity(creds.token, apiBase);
}
