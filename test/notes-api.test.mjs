import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, call, SCHEMA } from './helpers.mjs';
import { hashPassword } from '../api/_notes.js';
import { passwordHeader } from '../public/lib/note-copy.js';
import create from '../api/notes.js';
import note from '../api/notes/[slug].js';
import shared from '../api/shared/[id].js';

const UNKNOWN = 'f'.repeat(32);
let db;
beforeEach(async () => {
  db = await freshDb();
  await db.exec(`INSERT INTO notes (slug, content, share_id, created_at, updated_at) VALUES ('shopping', '<p>SECRET</p>', 'share-priv', 1, 1);
    INSERT INTO note_versions (slug, content, created_at) VALUES ('shopping', '<p>SECRET old</p>', 1)`);
});
const make = async (content = '<p>hi</p>', opts = {}) => (await call(create, { method: 'POST', body: { content }, ...opts })).body;
const at = (slug, method = 'GET', body, opts = {}) => call(note, { method, body, ...opts, query: { slug, ...opts.query } });
const row = async slug => (await db.query('SELECT * FROM notes WHERE slug = $1', [slug])).rows[0];
const count = async () => (await db.query('SELECT count(*)::int AS n FROM notes WHERE deleted_at IS NULL')).rows[0].n;
const keyed = a => ({ headers: { 'x-note-key': a.key } });

test('new notes get a random address', async () => {
  const r = await call(create, { method: 'POST', body: { content: '<p>hi</p>', owner_only: true } });
  assert.equal(r.status, 201);
  assert.match(r.body.slug, /^(?=.*[0-9])(?=.*[a-z])[a-z0-9]{8}$/);
  assert.equal(r.body.private, false);
  assert.equal((await row(r.body.slug)).owner_only, false);
  assert.notEqual((await make()).slug, r.body.slug);
});

const named = (slug, content = '<p>mine</p>') => call(create, { method: 'POST', body: { content, slug } });

test('anyone can make a note at a name they choose', async () => {
  const r = await named('Party-Plan');
  assert.equal(r.status, 201);
  assert.equal(r.body.slug, 'party-plan');
  assert.equal(r.body.private, false);
  assert.equal((await at('party-plan')).body.content, '<p>mine</p>');
});

test('a name already in use is refused and left alone', async () => {
  await named('party-plan');
  const r = await named('party-plan', '<p>theirs</p>');
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { error: 'That name is taken', taken: true });
  assert.equal((await row('party-plan')).content, '<p>mine</p>');
});

test("a private note's name can't be claimed, and nothing of it comes back", async () => {
  const before = await row('shopping');
  const r = await named('shopping');
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { error: 'That name is taken', taken: true });
  assert.deepEqual(await row('shopping'), before);
});

test('unusable names are refused, including ones shaped like random addresses', async () => {
  for (const slug of ['', 'has space', '../up', '-lead', 'x'.repeat(65), UNKNOWN, {}, 7]) assert.equal((await named(slug)).status, 400, String(slug));
  assert.equal(await count(), 1);
});

test('empty, non-text and oversized notes are refused', async () => {
  for (const content of ['', '  ', undefined, {}]) assert.equal((await call(create, { method: 'POST', body: { content } })).status, 400);
  assert.equal((await call(create, { method: 'POST' })).status, 400);
  assert.equal((await call(create, { method: 'POST', body: { content: 'x'.repeat(4_000_001) } })).status, 413);
  assert.equal((await call(create)).status, 405);
  assert.equal(await count(), 1);
});

test("two friends' notes stay separate", async () => {
  const a = await make('<p>a</p>'), b = await make('<p>b</p>');
  await at(b.slug, 'PUT', { content: '<p>b2</p>', baseUpdated: b.updated });
  assert.equal((await at(a.slug, 'PUT', { content: '<p>a2</p>', baseUpdated: a.updated })).status, 200);
  assert.equal((await at(a.slug, 'DELETE')).status, 204);
  const left = await at(b.slug);
  assert.equal(left.body.content, '<p>b2</p>');
  assert.equal((await at(b.slug, 'GET', null, { query: { history: '1' } })).body.length, 1);
});

const REQUESTS = [
  ['GET'], ['GET', null, { query: { history: '1' } }], ['GET', null, { query: { version: '1' } }],
  ['PUT', { content: 'x', baseUpdated: 0 }], ['PUT', { content: 'x', force: true }], ['DELETE']
];
test('private equals missing', async () => {
  const before = await row('shopping');
  for (const args of REQUESTS) {
    const priv = await at('shopping', ...args), missing = await at(UNKNOWN, ...args);
    assert.deepEqual(priv, missing);
    assert.equal(priv.status, 404);
    assert.deepEqual(priv.body, { error: 'Not found' });
  }
  assert.deepEqual(await row('shopping'), before);
  assert.equal(await count(), 1);
});

test('private notes with a password look missing too', async () => {
  await db.query("UPDATE notes SET password_hash = $1 WHERE slug = 'shopping'", [hashPassword('pw')]);
  for (const pw of ['', 'bad', 'pw']) assert.equal((await at('shopping', 'GET', null, { headers: { 'x-note-password': pw } })).status, 404);
});

