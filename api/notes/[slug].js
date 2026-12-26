import { sql } from '../_db.js';
import { isOwner, sameOrigin } from '../_auth.js';
import { take, takeStorage, storageFull, refund, WRONG_PW, RENAME, SAVE } from '../_limits.js';
import { SLUG_RE, MAX_LEN, MAX_HISTORY, TRASH_MS, hashPassword, checkPassword, findNote, keyOk, renameNote, rowToNote, savedGrowth } from '../_notes.js';
import { cleanName, isReserved } from '../../public/lib/note-name.js';

// True when the request may open the note; otherwise the refusal has been sent.
// Only actual guesses count toward the limit, and correct ones are given back.
async function passwordOk(req, res, row) {
  if (!row.password_hash) return true;
  let pw = req.headers['x-note-password'] || '';
  try { pw = decodeURIComponent(pw); } catch {}   // a page from before passwords were encoded
  if (pw) {
    if (!(await take(req, ...WRONG_PW))) { res.status(429).json({ error: 'Too many tries' }); return false; }
    if (checkPassword(pw, row.password_hash)) { await refund(req, WRONG_PW[0], WRONG_PW[2]); return true; }
  }
  res.status(401).json({ error: 'Password required', locked: true });
  return false;
}

// The password was set, changed or removed after this request passed the check. Trying again asks for the new one.
const passwordChanged = res => res.status(409).json({ error: 'The password was just changed. Try again' });

export default async function handler(req, res) {
  const address = String(req.query.slug || '').toLowerCase();
  if (!SLUG_RE.test(address)) return res.status(400).json({ error: 'Invalid note name' });
  res.setHeader('Cache-Control', 'no-store');
  if (!sameOrigin(req, res)) return;
  if (!['GET', 'PUT', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', ['GET', 'PUT', 'DELETE']);
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Checked whether or not the note exists: private and missing must look and cost the same
    const owner = await isOwner(req);
    const row = await findNote(address);
    if (!row || (row.owner_only && !owner)) return res.status(404).json({ error: 'Not found' });
    if (row.deleted_at) {
      // Restoring shows nothing of the note, so it needs no password; the note's own password still guards it afterwards
      if (req.method === 'PUT' && req.body?.restore === true && Date.now() - Number(row.deleted_at) < TRASH_MS) {
        await sql`UPDATE notes SET deleted_at = NULL WHERE slug = ${row.slug}`;
        return res.status(204).end();
      }
      return res.status(404).json({ error: 'Not found' });
    }
    if (!(await passwordOk(req, res, row))) return;
    const { slug } = row;   // the note's permanent key; address may be one of its names

    if (req.method === 'GET') {
      if (req.query.history) {
        const versions = await sql`
          SELECT id, created_at, length(content) AS size, left(regexp_replace(left(content, 4000), '<[^>]+>|&nbsp;', ' ', 'g'), 300) AS preview
          FROM note_versions WHERE slug = ${slug} ORDER BY created_at DESC LIMIT 50`;
        return res.status(200).json(versions.map(v => ({ id: String(v.id), created: Number(v.created_at), size: Number(v.size), preview: v.preview })));
      }
      if (req.query.version) {
        const [v] = await sql`SELECT * FROM note_versions WHERE slug = ${slug} AND id = ${Number(req.query.version) || 0}`;
        if (!v) return res.status(404).json({ error: 'Version not found' });
        return res.status(200).json({ id: String(v.id), content: v.content, created: Number(v.created_at) });
      }
      // cheap check used by live refresh
      if (req.query.since && Number(req.query.since) >= Number(row.updated_at)) return res.status(204).end();
      return res.status(200).json(rowToNote(row));
    }

    if (req.method === 'PUT' && req.body?.rename !== undefined) {
      const name = typeof req.body.rename === 'string' ? req.body.rename.toLowerCase() : '';
      if (isReserved(name)) return res.status(400).json({ error: 'That name is reserved', reserved: true });
      if (!SLUG_RE.test(name) || cleanName(name) !== name) return res.status(400).json({ error: 'Invalid note name' });
      if (!(await take(req, ...RENAME))) return res.status(429).json({ error: 'Too many renames' });
      let renamed;
      try { renamed = await renameNote(slug, name, row.password_hash); } catch (err) { if (err?.code !== '23505') throw err; }
      if (!renamed) {
        const [now] = await sql`SELECT password_hash FROM notes WHERE slug = ${slug}`;
        if (now && now.password_hash !== row.password_hash) return passwordChanged(res);
        return res.status(409).json({ error: 'That name is taken', taken: true });
      }
      return res.status(200).json(rowToNote(renamed));
    }

    if (req.method === 'PUT') {
      const { content, newPassword, baseUpdated, force, snapshot } = req.body || {};
      // Someone else saved since this client last loaded: let the client decide
      if (!force && typeof baseUpdated === 'number' && Number(row.updated_at) > baseUpdated) {
        return res.status(409).json({ error: 'Note changed elsewhere', conflict: true, note: rowToNote(row) });
      }
      const text = typeof content === 'string' ? content : row.content;
      if (text.length > MAX_LEN) return res.status(413).json({ error: 'Note is too long' });

      if (typeof newPassword === 'string' && newPassword.length > 1024) return res.status(400).json({ error: 'That password is too long' });

      // Without a password anyone with the link could set one and lock the maker out
      if (typeof newPassword === 'string' && newPassword && !row.password_hash && row.creator_key && !owner && !keyOk(req.headers['x-note-key'], row.creator_key)) {
        return res.status(403).json({ error: 'Only the person who made this note can set its password' });
      }

      if (!(await take(req, ...SAVE))) return res.status(429).json({ error: 'Too many saves' });

      // newPassword: undefined = keep, '' = remove, string = set
      let hash = row.password_hash;
      if (typeof newPassword === 'string') hash = newPassword ? hashPassword(newPassword) : null;

      const now = Date.now();
      // Snapshot the previous content before overwriting, at most once per 5 minutes
      let keepOld = false;
      if (row.content && row.content !== text) {
        const [last] = await sql`SELECT created_at FROM note_versions WHERE slug = ${slug} ORDER BY created_at DESC LIMIT 1`;
        keepOld = !!snapshot || !last || now - Number(last.created_at) > 5 * 60_000;
      }
      if (!owner && !(await takeStorage(req, await savedGrowth(row, text, keepOld)))) return storageFull(res);
      if (keepOld) {
        await sql`INSERT INTO note_versions (slug, content, created_at) VALUES (${slug}, ${row.content}, ${now})`;
        await sql`DELETE FROM note_versions WHERE slug = ${slug} AND id NOT IN (
          SELECT id FROM (
            SELECT id, row_number() OVER w AS n, sum(length(content)) OVER w AS total
            FROM note_versions WHERE slug = ${slug} WINDOW w AS (ORDER BY created_at DESC, id DESC)
          ) v WHERE n <= 50 AND total <= ${MAX_HISTORY})`;
      }
      const [saved] = await sql`
        UPDATE notes SET content = ${text}, password_hash = ${hash}, updated_at = ${now}
        WHERE slug = ${slug} AND password_hash IS NOT DISTINCT FROM ${row.password_hash}::text
        RETURNING *`;
      if (!saved) return passwordChanged(res);   // or the note is gone, which trying again will show
      return res.status(200).json(rowToNote(saved));
    }

    const [gone] = await sql`
      UPDATE notes SET deleted_at = ${Date.now()}
      WHERE slug = ${slug} AND password_hash IS NOT DISTINCT FROM ${row.password_hash}::text
      RETURNING slug`;
    if (!gone) return passwordChanged(res);
    return res.status(204).end();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
