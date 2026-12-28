// What My notes says about each note, worked out from what this browser already keeps
import { listNotes, setLocked } from './my-notes.js';

const tidy = s => s.replace(/\s+/g, ' ').trim();

// The start of a note without its pictures, which are stored inside the text and can be megabytes long.
// Reads each character once: anyone with the edit link can write a note meant to be slow to search.
function startOf(html, max = 20_000) {
  let out = '', at = 0;
  while (out.length < max) {
    const img = html.indexOf('<img', at);
    if (img < 0) { out += html.slice(at, at + max); break; }
    out += html.slice(at, img);
    const mark = /["'>]/g; mark.lastIndex = img;
    for (let m; ;) {   // to the end of the tag, past any > inside quotes
      if (!(m = mark.exec(html))) return out.slice(0, max);
      if (m[0] === '>') break;
      const end = html.indexOf(m[0], mark.lastIndex);
      if (end < 0) return out.slice(0, max);
      mark.lastIndex = end + 1;
    }
    at = mark.lastIndex;
  }
  return out.slice(0, max);
}

// The first line of text in a note, as plain text
export function firstLine(content) {
  let html = String(content ?? '');
  const cut = lines => tidy(lines.split('\n').find(l => tidy(l)) || '').slice(0, 140);
  if (!/^\s*</.test(html)) return cut(html.slice(0, 20_000).replace(/^[ \t]*(?:[#>]+|[-*+]|\d+\.)[ \t]+(?:\[[ x]\][ \t]+)?/gim, '').replace(/[*`]/g, ''));
  html = startOf(html).replace(/<br[^>]{0,200}>/gi, '\n');
  const t = document.createElement('template'); t.innerHTML = html;   // inert: nothing in it loads or runs
  for (const el of t.content.querySelectorAll('h1,h2,h3,h4,p,pre')) { const line = cut(el.textContent); if (line) return line; }
  return cut(t.content.textContent);
}

// Shown only for a note known to open for anyone with its link: never a private one, one with a password, or one we're unsure of
export const hintFor = (storage, n) => !n.private && n.locked === false ? firstLine(storage.getItem('note:' + n.slug)) : '';

// Lists made before passwords were noted: asks the server once per note. No cookie goes along, so
// a private note answers as missing even when the owner is signed in.
export async function checkUnknown(storage, get = fetch) {
  const unknown = listNotes(storage).filter(n => !n.private && n.locked === undefined && storage.getItem('note:' + n.slug) !== null);
  let changed = false;
  const next = async () => {
    for (let n; (n = unknown.shift());) {
      try {
        // "Anything newer than the far future?" answers without sending the note
        const { status } = await get('/api/notes/' + encodeURIComponent(n.slug) + '?since=9000000000000000', { credentials: 'omit', cache: 'no-store' });
        if (status === 204 || status === 401) { setLocked(storage, n.slug, status === 401); changed = true; }
      } catch {}
    }
  };
  await Promise.all([next(), next(), next(), next()]);
  return changed;
}

export function dateGroup(t, now = Date.now(), locale) {
  if (!t) return 'Older';
  const today = new Date(now), day = back => new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).getTime();
  if (t >= day(0)) return 'Today';
  if (t >= day(1)) return 'Yesterday';
  if (t >= day(today.getDay())) return 'Earlier this week';
  if (t >= new Date(today.getFullYear(), today.getMonth(), 1).getTime()) return 'Earlier this month';
  return new Date(t).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}

export function matches(n, typed) {
  const text = ('/' + n.slug + ' ' + (n.hint || '')).toLowerCase();
  return typed.toLowerCase().split(/\s+/).every(word => text.includes(word));
}
