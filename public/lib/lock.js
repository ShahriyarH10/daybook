// The owner's lock: password page, Lock button, and what to do with queued changes.
import { listNotes, hidePrivateTitles } from './my-notes.js';
import { unsentNotes } from './note-copy.js';
import { homePath } from './sites.js';
import { clearSpare, listSpare } from './spare-texts.js';

// '1' = locked with the Lock button (data cleared), 'expired' = the server asked for the password
export const LOCKED = 'daybook_locked';
const PRIVATE = ['daybook_tasks_v1', 'daybook_journal_v1', 'daybook_outbox_v1'];

// What to do with a queued change, given the server's answer (null = no answer)
export function outboxAction(status) {
  if (!status || status >= 500 || status === 429) return 'retry';
  if (status === 401) return 'locked';
  return status < 300 || status === 404 ? 'done' : 'drop';
}

export async function ownerState() {
  try {
    const r = await fetch('/api/owner', { cache: 'no-store' });
    if (r.ok) {
      const { unlocked } = await r.json();
      if (unlocked) localStorage.removeItem(LOCKED);
      else if (!localStorage.getItem(LOCKED)) localStorage.setItem(LOCKED, 'expired');
      return unlocked ? 'unlocked' : 'locked';
    }
  } catch {}
  return localStorage.getItem(LOCKED) ? 'locked' : 'offline';
}

// Every note from before random addresses is private, whether or not this browser's list says so.
// A short random link could also be an old note's name, so those are kept only if listed as public.
function clearedByLock(storage) {
  const secret = new Set(listNotes(storage).filter(n => n.private).map(n => n.slug));
  const open = new Set(listNotes(storage).filter(n => !n.private && /^(?=.*\d)(?=.*[a-z])[a-z0-9]{8}$/.test(n.slug)).map(n => n.slug));
  return slug => secret.has(slug) || (!/^[0-9a-f]{32}$/.test(slug) && !open.has(slug));
}

// Names of the texts locking would erase although they aren't saved online
export function unsentLostByLock(storage) {
  const cleared = clearedByLock(storage);
  return [...unsentNotes(storage).filter(cleared), ...listSpare(storage).filter(t => t.note && cleared(t.name)).map(t => t.name)];
}

export function clearPrivateData(storage) {
  storage.setItem(LOCKED, '1');   // first, so other tabs stop saving
  PRIVATE.forEach(k => storage.removeItem(k));
  for (const n of listNotes(storage)) if (n.private) {
    storage.removeItem('note:' + n.slug); storage.removeItem('note-discarded:' + n.slug); storage.removeItem('note-unsent:' + n.slug);
    sessionStorage.removeItem('pw:' + n.slug);
  }
  const cleared = clearedByLock(storage);
  for (const k of Object.keys(storage)) {
    const m = /^note(?:-discarded|-unsent)?:(.*)$/.exec(k);
    if (m && cleared(m[1])) storage.removeItem(k);
  }
  clearSpare(storage, cleared);
  hidePrivateTitles(storage);
}

// True once this browser was locked, here or in another tab: nothing private may be saved
export const isLockedHere = () => localStorage.getItem(LOCKED) === '1';
export function lockWithOtherTabs(target = window, reload = () => location.reload()) {
  target.addEventListener('storage', e => { if (e.key === LOCKED && e.newValue === '1') reload(); });
  // the Back button can bring back a page exactly as it was before locking
  target.addEventListener('pageshow', e => { if (e.persisted && isLockedHere()) reload(); });
}

const CSS = `
#lock-screen,#lock-ask{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:24px;background:#0B0A10;color:#F4EFE6;font:15px/1.5 Inter,system-ui,sans-serif}
#lock-ask{background:rgba(11,10,16,.82)}
.lock-box{width:100%;max-width:320px;display:grid;gap:12px}
.lock-box h1{font:500 30px/1.2 Fraunces,Georgia,serif;color:#F4EFE6}.lock-box h1 span{color:#E8743F}
.lock-box p{color:#B9B2A6}
.lock-box input{width:100%;height:44px;padding:0 12px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:#16141E;color:#F4EFE6;font:16px Inter,system-ui,sans-serif}
.lock-box button{height:44px;padding:0 16px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:none;color:#F4EFE6;font:500 15px Inter,system-ui,sans-serif;cursor:pointer}
.lock-box button.main{background:#E8743F;border-color:#E8743F;color:#1A0F09}
.lock-box button:disabled{opacity:.6}
.lock-box :focus-visible{outline:2px solid #E2B55A;outline-offset:2px}
.lock-box [role=alert]{color:#F09A9A;min-height:1.5em}
.lock-box a{color:#B9B2A6}`;

