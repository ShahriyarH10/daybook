import { listNotes, forgetNote } from './lib/my-notes.js';

const when = t => t ? 'Edited ' + new Date(t).toLocaleDateString([], { dateStyle: 'medium' }) : '';

export function renderNotes(ul, notes, act) {
  ul.replaceChildren(...notes.map(n => {
    const li = document.createElement('li'), a = document.createElement('a'), meta = document.createElement('span');
    a.href = '/n/' + encodeURIComponent(n.slug); a.textContent = n.title || 'Untitled';
    meta.className = 'meta'; meta.textContent = [n.private ? 'Private' : '', when(n.updated)].filter(Boolean).join(' · ');
    const button = (text, what) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; b.onclick = () => act(what, n); return b; };
    li.append(a, meta, button('Copy link', 'copy'), button('Remove from list', 'remove'));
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
  };
  draw();
  addEventListener('storage', draw);
  addEventListener('pageshow', e => { if (e.persisted) draw(); });
}
if (document.getElementById('list')) start();
