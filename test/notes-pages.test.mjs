import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('routes', () => {
  const { rewrites } = JSON.parse(read('vercel.json'));
  const to = Object.fromEntries(rewrites.map(r => [r.source, r.destination]));
  for (const [src, dest] of [['/n', '/notes.html'], ['/notes', '/notes.html'], ['/new', '/note.html'], ['/n/:slug', '/note.html'], ['/notes/:slug', '/note.html'], ['/s/:id', '/note.html']]) assert.equal(to[src], dest, src);
});

test('addresses typed with a final slash still open', () => assert.equal(JSON.parse(read('vercel.json')).trailingSlash, false));

test('addresses the app makes up are not guessed in the browser', () => {
  assert.doesNotMatch(read('public/note.js'), /Math\.random/);
});

test("the note's address can be edited", () => {
  assert.match(read('public/note.html'), /<input id="slug"/);
});

test('editing the link renames the note instead of copying it', () => {
  const src = read('public/note.js');
  assert.match(src, /\{ rename: name \}/);
  assert.doesNotMatch(src, /Copy it there/);
});

test('a new note asks for its link as soon as it opens', () => {
  assert.match(read('public/note.js'), /api\('POST', \{ blank: true \}\)/);
  assert.doesNotMatch(read('public/note.html'), /choose-a-name/);
});

test('typed names become usable addresses', async () => {
  const { cleanName } = await import('../public/lib/note-name.js');
  for (const [typed, name] of [['party-plan', 'party-plan'], ['  My Trip 2027 ', 'my-trip-2027'], ['todo_list', 'todo_list'], ['A', 'a']]) assert.equal(cleanName(typed), name, typed);
  for (const typed of ['', '   ', '../up', 'a/b', '-lead', 'x'.repeat(65), 'f'.repeat(32), 'caf\u00e9', null]) assert.equal(cleanName(typed), null, String(typed));
});

