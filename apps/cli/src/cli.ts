import { login } from "./login.js";
import { install } from "./install.js";

const HELP = `imprint — memory layer for AI coding tools

Usage:
  imprint                       Log in (alias for "imprint login").
  imprint login                 Authenticate via browser; saves token to ~/.imprint/credentials.json.
  imprint install [--tool ID]   Log in (if needed) and write MCP config for the target tool.
                                Tools: claude-code (default), cursor, codex.
  imprint logout                Forget the saved token.
  imprint whoami                Print where the credentials are stored.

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
    case "logout":
      (await import("./config.js")).removeCredentials();
      console.log("✓ logged out");
      break;
    case "whoami":
      console.log((await import("./config.js")).credentialsPath());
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
