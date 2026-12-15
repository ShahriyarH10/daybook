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
      return res.status(200).json(rowToNote(row));
    }

    if (req.method === 'PUT') {
      if (row && !checkPassword(pw, row.password_hash)) return res.status(401).json({ error: 'Password required', locked: true });
      const { content, newPassword } = req.body || {};
      const text = typeof content === 'string' ? content : (row?.content ?? '');
      if (text.length > MAX_LEN) return res.status(413).json({ error: 'Note is too long' });

      // newPassword: undefined = keep, '' = remove, string = set
      let hash = row?.password_hash ?? null;
      if (typeof newPassword === 'string') hash = newPassword ? hashPassword(newPassword) : null;

      const now = Date.now();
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
