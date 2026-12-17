import { sql } from './_db.js';
import { sameOrigin } from './_auth.js';
import { take, NEW_NOTE } from './_limits.js';
import { SLUG_RE, MAX_LEN, newShareId, newSlug, rowToNote } from './_notes.js';

// Shaped like newSlug(). Nobody may pick one, or they could take over a deleted note's link.
const RANDOM_RE = /^[0-9a-f]{32}$/;

// Creates a note, at the name the visitor chose or else at a random address.
// There is deliberately no way to list notes.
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
  let slug = newSlug();
  if (req.body.slug !== undefined) {
    slug = typeof req.body.slug === 'string' ? req.body.slug.toLowerCase() : '';
    if (!SLUG_RE.test(slug) || RANDOM_RE.test(slug)) return res.status(400).json({ error: 'Invalid note name' });
  }
  try {
    if (!(await take(req, ...NEW_NOTE))) return res.status(429).json({ error: 'Too many new notes' });
    const now = Date.now();
    const [row] = await sql`
      INSERT INTO notes (slug, content, share_id, owner_only, created_at, updated_at)
      VALUES (${slug}, ${content}, ${newShareId()}, FALSE, ${now}, ${now})
      ON CONFLICT (slug) DO NOTHING
      RETURNING *`;
    if (!row) return res.status(409).json({ error: 'That name is taken', taken: true });
    return res.status(201).json(rowToNote(row));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
