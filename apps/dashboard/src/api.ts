import { useLogto } from "@logto/vue";
import type { Token, TokenWithSecret } from "@imprint/shared";

const apiBase = import.meta.env.VITE_API_BASE;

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
