// Unsaved text from daybook that Notepad had no free place for, because it has its own text for that note.
// Each is { id, name, note, content }; note is true for a note, false for a new note that was never saved.
const KEY = 'spare-texts';

export function listSpare(storage) {
  try { const v = JSON.parse(storage.getItem(KEY)); return Array.isArray(v) ? v.filter(t => t && typeof t.name === 'string' && typeof t.content === 'string') : []; } catch { return []; }
}
const write = (storage, list) => list.length ? storage.setItem(KEY, JSON.stringify(list)) : storage.removeItem(KEY);
export const addSpare = (storage, text) => write(storage, [...listSpare(storage).filter(t => t.id !== text.id), text]);
export const dropSpare = (storage, id) => write(storage, listSpare(storage).filter(t => t.id !== id));
export const clearSpare = (storage, isPrivate) => write(storage, listSpare(storage).filter(t => !(t.note && isPrivate(t.name))));

export function downloadText(name, content) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/html' })); a.download = name.replace(/[^a-z0-9_-]+/gi, '-') + '.html'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
