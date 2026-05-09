export interface User {
  id: string;
  email: string | null;
  createdAt: number;
}

export interface Token {
  id: string;
  userId: string;
  name: string;
  lastUsed: number | null;
  createdAt: number;
}

export interface TokenWithSecret extends Token {
  /** Plaintext token, returned only once at creation. */
  secret: string;
}

export interface Memory {
  id: string;
  userId: string;
  path: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryIndexEntry {
  path: string;
  count: number;
  lastUpdated: number;
}

export type QueryCommand =
  | { type: "ls"; path: string }
  | { type: "cat"; path: string }
  | { type: "grep"; keyword: string; path: string | null }
  | { type: "write"; path: string; content: string }
  | { type: "rm"; path: string };

export const TOKEN_PREFIX = "imp_" as const;
