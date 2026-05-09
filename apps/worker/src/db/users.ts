import type { User } from "@imprint/shared";

export async function findUserById(db: D1Database, id: string): Promise<User | null> {
  const row = await db
    .prepare(`SELECT id, email, created_at FROM users WHERE id = ?1`)
    .bind(id)
    .first<{ id: string; email: string | null; created_at: number }>();
  if (!row) return null;
  return { id: row.id, email: row.email, createdAt: row.created_at };
}

/**
 * Upsert a user keyed by Logto `sub`. Email is best-effort: it comes from the
 * access token's `email` claim, which is only present if Logto is configured
 * to include it. We never block on missing email — the user row exists purely
 * to satisfy the FK on tokens/memories.
 */
export async function upsertUser(
  db: D1Database,
  id: string,
  email: string | null,
): Promise<User> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO users (id, email, created_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(id) DO UPDATE SET email = COALESCE(excluded.email, users.email)`,
    )
    .bind(id, email, now)
    .run();
  return { id, email, createdAt: now };
}
