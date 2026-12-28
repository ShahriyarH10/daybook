import '/lib/move-in.js';
import { createEditor, markdownToHtml } from '/vendor/editor.js';
import { listNotes, rememberNote, forgetNote, setLocked, trashNote } from '/lib/my-notes.js';
import { lockWithOtherTabs, answerUnsaved, showLockScreen } from '/lib/lock.js';
import { keepCopy, markSent, moveCopy, unsentCopy, passwordHeader, refreshCopy } from '/lib/note-copy.js';
import { cleanName, isReserved, tidyName } from '/lib/note-name.js';
import { homePath, notePath, noteLabel, parsePath } from '/lib/sites.js';

const $ = id => document.getElementById(id);
const statusEl = $('status');
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

const { kind, key } = parsePath(location.pathname);
const readOnly = kind === 'shared';
// The name chosen for a note that isn't saved yet; null means a random address
let wanted = kind === 'new' ? cleanName(new URLSearchParams(location.search).get('name')) : null;
const draftKey = () => 'new-note-draft' + (wanted ? ':' + wanted : '');
// null until the server has given a new note its address
let slug = readOnly || kind === 'new' ? null : (key || '-').toLowerCase();
if (readOnly) document.body.classList.add('readonly');

let note = null, lastSaved = '', saveTimer = null, saving = false, dirty = false, viewing = null, current = '', lastKey = 0;
// False until the note's text is in the editor, so an empty editor is never mistaken for an edit
let ready = readOnly || kind === 'new';
// Set when saving can't work until the page is reloaded or private notes are unlocked
let halted = '', leaving = false, deleted = false;
let password = sessionStorage.getItem('pw:' + slug) || '';

// ── helpers ──
function setStatus(t, err) { statusEl.textContent = t; statusEl.classList.toggle('err', !!err); }
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2000); }
const fmtWhen = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
function updatedLabel() { $('updated').innerHTML = note && note.updated ? '<span class="hide-sm">Last edit </span>' + escapeHtml(fmtWhen(note.updated)) : ''; }
const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// older notes were plain text or markdown: convert them to document HTML once
function toHtml(content) {
  if (!content) return '';
  if (/^\s*</.test(content)) return content;
  return markdownToHtml(content);
}

// ── dialog (never native prompt/alert) ──
function ask({ title, text = '', placeholder = '', type = 'password', value = '', ok = 'OK', cancel = true, cancelLabel = 'Cancel', body = '', validate }) {
  return new Promise(resolve => {
    $('dlg-title').textContent = title; $('dlg-text').textContent = text; $('dlg-text').hidden = !text;
    $('dlg-body').innerHTML = body;
    const input = $('dlg-input'); input.type = type === 'none' ? 'text' : type; input.value = value; input.placeholder = placeholder;
    input.hidden = type === 'none'; $('dlg-ok').textContent = ok; $('dlg-cancel').hidden = !cancel; $('dlg-cancel').textContent = cancelLabel; $('dlg-err').textContent = '';
    $('dlg').classList.add('open'); input.hidden ? $('dlg-ok').focus() : (input.focus(), input.select());
    const done = v => { $('dlg').classList.remove('open'); $('dlg-form').onsubmit = $('dlg-cancel').onclick = null; resolve(v); };
    $('dlg-form').onsubmit = async e => {
      e.preventDefault();
      const err = validate ? await validate(input.value) : '';
      if (err) { $('dlg-err').textContent = err; return; }
      done(input.value);
    };
    $('dlg-cancel').onclick = () => done(null);
  });
}
const dialogOpen = () => $('dlg').classList.contains('open');

// ── this browser's notes ──
function remember() {
  rememberNote(localStorage, { slug, title: slug, updated: note.updated, private: note.private, locked: note.hasPassword });
  refreshCopy(localStorage, slug, note.content);
  showTitle(); renderRecent();
}
// A note's link is its title
function showTitle() {
  if (readOnly) return;
  $('doc-title').parentElement.hidden = true;
  document.title = (slug || wanted ? noteLabel(slug || wanted) : 'New note') + ' · Notepad';
}
// A renamed note answers with its current address, even when asked at an old one
function adopt(address) {
  if (!address || address === slug) return;
  const from = slug; slug = address;
  try { moveCopy(localStorage, from, slug); } catch {}
  forgetNote(localStorage, from);
  sessionStorage.removeItem('pw:' + from);
  if (password) sessionStorage.setItem('pw:' + slug, password);
  history.replaceState(null, '', notePath(slug));
  showAddress();
}
function renderRecent() {
  const list = listNotes(localStorage).filter(n => n.slug !== slug).slice(0, 6);
  $('recent-wrap').hidden = !list.length || readOnly; $('recent').innerHTML = '';
  const link = (href, text) => { const a = document.createElement('a'); a.className = 'it'; a.href = href; a.textContent = text; $('recent').appendChild(a); };
  list.forEach(n => link(notePath(n.slug), noteLabel(n.slug)));
  link(homePath(), 'All notes');
}
// Sharing, password, history and delete need a note that exists
function showActions() { ['b-share', 'm-share', 'm-reset', 'm-link', 'm-pw', 'm-hist', 'm-del'].forEach(id => $(id).hidden = readOnly || !slug); }

// ── API ──
// Only the browser that made a note holds its key, and only the key sets the note's first password
const keepKey = made => { if (made.key) try { localStorage.setItem('note-key:' + made.slug, made.key); } catch {} };
async function api(method, body, query = '') {
  const key = slug && localStorage.getItem('note-key:' + slug);
  const r = await fetch(slug ? '/api/notes/' + encodeURIComponent(slug) + query : '/api/notes', {
    method, headers: { 'Content-Type': 'application/json', ...passwordHeader(password), ...(key ? { 'x-note-key': key } : {}) }, body: body ? JSON.stringify(body) : undefined
  });
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (data.locked && slug) setLocked(localStorage, slug, true);   // My notes stops showing its first line
  if (!r.ok) { const e = new Error(data.error || r.statusText); e.status = r.status; e.locked = data.locked; e.data = data; throw e; }
  return data;
}

