import http from "node:http";
import os from "node:os";
import crypto from "node:crypto";
import { DASHBOARD_URL, resolveApiBase, writeCredentials } from "./config.js";
import { findFreePort, openBrowser, successPage, errorPage } from "./utils.js";

const TOKEN_PREFIX = "imp_";

export async function login(): Promise<string> {
  const port = await findFreePort();
  const state = crypto.randomBytes(16).toString("hex");
  const user = process.env.USER || os.userInfo().username || "user";
  const name = `${user}@${friendlyHostname()}`;

  const tokenPromise = waitForCallback(port, state);

  const url = new URL("/cli-login", DASHBOARD_URL);
  url.searchParams.set("port", String(port));
  url.searchParams.set("state", state);
  url.searchParams.set("name", name);

  console.log("→ Opening browser to authorize…");
  console.log(`  If it doesn't open, visit:\n  ${url.toString()}\n`);
  openBrowser(url.toString());

  const token = await tokenPromise;
  const apiBase = await resolveApiBase();
  await writeCredentials(token, apiBase);
  console.log(`✓ Logged in. Token saved.`);
  return token;
}

/**
 * macOS returns the literal string "bogon" from `os.hostname()` when
 * reverse-DNS resolution of the machine's IP fails (RFC 6890 "bogus"
 * addresses, common on home Wi-Fi). It's visually ugly in token names
 * but harmless. Fall back to "local" and strip the trailing ".local"
 * suffix mDNS sometimes appends.
 */
function friendlyHostname(): string {
  const raw = os.hostname();
  if (!raw || raw === "bogon" || raw.startsWith("bogon.")) return "local";
  return raw.replace(/\.local$/, "");
}

function waitForCallback(port: number, expectedState: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => {
        server.close();
        reject(new Error("timed out waiting for browser callback (5 min)"));
      },
      5 * 60 * 1000,
    );

    const server = http.createServer((req, res) => {
      if (!req.url) return;
      // Only accept callbacks from a localhost browser; reject anything that
      // claims a different Host header.
      const host = req.headers.host ?? "";
      if (!host.startsWith("127.0.0.1") && !host.startsWith("localhost")) {
        res.writeHead(400);
        res.end();
        return;
      }

      const requrl = new URL(req.url, `http://localhost:${port}`);
      if (requrl.pathname !== "/callback") {
        res.writeHead(404);
        res.end();
        return;
      }

      const token = requrl.searchParams.get("token");
      const state = requrl.searchParams.get("state");
      const error = requrl.searchParams.get("error");

      if (error) {
        respond(res, 400, errorPage(error));
        finish(new Error(`dashboard reported: ${error}`));
        return;
      }
      if (state !== expectedState) {
        respond(res, 400, errorPage("state mismatch — possible CSRF"));
        finish(new Error("state mismatch in callback"));
        return;
      }
      if (!token || !token.startsWith(TOKEN_PREFIX)) {
        respond(res, 400, errorPage("missing or malformed token"));
        finish(new Error("missing token in callback"));
        return;
      }

      respond(res, 200, successPage);
      finish(null, token);
    });

    server.on("error", (err) => finish(err));
    server.listen(port, "127.0.0.1");

    function finish(err: Error | null, token?: string) {
      clearTimeout(timeout);
      server.close();
      // `close()` alone is graceful — it waits for keep-alive sockets
      // to idle out, which can hang the CLI for seconds after the
      // browser already sent the callback. Force-close everything
      // (Node 18.2+).
      server.closeAllConnections();
      if (err) reject(err);
      else if (token) resolve(token);
    }

    function respond(res: http.ServerResponse, status: number, body: string) {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
      res.end(body);
    }
  });
}
