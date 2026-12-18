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

-- Notes that only the owner can open by address. Existing notes become private;
-- new ones are saved with FALSE explicitly.
ALTER TABLE notes ADD COLUMN IF NOT EXISTS owner_only BOOLEAN NOT NULL DEFAULT TRUE;

-- Abuse limits. visitor is a keyed hash, never a raw address. Rows are deleted within a day.
CREATE TABLE IF NOT EXISTS rate_limits (
  visitor       TEXT NOT NULL,
  kind          TEXT NOT NULL,
  window_start  BIGINT NOT NULL,
  hits          INTEGER NOT NULL,
  PRIMARY KEY (visitor, kind, window_start)
);

-- The owner's password once it has been changed in the app. No row, or a NULL hash, means the
-- password is the one in OWNER_PASSWORD_HASH. version goes up on every change and every reset,
-- which signs out other devices; never delete the row or lower it.
CREATE TABLE IF NOT EXISTS owner_password (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  hash     TEXT,
  version  INTEGER NOT NULL
);

-- Renamed notes. slug never changes; name is what the note's link says now (NULL = still slug).
-- note_names holds every name a note has had, so its earlier links keep working.
ALTER TABLE notes ADD COLUMN IF NOT EXISTS name TEXT;
CREATE TABLE IF NOT EXISTS note_names (
  name  TEXT PRIMARY KEY,
  slug  TEXT NOT NULL REFERENCES notes(slug) ON DELETE CASCADE
);

-- Deleted notes stay for 30 days (deleted_at, ms epoch) so they can be restored. creator_key is a
-- hash of the key only the person who made the note was given; it decides who sets the first password.
ALTER TABLE notes ADD COLUMN IF NOT EXISTS deleted_at BIGINT;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS creator_key TEXT;
