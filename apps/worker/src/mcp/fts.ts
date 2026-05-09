/**
 * Detect at runtime whether D1 has the FTS5 virtual table available.
 *
 * Result is cached per-isolate. If the probe fails (e.g. older D1 build
 * that doesn't ship with FTS5), we fall back to LIKE search — slower, but
 * functional. The architecture doc flags this as a known unknown.
 */

let cached: boolean | null = null;

export async function isFtsAvailable(db: D1Database): Promise<boolean> {
  if (cached !== null) return cached;
  try {
    const row = await db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name = 'memories_fts' LIMIT 1`,
      )
      .first<{ name: string }>();
    cached = row?.name === "memories_fts";
  } catch {
    cached = false;
  }
  return cached;
}

/** Test-only: reset the cache between tests. */
export function _resetFtsCache(): void {
  cached = null;
}
