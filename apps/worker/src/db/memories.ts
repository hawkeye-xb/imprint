import type { Memory, MemoryIndexEntry } from "@imprint/shared";

const MAX_RESULTS = 50;

export async function listIndex(
  db: D1Database,
  userId: string,
  pathPrefix: string,
): Promise<MemoryIndexEntry[]> {
  // Group by the first segment under the given prefix so `ls /` returns
  // top-level "folders" and `ls dev/` returns sub-folders.
  const prefix = pathPrefix === "" ? "" : pathPrefix + "/";

  const stmt = db.prepare(
    `SELECT path, count, last_updated FROM (
       SELECT
         CASE
           WHEN instr(substr(path, ?2 + 1), '/') > 0
             THEN substr(path, 1, ?2 + instr(substr(path, ?2 + 1), '/') - 1)
           ELSE path
         END AS path,
         COUNT(*) AS count,
         MAX(updated_at) AS last_updated
       FROM memories
       WHERE user_id = ?1 AND (path = ?3 OR path LIKE ?4)
       GROUP BY 1
     )
     ORDER BY last_updated DESC
     LIMIT ?5`,
  );

  const result = await stmt
    .bind(userId, prefix.length, pathPrefix, prefix + "%", MAX_RESULTS)
    .all<{ path: string; count: number; last_updated: number }>();

  return (result.results ?? []).map((row) => ({
    path: row.path,
    count: row.count,
    lastUpdated: row.last_updated,
  }));
}

export async function readMemory(
  db: D1Database,
  userId: string,
  path: string,
): Promise<Memory | null> {
  const row = await db
    .prepare(
      `SELECT id, user_id, path, content, created_at, updated_at
       FROM memories
       WHERE user_id = ?1 AND path = ?2
       LIMIT 1`,
    )
    .bind(userId, path)
    .first<{
      id: string;
      user_id: string;
      path: string;
      content: string;
      created_at: number;
      updated_at: number;
    }>();

  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    path: row.path,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function searchMemories(
  db: D1Database,
  userId: string,
  keyword: string,
  pathPrefix: string | null,
  useFts: boolean,
): Promise<Memory[]> {
  if (useFts) {
    return ftsSearch(db, userId, keyword, pathPrefix);
  }
  return likeSearch(db, userId, keyword, pathPrefix);
}

async function ftsSearch(
  db: D1Database,
  userId: string,
  keyword: string,
  pathPrefix: string | null,
): Promise<Memory[]> {
  const escaped = escapeFtsQuery(keyword);
  const sql = pathPrefix
    ? `SELECT m.id, m.user_id, m.path, m.content, m.created_at, m.updated_at
       FROM memories_fts f
       JOIN memories m ON m.rowid = f.rowid
       WHERE f.memories_fts MATCH ?1
         AND m.user_id = ?2
         AND m.path LIKE ?3
       ORDER BY rank
       LIMIT ?4`
    : `SELECT m.id, m.user_id, m.path, m.content, m.created_at, m.updated_at
       FROM memories_fts f
       JOIN memories m ON m.rowid = f.rowid
       WHERE f.memories_fts MATCH ?1
         AND m.user_id = ?2
       ORDER BY rank
       LIMIT ?3`;

  const stmt = db.prepare(sql);
  const bound = pathPrefix
    ? stmt.bind(escaped, userId, pathPrefix + "%", MAX_RESULTS)
    : stmt.bind(escaped, userId, MAX_RESULTS);

  const result = await bound.all<MemoryRow>();
  return (result.results ?? []).map(rowToMemory);
}

async function likeSearch(
  db: D1Database,
  userId: string,
  keyword: string,
  pathPrefix: string | null,
): Promise<Memory[]> {
  const like = "%" + escapeLike(keyword) + "%";
  const sql = pathPrefix
    ? `SELECT id, user_id, path, content, created_at, updated_at
       FROM memories
       WHERE user_id = ?1
         AND path LIKE ?2
         AND content LIKE ?3 ESCAPE '\\'
       ORDER BY updated_at DESC
       LIMIT ?4`
    : `SELECT id, user_id, path, content, created_at, updated_at
       FROM memories
       WHERE user_id = ?1
         AND content LIKE ?2 ESCAPE '\\'
       ORDER BY updated_at DESC
       LIMIT ?3`;

  const stmt = db.prepare(sql);
  const bound = pathPrefix
    ? stmt.bind(userId, pathPrefix + "%", like, MAX_RESULTS)
    : stmt.bind(userId, like, MAX_RESULTS);

  const result = await bound.all<MemoryRow>();
  return (result.results ?? []).map(rowToMemory);
}

export async function upsertMemory(
  db: D1Database,
  userId: string,
  path: string,
  content: string,
): Promise<Memory> {
  const now = Math.floor(Date.now() / 1000);
  const id = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO memories (id, user_id, path, content, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT(user_id, path) DO UPDATE SET
         content = excluded.content,
         updated_at = excluded.updated_at`,
    )
    .bind(id, userId, path, content, now)
    .run();

  const memory = await readMemory(db, userId, path);
  if (!memory) {
    throw new Error("upsert succeeded but memory disappeared");
  }
  return memory;
}

export async function deleteMemory(
  db: D1Database,
  userId: string,
  path: string,
): Promise<boolean> {
  const result = await db
    .prepare(`DELETE FROM memories WHERE user_id = ?1 AND path = ?2`)
    .bind(userId, path)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

interface MemoryRow {
  id: string;
  user_id: string;
  path: string;
  content: string;
  created_at: number;
  updated_at: number;
}

function rowToMemory(row: MemoryRow): Memory {
  return {
    id: row.id,
    userId: row.user_id,
    path: row.path,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * FTS5 query strings have their own syntax — quote the user-provided
 * keyword so e.g. `grep "AI:" dev/` doesn't try to parse `:` as a column
 * filter.
 */
function escapeFtsQuery(keyword: string): string {
  return `"${keyword.replace(/"/g, '""')}"`;
}

function escapeLike(keyword: string): string {
  return keyword.replace(/[\\%_]/g, (c) => "\\" + c);
}
