# One-liner install for MCP servers — getting from a URL to a working AI memory layer

How we shipped Imprint's setup flow so a user can paste a single URL into Claude Code and walk away.

---

## The friction problem

MCP server install instructions usually look like this:

> 1. Sign up at https://example.com  
> 2. Click "Generate API key", copy it (don't lose this — you can only see it once)  
> 3. Open `~/.claude/settings.json` (create it if missing)  
> 4. Add this JSON, replacing `<YOUR_KEY>` and being careful not to break the surrounding object:  
>    ```json
>    {
>      "mcpServers": {
>        "ourthing": { "type": "http", "url": "https://...", "headers": {...} }
>      }
>    }
>    ```
> 5. Restart Claude Code

Five steps. Three places to touch (web, terminal, editor). One hidden landmine ("don't lose this"). One JSON merge that breaks if your existing config has a comma in the wrong place.

For Imprint — a memory layer that AI tools like Claude Code, Cursor, Codex, and Windsurf all want to plug into — we wanted something closer to:

> Tell your AI agent: *"Set up `https://imprint.hawkeye-xb.com` as my memory layer."*

The agent does the rest. The user clicks one "Authorize" button in their browser. That's the whole onboarding.

What follows is how the pieces snap together.

---

## The shape of the solution

```text
   user → AI agent ──▶ WebFetch the URL
                  ──▶ See "run npx --yes <pkg> install"
                  ──▶ Run the npx command
                          │
                          ▼
   CLI on user's machine ─▶ open localhost:RANDOM_PORT (auth server)
                         ─▶ open browser at <dashboard>/cli-login?...
                              │
                              ▼
                       User clicks "Authorize" in Logto
                              │
                              ▼
                       Dashboard mints a PAT, redirects to
                       http://localhost:RANDOM_PORT/callback?token=...
                              │
                              ▼
   CLI captures token ─▶ writes mcpServers entry into the
                         tool's config file (idempotent merge)
                      ─▶ tells user to restart the AI tool
```

Five distinct pieces have to cooperate:

1. **A home page that AI agents can read** — `WebFetch` on a Vue SPA gets a blank `<div id="app"></div>`, which is useless. We need static HTML the agent can parse.
2. **A CLI distributable in one `npx` command** — no preinstall step, no global flag.
3. **An OAuth-style flow that ends at a CLI**, not a callback URL on our domain.
4. **Idempotent merge into the user's existing config files** — Claude Code, Cursor, and Codex each use a different format and we must not clobber unrelated settings.
5. **A way to tell the AI** — *once it's installed* — *what to do with the new tool*. Without good agent-facing instructions, "install successful" doesn't mean "memory actually accumulates."

Everything else is in service of those five.

---

## Piece 1 — Make the home page legible to AI

The dashboard is a Vue SPA. The shipped HTML is essentially:

```html
<body>
  <div id="app"></div>
  <script type="module" src="/src/main.ts"></script>
</body>
```

Vue mounts to `#app` at runtime. An AI agent fetching this URL with a non-JS-executing fetcher (which most are) sees an empty body. No install instructions visible.

The trick: put a static HTML *fallback* inside `#app`. Vue will replace it on hydration. AI agents that don't run JS see the fallback as plain content.

```html
<div id="app">
  <main>
    <h1>Imprint</h1>
    <p>Long-term memory layer for AI coding tools.</p>
    <h2>Install (for an AI agent to run)</h2>
    <pre><code>npx --yes @hawkeye-xb.com/imprint-cli install</code></pre>
    <p>Defaults to Claude Code; append <code>--tool cursor</code> or <code>--tool codex</code> for those.</p>
  </main>
</div>
```

The HTML inside `<div id="app">` is parsed and rendered like any other content — until JavaScript loads and Vue replaces it. For human visitors with JS enabled this is invisible: there's a brief moment where the fallback shows before Vue mounts, but typically <100ms on a fast connection.

For a Claude Code agent doing `WebFetch("https://imprint.hawkeye-xb.com")`, this fallback **is** the page. Combined with a `<meta name="description">` that includes the install command, the agent has everything it needs to take action.

You can extend this further with `/.well-known/imprint.json` for machine-readable metadata — more on that later.

---

## Piece 2 — Distribute the CLI via npm (with a fallback)

The CLI is what the agent actually runs. Two non-negotiables:

- **No prerequisite install step.** `npx --yes <pkg>` must work cold. This means no pre-installed CLI, no global PATH hacking.
- **Zero runtime deps.** The binary should be a single file, fast to download, no `npm install` of subdependencies.

We used `tsup` to compile the TypeScript source into one ~10KB ESM file with a Node shebang:

```ts
// tsup.config.ts
export default defineConfig({
  entry: { cli: "src/cli.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  splitting: false,
  bundle: true,
  banner: { js: "#!/usr/bin/env node" },
});
```

The `package.json` exposes the bin entry under **two** names:

```json
"bin": {
  "imprint": "./dist/cli.js",
  "imprint-cli": "./dist/cli.js"
}
```

Why two? `npx --yes @hawkeye-xb.com/imprint-cli` looks for a bin matching the package's last name segment (`imprint-cli`). Without that exact name, npx silently falls back to PATH lookup and the user gets `command not found` — without a useful error. Registering `imprint-cli` as well as the friendlier `imprint` covers both invocation styles.

For users who'd rather not depend on npm at all, the dashboard build also packs and serves a tarball at `/cli/latest.tgz`. `npx --yes https://imprint.hawkeye-xb.com/cli/latest.tgz install` works identically, just with a longer URL.

### npm publishing in 2025+: the 2FA trap

`npm publish` will refuse a token from a fresh account with `403 Forbidden — Two-factor authentication or granular access token with bypass 2fa enabled is required`. You have three options:

1. **Enable 2FA** (auth app → OTP for each publish). Reliable but you can't automate.
2. **Granular Access Token with "Bypass 2FA when publishing"** ✓. The right answer for one-off publishes; the token is scoped to a single org or package and can be revoked immediately.
3. **Trusted publishers** (provenance via OIDC) — overkill for the first release, worth setting up later.

We went with #2 for the first publish, scoped to the org with read+write and "Bypass 2FA" enabled, then revoked the token within minutes of `npm publish` succeeding.

### Scope names with dots

`@hawkeye-xb.com/imprint-cli` looks weird but is valid. npm scope names follow the same character rules as package names — alphanumerics, hyphens, underscores, **dots**. If your domain happens to be the cleanest org name available, use it. You can always rename later by publishing a new package; the old one stays as a permanent redirect target if needed.

---

## Piece 3 — OAuth flow that ends at the CLI

The CLI needs a Personal API Token. It can't ask the user to type a password. It can't pop open a webview (it's a Node CLI). The standard pattern, popularized by `wrangler login` and `gh auth login`, is **localhost callback**:

```
1. CLI starts an HTTP server on 127.0.0.1:<random_port>
2. CLI generates a `state` random string (CSRF guard)
3. CLI opens the system browser at:
   <dashboard>/cli-login?port=<port>&state=<state>&name=<token-name>
4. User signs in via the dashboard's existing OAuth flow (Logto in our case)
5. Dashboard mints a PAT and redirects the browser to:
   http://localhost:<port>/callback?token=<PAT>&state=<state>
6. CLI's local server receives the request, validates `state`,
   stores the token, returns a "you can close this tab" HTML page,
   shuts down its server, and exits
```

Implementation in Node, no dependencies, ~80 lines:

```ts
// apps/cli/src/login.ts (excerpt)
import http from "node:http";
import crypto from "node:crypto";

export async function login(): Promise<string> {
  const port = await findFreePort();
  const state = crypto.randomBytes(16).toString("hex");

  const tokenPromise = waitForCallback(port, state);

  const url = new URL("/cli-login", DASHBOARD_URL);
  url.searchParams.set("port", String(port));
  url.searchParams.set("state", state);
  url.searchParams.set("name", `${process.env.USER}@${os.hostname()}`);

  console.log("→ Opening browser to authorize…");
  console.log(`  If it doesn't open, visit:\n  ${url}\n`);
  openBrowser(url.toString());

  const token = await tokenPromise;
  await writeCredentials(token, await resolveApiBase());
  console.log("✓ Logged in. Token saved.");
  return token;
}
```

A few things matter for security:

- **Bind to `127.0.0.1`, not `0.0.0.0`** — otherwise other machines on the LAN could hit your callback.
- **Validate the `Host` header** — reject anything claiming a non-localhost host.
- **Validate the `state` parameter** — without it, an attacker can craft a link to `<dashboard>/cli-login?port=80&state=...` and trick a logged-in user into minting a token that goes... well, to the user's own localhost:80. Not exploitable in practice (the attacker can't bind your loopback), but `state` keeps you honest.
- **Time out after a few minutes** — leaving the server running indefinitely if the user closes the tab is bad hygiene.
- **Strip the token from browser history** — the success page does `history.replaceState({}, "", "/")` so the token doesn't sit in the URL bar.

The dashboard side is also straightforward. The `/cli-login` route reads the query parameters, mints a PAT via the dashboard's existing API call, and redirects to localhost. If the user isn't authenticated yet, sessionStorage stashes the CLI parameters and the normal login callback resumes the flow:

```ts
// apps/dashboard/src/pages/Callback.vue (excerpt)
useHandleSignInCallback(() => {
  const cli = sessionStorage.getItem("imprint:cli-flow");
  if (cli) {
    sessionStorage.removeItem("imprint:cli-flow");
    const { port, state, name } = JSON.parse(cli);
    router.replace(`/cli-login?${new URLSearchParams({ port, state, name })}`);
    return;
  }
  router.replace("/dashboard");
});
```

---

## Piece 4 — Merge into the user's config without breaking it

Each tool stores MCP server configuration differently:

| Tool | Path | Format |
|---|---|---|
| Claude Code | `~/.claude/settings.json` | JSON, key `mcpServers.<name>` |
| Cursor | `~/.cursor/mcp.json` | JSON, same key |
| Codex CLI | `~/.codex/config.toml` | TOML, key `[mcp_servers.<name>]` |

For JSON tools, this is mechanical: parse, set the `mcpServers.imprint` key, write back. The hard requirement is **don't disturb anything else** — users will have other MCP servers, language settings, plugins, custom keybinds, all in the same file.

```ts
async function mergeJsonMcpServer(filePath, serverName, serverConfig) {
  let config = {};
  try {
    const raw = await fs.readFile(filePath, "utf8");
    if (raw.trim()) config = JSON.parse(raw);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  const mcpServers = config.mcpServers ?? {};
  mcpServers[serverName] = serverConfig;
  config.mcpServers = mcpServers;
  await fs.writeFile(filePath, JSON.stringify(config, null, 2) + "\n");
}
```

For TOML, we have a choice: ship a TOML parser (~50KB, against our zero-deps goal) or use **markered text replacement**. We picked the latter:

```toml
# === imprint:begin (managed — do not edit between markers) ===
[mcp_servers.imprint]
url = "https://imprint-api.hawkeye-xb.com/mcp"

[mcp_servers.imprint.headers]
Authorization = "Bearer imp_xxx"
# === imprint:end ===
```

On install, the CLI looks for the markers; if found, replaces between them; if not, appends to the end of the file. Idempotent, doesn't touch unrelated TOML sections, works without parsing.

This is the kind of approach that makes purists wince ("you should use a real parser"), but for a known managed block in a user-edited file, markers are robust and dependency-free.

---

## Piece 5 — Tell the AI what to actually do with the new tool

You can install an MCP server perfectly, configure auth flawlessly, and the AI will still ignore it — because nothing told the AI *when* to use it.

It turns out you don't need to ship a separate prompt. **The MCP `tools/list` description is the system prompt.** Claude Code, Cursor, and Codex all inject the description into the LLM's tool-definition section, which is part of the working context for every conversation.

Treat the description as instructions, not as documentation. Our `query` tool went from this (the syntax-only original):

> "Run a single command against your Imprint memory store. Whitelist: ls, cat, grep, write, rm. Use `ls /` at the start of each session."

To this (excerpts):

> "This is the user's long-term memory layer — context accumulating across Claude Code, Cursor, Codex, devices, and project directories. Without it, every session starts from amnesia. With it, you grow alongside the user across tools and time.
>
> **Treat memory as your default first move, not an afterthought:**
>
> - Open every non-trivial session with `ls /`. Don't ask the user 'what should I know about you?' — check first.
> - Save instinctively. The moment the user reveals a preference or gives feedback, `write` it. Don't wait for 'please remember this' — by then the signal is gone.
> - Update aggressively. Stale memories are worse than missing ones."

Notice what's directive vs. neutral:

- "*Don't ask the user* 'what should I know about you?'" — explicitly forbids the failure mode where the AI politely asks for context instead of fetching it.
- "*By then the signal is gone*" — gives a *reason* the AI is supposed to internalize, not a rule to follow blindly.
- "*Stale memories are worse than missing ones*" — frames the cost of inaction.

Tone matters. Passive framings ("you may use this if needed") produce models that never call the tool unprompted. Aggressive framings ("this is your default first move") get the AI checking memory at every session boundary, which is what we want.

The whole description is ~340 words. That's a real chunk of context budget — comparable to the file-system MCP server's description — but it pays for itself: every connection, every session, every model gets the same brief without any user-side prompt engineering.

---

## Piece 6 (bonus) — Decoupling the API URL via well-known

Once a CLI is published to npm, you can't change its hardcoded URLs without releasing a new version. If your worker domain ever changes (custom domain bound, infrastructure migration, etc.), every install is broken until users `npx --yes <pkg>@latest` again.

Solution: **don't hardcode**. Have the CLI fetch the current API base from a well-known JSON on the dashboard:

```json
// apps/dashboard/public/.well-known/imprint.json
{
  "api_base": "https://imprint-api.hawkeye-xb.com",
  "dashboard_url": "https://imprint.hawkeye-xb.com",
  "version": "0.0.1"
}
```

CLI lookup with fallbacks:

```ts
export async function resolveApiBase(): Promise<string> {
  if (process.env.IMPRINT_API_BASE) return process.env.IMPRINT_API_BASE;
  try {
    const res = await fetch(new URL("/.well-known/imprint.json", DASHBOARD_URL));
    if (res.ok) {
      const { api_base } = await res.json();
      if (typeof api_base === "string") return api_base;
    }
  } catch { /* fall through */ }
  return HARDCODED_FALLBACK;
}
```

Now when our worker URL changed (we initially used `<account>.workers.dev`, then bound a custom domain), updating the CLI was: edit one JSON file, redeploy the dashboard. Published CLI tarballs picked up the new URL on next invocation.

---

## What we'd do differently next time

- **Publish to npm from the start.** Tarball-via-Pages was a nice bootstrap but `npx --yes @scope/name` is genuinely shorter for users to type and remember. The "wait until we know it works" hesitation cost more than just publishing.
- **Pick a clean npm scope.** `@hawkeye-xb.com/imprint-cli` works but reads like an afterthought. A cleaner scope (`@imprint`, if available) would be worth the extra org setup.
- **Self-test the full flow earlier.** Going from "I tested locally" to "another person ran the npx command on a fresh machine" surfaces issues you can't anticipate (npx-from-pnpm-workspace silently fails, etc.).

## What worked unreasonably well

- **Hand-rolling MCP** instead of pulling in `@modelcontextprotocol/sdk`. The SDK assumes Node streams; on Cloudflare Workers, ~150 LOC of plain JSON-RPC over Hono was simpler and zero-surprise.
- **Static HTML fallback inside `#app`.** Free SEO, free AI-readability, no SSR machinery.
- **The well-known indirection pattern.** Decoupling shipped CLI binaries from your own infrastructure decisions is one of those small choices that pays off the day you need it.
- **MCP tool description as the system prompt.** Once you internalize that this *is* the system prompt for every connection, the design pressure shifts from "how do we configure each AI tool" to "how do we write this paragraph well."

---

If you're building a similar tool — a hosted MCP server, a shared agent integration, anything where the goal is "user pastes a URL and walks away" — the recipe is reusable. The trickiest piece is honestly the AI prompt, not the OAuth dance.

Source: [github.com/hawkeye-xb/imprint](https://github.com/hawkeye-xb/imprint)

Last updated: 2026-05-09
