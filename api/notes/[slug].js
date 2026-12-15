import { neon } from '@neondatabase/serverless';
import { SLUG_RE, MAX_LEN, hashPassword, checkPassword, newShareId, rowToNote } from '../_notes.js';

const sql = neon(process.env.DATABASE_URL);

export default async function handler(req, res) {
  const slug = String(req.query.slug || '').toLowerCase();
  if (!SLUG_RE.test(slug)) return res.status(400).json({ error: 'Invalid note name' });
  const pw = req.headers['x-note-password'] || '';
  res.setHeader('Cache-Control', 'no-store');

  try {
    const [row] = await sql`SELECT * FROM notes WHERE slug = ${slug}`;

    if (req.method === 'GET') {
      if (!row) return res.status(200).json({ slug, content: '', hasPassword: false, shareId: null, updated: 0 });
      if (!checkPassword(pw, row.password_hash)) return res.status(401).json({ error: 'Password required', locked: true });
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

    if (req.method === 'PUT') {
      if (row && !checkPassword(pw, row.password_hash)) return res.status(401).json({ error: 'Password required', locked: true });
      const { content, newPassword, baseUpdated, force, snapshot } = req.body || {};
      // Someone else saved since this client last loaded: let the client decide
      if (row && !force && typeof baseUpdated === 'number' && Number(row.updated_at) > baseUpdated) {
        return res.status(409).json({ error: 'Note changed elsewhere', conflict: true, note: rowToNote(row) });
      }
      const text = typeof content === 'string' ? content : (row?.content ?? '');
      if (text.length > MAX_LEN) return res.status(413).json({ error: 'Note is too long' });

      // newPassword: undefined = keep, '' = remove, string = set
      let hash = row?.password_hash ?? null;
      if (typeof newPassword === 'string') hash = newPassword ? hashPassword(newPassword) : null;

      const now = Date.now();
      // Snapshot the previous content before overwriting, at most once per 5 minutes
      if (row && row.content && row.content !== text) {
        const [last] = await sql`SELECT created_at FROM note_versions WHERE slug = ${slug} ORDER BY created_at DESC LIMIT 1`;
        if (snapshot || !last || now - Number(last.created_at) > 5 * 60_000) {
          await sql`INSERT INTO note_versions (slug, content, created_at) VALUES (${slug}, ${row.content}, ${now})`;
          await sql`DELETE FROM note_versions WHERE slug = ${slug} AND id NOT IN (
            SELECT id FROM note_versions WHERE slug = ${slug} ORDER BY created_at DESC LIMIT 50)`;
        }
      }
      const [saved] = await sql`
        INSERT INTO notes (slug, content, password_hash, share_id, created_at, updated_at)
        VALUES (${slug}, ${text}, ${hash}, ${newShareId()}, ${now}, ${now})
        ON CONFLICT (slug) DO UPDATE
          SET content = EXCLUDED.content, password_hash = EXCLUDED.password_hash, updated_at = EXCLUDED.updated_at
        RETURNING *
      `;
      return res.status(200).json(rowToNote(saved));
    }

    if (req.method === 'DELETE') {
      if (!row) return res.status(204).end();
      if (!checkPassword(pw, row.password_hash)) return res.status(401).json({ error: 'Password required', locked: true });
      await sql`DELETE FROM notes WHERE slug = ${slug}`;
      return res.status(204).end();
    }

    res.setHeader('Allow', ['GET', 'PUT', 'DELETE']);
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
