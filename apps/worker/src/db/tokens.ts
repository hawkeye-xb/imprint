import type { Token } from "@imprint/shared";

interface TokenRow {
  id: string;
  user_id: string;
  name: string;
  hash: string;
  last_used: number | null;
  created_at: number;
}

function rowToToken(row: TokenRow): Token {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    lastUsed: row.last_used,
    createdAt: row.created_at,
  };
}

export async function listTokensForUser(
  db: D1Database,
  userId: string,
): Promise<Token[]> {
  const result = await db
    .prepare(
      `SELECT id, user_id, name, hash, last_used, created_at
       FROM tokens WHERE user_id = ?1 ORDER BY created_at DESC`,
    )
    .bind(userId)
    .all<TokenRow>();
  return (result.results ?? []).map(rowToToken);
}

export async function insertToken(
  db: D1Database,
  args: { id: string; userId: string; name: string; hash: string },
): Promise<Token> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO tokens (id, user_id, name, hash, last_used, created_at)
       VALUES (?1, ?2, ?3, ?4, NULL, ?5)`,
    )
    .bind(args.id, args.userId, args.name, args.hash, now)
    .run();
  return {
    id: args.id,
    userId: args.userId,
    name: args.name,
    lastUsed: null,
    createdAt: now,
  };
}

export async function findTokenByHash(
  db: D1Database,
  hash: string,
): Promise<Token | null> {
  const row = await db
    .prepare(
      `SELECT id, user_id, name, hash, last_used, created_at
       FROM tokens WHERE hash = ?1 LIMIT 1`,
    )
    .bind(hash)
    .first<TokenRow>();
  return row ? rowToToken(row) : null;
}

export async function touchTokenLastUsed(
  db: D1Database,
  tokenId: string,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(`UPDATE tokens SET last_used = ?1 WHERE id = ?2`)
    .bind(now, tokenId)
    .run();
}

export async function deleteToken(
  db: D1Database,
  userId: string,
  tokenId: string,
): Promise<boolean> {
  const result = await db
    .prepare(`DELETE FROM tokens WHERE user_id = ?1 AND id = ?2`)
    .bind(userId, tokenId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}
