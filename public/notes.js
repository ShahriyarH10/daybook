import './lib/move-in.js';
import { listNotes, forgetNote, listTrash, untrashNote, rememberNote } from './lib/my-notes.js';
import { lockNow, lockWithOtherTabs, showLockScreen, unsentLostByLock } from './lib/lock.js';
import { putNote, sendUnsent } from './lib/move.js';
import { unsentNotes } from './lib/note-copy.js';
import { checkUnknown, dateGroup, hintFor, matches } from './lib/note-list.js';
import { listSpare, dropSpare, downloadText } from './lib/spare-texts.js';
import { homePath, notePath, noteLabel, onNotepad } from './lib/sites.js';

function when(t) {
  if (!t) return '';
  const d = new Date(t), group = dateGroup(t);
  if (group === 'Today' || group === 'Yesterday') return d.toLocaleTimeString([], { timeStyle: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

const make = (tag, className, text = '') => { const el = document.createElement(tag); el.className = className; el.textContent = text; return el; };

// One menu is open at a time
let closeMenu = () => {};
function actionMenu(n, act) {
  const more = make('button', 'more', '⋯'), menu = make('div', 'menu');
  more.setAttribute('aria-label', 'Actions for ' + noteLabel(n.slug)); more.setAttribute('aria-expanded', 'false');
  menu.hidden = true;
  const outside = e => { if (!menu.contains(e.target) && e.target !== more) close(); };
  const escape = e => { if (e.key === 'Escape') { close(); more.focus(); } };
  const close = () => {
    menu.hidden = true; more.setAttribute('aria-expanded', 'false'); closeMenu = () => {};
    document.removeEventListener('click', outside); document.removeEventListener('keydown', escape);
  };
  more.onclick = () => {
    if (!menu.hidden) return close();
    closeMenu();
    menu.hidden = false; more.setAttribute('aria-expanded', 'true'); closeMenu = close;
    document.addEventListener('click', outside); document.addEventListener('keydown', escape);
  };
  for (const [text, what] of [['Copy link', 'copy'], ['Remove from list', 'remove']]) {
    const b = make('button', '', text);
    b.onclick = () => { close(); act(what, n); };
    menu.append(b);
  }
  return [more, menu];
}

// notes come newest first, so each group is one run of rows
export function renderNotes(list, notes, act) {
  closeMenu();
  list.replaceChildren();
  let group, ul;
  for (const n of notes) {
    if (dateGroup(n.updated) !== group) {
      group = dateGroup(n.updated); ul = document.createElement('ul');
      list.append(make('h2', 'day', group), ul);
    }
    const li = make('li', 'note'), text = make('div', 'text'), a = document.createElement('a'), meta = make('span', 'meta');
    a.href = notePath(n.slug); a.textContent = noteLabel(n.slug);
    text.append(a);
    if (n.hint) text.append(make('p', 'hint', n.hint));
    for (const flag of [n.unsent && 'Unsaved text, open to save', n.private && 'Private']) if (flag) meta.append(make('span', 'flag', flag));
    if (n.updated) { const time = make('time', '', when(n.updated)); time.title = 'Edited ' + new Date(n.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); meta.append(time); }
    li.append(text, meta, ...actionMenu(n, act));
    ul.append(li);
  }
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
  const hideToast = () => { $('toast').classList.remove('show'); $('undo').hidden = true; };
  const toast = (t, undo) => {
    $('toast-text').textContent = t; $('undo').hidden = !undo; $('toast').classList.add('show');
    $('undo').onclick = () => { hideToast(); undo(); };
    clearTimeout(timer); timer = setTimeout(hideToast, undo ? 8000 : 2500);
  };
  let notes = [];
  const show = () => {
    const typed = $('search').value.trim(), found = notes.filter(n => matches(n, typed));
    renderNotes($('list'), found, async (what, n) => {
      if (what === 'remove') {
        const entry = listNotes(localStorage).find(x => x.slug === n.slug);
        forgetNote(localStorage, n.slug); draw();
        toast('Removed from this list. The note still exists', () => { if (entry) rememberNote(localStorage, entry); draw(); });
        return $('undo').focus();
      }
      try { await navigator.clipboard.writeText(location.origin + notePath(n.slug)); toast('Edit link copied'); }
      catch { toast('Could not copy. Open the note and copy its address'); }
    });
    $('no-match').hidden = !notes.length || found.length > 0;
    $('no-match-text').textContent = `No notes match “${typed}”`;
  };
  const draw = () => {
    const unsent = new Set(unsentNotes(localStorage));
    notes = listNotes(localStorage).map(n => ({ ...n, unsent: unsent.has(n.slug), hint: hintFor(localStorage, n) }));
    $('empty').hidden = notes.length > 0;
    $('search').hidden = $('kept').hidden = !notes.length;
    if (!notes.length) $('search').value = '';
    show();
    const spare = listSpare(localStorage);
    $('spare').hidden = !spare.length;
    renderSpare($('spare-list'), spare, (what, t) => {
      if (what === 'drop') { dropSpare(localStorage, t.id); return draw(); }
      downloadText(t.name, t.content);
    });
    const trash = listTrash(localStorage);
    $('trash').hidden = !trash.length; $('trash-count').textContent = trash.length;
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
  checkUnknown(localStorage).then(changed => { if (changed) draw(); });
  $('search').oninput = show;
  $('clear-search').onclick = () => { $('search').value = ''; show(); $('search').focus(); };
  $('b-lock').onclick = () => lockNow({ ...lockOptions(localStorage), notify: toast });
  $('b-unlock').onclick = () => showLockScreen({ site: 'notepad' });
  lockWithOtherTabs();
  fetch('/api/owner', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(({ unlocked = null }) => {
    const buttons = lockButtons(unlocked, listNotes(localStorage));
    $('b-lock').hidden = !buttons.lock; $('b-unlock').hidden = !buttons.unlock;
  });
  addEventListener('storage', draw);
  addEventListener('pageshow', e => { if (e.persisted) draw(); });
}
if (document.getElementById('list')) start();
