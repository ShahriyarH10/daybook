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

test('titles are shown as text', async () => {
  const { window } = new JSDOM('<ul id="x"></ul>');
  globalThis.document = window.document;
  const { renderNotes } = await import('../public/notes.js');
  const ul = document.getElementById('x'), title = '<img src=x onerror=alert(1)>';
  renderNotes(ul, [{ slug: 'a"b', title, updated: 5, private: false }], () => {});
  assert.equal(ul.querySelector('img'), null);
  assert.equal(ul.querySelector('a').textContent, title);
  assert.equal(ul.querySelector('a').getAttribute('href'), '/n/a%22b');
  renderNotes(ul, [], () => {});
  assert.equal(ul.children.length, 0);
});