// ── images: shrink before embedding so documents stay small ──
function readImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('Not an image'));
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      if (k === 1 && file.size < 300_000) { URL.revokeObjectURL(url); const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.onerror = reject; fr.readAsDataURL(file); return; }
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      resolve(c.toDataURL(file.type === 'image/png' && file.size < 1_000_000 ? 'image/png' : 'image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Unreadable image')); };
    img.src = url;
  });
}
async function insertImages(files, pos) {
  for (const f of files) {
    try {
      const src = await readImage(f);
      const node = { type: 'image', attrs: { src, alt: f.name } };
      (pos != null ? editor.chain().focus().insertContentAt(pos, node) : editor.chain().focus().insertContent(node)).run();
    } catch { toast('Could not add that image'); }
  }
}

// ── editor ──
const editor = createEditor({
  element: $('page'),
  content: '',
  editable: !readOnly,
  placeholder: 'Start writing. Type # for a heading, - for a list, [ ] for a checklist',
  editorProps: {
    attributes: { spellcheck: 'true', 'aria-label': 'Document' },
    handlePaste(view, e) {
      const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
      if (!files.length) return false;
      e.preventDefault(); insertImages(files); return true;
    },
    handleDrop(view, e) {
      const files = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'));
      if (!files.length) return false;
      e.preventDefault();
      const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
      insertImages(files, at ? at.pos : null); return true;
    }
  },
  onUpdate: () => {
    refreshInfo();
    if (viewing || readOnly || loadingDoc) return;
    if (findOpen()) search(true);
    setStatus('Editing…'); clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; save(); }, 800);
  },
  onSelectionUpdate: () => refreshToolbar()
});
let loadingDoc = false;
const html = () => editor.getHTML();
const isEmptyDoc = () => editor.isEmpty;
// replace content without treating it as an edit
function setDoc(h) { loadingDoc = true; editor.commands.setContent(h || '', false); loadingDoc = false; refreshInfo(); refreshToolbar(); }

// ── toolbar state ──
const tb = cmd => document.querySelector(`.tb[data-cmd="${cmd}"]`);
function refreshToolbar() {
  if (readOnly) return;
  const a = (n, o) => editor.isActive(n, o);
  const on = { bold: a('bold'), italic: a('italic'), underline: a('underline'), strike: a('strike'), link: a('link'),
    left: a({ textAlign: 'left' }), center: a({ textAlign: 'center' }), right: a({ textAlign: 'right' }), justify: a({ textAlign: 'justify' }),
    task: a('taskList'), bullet: a('bulletList'), ordered: a('orderedList'), quote: a('blockquote'), code: a('codeBlock'), sup: a('superscript'), sub: a('subscript') };
  for (const k in on) tb(k)?.classList.toggle('on', on[k]);
  tb('undo').disabled = !editor.can().undo(); tb('redo').disabled = !editor.can().redo();
  const lvl = [1, 2, 3, 4].find(l => a('heading', { level: l }));
  $('t-style').value = lvl ? 'h' + lvl : 'p';
  const ts = editor.getAttributes('textStyle');
  $('t-font').value = [...$('t-font').options].some(o => o.value === (ts.fontFamily || '')) ? (ts.fontFamily || '') : '';
  if (document.activeElement !== $('t-size')) $('t-size').value = ts.fontSize ? parseInt(ts.fontSize) : ({ 1: 32, 2: 24, 3: 19, 4: 16 }[lvl] || 16);
  $('sw-color').style.background = ts.color || 'var(--ink)';
  $('tablebar').classList.toggle('open', a('table'));
  const inList = a('listItem') || a('taskItem');
  tb('indent').disabled = !inList; tb('outdent').disabled = !inList;
  updateCursor();
}

// ── word count, outline ──
function refreshInfo() {
  const text = editor.getText(), words = (text.match(/\S+/g) || []).length, chars = text.length;
  $('count').innerHTML = `${words.toLocaleString()} word${words === 1 ? '' : 's'}<span class="hide-sm"> · ${chars.toLocaleString()} characters</span>` + (words > 60 ? ` · ${Math.max(1, Math.round(words / 230))} min read` : '');
  const items = [];
  editor.state.doc.descendants((node, pos) => { if (node.type.name === 'heading' && node.textContent.trim()) items.push({ level: node.attrs.level, text: node.textContent, pos }); return node.type.name !== 'heading'; });
  const ol = $('ol-list'); ol.innerHTML = '';
  if (!items.length) { ol.innerHTML = '<div class="empty">Headings you add appear here</div>'; return; }
  items.forEach(it => {
    const a = document.createElement('a'); a.className = 'h' + it.level; a.textContent = it.text;
    a.onclick = () => editor.chain().focus().setTextSelection(it.pos + 1).scrollIntoView().run();
    ol.appendChild(a);
  });
}
function updateCursor() {
  if (readOnly) return;
  const { from, to } = editor.state.selection;
  const sel = to > from ? editor.state.doc.textBetween(from, to, ' ').length : 0;
  $('cursor').textContent = sel ? `${sel.toLocaleString()} selected` : '';
}

