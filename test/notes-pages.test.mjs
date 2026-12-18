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
    assert.match(read(f), /<a class="brand" href="\/n">/, f);
    assert.doesNotMatch(read(f), /<script(?![^>]*\ssrc="\/)[^>]*>|<[^>]+\son[a-z]+=/i, f);
  }
});

test('My notes shows each note by its link, as text', async () => {
  const { window } = new JSDOM('<ul id="x"></ul>');
  globalThis.document = window.document;
  const { renderNotes } = await import('../public/notes.js');
  const ul = document.getElementById('x');
  renderNotes(ul, [{ slug: 'party-plan', title: 'Buy cake', updated: 5, private: false }], () => {});
  assert.equal(ul.querySelector('a').textContent, '/n/party-plan');
  renderNotes(ul, [{ slug: 'a"b<img src=x onerror=alert(1)>', title: 'x', updated: 5, private: false }], () => {});
  assert.equal(ul.querySelector('img'), null);
  assert.equal(ul.querySelector('a').textContent, '/n/a"b<img src=x onerror=alert(1)>');
  assert.equal(ul.querySelector('a').getAttribute('href'), '/n/' + encodeURIComponent('a"b<img src=x onerror=alert(1)>'));
  renderNotes(ul, [], () => {});
  assert.equal(ul.children.length, 0);
});

test('Recently deleted shows each note by its link, as text, with a Restore button', async () => {
  const { window } = new JSDOM('<ul id="t"></ul>');
  globalThis.document = window.document;
  const { renderTrash } = await import('../public/notes.js');
  const ul = document.getElementById('t'), acted = [];
  renderTrash(ul, [{ slug: 'party-plan', deleted: Date.now() - 2 * 86_400_000 }, { slug: '<img src=x onerror=alert(1)>', deleted: Date.now() }], (what, n) => acted.push([what, n.slug]));
  assert.equal(ul.querySelector('img'), null);
  assert.equal(ul.querySelector('li span').textContent, '/n/party-plan');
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
