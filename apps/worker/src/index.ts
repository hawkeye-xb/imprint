import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Env, Variables } from "./env.js";
import { requirePat } from "./auth/middleware.js";
import { handleMcpRequest } from "./mcp/server.js";
import { isFtsAvailable } from "./mcp/fts.js";
import { createApiRoutes } from "./api/routes.js";

const app = new Hono<{ Bindings: Env; Variables: Variables }>();

app.use("*", async (c, next) => {
  // DASHBOARD_ORIGIN may be a single origin or a comma-separated allowlist
  // (e.g. "https://imprint.hawkeye-xb.com,https://imprint-dashboard.pages.dev")
  // so the prod custom domain and CF's preview URL can both reach the API.
  const raw = c.env.DASHBOARD_ORIGIN ?? "";
  const allowed = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const handler = cors({
    origin: (reqOrigin) => {
      if (allowed.length === 0) return reqOrigin ?? "*";
      return allowed.includes(reqOrigin) ? reqOrigin : null;
    },
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Authorization", "Content-Type", "Mcp-Session-Id"],
    maxAge: 600,
  });
  return handler(c, next);
});

app.get("/", (c) =>
  c.json({
    name: "imprint",
    version: "0.0.1",
    docs: "https://github.com/imprint/imprint",
  }),
);

app.get("/health", async (c) => {
  const fts = await isFtsAvailable(c.env.DB);
  return c.json({ ok: true, fts });
});

// MCP Streamable HTTP endpoint. Stateless JSON response mode.
app.post("/mcp", requirePat, async (c) => {
  const body = await c.req.json().catch(() => null);
  if (body === null) {
    return c.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } },
      400,
    );
  }
  const auth = c.get("auth");
  const fts = await isFtsAvailable(c.env.DB);
  const response = await handleMcpRequest(body, {
    db: c.env.DB,
    userId: auth.userId,
    ftsAvailable: fts,
  });
  if (response === null) {
    // All inputs were notifications; spec says return 202 with no body.
    return c.body(null, 202);
  }
  return c.json(response);
});

// MCP also defines GET /mcp for server→client SSE streams (server-initiated
// notifications). We don't issue any in MVP, so respond 405 — clients that
// optimistically open this stream will fall back to POST-only mode.
app.get("/mcp", (c) => c.text("method not allowed", 405));

app.route("/api/v1", createApiRoutes());

app.notFound((c) => c.json({ error: "not found" }, 404));

app.onError((err, c) => {
  console.error("worker error", err);
  return c.json({ error: "internal error" }, 500);
});

export default app;
