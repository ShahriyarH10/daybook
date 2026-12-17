import { createHmac } from 'node:crypto';
import { sql } from './_db.js';

export const WRONG_PW = ['password', 10, 15 * 60_000];
export const NEW_NOTE = ['create', 30, 60 * 60_000];
const KEEP = 23 * 60 * 60_000;

// Vercel sets x-forwarded-for itself, so visitors can't choose its value
function visitor(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  return createHmac('sha256', process.env.DATABASE_URL).update(ip).digest('hex');
}
const windowStart = ms => Math.floor(Date.now() / ms) * ms;

// Counts one attempt; false when the visitor is over the limit
export async function take(req, kind, limit, windowMs) {
  await sql`DELETE FROM rate_limits WHERE window_start < ${Date.now() - KEEP}`;
  const [row] = await sql`
    INSERT INTO rate_limits (visitor, kind, window_start, hits)
    VALUES (${visitor(req)}, ${kind}, ${windowStart(windowMs)}, 1)
    ON CONFLICT (visitor, kind, window_start) DO UPDATE SET hits = rate_limits.hits + 1
    RETURNING hits`;
  return row.hits <= limit;
}

// Gives an attempt back, e.g. after a correct password
export async function refund(req, kind, windowMs) {
  await sql`UPDATE rate_limits SET hits = GREATEST(hits - 1, 0)
    WHERE visitor = ${visitor(req)} AND kind = ${kind} AND window_start = ${windowStart(windowMs)}`;
}