test('logo goes to My notes, and no note page has inline scripts', () => {
  for (const f of ['public/note.html', 'public/notes.html']) {
    assert.match(read(f), /<a class="brand" id="brand" href="\/n">/, f);
    assert.doesNotMatch(read(f), /<script(?![^>]*\ssrc="\/)[^>]*>|<[^>]+\son[a-z]+=/i, f);
  }
});

test('My notes shows each note by its link, as text', async () => {
  const { window } = new JSDOM('<ul id="x"></ul>');
  globalThis.document = window.document; globalThis.location = new URL('https://notepad.shahriyar.site/');
  const { renderNotes } = await import('../public/notes.js');
  const ul = document.getElementById('x');
  renderNotes(ul, [{ slug: 'party-plan', title: 'Buy cake', updated: 5, private: false }], () => {});
  assert.equal(ul.querySelector('a').textContent, '/party-plan');
  renderNotes(ul, [{ slug: 'a"b<img src=x onerror=alert(1)>', title: 'x', updated: 5, private: false }], () => {});
  assert.equal(ul.querySelector('img'), null);
  assert.equal(ul.querySelector('a').textContent, '/a"b<img src=x onerror=alert(1)>');
  assert.equal(ul.querySelector('a').getAttribute('href'), '/' + encodeURIComponent('a"b<img src=x onerror=alert(1)>'));
  globalThis.location = new URL('https://daybook.shahriyar.site/n');
  renderNotes(ul, [{ slug: 'party-plan', updated: 5 }], () => {});
  assert.equal(ul.querySelector('a').textContent, '/n/party-plan');
  renderNotes(ul, [], () => {});
  assert.equal(ul.children.length, 0);
});

test('Recently deleted shows each note by its link, as text, with a Restore button', async () => {
  const { window } = new JSDOM('<ul id="t"></ul>');
  globalThis.document = window.document; globalThis.location = new URL('https://notepad.shahriyar.site/');
  const { renderTrash } = await import('../public/notes.js');
  const ul = document.getElementById('t'), acted = [];
  renderTrash(ul, [{ slug: 'party-plan', deleted: Date.now() - 2 * 86_400_000 }, { slug: '<img src=x onerror=alert(1)>', deleted: Date.now() }], (what, n) => acted.push([what, n.slug]));
  assert.equal(ul.querySelector('img'), null);
  assert.equal(ul.querySelector('li span').textContent, '/party-plan');
  ul.querySelector('button').click();
  assert.deepEqual(acted, [['restore', 'party-plan']]);
  assert.match(ul.querySelector('.meta').textContent, /28 days left|27 days left/);
});

test('My notes has a Recently deleted section, and the note page sends and keeps the maker key', () => {
  assert.match(read('public/notes.html'), /id="trash"[\s\S]*id="trash-list"/);
  const src = read('public/note.js');
  assert.match(src, /'x-note-key'/);
  assert.match(src, /localStorage\.setItem\('note-key:'/);
  assert.match(src, /trashNote\(localStorage, slug\)/);
  assert.doesNotMatch(src, /can’t be undone/);
});

test('the note pages are called Notepad', () => {
  for (const f of ['note.html', 'note.js', 'notes.html', 'notes.js']) {
    const src = read('public/' + f);
    assert.doesNotMatch(src, /Day<span>|· Daybook|[Uu]nlock Daybook|'Daybook'/, f);
  }
  for (const f of ['note.html', 'notes.html']) assert.match(read('public/' + f), /id="brand"[^>]*>Note<span>pad<\/span>/, f);
});

test('private notes are unlocked in place, not on the planner', () => {
  const src = read('public/note.js');
  assert.doesNotMatch(src, /href="\/"/);
  assert.match(src, /showLockScreen\(\{ site: 'notepad' \}\)/);
});

test('My notes offers Lock when unlocked, and Unlock only to someone who has private notes', async () => {
  const { lockButtons } = await import('../public/notes.js');
  const some = [{ slug: 'diary', private: true }], none = [{ slug: 'trip', private: false }];
  globalThis.location = new URL('https://notepad.shahriyar.site/');
  assert.deepEqual(lockButtons(true, none), { lock: true, unlock: false });
  assert.deepEqual(lockButtons(false, some), { lock: false, unlock: true });
  assert.deepEqual(lockButtons(false, none), { lock: false, unlock: false });
  assert.deepEqual(lockButtons(null, some), { lock: false, unlock: false });   // offline
  assert.match(read('public/notes.html'), /id="b-lock" hidden[\s\S]*id="b-unlock" hidden/);
});

test('the notes list on daybook has no Lock button: the planner page has one that saves tasks first', async () => {
  const { lockButtons } = await import('../public/notes.js');
  globalThis.location = new URL('https://daybook.shahriyar.site/n');
  assert.equal(lockButtons(true, []).lock, false);
});

test('locking Notepad saves unsent text first, and counts what it would still lose', async () => {
  const { lockOptions } = await import('../public/notes.js');
  const { clearPrivateData } = await import('../public/lib/lock.js');
  const { window } = new JSDOM('', { url: 'https://notepad.shahriyar.site/' });
  const s = window.localStorage; globalThis.sessionStorage = window.sessionStorage;
  s.setItem('my-notes', JSON.stringify([{ slug: 'diary', private: true }, { slug: 'party', private: false }, { slug: 'a7k39x2m', private: false }]));
  for (const n of ['diary', 'party', 'a7k39x2m', 'fine']) { s.setItem('note:' + n, 'text'); s.setItem('note-unsent:' + n, '5'); }
  s.setItem('note:closed', ''); s.setItem('note-unsent:closed', '0');
  const { flush, pending } = lockOptions(s, async slug => slug === 'fine' ? 200 : 401);
  assert.equal(pending(), 3);
  await flush();
  assert.equal(pending(), 2);   // diary and party; a public random link survives locking
  clearPrivateData(s);
  assert.equal(s.getItem('note:a7k39x2m'), 'text');
  assert.equal(pending(), 0);
});

test('My notes marks notes with unsaved text, and offers text that Notepad could not place', async () => {
  const { window } = new JSDOM('<ul id="x"></ul><ul id="y"></ul>');
  globalThis.document = window.document; globalThis.location = new URL('https://notepad.shahriyar.site/');
  const { renderNotes, renderSpare } = await import('../public/notes.js');
  const ul = document.getElementById('x'), spare = document.getElementById('y'), acted = [];
  renderNotes(ul, [{ slug: 'trip', updated: 5, unsent: true }, { slug: 'b', updated: 5 }], () => {});
  assert.deepEqual([...ul.querySelectorAll('.meta')].map(m => /Unsaved text/.test(m.textContent)), [true, false]);
  renderSpare(spare, [{ id: 'i1', name: '<img src=x>', content: 'c' }], (what, t) => acted.push([what, t.id]));
  assert.equal(spare.querySelector('img'), null);
  assert.equal(spare.querySelector('.name').textContent, '<img src=x>');
  spare.querySelectorAll('button').forEach(b => b.click());
  assert.deepEqual(acted, [['download', 'i1'], ['drop', 'i1']]);
  assert.match(read('public/notes.html'), /id="spare" hidden[\s\S]*id="spare-list"/);
});

test('restoring text over a version from elsewhere says where that version went', () => {
  assert.match(read('public/note.js'), /unsent\.changedElsewhere \? '[^']*[Vv]ersion history/);
});
