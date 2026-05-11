import { useLogto } from "@logto/vue";
import type { Token, TokenWithSecret } from "@imprint/shared";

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

export interface ApiClient {
  listTokens(): Promise<Token[]>;
  createToken(name: string): Promise<TokenWithSecret>;
  deleteToken(id: string): Promise<void>;
}

export function useApi(): ApiClient {
  const { getIdToken } = useLogto();

  async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await getIdToken();
    if (!token) throw new Error("not authenticated");
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(`${apiBase}${path}`, { ...init, headers });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`API ${res.status}: ${text}`);
    }
    return res;
  }

  return {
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
