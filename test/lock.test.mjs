import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { outboxAction, ownerState, clearPrivateData, lockNow, showLockScreen, lockWithOtherTabs, answerUnsaved } from '../public/lib/lock.js';
import { makeOutbox } from '../public/lib/outbox.js';
import { listNotes, rememberNote, forgetNote, hidePrivateTitles, listTrash, trashNote, untrashNote } from '../public/lib/my-notes.js';

const FRIEND = 'f'.repeat(32);
let storage, win;
beforeEach(() => {
  win = new JSDOM('<!DOCTYPE html><body><div id="app">SECRET</div><div class="away" hidden></div></body>', { url: 'https://daybook.test/' }).window;
  storage = win.localStorage;
  globalThis.localStorage = storage; globalThis.sessionStorage = win.sessionStorage; globalThis.document = win.document;
});
const respond = (status, body) => { globalThis.fetch = async (url, o) => { respond.last = [url, o?.method || 'GET']; if (!status) throw new TypeError('offline'); return new Response(body ? JSON.stringify(body) : null, { status }); }; };
const tick = () => new Promise(r => setTimeout(r, 5));

test('outboxAction keeps changes unless the server has really dealt with them', () => {
  for (const s of [null, 429, 500, 503]) assert.equal(outboxAction(s), 'retry', String(s));
  assert.equal(outboxAction(401), 'locked');
  for (const s of [200, 201, 204, 404]) assert.equal(outboxAction(s), 'done', String(s));
  assert.equal(outboxAction(400), 'drop');
});

test('ownerState, including offline', async () => {
  respond(200, { unlocked: true }); assert.equal(await ownerState(), 'unlocked');
  respond(0); assert.equal(await ownerState(), 'offline');
  respond(200, { unlocked: false }); assert.equal(await ownerState(), 'locked');
  respond(0); assert.equal(await ownerState(), 'locked');
  respond(500); assert.equal(await ownerState(), 'locked');
});

function fill() {
  for (const k of ['daybook_tasks_v1', 'daybook_journal_v1', 'daybook_outbox_v1']) storage.setItem(k, '[1]');
  rememberNote(storage, { slug: 'diary', title: 'SECRET title', updated: 2, private: true });
  rememberNote(storage, { slug: FRIEND, title: 'Trip', updated: 1, private: false });
  for (const s of ['diary', FRIEND]) { storage.setItem('note:' + s, s); storage.setItem('note-discarded:' + s, s); sessionStorage.setItem('pw:' + s, s); }
}

test('clearPrivateData', () => {
  fill(); clearPrivateData(storage);
  for (const k of ['daybook_tasks_v1', 'daybook_journal_v1', 'daybook_outbox_v1', 'note:diary', 'note-discarded:diary']) assert.equal(storage.getItem(k), null, k);
  assert.equal(sessionStorage.getItem('pw:diary'), null);
  assert.equal(storage.getItem('note:' + FRIEND), FRIEND);
  assert.equal(storage.getItem('daybook_locked'), '1');
  assert.deepEqual(listNotes(storage).map(n => [n.slug, n.title]).sort(), [['diary', 'diary'], [FRIEND, 'Trip']]);
});

test('copies of notes from before random addresses are cleared too', () => {
  const hex = 'a'.repeat(32);
  for (const k of ['note:shopping', 'note-discarded:shopping', 'note:' + hex, 'note:draft', 'note-unsent:shopping', 'new-note-draft', 'other']) storage.setItem(k, 'x');
  clearPrivateData(storage);
  assert.deepEqual(Object.keys(storage).filter(k => storage.getItem(k) === 'x').sort(), ['new-note-draft', 'note:' + hex, 'other']);
});

test('locking keeps copies of public notes at short random links, and nothing else that short', () => {
  rememberNote(storage, { slug: 'a7k39x2m', title: 'a7k39x2m', updated: 1, private: false });
  rememberNote(storage, { slug: 'b4n81q6z', title: 'b4n81q6z', updated: 1, private: true });
  rememberNote(storage, { slug: 'shopping', title: 'shopping', updated: 1, private: false });
  const kept = ['note:a7k39x2m', 'note-unsent:a7k39x2m'];
  for (const k of [...kept, 'note:b4n81q6z', 'note:shopping', 'note:c9d2e5f7']) storage.setItem(k, 'x');
  clearPrivateData(storage);
  assert.deepEqual(Object.keys(storage).filter(k => storage.getItem(k) === 'x').sort(), kept.sort());
});

