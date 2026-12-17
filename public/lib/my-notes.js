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
export function rememberNote(storage, { slug, title, updated, private: priv }) {
  write(storage, [{ slug, title, updated, private: !!priv }, ...listNotes(storage).filter(n => n.slug !== slug)]);
}
export function forgetNote(storage, slug) { write(storage, listNotes(storage).filter(n => n.slug !== slug)); }
export function hidePrivateTitles(storage) {
  write(storage, listNotes(storage).map(n => n.private ? { ...n, title: n.slug } : n));
}
