import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Documents are stored as HTML and may embed resized images; Vercel caps request bodies at 4.5 MB
export const MAX_LEN = 4_000_000;
// Anyone can make a note, so its history may not fill the database
export const MAX_HISTORY = 20_000_000;

export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
}

export function checkPassword(pw, stored) {
  if (!stored) return true;
  if (!pw) return false;
  const [salt, hash] = stored.split(':');
  const a = Buffer.from(hash, 'hex');
  const b = scryptSync(pw, salt, 32);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const newShareId = () => randomBytes(9).toString('base64url');
// The address is the key to a note, so it has to be unguessable
export const newSlug = () => randomBytes(16).toString('hex');

export function rowToNote(row, { owner = true } = {}) {
  return {
    slug: owner ? row.slug : undefined,
    content: row.content,
    hasPassword: !!row.password_hash,
    shareId: owner ? row.share_id : undefined,
    private: owner ? !!row.owner_only : undefined,
    updated: Number(row.updated_at)
  };
}