// ── toolbar actions ──
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
function setSize(n) {
  n = Math.max(6, Math.min(96, Math.round(n) || 16));
  editor.chain().focus().setFontSize(n + 'px').run(); $('t-size').value = n;
}
async function promptLink() {
  const prev = editor.getAttributes('link').href || '';
  const url = await ask({ title: prev ? 'Edit link' : 'Add link', text: prev ? 'Leave empty to remove the link' : '', type: 'url', value: prev, placeholder: 'https://example.com', ok: prev ? 'Save' : 'Add' });
  if (url === null) return editor.commands.focus();
  const u = url.trim();
  if (!u) return editor.chain().focus().extendMarkRange('link').unsetLink().run();
  const href = /^(https?:|mailto:|tel:|\/|#)/i.test(u) ? u : 'https://' + u;
  if (editor.state.selection.empty && !prev) editor.chain().focus().insertContent({ type: 'text', text: u, marks: [{ type: 'link', attrs: { href } }] }).insertContent(' ').run();
  else editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
}
async function insertTable() {
  const v = await ask({ title: 'Insert table', text: 'Columns × rows', type: 'text', value: '3 x 3', ok: 'Insert',
    validate: v => /^\s*\d{1,2}\s*[x×*,\s]\s*\d{1,2}\s*$/i.test(v) ? '' : 'Use a size like 3 x 4' });
  if (v === null) return editor.commands.focus();
  const [cols, rows] = v.match(/\d+/g).map(Number);
  editor.chain().focus().insertTable({ rows: Math.max(1, Math.min(rows, 50)), cols: Math.max(1, Math.min(cols, 12)), withHeaderRow: rows > 1 }).run();
}
const actions = {
  undo: c => c.undo(), redo: c => c.redo(), print: () => window.print(),
  bold: c => c.toggleBold(), italic: c => c.toggleItalic(), underline: c => c.toggleUnderline(), strike: c => c.toggleStrike(),
  sup: c => c.toggleSuperscript(), sub: c => c.toggleSubscript(),
  left: c => c.setTextAlign('left'), center: c => c.setTextAlign('center'), right: c => c.setTextAlign('right'), justify: c => c.setTextAlign('justify'),
  task: c => c.toggleTaskList(), bullet: c => c.toggleBulletList(), ordered: c => c.toggleOrderedList(),
  indent: c => c.sinkListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem'),
  outdent: c => c.liftListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem'),
  quote: c => c.toggleBlockquote(), code: c => c.toggleCodeBlock(), hr: c => c.setHorizontalRule(),
  clear: c => c.unsetAllMarks().clearNodes().unsetTextAlign(),
  sizeUp: () => setSize(SIZES.find(s => s > Number($('t-size').value)) || 96),
  sizeDown: () => setSize([...SIZES].reverse().find(s => s < Number($('t-size').value)) || 6),
  link: () => promptLink(), image: () => $('file').click(), table: () => insertTable(),
  rowBefore: c => c.addRowBefore(), rowAfter: c => c.addRowAfter(), colBefore: c => c.addColumnBefore(), colAfter: c => c.addColumnAfter(),
  delRow: c => c.deleteRow(), delCol: c => c.deleteColumn(), delTable: c => c.deleteTable(),
  merge: c => c.mergeCells(), split: c => c.splitCell(), headerRow: c => c.toggleHeaderRow()
};
document.addEventListener('mousedown', e => { if (e.target.closest('.tb')) e.preventDefault(); });   // keep the text selection
document.addEventListener('click', e => {
  const b = e.target.closest('.tb[data-cmd]'); if (!b || b.disabled) return;
  const r = actions[b.dataset.cmd](editor.chain().focus());
  if (r && typeof r.run === 'function') r.run();
  refreshToolbar();
});
$('t-style').onchange = e => {
  const v = e.target.value, c = editor.chain().focus();
  (v === 'p' ? c.setParagraph() : c.setHeading({ level: Number(v[1]) })).run();
};
$('t-font').onchange = e => { const v = e.target.value; (v ? editor.chain().focus().setFontFamily(v) : editor.chain().focus().unsetFontFamily()).run(); };
$('t-size').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); setSize(Number(e.target.value)); } };
$('t-size').onchange = e => setSize(Number(e.target.value));
$('file').onchange = e => { insertImages([...e.target.files]); e.target.value = ''; };

// ── popovers ──
const COLORS = ['#24211C', '#5E5850', '#8E877C', '#BDB6AA', '#DED8CE', '#FFFFFF', '#B5541F', '#E8743F',
  '#C0392B', '#D35400', '#B7950B', '#1E8449', '#117A65', '#1F618D', '#5B2C6F', '#7B241C'];
const HL = ['#F6E27A', '#FAD7A0', '#F5B7B1', '#D7BDE2', '#AED6F1', '#A9DFBF', '#D5DBDB', '#FDEBD0',
  '#FFF59D', '#FFCC80', '#EF9A9A', '#CE93D8', '#90CAF9', '#A5D6A7', '#E0E0E0', '#FFE0B2'];
let palMode = 'color';
function openPop(pop, anchor, alignRight) {
  document.querySelectorAll('.pop.open').forEach(p => p !== pop && p.classList.remove('open'));
  const r = anchor.getBoundingClientRect();
  pop.classList.add('open');
  const w = pop.offsetWidth;
  pop.style.top = (r.bottom + 6) + 'px';
  pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, alignRight ? r.right - w : r.left)) + 'px';
}
const closePops = () => document.querySelectorAll('.pop.open').forEach(p => p.classList.remove('open'));
document.querySelectorAll('[data-pop]').forEach(b => b.onclick = e => {
  e.stopPropagation(); palMode = b.dataset.pop;
  const g = $('pal-grid'); g.innerHTML = '';
  (palMode === 'color' ? COLORS : HL).forEach(c => {
    const s = document.createElement('button'); s.style.background = c; s.title = c; s.setAttribute('aria-label', c);
    s.onmousedown = ev => ev.preventDefault(); s.onclick = () => applyColor(c); g.appendChild(s);
  });
  openPop($('palette'), b);
});
function applyColor(c) {
  if (palMode === 'color') editor.chain().focus().setColor(c).run();
  else { editor.chain().focus().setHighlight({ color: c }).run(); $('sw-hl').style.background = c; }
  closePops(); refreshToolbar();
}
$('pal-reset').onmousedown = e => e.preventDefault();
$('pal-reset').onclick = () => { (palMode === 'color' ? editor.chain().focus().unsetColor() : editor.chain().focus().unsetHighlight()).run(); closePops(); refreshToolbar(); };
$('pal-custom').onchange = e => applyColor(e.target.value);
$('palette').onclick = e => e.stopPropagation();

