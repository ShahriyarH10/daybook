import { createHmac } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { sql } from './_db.js';

export const WRONG_PW = ['password', 10, 15 * 60_000];
export const NEW_NOTE = ['create', 30, 60 * 60_000];
// Pages save 0.8 seconds after typing stops. A short window, so nobody is held up for long
export const SAVE = ['save', 300, 10 * 60_000];
export const RENAME = ['rename', 30, 60 * 60_000];
// What one visitor's notes and their history may add to the database in a day (UTC), in bytes
const DAY = 24 * 60 * 60_000, STORAGE = 50_000_000;

// One IPv6 customer gets at least a /64, so count the whole network, not each address in it
function network(ip) {
  if (!isIPv6(ip) || ip.includes('.')) return ip;
  const [head, tail] = ip.toLowerCase().split('::').map(p => p.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return groups.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(':') + '::/64';
}
// Vercel sets x-forwarded-for itself, so visitors can't choose its value
function visitor(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  return createHmac('sha256', process.env.DATABASE_URL).update(network(ip)).digest('hex');
}
const windowStart = ms => Math.floor(Date.now() / ms) * ms;

const forgetOld = () => sql`DELETE FROM rate_limits WHERE window_start <= ${Date.now() - DAY}`;

// Counts one attempt; false when the visitor is over the limit
export async function take(req, kind, limit, windowMs) {
  await forgetOld();
  const [row] = await sql`
    INSERT INTO rate_limits (visitor, kind, window_start, hits)
    VALUES (${visitor(req)}, ${kind}, ${windowStart(windowMs)}, 1)
    ON CONFLICT (visitor, kind, window_start) DO UPDATE SET hits = rate_limits.hits + 1
    RETURNING hits`;
  return row.hits <= limit;
}

// Counts bytes about to be stored; false, counting nothing, when they don't fit in today's allowance
export async function takeStorage(req, bytes) {
  if (bytes <= 0) return true;
  if (bytes > STORAGE) return false;
  await forgetOld();
  const [row] = await sql`
    INSERT INTO rate_limits (visitor, kind, window_start, hits)
    VALUES (${visitor(req)}, 'storage', ${windowStart(DAY)}, ${bytes})
    ON CONFLICT (visitor, kind, window_start) DO UPDATE SET hits = rate_limits.hits + EXCLUDED.hits
      WHERE rate_limits.hits + EXCLUDED.hits <= ${STORAGE}
    RETURNING hits`;
  return !!row;
}
export const storageFull = res => res.status(429).json({ error: 'Daily storage limit reached', full: true });

// Gives an attempt back, e.g. after a correct password
export async function refund(req, kind, windowMs) {
  await sql`UPDATE rate_limits SET hits = GREATEST(hits - 1, 0)
    WHERE visitor = ${visitor(req)} AND kind = ${kind} AND window_start = ${windowStart(windowMs)}`;
}
