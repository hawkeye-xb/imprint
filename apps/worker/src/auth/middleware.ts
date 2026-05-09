import type { Context, MiddlewareHandler } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AuthContext, Env, Variables } from "../env.js";
import { findTokenByHash, touchTokenLastUsed } from "../db/tokens.js";
import { hashToken, looksLikeToken } from "./tokens.js";

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function jwksFor(uri: string) {
  let cached = jwksCache.get(uri);
  if (!cached) {
    cached = createRemoteJWKSet(new URL(uri));
    jwksCache.set(uri, cached);
  }
  return cached;
}

/** Require a valid PAT (`Authorization: Bearer imp_…`). */
export const requirePat: MiddlewareHandler<{
  Bindings: Env;
  Variables: Variables;
}> = async (c, next) => {
  const bearer = readBearer(c);
  if (!bearer || !looksLikeToken(bearer)) {
    return unauthorized(c, "missing or malformed bearer token");
  }

  const hash = await hashToken(bearer, c.env.TOKEN_HASH_PEPPER);
  const token = await findTokenByHash(c.env.DB, hash);
  if (!token) {
    return unauthorized(c, "token revoked or unknown");
  }

  // Best-effort; don't fail the request if this update fails.
  c.executionCtx.waitUntil(touchTokenLastUsed(c.env.DB, token.id));

  const auth: AuthContext = {
    userId: token.userId,
    source: "pat",
    tokenId: token.id,
  };
  c.set("auth", auth);
  await next();
};

/** Require a valid Logto JWT (used by dashboard endpoints). */
export const requireLogto: MiddlewareHandler<{
  Bindings: Env;
  Variables: Variables;
}> = async (c, next) => {
  const bearer = readBearer(c);
  if (!bearer) return unauthorized(c, "missing bearer token");

  try {
    const { payload } = await jwtVerify(bearer, jwksFor(c.env.LOGTO_JWKS_URI), {
      issuer: c.env.LOGTO_ENDPOINT.replace(/\/+$/, "") + "/oidc",
      audience: c.env.LOGTO_AUDIENCE,
    });
    const sub = payload.sub;
    if (typeof sub !== "string" || sub.length === 0) {
      return unauthorized(c, "jwt missing sub claim");
    }
    const email = typeof payload.email === "string" ? payload.email : undefined;
    c.set("auth", { userId: sub, source: "logto", email });
    await next();
  } catch (err) {
    return unauthorized(c, "jwt verification failed: " + (err as Error).message);
  }
};

function readBearer(c: Ctx): string | null {
  const header = c.req.header("authorization");
  if (!header) return null;
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m ? m[1]!.trim() : null;
}

function unauthorized(c: Ctx, reason: string) {
  return c.json({ error: "unauthorized", reason }, 401);
}
