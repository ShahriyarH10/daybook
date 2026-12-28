import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { firstLine, dateGroup, matches, hintFor, checkUnknown } from '../public/lib/note-list.js';
import { listNotes, rememberNote, setLocked } from '../public/lib/my-notes.js';
import { keepCopy, refreshCopy } from '../public/lib/note-copy.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
let window, storage;
beforeEach(() => {
  ({ window } = new JSDOM('<div id="x"></div>', { url: 'https://notepad.shahriyar.site/' }));
  globalThis.document = window.document; globalThis.location = window.location; storage = window.localStorage;
});

test('the first line is the first text in the note', () => {
  for (const [content, line] of [
    ['<h1>Party plan</h1><p>Guests</p>', 'Party plan'],
    ['<p></p><p>  Buy   <b>cake</b> &amp; tea </p><p>x</p>', 'Buy cake & tea'],
    ['<p>one<br>two</p>', 'one'],
    ['<ul data-type="taskList"><li><label><input type="checkbox"></label><div><p>Call Rafi</p></div></li><li><p>b</p></li></ul>', 'Call Rafi'],
    [`<img src="data:image/png;base64,${'A'.repeat(500_000)}" alt="a > b"><p>After the picture</p>`, 'After the picture'],
    ['# Old *markdown* note\n\ntext', 'Old markdown note'],
    ['\n- [ ] milk\n- eggs', 'milk'],
    ['<p>&lt;img src=x onerror=alert(1)&gt;</p>', '<img src=x onerror=alert(1)>'],
    ['<img src="x.png">', ''], ['', ''], [null, '']
  ]) assert.equal(firstLine(content), line);
  assert.ok(firstLine('<p>' + 'word '.repeat(200) + '</p>').length <= 140);
});

test('notes are grouped by how long ago they were edited', () => {
  const now = new Date(2026, 11, 16, 15, 0).getTime();   // a Wednesday
  const at = (m, d, y = 2026) => dateGroup(new Date(y, m - 1, d, 23, 30).getTime(), now, 'en-US');
  assert.equal(at(12, 16), 'Today');
  assert.equal(at(12, 15), 'Yesterday');
  assert.equal(at(12, 14), 'Earlier this week');
  assert.equal(at(12, 12), 'Earlier this month');
  assert.equal(at(11, 30), 'November 2026');
  assert.equal(at(12, 16, 2025), 'December 2025');
  assert.equal(dateGroup(0, now, 'en-US'), 'Older');
});

test('search looks in the name and the first line, for every word typed', () => {
  const n = { slug: 'party-plan', hint: 'Guest list and Budget' };
  for (const q of ['', '  ', 'party', 'PLAN', 'budget', 'budget party', '/party']) assert.ok(matches(n, q), q);
  for (const q of ['cake', 'party cake']) assert.ok(!matches(n, q), q);
});

test('a first line is only shown for notes known to be open to anyone with the link', () => {
  storage.setItem('note:a', '<p>SECRET</p>');
  assert.equal(hintFor(storage, { slug: 'a', private: false, locked: false }), 'SECRET');
  for (const n of [{ private: true, locked: false }, { private: false, locked: true }, { private: false }]) assert.equal(hintFor(storage, { slug: 'a', ...n }), '', JSON.stringify(n));
  assert.equal(hintFor(storage, { slug: 'none', private: false, locked: false }), '');
});

