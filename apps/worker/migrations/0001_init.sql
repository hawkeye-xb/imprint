-- Initial schema for Imprint.
--
-- Migrations are append-only. Never edit a file once it has shipped to
-- production — write a new 0002_*.sql instead.

-- ---------------------------------------------------------------------------
-- users: synced from Logto's `sub` claim on first authenticated request.
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  email       TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE UNIQUE INDEX idx_users_email
  ON users(email)
  WHERE email IS NOT NULL AND email != '';

-- ---------------------------------------------------------------------------
-- tokens: Personal API Tokens. Plaintext shown to user once at creation;
-- only the peppered SHA-256 is stored. `hash` is unique to enable lookup.
-- ---------------------------------------------------------------------------
CREATE TABLE tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  hash        TEXT NOT NULL UNIQUE,
  last_used   INTEGER,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_tokens_user ON tokens(user_id);

-- ---------------------------------------------------------------------------
-- memories: the actual content. (user_id, path) is unique so write-by-path
-- is idempotent (ON CONFLICT … DO UPDATE).
-- ---------------------------------------------------------------------------
CREATE TABLE memories (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  content     TEXT NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(user_id, path)
);

CREATE INDEX idx_memories_user_path     ON memories(user_id, path);
CREATE INDEX idx_memories_user_updated  ON memories(user_id, updated_at DESC);

-- ---------------------------------------------------------------------------
-- memories_fts: FTS5 virtual table for `grep`.
--
-- Tokenizer choice: `trigram` (verified working in D1, 2026-05-09).
--   - Indexes overlapping 3-character windows, language-agnostic.
--   - Handles English ("Swift", "macOS") AND CJK ("小红书") in one tokenizer.
--   - unicode61 was the architecture doc's first guess but doesn't tokenize
--     contiguous CJK strings — query "小红书" returns no rows even when the
--     content contains 小红书. Trigram fixes that with no extra setup.
--   - Caveat: queries shorter than 3 characters won't match. Acceptable.
--
-- If D1 ever ships without FTS5, drop this CREATE VIRTUAL TABLE and the
-- triggers below. The query layer probes for the virtual table at runtime
-- (mcp/fts.ts) and falls back to LIKE search transparently.
-- ---------------------------------------------------------------------------
CREATE VIRTUAL TABLE memories_fts USING fts5(
  path,
  content,
  content=memories,
  content_rowid=rowid,
  tokenize="trigram"
);

-- Keep the FTS index in sync with the source table.
CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, path, content)
  VALUES (new.rowid, new.path, new.content);
END;

CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, path, content)
  VALUES ('delete', old.rowid, old.path, old.content);
END;

CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, path, content)
  VALUES ('delete', old.rowid, old.path, old.content);
  INSERT INTO memories_fts(rowid, path, content)
  VALUES (new.rowid, new.path, new.content);
END;
