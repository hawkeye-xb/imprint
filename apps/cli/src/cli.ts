import { login } from "./login.js";
import { install } from "./install.js";
import { logout } from "./logout.js";
import { switchAccount } from "./switch.js";
import { whoami } from "./whoami.js";

const HELP = `imprint — memory layer for AI coding tools

Usage:
  imprint                       Log in (alias for "imprint login").
  imprint login                 Authenticate via browser; saves token to ~/.imprint/credentials.json.
  imprint install [--tool ID]   Log in (if needed) and write MCP config for the target tool.
                                Tools: claude-code (default), cursor, codex, hermes.
                                Use --tool all to detect and install into every agent
                                present on this machine in one shot.
  imprint switch                Switch the locally-bound account. Detects which tools you
                                installed, clears all imprint configs and credentials, then
                                walks you through fresh OAuth and re-installs the same tools
                                under the new account.
  imprint logout                Remove credentials AND clean imprint entries out of
                                Claude Code / Cursor / Codex / Hermes config files.
  imprint whoami                Show which account the saved token belongs to.
                                Use --path to print the credentials file location instead.

Environment overrides (for development):
  IMPRINT_DASHBOARD_URL         Dashboard origin (default: https://imprint.hawkeye-xb.com).
  IMPRINT_API_BASE              Worker base URL    (default: https://imprint-api.hawkeye-xb.com).
`;

async function main() {
  const [, , raw, ...rest] = process.argv;
  const cmd = raw ?? "login";

  switch (cmd) {
    case "login":
      await login();
      break;
    case "install":
      await install(rest);
      break;
    case "switch":
      await switchAccount(rest);
      break;
    case "logout":
      await logout();
      break;
    case "whoami":
      await whoami(rest);
      break;
    case "-h":
    case "--help":
    case "help":
      console.log(HELP);
      break;
    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.log(HELP);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message ?? err}`);
  process.exit(1);
});
