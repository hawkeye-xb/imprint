import { TOKEN_PREFIX } from "@imprint/shared";

const TOKEN_BYTES = 32;

export interface NewToken {
  /** Plaintext token, e.g. `imp_<base64url>`. Show once, never store. */
  plaintext: string;
  /** Hex SHA-256 of `pepper || plaintext`. Stored in D1. */
  hash: string;
}

/** Generate a new PAT and its peppered hash. */
export async function mintToken(pepper: string): Promise<NewToken> {
  const bytes = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  const plaintext = TOKEN_PREFIX + base64UrlEncode(bytes);
  const hash = await hashToken(plaintext, pepper);
  return { plaintext, hash };
}

/** Compute the stored hash for a presented token. */
export async function hashToken(plaintext: string, pepper: string): Promise<string> {
  const data = new TextEncoder().encode(pepper + plaintext);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return hex(digest);
}

export function looksLikeToken(s: string): boolean {
  return s.startsWith(TOKEN_PREFIX) && s.length >= TOKEN_PREFIX.length + 16;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += bytes[i]!.toString(16).padStart(2, "0");
  return s;
}