test('the list remembers whether a note has a password, and says nothing when it is not known', () => {
  rememberNote(storage, { slug: 'a', title: 'a', updated: 2, private: false, locked: true });
  rememberNote(storage, { slug: 'b', title: 'b', updated: 1, private: false });
  assert.deepEqual(listNotes(storage).map(n => n.locked), [true, undefined]);
  assert.match(read('public/note.js'), /rememberNote\(localStorage, \{[^}]*locked: note\.hasPassword/);
});

test('notes listed before this are asked about once, without the owner cookie', async () => {
  for (const [slug, more] of [['open', {}], ['pw', {}], ['gone', {}], ['offline', {}], ['known', { locked: false }], ['mine', { private: true }]]) {
    rememberNote(storage, { slug, title: slug, updated: 5, private: false, ...more });
    storage.setItem('note:' + slug, '<p>text</p>');
  }
  rememberNote(storage, { slug: 'no-copy', title: 'no-copy', updated: 5, private: false });
  const asked = [];
  const changed = await checkUnknown(storage, async (url, options) => {
    asked.push(url); assert.equal(options.credentials, 'omit');
    if (/offline/.test(url)) throw new Error('offline');
    return { status: /open/.test(url) ? 204 : /pw/.test(url) ? 401 : 404 };
  });
  assert.equal(changed, true);
  assert.deepEqual(asked.map(u => /notes\/([^?]+)\?since=\d+$/.exec(u)[1]).sort(), ['gone', 'offline', 'open', 'pw']);
  const locked = Object.fromEntries(listNotes(storage).map(n => [n.slug, n.locked]));
  assert.deepEqual([locked.open, locked.pw, locked.gone, locked.offline], [false, true, undefined, undefined]);
  assert.equal(listNotes(storage).length, 7);
});

test("this browser's copy follows edits made elsewhere, but never replaces unsent text", () => {
  storage.setItem('note:a', 'old');
  refreshCopy(storage, 'a', 'new');
  assert.equal(storage.getItem('note:a'), 'new');
  refreshCopy(storage, 'b', 'only opened here');
  assert.equal(storage.getItem('note:b'), null);
  keepCopy(storage, 'a', 'typed offline', 5);
  refreshCopy(storage, 'a', 'server');
  assert.equal(storage.getItem('note:a'), 'typed offline');
});

test('rows show name, first line as text, and a menu with the actions', async () => {
  const { renderNotes } = await import('../public/notes.js');
  const list = document.getElementById('x'), acted = [], now = Date.now();
  renderNotes(list, [{ slug: 'party-plan', updated: now, hint: '<img src=x>' }, { slug: 'b', updated: now - 400 * 86_400_000, private: true }], (what, n) => acted.push([what, n.slug]));
  assert.equal(list.querySelectorAll('h2').length, 2);
  assert.equal(list.querySelector('h2').textContent, 'Today');
  assert.equal(list.querySelector('img'), null);
  assert.equal(list.querySelector('.hint').textContent, '<img src=x>');
  assert.equal(list.querySelectorAll('.hint').length, 1);
  assert.match(list.querySelectorAll('.meta')[1].textContent, /Private/);
  const [more] = list.querySelectorAll('.more'), menu = list.querySelector('.menu');
  assert.equal(more.getAttribute('aria-label'), 'Actions for /party-plan');
  assert.equal(menu.hidden, true);
  more.click();
  assert.equal(menu.hidden, false); assert.equal(more.getAttribute('aria-expanded'), 'true');
  list.querySelectorAll('.more')[1].click();
  assert.equal(menu.hidden, true, 'only one menu is open');
  more.click();
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(menu.hidden, true); assert.equal(document.activeElement, more);
  menu.querySelectorAll('button').forEach(b => b.click());
  assert.deepEqual(acted, [['copy', 'party-plan'], ['remove', 'party-plan']]);
});

// Runs the page itself
let loads = 0;
async function openPage() {
  document.documentElement.innerHTML = read('public/notes.html').replace(/^[\s\S]*?<html[^>]*>|<\/html>\s*$|<script[^>]*><\/script>/g, '');
  Object.assign(globalThis, { localStorage: storage, sessionStorage: window.sessionStorage, addEventListener: window.addEventListener.bind(window), window });
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  await import('../public/notes.js?page=' + ++loads);
  return id => document.getElementById(id);
}
const type = (input, value) => { input.value = value; input.dispatchEvent(new window.Event('input')); };
const names = $ => [...$('list').querySelectorAll('li a')].map(a => a.textContent);

test('searching, and removing with undo', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });   // the undo message goes away by itself
  storage.setItem('moved-in', '{}');
  for (const [slug, text] of [['a7k39x2m', 'Buy cake'], ['party-plan', 'Guests']]) { rememberNote(storage, { slug, title: slug, updated: Date.now(), private: false, locked: false }); storage.setItem('note:' + slug, `<p>${text}</p>`); }
  const $ = await openPage();
  assert.equal(names($).length, 2);
  type($('search'), 'cake');
  assert.deepEqual(names($), ['/a7k39x2m']);
  type($('search'), 'nothing like this');
  assert.equal($('no-match').hidden, false);
  $('clear-search').click();
  assert.equal($('search').value, ''); assert.equal(names($).length, 2); assert.equal($('no-match').hidden, true);
  const before = JSON.stringify(listNotes(storage));
  $('list').querySelectorAll('.menu button')[1].click();
  assert.equal(names($).length, 1);
  $('undo').click();
  assert.equal(names($).length, 2);
  assert.deepEqual(listNotes(storage).map(n => n.slug).sort(), JSON.parse(before).map(n => n.slug).sort());
  assert.deepEqual(listNotes(storage).map(n => n.locked), [false, false]);
  $('list').querySelectorAll('.menu button')[1].click();
  t.mock.timers.tick(7900); assert.equal($('undo').hidden, false);
  t.mock.timers.tick(200); assert.equal($('undo').hidden, true);
});

test('an empty list explains itself, and Recently deleted is closed with a count', async () => {
  storage.setItem('moved-in', '{}');
  storage.setItem('trash-notes', JSON.stringify([{ slug: 'x', deleted: Date.now() }]));
  const $ = await openPage();
  assert.equal($('empty').hidden, false); assert.equal($('search').hidden, true); assert.equal($('kept').hidden, true);
  assert.ok($('empty').querySelector('a[href="/new"]'));
  assert.equal($('trash').hidden, false); assert.equal($('trash').open, false);
  assert.match($('trash').querySelector('summary').textContent, /Recently deleted\s*1/);
});

test('a note made to be slow to read cannot hold up the list', () => {
  for (const bad of ['<p>x</p>' + '<img'.repeat(60_000), '<p>x</p>' + '<img "'.repeat(60_000), '<p>x</p>' + '<br'.repeat(60_000)]) {
    const start = performance.now();
    assert.equal(firstLine(bad), 'x');
    assert.ok(performance.now() - start < 1000, `${Math.round(performance.now() - start)} ms`);
  }
});

test('once the server asks for a password, the list stops showing the first line', () => {
  rememberNote(storage, { slug: 'a', title: 'a', updated: 1, private: false, locked: false });
  setLocked(storage, 'a', true);
  assert.equal(listNotes(storage)[0].locked, true);
  const src = read('public/note.js'), api = src.slice(src.indexOf('async function api('), src.indexOf('// ── images'));
  assert.match(api, /if \(data\.locked && slug\) setLocked\(localStorage, slug, true\)/);   // every request goes through here
});
