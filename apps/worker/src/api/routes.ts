/**
 * REST API — same capability as MCP, for curl / future CLI. Mounted at /api/v1.
 * MVP: only the routes the dashboard actually needs (tokens) + memory CRUD.
 * Auth: PAT for memories, Logto for tokens (dashboard only).
 */

import { Hono } from "hono";
import {
  createTokenRequestSchema,
  recallQuerySchema,
  updateMemoryRequestSchema,
  writeMemoryRequestSchema,
  type TokenWithSecret,
} from "@imprint/shared";
import type { Env, Variables } from "../env.js";
import { mintToken } from "../auth/tokens.js";
import { requireLogto, requirePat } from "../auth/middleware.js";
import {
  deleteToken,
  insertToken,
  listTokensForUser,
} from "../db/tokens.js";
import {
  deleteMemory,
  listIndex,
  readMemory,
  searchMemories,
  upsertMemory,
} from "../db/memories.js";
import { isFtsAvailable } from "../mcp/fts.js";
import { findUserById, upsertUser } from "../db/users.js";

export function createApiRoutes() {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();

  // --- Tokens (Logto-authenticated, dashboard) ---
  app.use("/tokens", requireLogto);
  app.use("/tokens/*", requireLogto);

  app.get("/tokens", async (c) => {
    const auth = c.get("auth");
    const tokens = await listTokensForUser(c.env.DB, auth.userId);
    return c.json({ tokens });
  });

  app.post("/tokens", async (c) => {
    const auth = c.get("auth");
    const body = await c.req.json().catch(() => null);
    const parsed = createTokenRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid request", issues: parsed.error.issues }, 400);
    }

    // Ensure the user row exists before attaching a token. Email is
    // best-effort from the JWT `email` claim; null is fine.
    await upsertUser(c.env.DB, auth.userId, auth.email ?? null);

    const minted = await mintToken(c.env.TOKEN_HASH_PEPPER);
    const id = crypto.randomUUID();
    const token = await insertToken(c.env.DB, {
      id,
      userId: auth.userId,
      name: parsed.data.name,
      hash: minted.hash,
    });

    const response: TokenWithSecret = { ...token, secret: minted.plaintext };
    return c.json({ token: response }, 201);
  });

  app.delete("/tokens/:id", async (c) => {
    const auth = c.get("auth");
    const id = c.req.param("id");
    const removed = await deleteToken(c.env.DB, auth.userId, id);
    return removed ? c.body(null, 204) : c.json({ error: "not found" }, 404);
  });

  // --- Whoami (PAT-authenticated; lets CLI confirm which account a token is bound to) ---
  app.get("/whoami", requirePat, async (c) => {
    const auth = c.get("auth");
    const user = await findUserById(c.env.DB, auth.userId);
    return c.json({
      userId: auth.userId,
      email: user?.email ?? null,
      tokenId: auth.tokenId ?? null,
    });
  });

  // --- Me (Logto-authenticated; dashboard pings this on load to verify
  // the session is still valid. 401 here is the signal that triggers the
  // dashboard's signIn redirect — see apps/dashboard/src/api.ts.) ---
  app.get("/me", requireLogto, async (c) => {
    const auth = c.get("auth");
    return c.json({
      userId: auth.userId,
      email: auth.email ?? null,
    });
  });

  // --- Memories (PAT-authenticated, tool integrations) ---
  app.use("/memories", requirePat);
  app.use("/memories/*", requirePat);

  app.get("/memories", async (c) => {
    const auth = c.get("auth");
    const parsed = recallQuerySchema.safeParse({
      q: c.req.query("q"),
      path: c.req.query("path"),
      limit: c.req.query("limit"),
    });
    if (!parsed.success) {
      return c.json({ error: "invalid query", issues: parsed.error.issues }, 400);
    }
    const { q, path, limit: _limit } = parsed.data;

    if (q) {
      const fts = await isFtsAvailable(c.env.DB);
      const results = await searchMemories(c.env.DB, auth.userId, q, path ?? null, fts);
      return c.json({ memories: results });
    }
    const index = await listIndex(c.env.DB, auth.userId, path ?? "");
    return c.json({ index });
  });

  app.post("/memories", async (c) => {
    const auth = c.get("auth");
    const body = await c.req.json().catch(() => null);
    const parsed = writeMemoryRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid request", issues: parsed.error.issues }, 400);
    }
    const memory = await upsertMemory(
      c.env.DB,
      auth.userId,
      parsed.data.path,
      parsed.data.content,
    );
    return c.json({ memory }, 201);
  });

  app.get("/memories/:path{.+}", async (c) => {
    const auth = c.get("auth");
    const path = c.req.param("path");
    const memory = await readMemory(c.env.DB, auth.userId, path);
    if (!memory) return c.json({ error: "not found" }, 404);
    return c.json({ memory });
  });

  app.patch("/memories/:path{.+}", async (c) => {
    const auth = c.get("auth");
    const path = c.req.param("path");
    const body = await c.req.json().catch(() => null);
    const parsed = updateMemoryRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid request", issues: parsed.error.issues }, 400);
    }
    const memory = await upsertMemory(c.env.DB, auth.userId, path, parsed.data.content);
    return c.json({ memory });
  });

  app.delete("/memories/:path{.+}", async (c) => {
    const auth = c.get("auth");
    const path = c.req.param("path");
    const removed = await deleteMemory(c.env.DB, auth.userId, path);
    return removed ? c.body(null, 204) : c.json({ error: "not found" }, 404);
  });

  return app;
}
