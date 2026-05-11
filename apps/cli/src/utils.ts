import { exec } from "node:child_process";
import net from "node:net";

export async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        server.close(() => resolve(port));
      } else {
        reject(new Error("could not determine free port"));
      }
    });
  });
}

/**
 * Open URL in the user's default browser. Best effort — if it fails, the
 * caller should print the URL so the user can click manually.
 */
export function openBrowser(url: string): void {
  const platform = process.platform;
  const cmd =
    platform === "darwin"
      ? `open "${url}"`
      : platform === "win32"
        ? `start "" "${url}"`
        : `xdg-open "${url}"`;
  exec(cmd, (err) => {
    if (err) {
      // Caller prints URL anyway, so silent fail is fine here.
    }
  });
}

const SUCCESS_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Imprint — authorized</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
         display: flex; align-items: center; justify-content: center;
         height: 100vh; margin: 0; background: #f7f9fa; color: #1a1a1a; }
  .card { background: white; padding: 2rem 3rem; border-radius: 8px;
          border: 1px solid #e5e7eb; text-align: center; }
  h1 { color: #007c8b; margin: 0 0 0.5rem; }
  p { color: #666; margin: 0; }
  .hint { font-size: 0.85rem; color: #999; margin-top: 0.75rem; }
</style>
<script>
  history.replaceState({}, "", "/");
  // Try to auto-close. Most browsers block window.close() on user-
  // opened tabs, but the call is harmless when it fails and saves
  // a click when it succeeds (Safari, scripted Firefox, etc.).
  setTimeout(() => {
    try { window.close(); } catch (_) {}
  }, 600);
</script></head>
<body><div class="card">
  <h1>✓ Authorized</h1>
  <p>Return to your terminal.</p>
  <p class="hint">This tab should close automatically; if it doesn't, you can close it.</p>
</div></body></html>`;

const ERROR_HTML = (msg: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Imprint — error</title></head>
<body style="font-family: sans-serif; padding: 2rem">
  <h1 style="color: #b91c1c">Authorization failed</h1>
  <pre>${escapeHtml(msg)}</pre>
</body></html>`;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[c]!,
  );
}

export const successPage = SUCCESS_HTML;
export const errorPage = ERROR_HTML;