$('b-menu').onclick = e => { e.stopPropagation(); $('menu').classList.contains('open') ? closePops() : openPop($('menu'), $('b-menu'), true); };
$('menu').onclick = e => { e.stopPropagation(); if (e.target.closest('button,a')) closePops(); };
document.addEventListener('click', closePops);
window.addEventListener('resize', closePops);
const toolbarEl = $('toolbar');
function toolbarEdges() {
  const max = toolbarEl.scrollWidth - toolbarEl.clientWidth;
  toolbarEl.classList.toggle('more-left', toolbarEl.scrollLeft > 1);
  toolbarEl.classList.toggle('more-right', toolbarEl.scrollLeft < max - 1);
}
toolbarEl.addEventListener('scroll', toolbarEdges, { passive: true });
new ResizeObserver(toolbarEdges).observe(toolbarEl);
document.fonts?.ready.then(toolbarEdges);

// view preferences, remembered in this browser
function pref(name, cls, btn, def = false) {
  const stored = localStorage.getItem(name), on = stored === null ? def : stored === '1';
  document.body.classList.toggle(cls, cls === 'no-outline' ? !on : on); $(btn).classList.toggle('on', on);
  $(btn).onclick = () => { localStorage.setItem(name, on ? '0' : '1'); pref(name, cls, btn, def); };
}
pref('doc-outline', 'no-outline', 'm-outline', true);
pref('doc-full', 'full-width', 'm-width');
pref('doc-dark', 'dark-page', 'm-dark');

async function copy(text, msg) { try { await navigator.clipboard.writeText(text); toast(msg); } catch { ask({ title: 'Copy this link', type: 'text', value: text, cancel: false }); } }
async function shareLink() {
  if (!note || !note.shareId) await save();
  if (note && note.shareId) copy(location.origin + '/s/' + note.shareId, 'Read-only link copied');
  else toast('Write something first, then share');
}
$('b-share').onclick = shareLink; $('m-share').onclick = shareLink;
$('m-reset').onclick = async () => {
  const ok = await ask({ title: 'Reset the read-only link?', type: 'none', ok: 'Reset link',
    text: 'The current read-only link stops working for everyone, and Share copies a new one. ' + (note && note.hasPassword
      ? 'Anyone with the edit link and password can still get the new one' : 'Anyone with the edit link can still get the new one, unless you set a password first') });
  if (ok === null) return;
  if (viewing) return toast('Go back to the current version first');
  if (!note || halted) return toast(halted || 'This note hasn’t loaded yet');
  if ((saveTimer || saving || html() !== lastSaved) && !(await saveNow())) return toast('Not saved yet. Try again in a moment');
  while (saving) await new Promise(r => setTimeout(r, 50));
  saving = true;   // a save answered after the reset would put the old link back
  try {
    const { shareId, updated } = await api('PUT', { resetShare: true });
    note = { ...note, shareId, updated }; remember(); toast('Read-only link reset. Use Share to copy the new one');
  } catch (e) {
    toast(e.status === 429 ? 'Too many tries. Wait a few minutes' : 'Could not reset the link. Try again');
  } finally {
    saving = false;
    if (dirty || html() !== lastSaved) save();
  }
};
$('m-link').onclick = () => copy(location.origin + notePath(slug), 'Edit link copied');
$('b-new').onclick = () => location.href = '/new';

