import { sql } from './_db.js';
import { requireOwner, sameOrigin } from './_auth.js';
import { rowToTask } from './_tasks.js';

export default async function handler(req, res) {
  if (!sameOrigin(req, res) || !(await requireOwner(req, res))) return;
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const rows = await sql`SELECT * FROM tasks ORDER BY created_at DESC`;
      return res.status(200).json(rows.map(rowToTask));
    }

    if (req.method === 'POST') {
      const { id, title, category, priority, due, notes, done, created } = req.body;

      if (!title || !title.trim()) {
        return res.status(400).json({ error: 'Title is required' });
      }

      const rows = await sql`
        INSERT INTO tasks (id, title, category, priority, due, notes, done, created_at, completed_at)
        VALUES (
          ${id},
          ${title.trim()},
          ${category || 'other'},
          ${priority || 'medium'},
          ${due || null},
          ${notes || ''},
          ${done || false},
          ${created || Date.now()},
          ${done ? Date.now() : null}
        )
        RETURNING *
      `;
      return res.status(201).json(rowToTask(rows[0]));
    }

    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
