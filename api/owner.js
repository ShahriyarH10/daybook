import { sql } from './_db.js';
import { checkPassword, hashPassword } from './_notes.js';
import { passwordProblem } from './_password.js';
import { isOwner, ownerState, tokenValid, sameOrigin, ownerCookie, expiredCookie } from './_auth.js';
import { take, refund, WRONG_PW } from './_limits.js';

// The owner's lock: GET status, POST a password to unlock, PUT to change it, DELETE to lock
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!sameOrigin(req, res)) return;
  try {
    if (req.method === 'GET') return res.status(200).json({ unlocked: await isOwner(req) });

    if (req.method === 'POST') {
      const state = await ownerState();
      if (!state) return res.status(503).json({ error: 'No owner password is set up' });
      if (!(await take(req, ...WRONG_PW))) return res.status(429).json({ error: 'Too many tries' });
      const password = req.body?.password;
      if (typeof password !== 'string' || !checkPassword(password, state.hash)) return res.status(401).json({ error: 'Wrong password' });
      await refund(req, WRONG_PW[0], WRONG_PW[2]);
      res.setHeader('Set-Cookie', ownerCookie(Date.now(), state));
      return res.status(204).end();
    }

    if (req.method === 'PUT') {
      const state = await ownerState();
      if (!tokenValid(req, state)) return res.status(401).json({ error: 'Locked', ownerLocked: true });
      const { current, next } = req.body || {};
      const problem = passwordProblem(next);
      if (problem) return res.status(400).json({ error: problem });
      if (!(await take(req, ...WRONG_PW))) return res.status(429).json({ error: 'Too many tries' });
      if (typeof current !== 'string' || !checkPassword(current, state.hash)) return res.status(403).json({ error: 'Current password is wrong' });
      await refund(req, WRONG_PW[0], WRONG_PW[2]);
      const hash = hashPassword(next);
      // Only applies if nobody changed or reset the password since we checked it
      const [row] = await sql`
        INSERT INTO owner_password (id, hash, version) VALUES (1, ${hash}, 1)
        ON CONFLICT (id) DO UPDATE SET hash = EXCLUDED.hash, version = owner_password.version + 1
        WHERE owner_password.version = ${state.version}
        RETURNING version`;
      if (!row) return res.status(409).json({ error: 'The password was just changed somewhere else' });
      res.setHeader('Set-Cookie', ownerCookie(Date.now(), { hash, version: Number(row.version) }));
      return res.status(204).end();
    }

    if (req.method === 'DELETE') {
      res.setHeader('Set-Cookie', expiredCookie);
      return res.status(204).end();
    }

    res.setHeader('Allow', ['GET', 'POST', 'PUT', 'DELETE']);
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
