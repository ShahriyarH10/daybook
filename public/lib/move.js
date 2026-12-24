// Browsers keep storage per site, so notes kept while the notepad was part of Daybook have to be carried over.
// Notepad sends the browser to daybook's /move.html on its first visit and from every old link. That page comes back with the data after the # of the
// address. That part never reaches a server. A one-time code stops crafted links from bringing anything in.
import { listNotes, listTrash } from './my-notes.js';
import { markSent, passwordHeader, unsentNotes } from './note-copy.js';
import { cleanName } from './note-name.js';
import { otherSite } from './sites.js';
import { addSpare } from './spare-texts.js';

const MOVED = 'moved-in', CODE = 'move-code', MARK = '#moved=';
const LIMIT = 1_000_000;   // characters; browsers cut or refuse much longer addresses
const SETTINGS = ['doc-outline', 'doc-full', 'doc-dark'], DRAFT = 'new-note-draft';
const NAME = '[a-z0-9][a-z0-9_-]{0,63}';
const PLAIN = new RegExp(`^(?:note-key:${NAME}|${SETTINGS.join('|')}|${DRAFT}(?::${NAME})?)$`);
const isName = s => typeof s === 'string' && new RegExp(`^${NAME}$`).test(s);

// Saves text that never reached the server. put resolves to the response status, 0 when there was none.
// Text of a note that changed elsewhere stays unsent: opening the note restores it and says so.
export async function sendUnsent(storage, put) {
  for (const slug of unsentNotes(storage)) {
    const status = await put(slug, { content: storage.getItem('note:' + slug), baseUpdated: Number(storage.getItem('note-unsent:' + slug)) || 0 });
    if (status === 200) markSent(storage, slug);
  }
}

export async function putNote(slug, body) {
  try {
    const r = await fetch('/api/notes/' + encodeURIComponent(slug), {
      method: 'PUT', signal: AbortSignal.timeout(15000), body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...passwordHeader(sessionStorage.getItem('pw:' + slug) || '') }
    });
    return r.status;
  } catch { return 0; }
}

const draftName = key => key.slice(DRAFT.length + 1) || 'new note';
const size = data => encodeURIComponent(JSON.stringify(data)).length;
export function pack(storage) {
  const data = { 'my-notes': JSON.stringify(listNotes(storage)), 'trash-notes': JSON.stringify(listTrash(storage)) };
  const texts = [];
  for (const k of Object.keys(storage)) {
    if (k === DRAFT || k.startsWith(DRAFT + ':')) texts.push({ name: draftName(k), content: storage.getItem(k), add: { [k]: storage.getItem(k) } });
    else if (PLAIN.test(k)) data[k] = storage.getItem(k);
  }
  for (const slug of unsentNotes(storage)) {
    const content = storage.getItem('note:' + slug);
    texts.push({ name: slug, content, add: { ['note:' + slug]: content, ['note-unsent:' + slug]: storage.getItem('note-unsent:' + slug) } });
  }
  let used = size(data);
  const tooBig = [];
  for (const { name, content, add } of texts.sort((a, b) => a.content.length - b.content.length)) {
    const more = size(add);
    if (used + more < LIMIT) { Object.assign(data, add); used += more; } else tooBig.push({ name, content });
  }
  return { data, tooBig };
}

