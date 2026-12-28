// This browser's copy of a note, marked until the server has it. The mark holds
// the server version the text was based on.
export function keepCopy(storage, slug, content, baseUpdated) {
  try { storage.setItem('note:' + slug, content); storage.setItem('note-unsent:' + slug, String(baseUpdated || 0)); return true; }
  catch { return false; }
}
// Notes with text here that the server doesn't have. An empty one based on nothing was left by older versions.
export const unsentNotes = storage => Object.keys(storage).filter(k => k.startsWith('note-unsent:')).map(k => k.slice(12)).filter(slug => {
  const content = storage.getItem('note:' + slug);
  return content !== null && !(storage.getItem('note-unsent:' + slug) === '0' && !content);
});
// Brings a copy kept here up to date with the server, unless it holds text the server doesn't have
export function refreshCopy(storage, slug, content) {
  if (storage.getItem('note:' + slug) === null || storage.getItem('note-unsent:' + slug) !== null) return;
  try { storage.setItem('note:' + slug, content); } catch {}
}
export const markSent = (storage, slug) => storage.removeItem('note-unsent:' + slug);

// Takes a renamed note's copy and key with it. Unsent text already at the new address is newer than a sent copy.
export function moveCopy(storage, from, to) {
  const keep = storage.getItem('note-unsent:' + from) === null && storage.getItem('note-unsent:' + to) !== null;
  const key = storage.getItem('note-key:' + from);
  if (key !== null) { storage.setItem('note-key:' + to, key); storage.removeItem('note-key:' + from); }
  for (const k of ['note:', 'note-unsent:']) {
    const v = storage.getItem(k + from);
    if (v !== null && !keep) storage.setItem(k + to, v);
    storage.removeItem(k + from);
  }
}

// Text that never reached the server, or null
export function unsentCopy(storage, slug, note) {
  const base = storage.getItem('note-unsent:' + slug), content = storage.getItem('note:' + slug);
  if (base === null || content === null || content === note.content) return null;
  if (base === '0' && !content) return null;   // left by older versions when a locked note was closed
  return { content, changedElsewhere: Number(base) !== note.updated };
}

// Headers only carry plain characters, and lose spaces at the ends
export const passwordHeader = password => ({ 'x-note-password': encodeURIComponent(password) });
