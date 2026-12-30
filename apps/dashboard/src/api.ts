import { useLogto } from "@logto/vue";
import type { Token, TokenWithSecret } from "@imprint/shared";
import { callbackUrl } from "./logto";

const apiBase = import.meta.env.VITE_API_BASE;

// Loud-fail guard: if a production build accidentally ships a dev API
// base (e.g. `pnpm build` ran without `.env.production`), every fetch
// would otherwise fail with the unhelpful "Failed to fetch". Detect
// the mismatch at module load and throw with a clear remediation.
if (typeof window !== "undefined") {
  const hostIsLocal = /^(localhost|127\.|\[?::1)/i.test(window.location.hostname);
  const baseIsLocal = /^(https?:\/\/)?(localhost|127\.|\[?::1)/i.test(apiBase ?? "");
  if (!hostIsLocal && baseIsLocal) {
    throw new Error(
      `Misconfigured dashboard build: VITE_API_BASE=${apiBase} but page is served from ${window.location.origin}. ` +
        `Rebuild with apps/dashboard/.env.production present.`,
    );
  }
}

export interface MeResponse {
  userId: string;
  email: string | null;
}

export interface ApiClient {
  me(): Promise<MeResponse>;
  listTokens(): Promise<Token[]>;
  createToken(name: string): Promise<TokenWithSecret>;
  deleteToken(id: string): Promise<void>;
}

/**
 * Thrown by `authedFetch` when the request expired/invalid auth. Callers
 * may ignore it — by the time it surfaces the SDK has already started a
 * signIn redirect, so the page will navigate away on its own. We still
 * throw so awaiting code stops executing instead of running with stale
 * assumptions.
 */
export class SessionExpiredError extends Error {
  constructor() {
    super("session expired — redirecting to login");
    this.name = "SessionExpiredError";
  }
}

export function useApi(): ApiClient {
  const { getIdToken, signIn } = useLogto();

  async function redirectToLogin(): Promise<never> {
    // Fire-and-forget: signIn navigates the browser, but if it fails
    // (popup blocked / network) we still want the throw below to halt
    // the current call chain rather than continue with a stale token.
    void signIn(callbackUrl);
    throw new SessionExpiredError();
  }

  async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await getIdToken();
    if (!token) {
      // No token at all: SDK never authenticated or storage was wiped.
      // Send the user through login rather than fail with a confusing
      // "not authenticated" message that has no action attached.
      return redirectToLogin();
    }
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(`${apiBase}${path}`, { ...init, headers });
    if (res.status === 401) {
      // JWT was rejected by the worker — Logto refresh failed, token was
      // revoked, or audience changed. Any of these mean the user has to
      // re-authenticate; there's no recovery path from in-page state.
      return redirectToLogin();
    }
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`API ${res.status}: ${text}`);
    }
    return res;
  }

  return {
    async me() {
      const res = await authedFetch("/api/v1/me");
      return (await res.json()) as MeResponse;
    },
    async listTokens() {
      const res = await authedFetch("/api/v1/tokens");
      const data = (await res.json()) as { tokens: Token[] };
      return data.tokens;
    },
    async createToken(name: string) {
      const res = await authedFetch("/api/v1/tokens", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      const data = (await res.json()) as { token: TokenWithSecret };
      return data.token;
    },
    async deleteToken(id: string) {
      await authedFetch(`/api/v1/tokens/${id}`, { method: "DELETE" });
    },
  };
}
