import { checkPassword } from './_notes.js';
import { isOwner, ownerHash, sameOrigin, ownerCookie, expiredCookie } from './_auth.js';
import { take, refund, WRONG_PW } from './_limits.js';

// The owner's lock: GET status, POST a password to unlock, DELETE to lock
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!sameOrigin(req, res)) return;
  try {
    if (req.method === 'GET') return res.status(200).json({ unlocked: isOwner(req) });

    if (req.method === 'POST') {
      const hash = ownerHash();
      if (!hash) return res.status(503).json({ error: 'No owner password is set up' });
      if (!(await take(req, ...WRONG_PW))) return res.status(429).json({ error: 'Too many tries' });
      const password = req.body?.password;
      if (typeof password !== 'string' || !checkPassword(password, hash)) return res.status(401).json({ error: 'Wrong password' });
      await refund(req, WRONG_PW[0], WRONG_PW[2]);
      res.setHeader('Set-Cookie', ownerCookie(Date.now()));
      return res.status(204).end();
    }

    if (req.method === 'DELETE') {
      res.setHeader('Set-Cookie', expiredCookie);
      return res.status(204).end();
    }

    res.setHeader('Allow', ['GET', 'POST', 'DELETE']);
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