const readList = text => { try { const v = JSON.parse(text); return Array.isArray(v) ? v.filter(n => n && isName(n.slug)) : []; } catch { return []; } };
// Marks a text that has arrived, so it isn't brought in again after being dealt with here
function textId(name, content) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of name + '\n' + content) { const n = c.codePointAt(0); a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
// What earlier moves brought in: names on the lists, and texts
function arrivedBefore(storage) {
  try { const { names, texts } = JSON.parse(storage.getItem(MOVED)); return { names: new Set(names), texts: new Set(texts) }; } catch { return { names: new Set(), texts: new Set() }; }
}

// On daybook: which texts too large to move haven't been offered as a download yet
const OFFERED = 'move-offered';
const offered = storage => { try { const v = JSON.parse(storage.getItem(OFFERED)); return Array.isArray(v) ? v : []; } catch { return []; } };
export const newlyTooBig = (storage, texts) => { const seen = offered(storage); return texts.filter(t => !seen.includes(textId(t.name, t.content))); };
export function markOffered(storage, texts) {
  try { storage.setItem(OFFERED, JSON.stringify([...offered(storage), ...texts.map(t => textId(t.name, t.content))])); } catch {}
}

export function unpack(storage, data) {
  if (!data || typeof data !== 'object') return;
  const before = arrivedBefore(storage);
  const mine = listNotes(storage), trash = listTrash(storage);
  const known = new Set([...before.names, ...[...mine, ...trash].map(n => n.slug)]);
  const allNotes = readList(data['my-notes']), allGone = readList(data['trash-notes']);
  const notes = allNotes.filter(n => !known.has(n.slug)).map(n => ({ slug: n.slug, title: n.slug, updated: Number(n.updated) || 0, private: !!n.private }));
  const gone = allGone.filter(n => !known.has(n.slug) && Number(n.deleted)).map(n => ({ slug: n.slug, deleted: Number(n.deleted) }));
  try {
    if (notes.length) storage.setItem('my-notes', JSON.stringify([...mine, ...notes]));
    if (gone.length) storage.setItem('trash-notes', JSON.stringify([...trash, ...gone]));
    for (const n of [...allNotes, ...allGone]) before.names.add(n.slug);
  } catch {}

  // place: puts the text where the page looks for it, or throws when there is no room
  const bring = (name, note, key, content, place) => {
    const id = textId(key, content), here = storage.getItem(key);
    if (before.texts.has(id)) return;
    try {
      if (here === null) place(); else if (here !== content) addSpare(storage, { id, name, note, content });
      before.texts.add(id);
    } catch {}   // not marked, so the next old link tries again
  };
  for (const [k, v] of Object.entries(data)) {
    if (typeof v !== 'string') continue;
    if (k.startsWith('note-unsent:')) {
      const slug = k.slice(12), key = 'note:' + slug, content = data[key];
      if (isName(slug) && typeof content === 'string') bring(slug, true, key, content, () => {
        try { storage.setItem(key, content); storage.setItem(k, v); } catch (err) { storage.removeItem(key); throw err; }
      });
    } else if (PLAIN.test(k)) {
      if (k.startsWith(DRAFT)) bring(draftName(k), false, k, v, () => storage.setItem(k, v));
      else if (storage.getItem(k) === null) try { storage.setItem(k, v); } catch {}
    }
  }
  try { storage.setItem(MOVED, JSON.stringify({ names: [...before.names], texts: [...before.texts] })); } catch {}
}

// The page alone: links pick up extra parameters on the way (fbclid, utm_source), and only a new note's name matters
export function safePath(to) {
  const [path, query] = String(to ?? '').split(/\?(.*)/s);
  if (!/^\/(?:(?:n|s)\/)?[A-Za-z0-9_-]*$/.test(path)) return '/';
  const name = path === '/new' && cleanName(new URLSearchParams(query).get('name'));
  return path + (name ? '?name=' + name : '');
}

// Where daybook's move page returns to, or null when it isn't running on daybook
export function moveTarget(url) {
  return /^daybook\./i.test(url.host) ? otherSite('notepad', url) + safePath(url.searchParams.get('to')) : null;
}
export const arrivalMark = (code, data) => MARK + encodeURIComponent(JSON.stringify({ code, data }));

// What a notepad page does before it starts. go: leave for daybook. clean: the address to show instead.
export function moveStep({ url, storage, session, on, newCode }) {
  if (!on) return {};
  const query = new URLSearchParams(url.search), old = query.get('from') === 'daybook';
  if (old) query.delete('from');
  const path = url.pathname + (query.size ? '?' + query : '');
  const arrived = url.hash.startsWith(MARK), done = arrived || old ? { clean: path } : {};
  try {
    if (arrived) {
      const code = session.getItem(CODE), { code: given, data } = JSON.parse(decodeURIComponent(url.hash.slice(MARK.length)));
      if (!code || given !== code) return done;
      session.removeItem(CODE);
      if (storage.getItem(MOVED) === null) storage.setItem(MOVED, '{}');   // first, so running out of space can't start the move again
      unpack(storage, data);
      return done;
    }
    // An old link always looks again: a daybook tab left open may have kept text there since
    if (!old && (url.pathname !== '/' || storage.getItem(MOVED) !== null)) return done;
    storage.setItem(MOVED + '-check', '1'); storage.removeItem(MOVED + '-check');   // throws when nothing can be kept
    const code = newCode();
    session.setItem(CODE, code);
    return { go: otherSite('daybook', url) + '/move.html?' + new URLSearchParams({ to: path, code }) };
  } catch { return done; }
}
