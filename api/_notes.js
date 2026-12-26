import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { sql } from './_db.js';

export const TRASH_MS = 30 * 24 * 60 * 60_000;

// The key given to whoever makes a note. Only its hash is stored.
export const newKey = () => randomBytes(16).toString('base64url');
export const hashKey = key => createHash('sha256').update(String(key)).digest('hex');
export function keyOk(given, storedHash) {
  if (typeof given !== 'string' || !given || !storedHash) return false;
  const a = Buffer.from(hashKey(given)), b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Wipes notes deleted over 30 days ago. A note at a random link stays behind, empty, so the link is never
// handed out again; names a person chose are freed (unless they look like random links).
const RANDOM = '^([0-9a-f]{32}|(?=.*[0-9])(?=.*[a-z])[a-z0-9]{8})$';
export async function purgeDeleted(now = Date.now()) {
  const cutoff = now - TRASH_MS;
  await sql`DELETE FROM note_versions WHERE slug IN (SELECT slug FROM notes WHERE deleted_at < ${cutoff})`;
  await sql`UPDATE notes SET content = '', password_hash = NULL WHERE deleted_at < ${cutoff} AND content <> ''`;
  await sql`DELETE FROM note_names WHERE name !~ ${RANDOM} AND slug IN (SELECT slug FROM notes WHERE deleted_at < ${cutoff})`;
  await sql`DELETE FROM notes WHERE deleted_at < ${cutoff} AND slug !~ ${RANDOM}`;
}

// Postgres for "no such table": the code is live but schema.sql hasn't been re-run yet
export const noNamesYet = err => err?.code === '42P01';

// The note a link opens: any name it has or had, or the address it was created at
export async function findNote(address) {
  try {
    const [row] = await sql`
      SELECT * FROM notes
      WHERE slug = COALESCE((SELECT slug FROM note_names WHERE name = ${address}), ${address})`;
    return row;
  } catch (err) {
    if (!noNamesYet(err)) throw err;
    const [row] = await sql`SELECT * FROM notes WHERE slug = ${address}`;
    return row;
  }
}

// Gives the note a new current name, if its password is still the one that was checked.
// No row back means the name belongs to another note, or the password changed.
export async function renameNote(slug, name, checkedHash) {
  const [row] = await sql`
    WITH claim AS (
      INSERT INTO note_names (name, slug)
      SELECT ${name}::text, ${slug}::text
      WHERE NOT EXISTS (SELECT 1 FROM notes WHERE slug = ${name} AND slug <> ${slug})
        AND EXISTS (SELECT 1 FROM notes WHERE slug = ${slug} AND password_hash IS NOT DISTINCT FROM ${checkedHash}::text)
      ON CONFLICT (name) DO UPDATE SET slug = note_names.slug WHERE note_names.slug = EXCLUDED.slug
      RETURNING name)
    UPDATE notes SET name = claim.name FROM claim
    WHERE notes.slug = ${slug} AND notes.password_hash IS NOT DISTINCT FROM ${checkedHash}::text
    RETURNING notes.*`;
  return row;
}

export const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Documents are stored as HTML and may embed resized images; Vercel caps request bodies at 4.5 MB
export const MAX_LEN = 4_000_000;
// Anyone can make a note, so its history may not fill the database
export const MAX_HISTORY = 20_000_000;

// How many bytes a save adds to the database. With a snapshot the old text moves to the history,
// which then drops its oldest versions: the same rule as in saveNote.
export async function savedGrowth({ slug, content }, text, snapshot) {
  const grows = Buffer.byteLength(text) - Buffer.byteLength(content);
  if (!snapshot) return grows;
  const [{ dropped }] = await sql`
    SELECT COALESCE(sum(octet_length(content)), 0) AS dropped FROM (
      SELECT content, row_number() OVER w AS n, sum(length(content)) OVER w AS total
      FROM note_versions WHERE slug = ${slug} WINDOW w AS (ORDER BY created_at DESC, id DESC)
    ) v WHERE n + 1 > 50 OR total + ${[...content].length}::int > ${MAX_HISTORY}`;
  return grows + Buffer.byteLength(content) - Number(dropped);
}

// Saves only over the version that was read, with the password that was checked; no row back means one of
// them changed. One statement, so a save that fails can't leave its snapshot behind uncounted.
export async function saveNote({ slug, content, password_hash, updated_at }, { text, hash, now, snapshot }) {
  const [row] = await sql`
    WITH saved AS (
      UPDATE notes SET content = ${text}, password_hash = ${hash}, updated_at = ${now}
      WHERE slug = ${slug} AND updated_at = ${Number(updated_at)} AND password_hash IS NOT DISTINCT FROM ${password_hash}::text
      RETURNING *),
    trimmed AS (
      DELETE FROM note_versions WHERE ${snapshot}::boolean AND EXISTS (SELECT 1 FROM saved) AND id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER w AS n, sum(length(content)) OVER w AS total
          FROM note_versions WHERE slug = ${slug} WINDOW w AS (ORDER BY created_at DESC, id DESC)
        ) v WHERE n + 1 > 50 OR total + ${[...content].length}::int > ${MAX_HISTORY})),
    kept AS (
      INSERT INTO note_versions (slug, content, created_at)
      SELECT slug, ${content}::text, ${now}::bigint FROM saved WHERE ${snapshot}::boolean)
    SELECT * FROM saved`;
  return row;
}

// Gives the note a new view-only link, if its password is still the one that was checked.
// Counts as a change, so other open tabs pick up the new link.
export async function resetShare({ slug, password_hash }) {
  const [row] = await sql`
    UPDATE notes SET share_id = ${newShareId()}, updated_at = GREATEST(${Date.now()}::bigint, updated_at + 1)
    WHERE slug = ${slug} AND password_hash IS NOT DISTINCT FROM ${password_hash}::text
    RETURNING *`;
  return row;
}

export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
}

export function checkPassword(pw, stored) {
  if (!stored) return true;
  if (!pw) return false;
  const [salt, hash] = stored.split(':');
  const a = Buffer.from(hash, 'hex');
  const b = scryptSync(pw, salt, 32);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const newShareId = () => randomBytes(9).toString('base64url');
// A short link like a7k39x2m: always both letters and numbers
export function newSlug() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let slug;
  do slug = Array.from({ length: 8 }, () => chars[randomInt(chars.length)]).join('');
  while (!/[0-9]/.test(slug) || !/[a-z]/.test(slug));
  return slug;
}

export function rowToNote(row, { owner = true } = {}) {
  return {
    slug: owner ? row.name || row.slug : undefined,
    content: row.content,
    hasPassword: !!row.password_hash,
    shareId: owner ? row.share_id : undefined,
    private: owner ? !!row.owner_only : undefined,
    updated: Number(row.updated_at)
  };
}
