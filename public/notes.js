import { listNotes, forgetNote, listTrash, untrashNote, rememberNote } from './lib/my-notes.js';

const when = t => t ? 'Edited ' + new Date(t).toLocaleDateString([], { dateStyle: 'medium' }) : '';

export function renderNotes(ul, notes, act) {
  ul.replaceChildren(...notes.map(n => {
    const li = document.createElement('li'), a = document.createElement('a'), meta = document.createElement('span');
    a.href = '/n/' + encodeURIComponent(n.slug); a.textContent = '/n/' + n.slug;
    meta.className = 'meta'; meta.textContent = [n.private ? 'Private' : '', when(n.updated)].filter(Boolean).join(' · ');
    const button = (text, what) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; b.onclick = () => act(what, n); return b; };
    li.append(a, meta, button('Copy link', 'copy'), button('Remove from list', 'remove'));
    return li;
  }));
}

export function renderTrash(ul, items, act) {
  ul.replaceChildren(...items.map(n => {
    const li = document.createElement('li'), name = document.createElement('span'), meta = document.createElement('span'), b = document.createElement('button');
    name.className = 'name'; name.textContent = '/n/' + n.slug;
    const left = Math.max(0, Math.ceil((n.deleted + 30 * 86_400_000 - Date.now()) / 86_400_000));
    meta.className = 'meta'; meta.textContent = left === 1 ? '1 day left' : left + ' days left';
    b.className = 'btn'; b.textContent = 'Restore'; b.onclick = () => act('restore', n);
    li.append(name, meta, b);
    return li;
  }));
}

function start() {
  const $ = id => document.getElementById(id);
  let timer;
  const toast = t => { $('toast').textContent = t; $('toast').classList.add('show'); clearTimeout(timer); timer = setTimeout(() => $('toast').classList.remove('show'), 2500); };
  const draw = () => {
    const notes = listNotes(localStorage);
    renderNotes($('list'), notes, async (what, n) => {
      if (what === 'remove') { forgetNote(localStorage, n.slug); draw(); return toast('Removed from this list. The note still exists'); }
      try { await navigator.clipboard.writeText(location.origin + '/n/' + encodeURIComponent(n.slug)); toast('Edit link copied'); }
      catch { toast('Could not copy. Open the note and copy its address'); }
    });
    $('empty').hidden = notes.length > 0;
    const trash = listTrash(localStorage);
    $('trash').hidden = !trash.length;
    renderTrash($('trash-list'), trash, async (what, n) => {
      let status = 0;
      try { status = (await fetch('/api/notes/' + encodeURIComponent(n.slug), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ restore: true }) })).status; } catch {}
      if (status !== 204) return toast(status ? 'Could not restore it. If it is private, unlock Daybook first' : 'Can’t connect. Try again');
      untrashNote(localStorage, n.slug);
      rememberNote(localStorage, { slug: n.slug, title: n.slug, updated: Date.now(), private: false });
      draw(); toast('Restored');
    });
  };
  draw();
  addEventListener('storage', draw);
  addEventListener('pageshow', e => { if (e.persisted) draw(); });
}
if (document.getElementById('list')) start();
