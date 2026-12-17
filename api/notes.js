import { sql } from './_db.js';
import { sameOrigin } from './_auth.js';
import { take, NEW_NOTE } from './_limits.js';
import { MAX_LEN, newShareId, newSlug, rowToNote } from './_notes.js';

// Creates a note at a random address. There is deliberately no way to list notes.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!sameOrigin(req, res)) return;
  const content = req.body?.content;
  if (typeof content !== 'string' || !content.trim()) return res.status(400).json({ error: 'Note is empty' });
  if (content.length > MAX_LEN) return res.status(413).json({ error: 'Note is too long' });
  try {
    if (!(await take(req, ...NEW_NOTE))) return res.status(429).json({ error: 'Too many new notes' });
    const now = Date.now();
    const [row] = await sql`
      INSERT INTO notes (slug, content, share_id, owner_only, created_at, updated_at)
      VALUES (${newSlug()}, ${content}, ${newShareId()}, FALSE, ${now}, ${now})
      RETURNING *`;
    return res.status(201).json(rowToNote(row));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
