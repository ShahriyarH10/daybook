import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, call } from './helpers.mjs';
import create from '../api/notes.js';
import note from '../api/notes/[slug].js';

let db, a;
const make = (body = {}) => call(create, { method: 'POST', body: { content: '<p>hi</p>', ...body } });
const setPw = (slug, headers, newPassword = 'pw') => call(note, { method: 'PUT', query: { slug }, body: { newPassword }, headers });
beforeEach(async () => { db = await freshDb(); a = (await make()).body; });

test('the person who makes a note is given a key, and the server keeps only a hash of it', async () => {
  for (const body of [{}, { blank: true, content: undefined }, { slug: 'party-plan' }]) {
    const r = await make(body);
    assert.equal(r.status, 201);
    assert.match(r.body.key, /^[A-Za-z0-9_-]{16,}$/);
    const stored = (await db.query('SELECT creator_key FROM notes WHERE slug = $1', [r.body.slug])).rows[0].creator_key;
    assert.notEqual(stored, r.body.key);
    assert.ok(stored.length >= 32);
  }
});

test("a note's key is never shown again", async () => {
  const r = await call(note, { query: { slug: a.slug } });
  assert.ok(!('key' in r.body) && !('creator_key' in r.body));
  assert.equal(JSON.stringify(r.body).includes(a.key), false);
  assert.notEqual((await make()).body.key, a.key);
});

test('only the maker, or the owner, can set the first password', async () => {
  assert.equal((await setPw(a.slug, {})).status, 403);
  assert.equal((await setPw(a.slug, { 'x-note-key': 'wrong' })).status, 403);
  assert.equal((await setPw(a.slug, { 'x-note-key': '' })).status, 403);
  assert.equal((await db.query('SELECT password_hash FROM notes WHERE slug = $1', [a.slug])).rows[0].password_hash, null);
  assert.equal((await setPw(a.slug, { 'x-note-key': a.key })).status, 200);
  const b = (await make()).body;
  const r = await call(note, { method: 'PUT', query: { slug: b.slug }, body: { newPassword: 'pw' }, owner: true });
  assert.equal(r.status, 200);
});

test('the key still works under a new name, and nobody else can use it on another note', async () => {
  await call(note, { method: 'PUT', query: { slug: a.slug }, body: { rename: 'party-plan' } });
  assert.equal((await setPw('party-plan', { 'x-note-key': a.key })).status, 200);
  const b = (await make()).body;
  assert.equal((await setPw(b.slug, { 'x-note-key': a.key })).status, 403);
});

test('a note with a password is changed with that password, as before', async () => {
  await setPw(a.slug, { 'x-note-key': a.key });
  assert.equal((await setPw(a.slug, {}, 'other')).status, 401);
  assert.equal((await setPw(a.slug, { 'x-note-password': 'pw' }, 'other')).status, 200);
  assert.equal((await setPw(a.slug, { 'x-note-password': 'other' }, '')).status, 200);
  assert.equal((await setPw(a.slug, {}, 'again')).status, 403);
});

test('writing and sharing never need the key, and neither do older notes', async () => {
  assert.equal((await call(note, { method: 'PUT', query: { slug: a.slug }, body: { content: '<p>x</p>', baseUpdated: a.updated } })).status, 200);
  await db.query("INSERT INTO notes (slug, content, share_id, owner_only, created_at, updated_at) VALUES ('older', 'x', 'sh', FALSE, 1, 1)");
  assert.equal((await setPw('older', {})).status, 200);
});
