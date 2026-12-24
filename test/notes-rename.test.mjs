import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, call } from './helpers.mjs';
import { hashPassword } from '../api/_notes.js';
import create from '../api/notes.js';
import note from '../api/notes/[slug].js';

let db, a;
const make = (body = {}) => call(create, { method: 'POST', body: { content: '<p>hi</p>', ...body } });
const at = (slug, method = 'GET', body, opts = {}) => call(note, { method, body, ...opts, query: { slug, ...opts.query } });
const rename = (from, to, opts) => at(from, 'PUT', { rename: to }, opts);
const count = async () => (await db.query('SELECT count(*)::int AS n FROM notes WHERE deleted_at IS NULL')).rows[0].n;
beforeEach(async () => { db = await freshDb(); a = (await make()).body; });

test('renaming is the same note under a new name', async () => {
  await at(a.slug, 'PUT', { content: '<p>v2</p>', baseUpdated: a.updated });
  const r = await rename(a.slug, 'Party Plan'.replace(' ', '-'));
  assert.equal(r.status, 200);
  assert.equal(r.body.slug, 'party-plan');
  assert.equal(r.body.content, '<p>v2</p>');
  assert.equal(r.body.shareId, a.shareId);
  assert.equal(await count(), 1);
  assert.equal((await at('party-plan', 'GET', null, { query: { history: '1' } })).body.length, 1);
});

test('every earlier link opens the note and reports the current one', async () => {
  await rename(a.slug, 'first');
  await rename('first', 'second');
  for (const link of [a.slug, 'first', 'second']) {
    const r = await at(link);
    assert.equal(r.status, 200, link);
    assert.equal(r.body.slug, 'second', link);
  }
});

test('a tab still open on the old link saves into the same note', async () => {
  await rename(a.slug, 'trip');
  const r = await at(a.slug, 'PUT', { content: '<p>from old tab</p>', baseUpdated: a.updated });
  assert.equal(r.status, 200);
  assert.equal(r.body.slug, 'trip');
  assert.equal((await at('trip')).body.content, '<p>from old tab</p>');
  assert.equal(await count(), 1);
});

test('history through an old link is the same history', async () => {
  await rename(a.slug, 'trip');
  await at('trip', 'PUT', { content: '<p>v2</p>', baseUpdated: a.updated });
  const list = await at(a.slug, 'GET', null, { query: { history: '1' } });
  assert.equal(list.body.length, 1);
  assert.equal((await at(a.slug, 'GET', null, { query: { version: list.body[0].id } })).body.content, '<p>hi</p>');
});

test("another note's address, name or former name is taken", async () => {
  const b = (await make({ slug: 'made-named' })).body;
  const c = (await make()).body;
  await rename(c.slug, 'was-c');
  await rename('was-c', 'is-c');
  for (const name of ['made-named', 'was-c', 'is-c']) {
    const r = await rename(a.slug, name);
    assert.equal(r.status, 409, name);
    assert.deepEqual(r.body, { error: 'That name is taken', taken: true });
  }
  assert.equal((await at(a.slug)).body.slug, a.slug);
  assert.equal((await at(b.slug)).body.slug, 'made-named');
  assert.equal((await at('was-c')).body.slug, 'is-c');
});

test("a new note can't be made at a name another note has or had", async () => {
  await rename(a.slug, 'first');
  await rename('first', 'second');
  for (const slug of ['first', 'second']) {
    const r = await make({ slug });
    assert.equal(r.status, 409, slug);
    assert.deepEqual(r.body, { error: 'That name is taken', taken: true });
  }
  assert.equal(await count(), 1);
});

test('a note can go back to a name it had before', async () => {
  const b = (await make({ slug: 'born-named' })).body;
  assert.equal((await rename(b.slug, 'later')).body.slug, 'later');
  assert.equal((await rename('later', 'born-named')).body.slug, 'born-named');
  await rename(a.slug, 'first');
  await rename('first', 'second');
  assert.equal((await rename('second', 'first')).body.slug, 'first');
});

test('unusable names are refused', async () => {
  for (const name of ['', 'has space', '../up', '-lead', 'x'.repeat(65), 'f'.repeat(32), {}, 7, null]) assert.equal((await rename(a.slug, name)).status, 400, String(name));
  assert.equal((await at(a.slug)).body.slug, a.slug);
});

test("a password note needs its password to rename, and its old link doesn't give the new name away", async () => {
  await at(a.slug, 'PUT', { newPassword: 'pw', baseUpdated: a.updated }, { headers: { 'x-note-key': a.key } });
  assert.equal((await rename(a.slug, 'hidden')).status, 401);
  const pw = { headers: { 'x-note-password': 'pw' } };
  assert.equal((await rename(a.slug, 'hidden', pw)).status, 200);
  assert.deepEqual((await at(a.slug)).body, { error: 'Password required', locked: true });
  assert.equal((await at(a.slug, 'GET', null, pw)).body.slug, 'hidden');
});

test('a private note stays private under every name', async () => {
  await db.query("INSERT INTO notes (slug, content, share_id, created_at, updated_at) VALUES ('diary', 'SECRET', 'sh', 1, 1)");
  assert.equal((await rename('diary', 'mine')).status, 404);
  const r = await rename('diary', 'journal-2', { owner: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.private, true);
  assert.equal(r.body.slug, 'journal-2');
  assert.equal((await at('journal-2', 'GET', null, { owner: true })).body.content, 'SECRET');
  for (const link of ['diary', 'journal-2']) assert.deepEqual((await at(link)).body, { error: 'Not found' }, link);
});

test('deleting through an old link deletes the note, and its names stay taken', async () => {
  await rename(a.slug, 'first');
  await rename('first', 'second');
  assert.equal((await at('second')).status, 200);
  assert.equal((await at(a.slug, 'DELETE')).status, 204);
  assert.equal((await at('second')).status, 404);
  assert.equal((await make({ slug: 'first' })).status, 409);
});

test('31st rename in an hour is 429', async () => {
  for (let i = 0; i < 30; i++) assert.equal((await rename(a.slug, 'n' + i)).status, 200);
  assert.equal((await rename(a.slug, 'one-more')).status, 429);
});

test('cross-site renames are 403', async () => {
  assert.equal((await rename(a.slug, 'x', { headers: { origin: 'https://evil.example' } })).status, 403);
});

test('notes keep working before schema.sql has been re-run', async () => {
  await db.exec('DROP TABLE note_names; ALTER TABLE notes DROP COLUMN name;');
  assert.equal((await at(a.slug)).status, 200);
  assert.equal((await at(a.slug, 'PUT', { content: '<p>still</p>', baseUpdated: a.updated })).status, 200);
  assert.equal((await make()).status, 201);
  assert.equal((await make({ slug: 'early' })).status, 201);
  assert.equal((await make({ slug: 'early' })).status, 409);
  assert.equal((await at('early')).body.slug, 'early');
  assert.equal((await at('nothing-here')).status, 404);
});

test('reserved names are refused, and a note that already has one keeps working', async () => {
  for (const name of ['new', 'api']) {
    for (const r of [await rename(a.slug, name), await make({ slug: name })]) {
      assert.equal(r.status, 400, name);
      assert.deepEqual(r.body, { error: 'That name is reserved', reserved: true });
    }
  }
  await db.query("INSERT INTO notes (slug, content, share_id, owner_only, created_at, updated_at) VALUES ('api', 'old', 'sh', FALSE, 1, 1)");
  assert.equal((await at('api')).body.content, 'old');
  assert.equal((await at('api', 'PUT', { content: 'new text', baseUpdated: 1 })).body.content, 'new text');
});
