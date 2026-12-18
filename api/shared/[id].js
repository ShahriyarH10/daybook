import { sql } from '../_db.js';
import { rowToNote } from '../_notes.js';

// Read-only view of a note via its share id. Works even for password-protected notes:
// whoever holds the share link was given it by the owner.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const [row] = await sql`SELECT * FROM notes WHERE share_id = ${String(req.query.id || '')}`;
    if (!row || row.deleted_at) return res.status(404).json({ error: 'Not found' });
    return res.status(200).json(rowToNote(row, { owner: false }));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
