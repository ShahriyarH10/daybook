import './lib/move-in.js';
import { listNotes, forgetNote, listTrash, untrashNote, rememberNote } from './lib/my-notes.js';
import { lockNow, lockWithOtherTabs, showLockScreen, unsentLostByLock } from './lib/lock.js';
import { putNote, sendUnsent } from './lib/move.js';
import { unsentNotes } from './lib/note-copy.js';
import { listSpare, dropSpare, downloadText } from './lib/spare-texts.js';
import { homePath, notePath, noteLabel, onNotepad } from './lib/sites.js';

const when = t => t ? 'Edited ' + new Date(t).toLocaleDateString([], { dateStyle: 'medium' }) : '';

export function renderNotes(ul, notes, act) {
  ul.replaceChildren(...notes.map(n => {
    const li = document.createElement('li'), a = document.createElement('a'), meta = document.createElement('span');
    a.href = notePath(n.slug); a.textContent = noteLabel(n.slug);
    meta.className = 'meta'; meta.textContent = [n.unsent ? 'Unsaved text, open to save' : '', n.private ? 'Private' : '', when(n.updated)].filter(Boolean).join(' · ');
    const button = (text, what) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; b.onclick = () => act(what, n); return b; };
    li.append(a, meta, button('Copy link', 'copy'), button('Remove from list', 'remove'));
    return li;
  }));
}

export function renderSpare(ul, texts, act) {
  ul.replaceChildren(...texts.map(t => {
    const li = document.createElement('li'), name = document.createElement('span'), meta = document.createElement('span');
    name.className = 'name'; name.textContent = t.name; meta.className = 'meta';
    const button = (text, what) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; b.onclick = () => act(what, t); return b; };
    li.append(name, meta, button('Download', 'download'), button('Remove', 'drop'));
    return li;
  }));
}

export function renderTrash(ul, items, act) {
  ul.replaceChildren(...items.map(n => {
    const li = document.createElement('li'), name = document.createElement('span'), meta = document.createElement('span'), b = document.createElement('button');
    name.className = 'name'; name.textContent = noteLabel(n.slug);
    const left = Math.max(0, Math.ceil((n.deleted + 30 * 86_400_000 - Date.now()) / 86_400_000));
    meta.className = 'meta'; meta.textContent = left === 1 ? '1 day left' : left + ' days left';
    b.className = 'btn'; b.textContent = 'Restore'; b.onclick = () => act('restore', n);
    li.append(name, meta, b);
    return li;
  }));
}

// unlocked: true, false, or null when the server can't be asked. On daybook, only the planner page
// may lock: it sends queued tasks first.
export const lockButtons = (unlocked, notes) => ({ lock: unlocked === true && onNotepad(), unlock: unlocked === false && notes.some(n => n.private) });

// Locking erases private notes kept here, so text the server doesn't have yet is sent first
export const lockOptions = (storage, put = putNote) => ({ flush: () => sendUnsent(storage, put), pending: () => unsentLostByLock(storage).length });

function start() {
  const $ = id => document.getElementById(id);
  let timer;
  $('brand').href = homePath();
  const toast = t => { $('toast').textContent = t; $('toast').classList.add('show'); clearTimeout(timer); timer = setTimeout(() => $('toast').classList.remove('show'), 2500); };
  const draw = () => {
    const unsent = new Set(unsentNotes(localStorage));
    const notes = listNotes(localStorage).map(n => ({ ...n, unsent: unsent.has(n.slug) }));
    renderNotes($('list'), notes, async (what, n) => {
      if (what === 'remove') { forgetNote(localStorage, n.slug); draw(); return toast('Removed from this list. The note still exists'); }
      try { await navigator.clipboard.writeText(location.origin + notePath(n.slug)); toast('Edit link copied'); }
      catch { toast('Could not copy. Open the note and copy its address'); }
    });
    $('empty').hidden = notes.length > 0;
    const spare = listSpare(localStorage);
    $('spare').hidden = !spare.length;
    renderSpare($('spare-list'), spare, (what, t) => {
      if (what === 'drop') { dropSpare(localStorage, t.id); return draw(); }
      downloadText(t.name, t.content);
    });
    const trash = listTrash(localStorage);
    $('trash').hidden = !trash.length;
    renderTrash($('trash-list'), trash, async (what, n) => {
      let status = 0;
      try { status = (await fetch('/api/notes/' + encodeURIComponent(n.slug), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ restore: true }) })).status; } catch {}
      if (status !== 204) return toast(status ? 'Could not restore it. If it is private, unlock private notes first' : 'Can’t connect. Try again');
      untrashNote(localStorage, n.slug);
      rememberNote(localStorage, { slug: n.slug, title: n.slug, updated: Date.now(), private: false });
      draw(); toast('Restored');
    });
  };
  draw();
  $('b-lock').onclick = () => lockNow({ ...lockOptions(localStorage), notify: toast });
  $('b-unlock').onclick = () => showLockScreen({ site: 'notepad' });
  lockWithOtherTabs();
  fetch('/api/owner', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(({ unlocked = null }) => {
    const show = lockButtons(unlocked, listNotes(localStorage));
    $('b-lock').hidden = !show.lock; $('b-unlock').hidden = !show.unlock;
  });
  addEventListener('storage', draw);
  addEventListener('pageshow', e => { if (e.persisted) draw(); });
}
if (document.getElementById('list')) start();