// ── downloads ──
const docTitle = () => (editor.getText().split('\n').find(l => l.trim()) || 'Untitled').trim().slice(0, 80);
// Never the address: it would give the file's recipients edit access
const fileBase = () => docTitle().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'note';
function download(name, type, data) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const docCss = 'body{font-family:Georgia,serif;font-size:12pt;line-height:1.6;color:#222;max-width:720px;margin:40px auto;padding:0 20px}h1,h2,h3,h4{line-height:1.25}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:6px 8px;vertical-align:top}th{background:#f2f0ec}img{max-width:100%}pre{background:#f3f1ed;padding:10px;white-space:pre-wrap}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:14px;color:#555}ul[data-type=taskList]{list-style:none;padding-left:0}ul[data-type=taskList] li{display:flex;gap:6px}';
const exportHtml = () => html().replace(/<label[^>]*>\s*<input([^>]*)>\s*<span><\/span>\s*<\/label>/g, (m, attrs) => /checked/.test(attrs) ? '☑ ' : '☐ ');
$('m-html').onclick = () => download(fileBase() + '.html', 'text/html',
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(docTitle())}</title><style>${docCss}</style></head><body>${exportHtml()}</body></html>`);
$('m-word').onclick = () => download(fileBase() + '.doc', 'application/msword',
  `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${escapeHtml(docTitle())}</title><style>${docCss}</style></head><body>${exportHtml()}</body></html>`);
$('m-txt').onclick = () => download(fileBase() + '.txt', 'text/plain', editor.getText({ blockSeparator: '\n\n' }));
$('m-pdf').onclick = () => setTimeout(() => window.print(), 50);
$('m-md').onclick = () => download(fileBase() + '.md', 'text/markdown', toMarkdown(editor.getJSON()));

// editor JSON → markdown, covering the node types this editor makes
function toMarkdown(doc) {
  const img = a => `![${a.alt || ''}](${a.src.startsWith('data:') ? 'embedded-image' : a.src})`;
  const inline = n => (n.content || []).map(t => {
    if (t.type === 'hardBreak') return '  \n';
    if (t.type === 'image') return img(t.attrs);
    let s = t.text || '';
    for (const m of t.marks || []) {
      if (m.type === 'bold') s = `**${s}**`; else if (m.type === 'italic') s = `*${s}*`; else if (m.type === 'strike') s = `~~${s}~~`;
      else if (m.type === 'code') s = '`' + s + '`'; else if (m.type === 'link') s = `[${s}](${m.attrs.href})`;
    }
    return s;
  }).join('');
  const block = (n, ind = '') => {
    switch (n.type) {
      case 'heading': return '#'.repeat(n.attrs.level) + ' ' + inline(n);
      case 'paragraph': return ind + inline(n);
      case 'blockquote': return (n.content || []).map(c => block(c)).join('\n\n').split('\n').map(l => '> ' + l).join('\n');
      case 'codeBlock': return '```' + (n.attrs.language || '') + '\n' + (n.content || []).map(t => t.text).join('') + '\n```';
      case 'horizontalRule': return '---';
      case 'image': return img(n.attrs);
      case 'bulletList': case 'orderedList': case 'taskList':
        return (n.content || []).map((li, i) => {
          const mark = n.type === 'orderedList' ? `${(n.attrs.start || 1) + i}.` : n.type === 'taskList' ? `- [${li.attrs.checked ? 'x' : ' '}]` : '-';
          const [first, ...rest] = li.content || [];
          return ind + mark + ' ' + (first ? block(first).trim() : '') + rest.map(c => '\n' + block(c, ind + '  ')).join('');
        }).join('\n');
      case 'table': {
        const rows = (n.content || []).map(r => '| ' + (r.content || []).map(c => (c.content || []).map(inline).join(' ').replace(/\|/g, '\\|')).join(' | ') + ' |');
        if (rows.length) rows.splice(1, 0, '|' + ' --- |'.repeat((n.content[0].content || []).length));
        return rows.join('\n');
      }
      default: return inline(n);
    }
  };
  return (doc.content || []).map(n => block(n)).join('\n\n') + '\n';
}

// ── keyboard shortcuts help ──
const M = isMac ? '⌘' : 'Ctrl+', ALT = isMac ? '⌥' : 'Alt+', SH = isMac ? '⇧' : 'Shift+';
const KEYS = [['Bold', M + 'B'], ['Italic', M + 'I'], ['Underline', M + 'U'], ['Strikethrough', M + SH + 'S'], ['Link', M + 'K'],
  ['Title, headings 1–3', M + ALT + '1–4'], ['Normal text', M + ALT + '0'], ['Bulleted list', M + SH + '8'], ['Numbered list', M + SH + '7'], ['Checklist', M + SH + '9'],
  ['Quote', M + SH + 'B'], ['Code block', M + ALT + 'C'], ['Align left, center, right', M + SH + 'L / E / R'], ['Clear formatting', M + '\\'],
  ['Find and replace', M + 'H'], ['Save now', M + 'S'], ['Print', M + 'P'], ['Undo, redo', M + 'Z, ' + M + SH + 'Z'],
  ['Heading while typing', '# then space'], ['List while typing', '- or 1. then space'], ['Checklist while typing', '[ ] then space'], ['Quote while typing', '> then space'], ['Line', '--- then Enter']];
function showKeys() {
  ask({ title: 'Keyboard shortcuts', type: 'none', ok: 'Done', cancel: false,
    body: '<div class="keys">' + KEYS.map(([a, b]) => `<span>${escapeHtml(a)}</span><kbd>${escapeHtml(b)}</kbd>`).join('') + '</div>' });
}
$('m-keys').onclick = showKeys;

// ── find and replace ──
let hits = [], hit = -1;
const findOpen = () => $('find').classList.contains('open');
function openFind() {
  if (readOnly || viewing) return;
  $('find').classList.add('open');
  const { from, to } = editor.state.selection;
  const sel = editor.state.doc.textBetween(from, to, ' ');
  if (sel && sel.length < 80) $('f-q').value = sel;
  $('f-q').focus(); $('f-q').select(); search();
}
function closeFind() { if (!findOpen()) return; $('find').classList.remove('open'); editor.commands.focus(); }
function search(keep) {
  const q = $('f-q').value.toLowerCase(); hits = [];
  if (q) editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const t = node.text.toLowerCase();
    for (let i = t.indexOf(q); i !== -1; i = t.indexOf(q, i + q.length)) hits.push({ from: pos + i, to: pos + i + q.length });
  });
  if (!keep) { const at = editor.state.selection.from; hit = hits.findIndex(h => h.from >= at); }
  if (hit < 0 || hit >= hits.length) hit = hits.length ? 0 : -1;
  $('f-n').textContent = q ? (hits.length ? `${hit + 1} of ${hits.length}` : 'No results') : '';
}
function go(d) {
  if (!hits.length) return;
  hit = (hit + d + hits.length) % hits.length;
  editor.chain().setTextSelection(hits[hit]).scrollIntoView().run();
  $('f-n').textContent = `${hit + 1} of ${hits.length}`;
}
$('f-q').oninput = () => { search(); if (hits.length) go(0); };
$('f-q').onkeydown = $('f-r').onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); e.target.id === 'f-r' ? $('f-one').click() : go(e.shiftKey ? -1 : 1); }
};
$('f-next').onclick = () => go(1); $('f-prev').onclick = () => go(-1); $('f-x').onclick = closeFind;
$('f-one').onclick = () => {
  if (!hits.length) return;
  const h = hits[hit], r = $('f-r').value, tr = editor.state.tr;
  r ? tr.insertText(r, h.from, h.to) : tr.delete(h.from, h.to);
  editor.view.dispatch(tr);
  search(true); if (hits.length) { hit = Math.min(hit, hits.length) - 1; go(1); }
};
$('f-all').onclick = () => {
  if (!hits.length) return;
  const r = $('f-r').value, n = hits.length, tr = editor.state.tr;
  [...hits].reverse().forEach(h => r ? tr.insertText(r, h.from, h.to) : tr.delete(h.from, h.to));
  editor.view.dispatch(tr); search(); toast(`Replaced ${n}`);
};

// ── load / save ──
async function load() {
  if (readOnly) {
    document.title = 'Shared document · Notepad';
    $('doc-title').textContent = 'Shared note · view only';
    document.querySelectorAll('#m-share,#m-link,#m-pw,#m-hist,#m-find').forEach(b => b.hidden = true);
    const r = await fetch('/api/shared/' + encodeURIComponent(key));
    if (!r.ok) setDoc('<p>This document does not exist or was deleted.</p>');
    else { note = await r.json(); setDoc(await toHtml(note.content)); updatedLabel(); document.title = docTitle() + ' · Notepad'; }
    return;
  }
  if (kind === 'new') {
    lastSaved = html();
    const draft = localStorage.getItem(draftKey());   // text that couldn't be saved last time
    if (draft) { setDoc(draft); save(); }
    else if (!wanted) await createBlank();
    return;
  }
  try {
    note = await api('GET');
  } catch (e) {
    if (e.status === 404 || e.status === 400) return showMissing("This note doesn't exist or is private", 'Check the link. If it’s yours, unlock private notes first.', e.status === 404 && cleanName(slug));
    if (e.status === 429) return showMissing('Too many tries', 'Wait a few minutes, then reload.');
    if (!e.locked) {
      setStatus('Offline. Showing this browser’s copy', true);
      setDoc(await toHtml(localStorage.getItem('note:' + slug) || '')); lastSaved = html(); ready = true; return;
    }
    $('loading').classList.add('gone');
    await ask({ title: 'This document is locked', text: 'Enter this note’s password', ok: 'Open', cancel: false,
      validate: async v => { password = v; try { note = await api('GET'); return ''; } catch (e) { return e.status === 429 ? 'Too many tries. Wait a few minutes' : e.locked ? 'Wrong password' : 'Can’t connect. Try again'; } } });
    sessionStorage.setItem('pw:' + slug, password);
  }
  adopt(note.slug);
  if (location.pathname !== notePath(slug)) history.replaceState(null, '', notePath(slug));
  setDoc(await toHtml(note.content));
  lastSaved = html();
  ready = true;
  updatedLabel();
  const unsent = unsentCopy(localStorage, slug, note);
  if (unsent) {
    setDoc(await toHtml(unsent.content));
    toast(unsent.changedElsewhere ? 'Restored your unsaved text. The version from elsewhere is in Version history' : 'Restored text that wasn’t saved last time');
    save(unsent.changedElsewhere ? { force: true, snapshot: true } : {});
  } else markSent(localStorage, slug);
  $('m-pw').querySelector('span').textContent = note.hasPassword ? 'Change or remove password' : 'Set password';
  remember();
}

// A new note gets its random link straight away, so it can be copied before anything is written
async function createBlank() {
  saving = true;   // a save now would make a second note
  try {
    note = await api('POST', { blank: true });
    keepKey(note);
    slug = note.slug;
    history.replaceState(null, '', notePath(slug));
    showActions(); showAddress(); updatedLabel(); remember();
  } catch {   // offline or over the limit: the link comes with the first save instead
  } finally {
    saving = false;
    if (dirty || html() !== lastSaved) save();
  }
}

function showMissing(title, text, name) {
  halted = title; lastSaved = html();   // nothing to lose, so leaving must not ask
  document.querySelectorAll('.top .btn,.addr,.toolbar,.work,footer').forEach(el => el.hidden = true);
  const box = document.createElement('main'); box.className = 'missing';
  box.innerHTML = '<h1></h1><p></p><p><a id="to-notes">My notes</a><button class="btn" id="to-unlock">Unlock private notes</button></p>';
  box.querySelector('#to-notes').href = homePath();
  box.querySelector('#to-unlock').onclick = () => showLockScreen({ site: 'notepad' });
  box.querySelector('h1').textContent = title; box.querySelector('p').textContent = text;
  if (name) {
    const a = document.createElement('a'); a.className = 'btn btn-accent';
    a.href = '/new?name=' + name; a.textContent = 'Start a note here';
    box.querySelector('p').after(a);
  }
  document.querySelector('.top').after(box);
  $('doc-title').textContent = ''; document.title = 'Notepad';
}

// Text for a note that isn't on the server waits for the next new note, so it isn't stranded
function keepLocal(content) {
  if (slug && !deleted) return keepCopy(localStorage, slug, content, note ? note.updated : 0);
  try { localStorage.setItem(draftKey(), content); return true; } catch { return false; }
}

// Resolves to true once the current text is on the server
async function save(extra = {}) {
  if (readOnly || viewing || !ready) return false;
  clearTimeout(saveTimer); saveTimer = null;
  if (saving) { dirty = true; return false; }
  const snapshotHtml = html(), content = isEmptyDoc() ? '' : snapshotHtml;
  if (halted) { keepLocal(content); setStatus(halted, true); return false; }
  if (!slug && !content) { lastSaved = snapshotHtml; localStorage.removeItem(draftKey()); setStatus(''); return false; }
  saving = true; dirty = false; setStatus('Saving…');
  if (slug) keepLocal(content);
  let retry = 0, ok = false;
  try {
    if (slug) { note = await api('PUT', { content, baseUpdated: note ? note.updated : 0, ...extra }); adopt(note.slug); }
    else {
      note = await api('POST', wanted ? { content, slug: wanted } : { content });
      keepKey(note);
      localStorage.removeItem(draftKey());
      slug = note.slug; wanted = null;
      history.replaceState(null, '', notePath(slug));
      showActions(); showAddress();
    }
    ok = true; lastSaved = snapshotHtml;
    if (localStorage.getItem('note:' + slug) === content) markSent(localStorage, slug);
    if (typeof extra.newPassword === 'string') {   // before any follow-up save uses the old one
      password = extra.newPassword;
      password ? sessionStorage.setItem('pw:' + slug, password) : sessionStorage.removeItem('pw:' + slug);
    }
    setStatus(html() === snapshotHtml ? 'Saved' : 'Editing…'); updatedLabel(); remember();
  } catch (e) {
    if (e.status === 409 && e.data && e.data.note) { saving = false; return save({ ...extra, force: true, snapshot: true }); }   // this text wins; theirs goes to history
    const kept = keepLocal(content);
    if (e.data && e.data.taken) { halted = `${noteLabel(wanted)} is taken. Type another name`; setStatus(halted, true); }
    else if (e.status === 404 && note && note.private) { setStatus('Locked. Unlock private notes in another tab to save', true); retry = 15000; }
    else if (e.status === 404) {
      deleted = true; keepLocal(content);
      localStorage.removeItem('note:' + slug); markSent(localStorage, slug);
      halted = 'This note was deleted. Your text is kept in this browser'; setStatus(halted, true);
      forgetNote(localStorage, slug);
    }
    else if (e.locked) { halted = 'Locked. Reload to unlock'; setStatus(halted, true); }
    else if (e.status === 403) setStatus(e.message, true);
    else if (e.status === 413) setStatus('Too large to save. Remove some images', true);
    else if (e.data && e.data.full) { setStatus('Daily storage limit reached. ' + (kept ? 'Kept in this browser' : 'Not saved: download a copy'), true); retry = 15 * 60000; }
    else if (e.status === 429) { setStatus('Too many tries. Wait a few minutes', true); retry = 60000; }
    else { setStatus(kept ? 'Offline. Kept in this browser' : 'Offline. Not saved yet', true); retry = 5000; }
  } finally {
    saving = false;
    if (ok && (dirty || (html() !== lastSaved && !saveTimer && !viewing))) save();
    else if (retry && !saveTimer) saveTimer = setTimeout(() => { saveTimer = null; save(); }, retry);
  }
  return ok;
}
// Like save, but waits for a save already under way instead of folding into it
async function saveNow(extra) {
  while (saving) await new Promise(r => setTimeout(r, 50));
  return save(extra);
}

// live refresh: pick up edits made elsewhere while this tab is idle
setInterval(async () => {
  if (readOnly || halted || !note || document.hidden || saving || saveTimer || viewing || dialogOpen() || html() !== lastSaved || Date.now() - lastKey < 5000) return;
  try {
    const fresh = await api('GET', null, '?since=' + (note.updated || 0));
    if (!fresh || fresh.updated <= note.updated || html() !== lastSaved) return;
    const { from, to } = editor.state.selection;
    note = fresh; adopt(fresh.slug); setDoc(await toHtml(fresh.content)); lastSaved = html();
    const max = editor.state.doc.content.size - 1;
    try { editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) }); } catch {}
    updatedLabel(); remember(); toast('Updated from another device');
  } catch (e) {
    if (e.locked) { halted = 'Locked. Reload to unlock'; setStatus(halted, true); }
  }
}, 15000);

window.addEventListener('beforeunload', e => { if (ready && !readOnly && !viewing && !leaving && !(halted && html() === lastSaved) && (saveTimer || saving || html() !== lastSaved)) { save(); e.preventDefault(); } });

// Locking in another tab closes private notes here too
lockWithOtherTabs(window, () => { if (note && note.private) { leaving = true; location.reload(); } });

answerUnsaved(() => !!(note && note.private) && html() !== lastSaved);

// ── the note's address ──
const addr = $('slug');
$('brand').href = homePath();
function showAddress() { $('addr').hidden = readOnly; addr.value = slug || wanted || ''; $('addr-pre').textContent = slug ? noteLabel(slug).slice(0, -slug.length) : noteLabel(''); showTitle(); }
const badName = () => isReserved(tidyName(addr.value)) ? 'That name is reserved. Pick another' : 'Use letters, numbers, - and _';
async function changeAddress() {
  const name = cleanName(addr.value);
  if (!slug) {   // not saved yet: the name is where the first save will go
    if (!name && addr.value.trim()) { const why = badName(); showAddress(); return toast(why); }
    while (saving) await new Promise(r => setTimeout(r, 50));
    if (slug) return showAddress();
    localStorage.removeItem(draftKey());
    wanted = name; halted = '';
    history.replaceState(null, '', '/new' + (name ? '?name=' + name : ''));
    showAddress();
    if (!isEmptyDoc()) save();
    return;
  }
  if (name === slug) return showAddress();
  if (!name) { const why = badName(); showAddress(); return toast(why); }
  if (viewing) { showAddress(); return toast('Go back to the current version first'); }
  if (!note || halted) { showAddress(); return toast(halted || 'This note hasn’t loaded yet'); }
  if ((saveTimer || saving || html() !== lastSaved) && !(await saveNow())) { showAddress(); return toast('Not saved yet. Try again in a moment'); }
  while (saving) await new Promise(r => setTimeout(r, 50));
  saving = true;   // a save answered after the rename would put the old name back
  try {
    const renamed = await api('PUT', { rename: name });
    note.slug = renamed.slug;
    adopt(renamed.slug); remember(); toast('Renamed. The old link still works');
  } catch (e) {
    showAddress();
    toast(e.data?.taken ? `${noteLabel(name)} is taken. Pick another name` : e.status === 429 ? 'Too many tries. Wait a few minutes' : 'Could not rename. Try again');
  } finally {
    saving = false;
    if (dirty || html() !== lastSaved) save();
  }
}
addr.onchange = changeAddress;
addr.onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); addr.blur(); }
  if (e.key === 'Escape') { showAddress(); addr.blur(); }
};
// coming back with the Back button shows this page as it was left
window.addEventListener('pageshow', e => { if (e.persisted) { leaving = false; showAddress(); } });

// ── password, delete ──
$('m-pw').onclick = async () => {
  const has = note && note.hasPassword;
  const v = await ask({ title: has ? 'Change password' : 'Set a password',
    text: has ? 'Enter a new password, or leave it empty to remove it' : 'Anyone opening the edit link will need it. Read-only links keep working',
    ok: 'Save', placeholder: 'Password' });
  if (v === null) return;
  if (!(await saveNow({ newPassword: v })) || note.hasPassword !== !!v) return toast(statusEl.classList.contains('err') ? statusEl.textContent : 'Password not changed. Try again');
  $('m-pw').querySelector('span').textContent = v ? 'Change or remove password' : 'Set password';
  toast(v ? 'Password set' : 'Password removed');
};
$('m-del').onclick = async () => {
  const ok = await ask({ title: 'Delete this document?', text: 'The note, its history and its read-only link stop working for everyone. You can restore it from My notes for 30 days, then it is gone for good', type: 'none', ok: 'Delete' });
  if (ok === null) return;
  clearTimeout(saveTimer); saveTimer = null;
  try { await api('DELETE'); } catch { toast('Could not delete'); return; }
  localStorage.removeItem('note:' + slug); lastSaved = html();
  trashNote(localStorage, slug); forgetNote(localStorage, slug); leaving = true;
  location.href = homePath();
};
// ── version history ──
async function openHistory() {
  if (saveTimer || html() !== lastSaved) await save();
  closeFind();
  current = html(); viewing = null; $('h-restore').disabled = true;
  $('drawer').classList.add('open'); $('h-list').innerHTML = '<div class="empty">Loading…</div>';
  let list = [];
  try { list = await api('GET', null, '?history=1'); } catch { $('h-list').innerHTML = '<div class="empty">Could not load history</div>'; return; }
  $('h-list').innerHTML = '';
  const cur = document.createElement('button'); cur.className = 'ver cur';
  cur.innerHTML = '<b>Current version</b><span></span>'; cur.querySelector('span').textContent = note && note.updated ? fmtWhen(note.updated) : '';
  cur.onclick = () => showVersion(null, cur); $('h-list').appendChild(cur);
  if (!list.length) { const d = document.createElement('div'); d.className = 'empty'; d.textContent = 'No earlier versions yet. A snapshot is kept every few minutes while you edit'; $('h-list').appendChild(d); }
  list.forEach(v => {
    const b = document.createElement('button'); b.className = 'ver'; b.innerHTML = '<b></b><span></span>';
    b.querySelector('b').textContent = fmtWhen(v.created);
    const tmp = document.createElement('template'); tmp.innerHTML = v.preview || '';
    b.querySelector('span').textContent = tmp.content.textContent.replace(/\s+/g, ' ').trim() || 'Empty';
    b.onclick = () => showVersion(v.id, b); $('h-list').appendChild(b);
  });
}
async function showVersion(id, el) {
  document.querySelectorAll('.ver').forEach(x => x.classList.toggle('cur', x === el));
  if (!id) viewing = null;
  else { try { viewing = await api('GET', null, '?version=' + id); } catch { toast('Could not load that version'); return; } }
  editor.setEditable(!viewing);
  setDoc(viewing ? await toHtml(viewing.content) : current);
  document.body.classList.toggle('viewing', !!viewing);
  $('h-restore').disabled = !viewing;
}
function closeHistory() {
  if (!$('drawer').classList.contains('open')) return;
  if (viewing) { viewing = null; editor.setEditable(true); setDoc(current); document.body.classList.remove('viewing'); }
  $('drawer').classList.remove('open');
}
$('m-hist').onclick = openHistory;
$('h-x').onclick = $('h-cancel').onclick = closeHistory;
$('h-restore').onclick = async () => {
  if (!viewing) return;
  const when = viewing.created;
  viewing = null; editor.setEditable(true); document.body.classList.remove('viewing'); $('drawer').classList.remove('open');
  if (!(await saveNow({ snapshot: true }))) return toast('Not saved yet. It will keep trying');
  toast('Restored version from ' + fmtWhen(when));
};
$('m-find').onclick = openFind;

// ── global shortcuts ──
document.addEventListener('keydown', e => {
  lastKey = Date.now();
  if (dialogOpen()) return;
  const m = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (m && k === 's') { e.preventDefault(); save(); }
  else if (m && k === 'k' && !readOnly && !viewing) { e.preventDefault(); promptLink(); }
  else if (m && k === 'h' && !readOnly) { e.preventDefault(); openFind(); }
  else if (m && k === '/') { e.preventDefault(); showKeys(); }
  else if (m && k === '\\' && !readOnly && !viewing) { e.preventDefault(); actions.clear(editor.chain().focus()).run(); }
  else if (m && e.altKey && /^Digit[0-4]$/.test(e.code) && !readOnly && !viewing) {
    e.preventDefault(); const n = Number(e.code.slice(-1));
    (n ? editor.chain().focus().toggleHeading({ level: n }) : editor.chain().focus().setParagraph()).run();
  }
  else if (e.key === 'Escape') { closePops(); closeFind(); closeHistory(); }
});

showActions(); showAddress(); renderRecent();
load().catch(() => setStatus('Could not open this document', true)).finally(() => {
  $('loading').classList.add('gone'); refreshInfo(); refreshToolbar();
  if (!readOnly && !halted) editor.commands.focus('end');
});
