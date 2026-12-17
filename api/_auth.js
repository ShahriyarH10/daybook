import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE = '__Host-daybook';
const MAX_AGE = 30 * 24 * 60 * 60; // seconds

// The stored hash, or null when missing or malformed. No hash means nothing unlocks.
export function ownerHash() {
  const h = process.env.OWNER_PASSWORD_HASH || '';
  return /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(h) ? h : null;
}
export const ownerConfigured = () => !!ownerHash();

const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
// Keyed by the password hash, so changing the password locks every device
const sign = exp => hmac(hmac(ownerHash(), 'daybook-session'), exp).toString('hex');

export function makeToken(now) {
  const exp = String(now + MAX_AGE * 1000);
  return `${exp}.${sign(exp)}`;
}

export function isOwner(req) {
  if (!ownerConfigured()) return false;
  const pair = String(req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  const m = /^(\d{1,15})\.([0-9a-f]{64})$/.exec(pair ? pair.slice(COOKIE.length + 1) : '');
  if (!m || !timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(sign(m[1]), 'hex'))) return false;
  return Number(m[1]) > Date.now();
}

export function requireOwner(req, res) {
  if (isOwner(req)) return true;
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

export const ownerCookie = now => `${COOKIE}=${makeToken(now)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
export const expiredCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
