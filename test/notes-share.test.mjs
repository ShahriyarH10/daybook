import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, call } from './helpers.mjs';
import create from '../api/notes.js';
import note from '../api/notes/[slug].js';
import shared from '../api/shared/[id].js';

let db, made;
beforeEach(async () => {
  db = await freshDb();
  made = (await call(create, { method: 'POST', body: { content: 'hello' } })).body;
});
const put = (body, headers = {}, slug = made.slug, more = {}) => call(note, { method: 'PUT', query: { slug }, body, headers, ...more });
const view = id => call(shared, { query: { id } });

test('resetting the view-only link stops the old one and gives a new one', async () => {
  const r = await put({ resetShare: true });
  assert.equal(r.status, 200);
  assert.notEqual(r.body.shareId, made.shareId);
  assert.equal(r.body.content, 'hello');
  assert.equal((await view(made.shareId)).status, 404);
  assert.equal((await view(r.body.shareId)).body.content, 'hello');
  assert.equal((await call(note, { query: { slug: made.slug } })).status, 200);   // the edit link stays
});

test('other open tabs notice the new link', async () => {
  await put({ resetShare: true });
  const r = await call(note, { query: { slug: made.slug, since: String(made.updated) } });
  assert.equal(r.status, 200);
  assert.notEqual(r.body.shareId, made.shareId);
});

test('a note with a password needs it to reset the link', async () => {
  await put({ newPassword: 'secret-pass' }, { 'x-note-key': made.key });
  assert.equal((await put({ resetShare: true })).status, 401);
  assert.equal((await view(made.shareId)).status, 200);
  assert.equal((await put({ resetShare: true }, { 'x-note-password': 'secret-pass' })).status, 200);
  assert.equal((await view(made.shareId)).status, 404);
});

test("only the owner can reset a private note's link, and other sites can't", async () => {
  await db.query("INSERT INTO notes (slug, content, share_id, created_at, updated_at) VALUES ('diary', 'SECRET', 'sh', 1, 1)");
  assert.equal((await put({ resetShare: true }, {}, 'diary')).status, 404);
  assert.equal((await put({ resetShare: true }, { origin: 'https://evil.example' }, 'diary', { owner: true })).status, 403);
  assert.equal((await view('sh')).status, 200);
  assert.equal((await put({ resetShare: true }, {}, 'diary', { owner: true })).status, 200);
  assert.equal((await view('sh')).status, 404);
});

test('the note page offers the reset, and asks first', () => {
  const src = readFileSync(new URL('../public/note.js', import.meta.url), 'utf8');
  assert.match(readFileSync(new URL('../public/note.html', import.meta.url), 'utf8'), /id="m-reset"[^>]*>.*Reset read-only link/);
  assert.match(src, /\$\('m-reset'\)\.onclick = async \(\) => \{\s*const ok = await ask\(/);
  assert.match(src, /\{ resetShare: true \}/);
});