function overlay(id, html) {
  const el = document.createElement('div');
  el.id = id; el.innerHTML = `<style>${CSS}</style>${html}`;
  document.body.appendChild(el);
  return el;
}

const WORDS = {
  daybook: { name: 'Day<span>book</span>', text: 'Enter the password to open tasks and journal.', link: 'Go to Notepad', href: () => '/n' },
  notepad: { name: 'Note<span>pad</span>', text: 'Enter the password to open private notes.', link: 'Back to My notes', href: homePath }
};

// Hides rather than removes the page, so half-written text is still there after unlocking
export function showLockScreen({ onUnlock = () => location.reload(), site = 'daybook' } = {}) {
  const words = WORDS[site];
  if (document.getElementById('lock-screen')) return;
  const hidden = [...document.body.children].filter(el => !el.hidden).map(el => [el, el.style.display]);
  hidden.forEach(([el]) => { el.hidden = true; el.style.setProperty('display', 'none', 'important'); });
  const el = overlay('lock-screen', `<form class="lock-box"><h1>${words.name}</h1><p>${words.text}</p>
    <input type="password" autocomplete="current-password" aria-label="Password" required>
    <button class="main">Unlock</button><div role="alert"></div><a href="${words.href()}">${words.link}</a></form>`);
  const input = el.querySelector('input'), button = el.querySelector('button'), alert = el.querySelector('[role=alert]');
  input.focus();
  el.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    button.disabled = true; alert.textContent = '';
    let status = 0;
    try { status = (await fetch('/api/owner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: input.value }) })).status; } catch {}
    button.disabled = false;
    if (status === 204) {
      localStorage.removeItem(LOCKED);
      el.remove();
      hidden.forEach(([x, display]) => { x.hidden = false; x.style.display = display; });
      return onUnlock();
    }
    alert.textContent = status === 401 ? 'Wrong password' : status === 429 ? 'Too many tries. Wait 15 minutes'
      : status === 503 ? 'No password is set up for this site yet' : "Can't connect. Try again";
    input.select();
  });
}

// Tabs tell each other about typed text that isn't saved anywhere yet
const CHANNEL = 'daybook-unsaved';
export function answerUnsaved(unsaved) {
  const ch = new BroadcastChannel(CHANNEL);
  ch.onmessage = e => { if (e.data === 'ask' && unsaved()) ch.postMessage('unsaved'); };
  return ch;
}
function unsavedElsewhere() {
  return new Promise(resolve => {
    const ch = new BroadcastChannel(CHANNEL);
    const done = v => { clearTimeout(timer); ch.close(); resolve(v); };
    const timer = setTimeout(() => done(false), 300);
    ch.onmessage = e => { if (e.data === 'unsaved') done(true); };
    ch.postMessage('ask');
  });
}

function askDiscard(message) {
  return new Promise(resolve => {
    const el = overlay('lock-ask', `<div class="lock-box" role="alertdialog" aria-label="Unsent changes"><p>${message}</p>
      <button class="main" data-lock-cancel>Don’t lock</button><button data-lock-discard>Lock and lose changes</button></div>`);
    const done = v => { el.remove(); resolve(v); };
    el.querySelector('[data-lock-cancel]').onclick = () => done(false);
    el.querySelector('[data-lock-discard]').onclick = () => done(true);
    el.querySelector('[data-lock-cancel]').focus();
  });
}

export async function lockNow({ flush, pending, unsaved = () => false, notify, reload = () => location.reload() }) {
  if (unsaved() || await unsavedElsewhere()) {
    if (!(await askDiscard('You have text that isn’t saved yet, here or in another tab. Locking now will lose it.'))) return false;
  }
  let timer;
  await Promise.race([flush(), new Promise(r => { timer = setTimeout(r, 10000); })]);
  clearTimeout(timer);
  const n = pending();
  if (n && !(await askDiscard(n === 1 ? '1 change hasn’t been saved online. Locking now will lose it.' : n + ' changes haven’t been saved online. Locking now will lose them.'))) return false;
  let ok = false;
  try { ok = (await fetch('/api/owner', { method: 'DELETE' })).status === 204; } catch {}
  if (!ok) { notify("Couldn't lock. Check your connection"); return false; }
  clearPrivateData(localStorage);
  reload();
  return true;
}
