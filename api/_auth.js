import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from './_db.js';

const COOKIE = '__Host-daybook';
const MAX_AGE = 30 * 24 * 60 * 60; // seconds

// The hash from the Vercel setting, or null when missing or malformed. Without it nothing unlocks.
function envHash() {
  const h = process.env.OWNER_PASSWORD_HASH || '';
  return /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(h) ? h : null;
}

// What the password is now: { hash, version }, or null when no password is set up.
// A password changed in the app is in the database and overrides the setting.
export async function ownerState() {
  const env = envHash();
  if (!env) return null;
  const [row] = await sql`SELECT hash, version FROM owner_password WHERE id = 1`;
  return { hash: row?.hash || env, version: row ? Number(row.version) : 0 };
}

const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
// Keyed by the password hash and its version, so a change or a reset locks every device
const sign = (exp, { hash, version }) => hmac(hmac(hash, version ? `daybook-session:${version}` : 'daybook-session'), exp).toString('hex');

export function makeToken(now, state = { hash: envHash(), version: 0 }) {
  const exp = String(now + MAX_AGE * 1000);
  return `${exp}.${sign(exp, state)}`;
}

function readToken(req) {
  const pair = String(req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  return /^(\d{1,15})\.([0-9a-f]{64})$/.exec(pair ? pair.slice(COOKIE.length + 1) : '');
}

export function tokenValid(req, state) {
  const m = readToken(req);
  if (!m || !state || !timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(sign(m[1], state), 'hex'))) return false;
  return Number(m[1]) > Date.now();
}

// Async: always await it. Visitors without a cookie cost no query.
export async function isOwner(req) {
  if (!readToken(req)) return false;
  return tokenValid(req, await ownerState());
}

// Tasks and journal live on daybook only; notepad answers as if they weren't there
export async function requireOwner(req, res) {
  if (/^notepad\./i.test(req.headers.host || '')) { res.status(404).json({ error: 'Not found' }); return false; }
  let ok;
  try { ok = await isOwner(req); } catch (err) {
    console.error(err);
    res.status(503).json({ error: 'Try again in a moment' });
    return false;
  }
  if (ok) return true;
  res.status(401).json({ error: 'Locked', ownerLocked: true });
  return false;
}

// Browsers always send Origin on writes, so a missing one is refused too
export function sameOrigin(req, res) {
  if (req.method === 'GET') return true;
  let host = null;
  try { host = new URL(req.headers.origin).host; } catch {}
  if (host && host === req.headers.host) return true;
  res.status(403).json({ error: 'Request came from another site' });
  return false;
}

export const ownerCookie = (now, state) => `${COOKIE}=${makeToken(now, state)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
export const expiredCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
