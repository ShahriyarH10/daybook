import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, call } from './helpers.mjs';
import create from '../api/notes.js';
import note from '../api/notes/[slug].js';
import shared from '../api/shared/[id].js';

const DAY = 24 * 60 * 60_000;
let db, a;
const make = (body = {}) => call(create, { method: 'POST', body: { content: '<p>hi</p>', ...body } });
const at = (slug, method = 'GET', body, opts = {}) => call(note, { method, body, ...opts, query: { slug, ...opts.query } });
const restore = (slug, opts) => at(slug, 'PUT', { restore: true }, opts);
const del = slug => at(slug, 'DELETE');
const row = async slug => (await db.query('SELECT * FROM notes WHERE slug = $1', [slug])).rows[0];
const age = (slug, days) => db.query('UPDATE notes SET deleted_at = $2 WHERE slug = $1', [slug, Date.now() - days * DAY]);
beforeEach(async () => { db = await freshDb(); a = (await make()).body; });

test('a deleted note looks like one that never existed, links included', async () => {
  await at(a.slug, 'PUT', { content: '<p>v2</p>', baseUpdated: a.updated });
  assert.equal((await del(a.slug)).status, 204);
  const missing = await at('zz9zz9zz');
  for (const args of [['GET'], ['GET', null, { query: { history: '1' } }], ['PUT', { content: 'x', force: true }], ['DELETE']]) assert.deepEqual(await at(a.slug, ...args), missing);
  assert.equal((await call(shared, { query: { id: a.shareId } })).status, 404);
});

test('a deleted note can be restored, with its text and history', async () => {
  await at(a.slug, 'PUT', { content: '<p>v2</p>', baseUpdated: a.updated });
  await del(a.slug);
  const r = await restore(a.slug);
  assert.equal(r.status, 204);
  assert.equal(r.body, undefined);
  const back = await at(a.slug);
  assert.equal(back.body.content, '<p>v2</p>');
  assert.equal((await at(a.slug, 'GET', null, { query: { history: '1' } })).body.length, 1);
  assert.equal((await call(shared, { query: { id: a.shareId } })).status, 200);
});

test("restoring a note with a password doesn't open it", async () => {
  await at(a.slug, 'PUT', { newPassword: 'pw', baseUpdated: a.updated }, { headers: { 'x-note-key': a.key, 'x-note-password': '' } });
  const pw = { headers: { 'x-note-password': 'pw' } };
  await at(a.slug, 'DELETE', null, pw);
  assert.equal((await restore(a.slug)).status, 204);
  assert.deepEqual((await at(a.slug)).body, { error: 'Password required', locked: true });
  assert.equal((await at(a.slug, 'GET', null, pw)).status, 200);
});

test('restoring needs the note to be deleted, recent, and not private to someone else', async () => {
  assert.equal((await restore(a.slug)).status === 204, false);
  await del(a.slug);
  await age(a.slug, 31);
  assert.equal((await restore(a.slug)).status, 404);
  await db.query("INSERT INTO notes (slug, content, share_id, created_at, updated_at, deleted_at) VALUES ('diary', 'SECRET', 'sh', 1, 1, $1)", [Date.now()]);
  assert.equal((await restore('diary')).status, 404);
  assert.equal((await restore('diary', { owner: true })).status, 204);
});

test("a deleted note's names stay taken, and nobody can rename onto them", async () => {
  await at(a.slug, 'PUT', { rename: 'party-plan' });
  await del('party-plan');
  for (const slug of [a.slug, 'party-plan']) assert.equal((await make({ slug })).status, 409, slug);
  const b = (await make()).body;
  assert.equal((await at(b.slug, 'PUT', { rename: 'party-plan' })).status, 409);
});

test('notes deleted for 30 days are wiped, along with their history', async () => {
  await at(a.slug, 'PUT', { content: '<p>v2</p>', baseUpdated: a.updated });
  await del(a.slug);
  await age(a.slug, 29);
  await make();
  assert.equal((await row(a.slug)).content, '<p>v2</p>');
  await age(a.slug, 31);
  await make();
  assert.equal((await row(a.slug)).content, '');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM note_versions WHERE slug = $1', [a.slug])).rows[0].n, 0);
  assert.equal((await restore(a.slug)).status, 404);
});

test('a random link is never handed out again, even after the note is wiped', async () => {
  await del(a.slug);
  await age(a.slug, 31);
  await make();
  assert.equal((await make({ slug: a.slug })).status, 409);
  assert.equal((await at(a.slug)).status, 404);
});

test('names a person chose are free again once the note is wiped', async () => {
  const b = (await make({ slug: 'party-plan' })).body;
  await del(b.slug);
  await age(b.slug, 31);
  await make();
  assert.equal((await make({ slug: 'party-plan' })).status, 201);
  await at(a.slug, 'PUT', { rename: 'trip' });
  await del(a.slug);
  await age(a.slug, 31);
  await make();
  assert.equal((await make({ slug: 'trip' })).status, 201);
  assert.equal((await make({ slug: a.slug })).status, 409);
});