test('owner opens private notes', async () => {
  const got = [];
  for (const args of REQUESTS) got.push(await at('shopping', args[0], args[1], { ...args[2], owner: true }));
  assert.deepEqual(got.map(r => r.status), [200, 200, 200, 409, 200, 204]);
  assert.equal(got[0].body.private, true);
  assert.equal(got[0].body.content, '<p>SECRET</p>');
});

test('saving to an unknown or deleted address creates nothing', async () => {
  const a = await make();
  await at(a.slug, 'DELETE');
  assert.equal((await at(a.slug, 'PUT', { content: 'back', force: true })).status, 404);
  assert.equal((await at(a.slug, 'PUT', { content: 'back' }, { owner: true })).status, 404);
  assert.equal(await count(), 1);
});

test("one note's version does not open through another note", async () => {
  const a = await make();
  assert.equal((await at(a.slug, 'GET', null, { query: { version: '1' } })).status, 404);
});

test('view-only links', async () => {
  await db.query("UPDATE notes SET password_hash = $1 WHERE slug = 'shopping'", [hashPassword('pw')]);
  const r = await call(shared, { query: { id: 'share-priv' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.content, '<p>SECRET</p>');
  for (const k of ['slug', 'shareId', 'private']) assert.ok(!(k in r.body), k);
  for (const method of ['PUT', 'DELETE']) assert.equal((await call(shared, { method, query: { id: 'share-priv' }, body: { content: 'x' } })).status, 405);
  const a = await make();
  assert.equal((await call(shared, { query: { id: a.slug } })).status, 404);
  assert.equal((await at(a.shareId.toLowerCase())).status === 200, false);
});

test('note passwords', async () => {
  const a = await make();
  assert.equal((await at(a.slug, 'PUT', { newPassword: 'pw', baseUpdated: a.updated }, keyed(a))).status, 200);
  const pw = p => ({ headers: { 'x-note-password': p } });
  for (let i = 0; i < 50; i++) assert.equal((await at(a.slug, 'GET', null, pw('pw'))).status, 200);
  for (let i = 0; i < 12; i++) assert.equal((await at(a.slug)).status, 401);
  for (const method of ['PUT', 'DELETE']) assert.equal((await at(a.slug, method, { content: 'x' })).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await at(a.slug, 'GET', null, pw('bad'))).status, 401);
  assert.equal((await at(a.slug, 'GET', null, pw('bad'))).status, 429);
});

test('note passwords in any language, with spaces or percent signs', async () => {
  for (const p of ['পাসওয়ার্ড', 'abc ', '100%', 'a%20b']) {
    const a = await make();
    await at(a.slug, 'PUT', { newPassword: p, baseUpdated: a.updated }, keyed(a));
    const headers = passwordHeader(p);
    assert.match(headers['x-note-password'], /^[\x21-\x7e]+$/);
    assert.equal((await at(a.slug, 'GET', null, { headers })).status, 200, p);
  }
  const a = await make();
  await at(a.slug, 'PUT', { newPassword: '100%', baseUpdated: a.updated }, keyed(a));
  assert.equal((await at(a.slug, 'GET', null, { headers: { 'x-note-password': '100%' } })).status, 200);
});

test('31st new note in an hour is 429', async () => {
  for (let i = 0; i < 30; i++) assert.ok((await make()).slug);
  assert.equal((await call(create, { method: 'POST', body: { content: 'x' } })).status, 429);
  assert.equal((await call(create, { method: 'POST', body: { content: 'x' }, ip: '198.51.100.9' })).status, 201);
});

test('cross-site note writes are 403', async () => {
  const a = await make(), headers = { origin: 'https://evil.example' };
  assert.equal((await call(create, { method: 'POST', body: { content: 'x' }, headers })).status, 403);
  assert.equal((await at(a.slug, 'PUT', { content: 'x' }, { headers })).status, 403);
  assert.equal((await at(a.slug, 'DELETE', null, { headers })).status, 403);
});

test("re-running schema.sql keeps friends' notes public", async () => {
  const a = await make();
  await db.exec(SCHEMA);
  assert.equal((await row(a.slug)).owner_only, false);
  assert.equal((await row('shopping')).owner_only, true);
});

test('notes from before this change become private', async () => {
  await db.exec('ALTER TABLE notes DROP COLUMN owner_only');
  await db.exec(SCHEMA);
  assert.equal((await row('shopping')).owner_only, true);
});

test('a blank note gets its link before anything is written', async () => {
  const r = await call(create, { method: 'POST', body: { blank: true } });
  assert.equal(r.status, 201);
  assert.match(r.body.slug, /^(?=.*[0-9])(?=.*[a-z])[a-z0-9]{8}$/);
  assert.equal(r.body.content, '');
  assert.equal((await at(r.body.slug)).status, 200);
  assert.equal((await at(r.body.slug, 'PUT', { content: '<p>first words</p>', baseUpdated: r.body.updated })).body.content, '<p>first words</p>');
});

test('blank notes are only made at random links, and count toward the hourly limit', async () => {
  assert.equal((await call(create, { method: 'POST', body: { blank: true, slug: 'squat' } })).status, 400);
  assert.equal(await count(), 1);
  for (let i = 0; i < 30; i++) assert.equal((await call(create, { method: 'POST', body: { blank: true } })).status, 201);
  assert.equal((await call(create, { method: 'POST', body: { blank: true } })).status, 429);
});