test('my-notes', () => {
  storage.setItem('recent-notes', '["a","b"]');
  assert.deepEqual(listNotes(storage).map(n => [n.slug, n.title]), [['a', 'a'], ['b', 'b']]);
  forgetNote(storage, 'a');
  assert.deepEqual(listNotes(storage).map(n => n.slug), ['b']);
  for (let i = 0; i < 12; i++) rememberNote(storage, { slug: 'n' + i, title: 't', updated: i + 1, private: false });
  rememberNote(storage, { slug: 'n3', title: 'new title', updated: 99, private: false });
  const l = listNotes(storage);
  assert.equal(l.length, 13);
  assert.deepEqual([l[0].slug, l[0].title], ['n3', 'new title']);
  for (const bad of ['{', '5', '{}', '[null, 3, {"slug":5}]']) { storage.setItem('my-notes', bad); assert.deepEqual(listNotes(storage), [], bad); }
  hidePrivateTitles(storage);
});

test('locking clears the browser only after the server agrees', async () => {
  fill(); let reloaded = 0, said = [];
  const opts = { flush: async () => true, pending: () => 0, notify: m => said.push(m), reload: () => reloaded++ };
  respond(0); assert.equal(await lockNow(opts), false);
  assert.equal(storage.getItem('daybook_tasks_v1'), '[1]');
  assert.deepEqual([reloaded, said], [0, ["Couldn't lock. Check your connection"]]);
  respond(204); assert.equal(await lockNow(opts), true);
  assert.deepEqual(respond.last, ['/api/owner', 'DELETE']);
  assert.equal(storage.getItem('daybook_tasks_v1'), null);
  assert.equal(reloaded, 1);
});

test('locking asks before dropping unsent changes', async () => {
  fill(); respond(204);
  const opts = { flush: async () => false, pending: () => 2, notify() {}, reload() {} };
  let p = lockNow(opts); await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-lock-cancel]').click();
  assert.equal(await p, false);
  assert.equal(storage.getItem('daybook_outbox_v1'), '[1]');
  p = lockNow(opts); await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-lock-discard]').click();
  assert.equal(await p, true);
  assert.equal(storage.getItem('daybook_outbox_v1'), null);
});

test('changes queued in another tab are seen, kept in order and never overwritten', () => {
  const a = makeOutbox(storage), b = makeOutbox(storage);
  a.push({ url: '1' }); b.push({ url: '2' }); a.push({ url: '3' });
  assert.equal(a.size(), 3); assert.equal(b.size(), 3);
  assert.equal(b.first().url, '1'); b.shift();
  assert.equal(a.first().url, '2');
  a.update(o => { if (o.url === '3') o.url = 'new'; });
  b.shift(); assert.equal(b.first().url, 'new');
});

test('the queue survives full storage and corrupt data', () => {
  storage.setItem('daybook_outbox_v1', '{');
  const full = { getItem: k => storage.getItem(k), setItem() { throw new Error('full'); } };
  const q = makeOutbox(full);
  q.push({ url: '1' }); q.push({ url: '2' });
  assert.equal(q.size(), 2); q.shift(); assert.equal(q.first().url, '2');
});

test('only one tab sends at a time', async () => {
  let held = Promise.resolve(), running = 0, most = 0;
  const locks = { request: (name, fn) => (held = held.then(fn)) };
  const a = makeOutbox(storage, locks), b = makeOutbox(storage, locks);
  const job = async () => { most = Math.max(most, ++running); await tick(); running--; return true; };
  assert.deepEqual(await Promise.all([a.alone(job), b.alone(job)]), [true, true]);
  assert.equal(most, 1);
});

test('locking asks before dropping typed but unsaved text, here or in another tab', async () => {
  fill(); respond(204);
  const opts = { flush: async () => true, pending: () => 0, notify() {}, reload() {} };
  const decline = async p => { await new Promise(r => setTimeout(r, 400)); const b = document.querySelector('[data-lock-cancel]'); assert.ok(b, 'asked'); b.click(); assert.equal(await p, false); };
  await decline(lockNow({ ...opts, unsaved: () => true }));
  const other = answerUnsaved(() => true);
  try { await decline(lockNow({ ...opts, unsaved: () => false })); } finally { other.close(); }
  assert.equal(storage.getItem('daybook_tasks_v1'), '[1]');
  assert.equal(await lockNow({ ...opts, unsaved: () => false }), true);
});

