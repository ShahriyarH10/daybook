import { neon } from '@neondatabase/serverless';
import { rowToNote } from '../_notes.js';

const sql = neon(process.env.DATABASE_URL);

// Read-only view of a note via its share id. Works even for password-protected notes:
// whoever holds the share link was given it by the owner.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const [row] = await sql`SELECT * FROM notes WHERE share_id = ${String(req.query.id || '')}`;
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(rowToNote(row, { owner: false }));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
