/**
 * Cloudflare Workers env bindings.
 *
 * Plain-text values come from `[vars]` in wrangler.toml (or Cloudflare
 * Dashboard → Variables). Secrets are populated from `.dev.vars` locally
 * and from Dashboard → Secrets in production.
 */
export interface Env {
  DB: D1Database;

  // [vars] (non-secret)
  PUBLIC_MCP_URL: string;
  DASHBOARD_ORIGIN: string;

  // Logto
  LOGTO_ENDPOINT: string;
  LOGTO_APP_ID: string;
  LOGTO_JWKS_URI: string;
  LOGTO_AUDIENCE: string;

  // PAT hashing
  TOKEN_HASH_PEPPER: string;
}

export interface AuthContext {
  userId: string;
  /** Where the auth came from — informs which routes are allowed. */
  source: "logto" | "pat";
  /** Token row ID, only set for `pat`. */
  tokenId?: string;
  /** Email from JWT `email` claim, only available for `logto` source. */
  email?: string;
}

export type Variables = {
  auth: AuthContext;
};
