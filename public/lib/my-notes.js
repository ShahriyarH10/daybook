// The notes made or opened in this browser. Nothing on the server lists notes.
const KEY = 'my-notes', OLD = 'recent-notes';

const parse = text => { try { const v = JSON.parse(text); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = (storage, list) => { try { storage.setItem(KEY, JSON.stringify(list)); } catch {} };

export function listNotes(storage) {
  const saved = storage.getItem(KEY);
  if (saved === null) {   // first run: bring over the old list of addresses
    const old = parse(storage.getItem(OLD)).filter(s => typeof s === 'string')
      .map(slug => ({ slug, title: slug, updated: 0, private: false }));
    if (old.length) write(storage, old);
    return old;
  }
  return parse(saved).filter(n => n && typeof n.slug === 'string').sort((a, b) => (b.updated || 0) - (a.updated || 0));
}
// locked: whether the note has a password; left out when that isn't known
export function rememberNote(storage, { slug, title, updated, private: priv, locked }) {
  write(storage, [{ slug, title, updated, private: !!priv, locked }, ...listNotes(storage).filter(n => n.slug !== slug)]);
}
export function setLocked(storage, slug, locked) { write(storage, listNotes(storage).map(n => n.slug === slug ? { ...n, locked } : n)); }
export function forgetNote(storage, slug) { write(storage, listNotes(storage).filter(n => n.slug !== slug)); }
export function hidePrivateTitles(storage) {
  write(storage, listNotes(storage).map(n => n.private ? { ...n, title: n.slug } : n));
}

// Notes deleted in this browser. The server keeps a deleted note for 30 days.
const TRASH = 'trash-notes', KEEP_MS = 30 * 86_400_000;
export function listTrash(storage, now = Date.now()) {
  return parse(storage.getItem(TRASH)).filter(n => n && typeof n.slug === 'string' && now - n.deleted < KEEP_MS).sort((a, b) => b.deleted - a.deleted);
}
export function trashNote(storage, slug, now = Date.now()) {
  try { storage.setItem(TRASH, JSON.stringify([{ slug, deleted: now }, ...listTrash(storage, now).filter(n => n.slug !== slug)])); } catch {}
}
export function untrashNote(storage, slug, now = Date.now()) {
  try { storage.setItem(TRASH, JSON.stringify(listTrash(storage, now).filter(n => n.slug !== slug))); } catch {}
}
