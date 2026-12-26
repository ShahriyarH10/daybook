import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, call } from './helpers.mjs';
import { setSql } from '../api/_db.js';
import create from '../api/notes.js';
import note from '../api/notes/[slug].js';

let db, made;
beforeEach(async () => {
  db = await freshDb();
  made = (await call(create, { method: 'POST', body: { content: 'original' } })).body;
});

const at = (method, body, headers = {}, ip) => call(note, { method, query: { slug: made.slug }, body, headers, ip });
const setPassword = () => at('PUT', { newPassword: 'secret-pass' }, { 'x-note-key': made.key });
const stored = async () => (await db.query('SELECT * FROM notes WHERE slug = $1', [made.slug])).rows[0];

// Sends a request, and sets the note's password just after that request has read the note
async function whilePasswordIsSet(request) {
  let set;
  const run = async (strings, ...values) => (await db.sql(strings, ...values)).rows;
  setSql(async (strings, ...values) => {
    const rows = await run(strings, ...values);
    if (!set && /SELECT \* FROM notes/.test(strings.join(''))) {
      setSql(run);
      set = await setPassword();
    }
    return rows;
  });
  const result = await request();
  assert.equal(set?.status, 200, 'the password was set in between');
  return result;
}

test('a save under way cannot remove a password that was just set', async () => {
  const late = await whilePasswordIsSet(() => at('PUT', { content: 'late edit' }));
  assert.equal((await at('GET')).status, 401);
  assert.equal(late.status, 409);   // not 404: the page would take the note for deleted
  assert.equal(late.body.note, undefined);
  assert.equal((await stored()).content, 'original');
});

test('a rename under way does nothing once a password is set', async () => {
  const late = await whilePasswordIsSet(() => at('PUT', { rename: 'taken-over' }));
  assert.equal(late.status, 409);
  assert.equal(late.body.taken, undefined);   // the name is free, so don't say otherwise
  assert.equal((await stored()).name, null);
  assert.equal((await db.query("SELECT 1 FROM note_names WHERE name = 'taken-over'")).rows.length, 0);
});

test('a delete under way does nothing once a password is set', async () => {
  const late = await whilePasswordIsSet(() => at('DELETE'));
  assert.equal(late.status, 409);
  assert.equal((await stored()).deleted_at, null);
});

test('a note with a password can still be saved, renamed and deleted', async () => {
  await setPassword();
  const pw = { 'x-note-password': 'secret-pass' };
  assert.equal((await at('PUT', { content: 'edited' }, pw)).status, 200);
  assert.equal((await at('PUT', { rename: 'my-plan' }, pw)).status, 200);
  assert.equal((await at('DELETE', undefined, pw)).status, 204);
});

test('301st save in ten minutes is 429 and changes nothing', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 27, 12, 0) });
  for (let i = 1; i <= 300; i++) assert.equal((await at('PUT', { content: 'v' + i })).status, 200);
  assert.equal((await at('PUT', { content: 'one more' })).status, 429);
  assert.equal((await stored()).content, 'v300');
  assert.equal((await at('GET')).status, 200);   // reading still works
  assert.equal((await at('PUT', { content: 'someone else' }, {}, '198.51.100.9')).status, 200);
  t.mock.timers.tick(10 * 60_000);
  assert.equal((await at('PUT', { content: 'later' })).status, 200);
});
