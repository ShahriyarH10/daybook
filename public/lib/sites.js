// Notes live at notepad.<domain>/<name>. On any other address the site is Daybook, where a note is at /n/<name>.
import { isReserved } from './note-name.js';

export const onNotepad = (host = location.host) => /^notepad\./i.test(host);
export const homePath = host => onNotepad(host) ? '/' : '/n';
export const notePath = (slug, host) => (onNotepad(host) && !isReserved(slug) ? '/' : '/n/') + encodeURIComponent(slug);
export const noteLabel = slug => decodeURIComponent(notePath(slug));
export const otherSite = (name, loc = location) => loc.protocol + '//' + loc.host.replace(/^[^.]+/, name);

// Which note page an address stands for
export function parsePath(pathname) {
  const [, first, second] = pathname.split('/');
  if (second && (first === 'n' || first === 'notes')) return { kind: 'note', key: second };
  if (second && first === 's') return { kind: 'shared', key: second };
  return first === 'new' ? { kind: 'new', key: null } : { kind: 'note', key: first || null };
}

// On once notepad.shahriyar.site works: old links go there, and each browser's notes move over
export const MOVE_ON = false;