test('password page hides the app and restores it after unlocking', async () => {
  let unlocked = 0;
  showLockScreen({ onUnlock: () => unlocked++ }); showLockScreen();
  assert.equal(document.querySelectorAll('#lock-screen').length, 1);
  assert.equal(document.getElementById('app').hidden, true);
  assert.equal(document.querySelector('#lock-screen a').getAttribute('href'), '/n');
  const submit = async () => { document.querySelector('#lock-screen input').value = 'x'; document.querySelector('#lock-screen form').dispatchEvent(new win.Event('submit', { cancelable: true })); await tick(); };
  for (const [s, m] of [[401, 'Wrong password'], [429, 'Too many tries. Wait 15 minutes'], [0, "Can't connect. Try again"]]) {
    respond(s); await submit(); assert.equal(document.querySelector('#lock-screen [role=alert]').textContent, m);
  }
  respond(204); await submit();
  assert.equal(unlocked, 1);
  assert.equal(document.getElementById('lock-screen'), null);
  assert.equal(document.getElementById('app').hidden, false);
  assert.equal(document.querySelector('.away').hidden, true);
});

test('other tabs, and pages restored with Back, lock too', () => {
  let reloads = 0;
  const on = {}; lockWithOtherTabs({ addEventListener: (k, f) => { on[k] = f; } }, () => reloads++);
  on.storage({ key: 'daybook_locked', newValue: 'expired' }); on.storage({ key: 'x', newValue: '1' });
  on.pageshow({ persisted: true }); assert.equal(reloads, 0);
  on.storage({ key: 'daybook_locked', newValue: '1' }); assert.equal(reloads, 1);
  storage.setItem('daybook_locked', '1');
  on.pageshow({ persisted: false }); assert.equal(reloads, 1);
  on.pageshow({ persisted: true }); assert.equal(reloads, 2);
});

test('both task pages check the lock before showing saved tasks', () => {
  const read = f => ['html', 'js'].map(x => readFileSync(new URL('../public/' + f.replace('html', x), import.meta.url), 'utf8')).join('\n');
  for (const [f, start, first] of [['planner.html', 'async function boot()', 'tasks = load(LS)'], ['classic.html', 'async function init()', 'tasks=lsLoad()']]) {
    const html = read(f), body = html.slice(html.indexOf(start));
    assert.match(html, /outboxAction\(/);
    assert.ok(body.indexOf('ownerState()') > 0 && body.indexOf('ownerState()') < body.indexOf(first), f);
    assert.match(html, /b-lock/);
    assert.match(html, /makeOutbox\(localStorage/); assert.match(html, /answerUnsaved\(/);
  }
});

test('locking keeps the keys that let a person protect their own notes', () => {
  storage.setItem('note-key:a7k39x2m', 'k3y');
  clearPrivateData(storage);
  assert.equal(storage.getItem('note-key:a7k39x2m'), 'k3y');
});

test('deleted notes are listed for 30 days, newest first, and can be taken off the list', () => {
  const now = 100 * 86_400_000;
  trashNote(storage, 'old-one', now - 29 * 86_400_000);
  trashNote(storage, 'new-one', now - 1000);
  trashNote(storage, 'gone', now - 31 * 86_400_000);
  assert.deepEqual(listTrash(storage, now).map(n => n.slug), ['new-one', 'old-one']);
  trashNote(storage, 'old-one', now);
  assert.deepEqual(listTrash(storage, now).map(n => n.slug), ['old-one', 'new-one']);
  untrashNote(storage, 'new-one', now);
  assert.deepEqual(listTrash(storage, now).map(n => n.slug), ['old-one']);
  for (const bad of ['{', '5', '[null, 3, {"slug":5}]']) { storage.setItem('trash-notes', bad); assert.deepEqual(listTrash(storage, now), [], bad); }
});

test('each site asks for the password in its own words', () => {
  globalThis.location = new URL('https://notepad.shahriyar.site/diary');
  showLockScreen({ site: 'notepad' });
  const el = document.getElementById('lock-screen');
  assert.equal(el.querySelector('h1').textContent, 'Notepad');
  assert.equal(el.querySelector('p').textContent, 'Enter the password to open private notes.');
  assert.deepEqual([el.querySelector('a').textContent, el.querySelector('a').getAttribute('href')], ['Back to My notes', '/']);
  el.remove(); showLockScreen();
  const day = document.getElementById('lock-screen');
  assert.equal(day.querySelector('h1').textContent, 'Daybook');
  assert.equal(day.querySelector('p').textContent, 'Enter the password to open tasks and journal.');
  assert.deepEqual([day.querySelector('a').textContent, day.querySelector('a').getAttribute('href')], ['Go to Notepad', '/n']);
});
