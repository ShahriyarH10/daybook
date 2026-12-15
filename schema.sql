-- Run this once in your Neon SQL editor (or via psql) to set up the database.

CREATE TABLE IF NOT EXISTS tasks (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'other',
  priority    TEXT NOT NULL DEFAULT 'medium',
  due         DATE,
  notes       TEXT DEFAULT '',
  done        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks (due);

-- Journal entries (one per day, upserted by date)
CREATE TABLE IF NOT EXISTS journal_entries (
  id          TEXT PRIMARY KEY,
  date        DATE NOT NULL UNIQUE,  -- one entry per calendar day
  content     TEXT DEFAULT '',
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_journal_date ON journal_entries (date DESC);

-- Notepad: free-form notes addressed by URL (/n/<slug>), like notepad.pw
CREATE TABLE IF NOT EXISTS notes (
  slug           TEXT PRIMARY KEY,
  content        TEXT NOT NULL DEFAULT '',
  password_hash  TEXT,                 -- scrypt "salt:hash", NULL = open note
  share_id       TEXT NOT NULL UNIQUE, -- read-only link (/s/<share_id>)
  created_at     BIGINT NOT NULL,
  updated_at     BIGINT NOT NULL
);

-- Note history: a snapshot of the previous content, at most one every 5 minutes per note
CREATE TABLE IF NOT EXISTS note_versions (
  id          BIGSERIAL PRIMARY KEY,
  slug        TEXT NOT NULL REFERENCES notes(slug) ON DELETE CASCADE,
  content     TEXT NOT NULL,
  created_at  BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_note_versions_slug ON note_versions (slug, created_at DESC);

-- When a task was marked done (ms epoch); NULL when open or completed before this column existed
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at BIGINT;
