import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { freshDb, call, TEST_PASSWORD } from './helpers.mjs';
import { setSql } from '../api/_db.js';
import owner from '../api/owner.js';
import tasks from '../api/tasks.js';
import note from '../api/notes/[slug].js';

const HASH = process.env.OWNER_PASSWORD_HASH;
let db;
beforeEach(async () => { process.env.OWNER_PASSWORD_HASH = HASH; db = await freshDb(); });

const NEW = 'mango#42';
const cookieOf = r => ({ cookie: r.headers['set-cookie'].split(';')[0] });
const unlock = password => call(owner, { method: 'POST', body: { password } });
const change = (headers, next = NEW, current = TEST_PASSWORD) => call(owner, { method: 'PUT', body: { current, next }, headers });
const signIn = async () => cookieOf(await unlock(TEST_PASSWORD));
const unlocked = async headers => (await call(owner, { headers })).body.unlocked;

test('changing keeps this device unlocked and signs out the others', async () => {
  const here = await signIn(), phone = await signIn();
  const r = await change(here);
  assert.equal(r.status, 204);
  assert.equal(await unlocked(cookieOf(r)), true);
  assert.equal(await unlocked(phone), false);
  assert.equal((await call(tasks, { headers: phone })).status, 401);
  assert.equal((await call(tasks, { headers: cookieOf(r) })).status, 200);
});

test('after changing, only the new password unlocks', async () => {
  assert.equal((await change(await signIn())).status, 204);
  assert.equal((await unlock(TEST_PASSWORD)).status, 401);
  assert.equal((await unlock(NEW)).status, 204);
});

test('the password is stored only as a hash', async () => {
  await change(await signIn());
  assert.doesNotMatch(JSON.stringify((await db.query('SELECT * FROM owner_password')).rows), /mango/);
});

test('changing needs an unlocked device, even with the right current password', async () => {
  const r = await change({});
  assert.deepEqual([r.status, r.body], [401, { error: 'Locked', ownerLocked: true }]);
  assert.equal((await unlock(TEST_PASSWORD)).status, 204);
});

test('a wrong current password changes nothing', async () => {
  const here = await signIn();
  for (const current of ['wrong', '', {}, null]) assert.equal((await change(here, NEW, current)).status, 403);
  assert.equal((await unlock(TEST_PASSWORD)).status, 204);
});

test('wrong current passwords use the same limit as unlocking', async () => {
  const here = await signIn();
  for (let i = 0; i < 10; i++) assert.equal((await change(here, NEW, 'wrong')).status, 403);
  assert.equal((await change(here)).status, 429);
  assert.equal((await unlock(TEST_PASSWORD)).status, 429);
});

test('at least 8 characters, not only numbers', async () => {
  const here = await signIn();
  for (const [next, message] of [['mango#4', 'Use at least 8 characters'], ['12345678', 'Add a letter or a symbol'], ['1234 5678', 'Add a letter or a symbol'], ['        ', 'Add a letter or a symbol'], [{}, 'Use at least 8 characters'], ['x'.repeat(1025), 'That password is too long']]) {
    const r = await change(here, next);
    assert.deepEqual([r.status, r.body], [400, { error: message }], String(next).slice(0, 20));
  }
  assert.equal((await change(here, 'পাসওয়ার্ড')).status, 204);
});

test('a change from another site is refused', async () => {
  assert.equal((await change({ ...(await signIn()), origin: 'https://evil.example' })).status, 403);
  assert.equal((await unlock(TEST_PASSWORD)).status, 204);
});

test('two changes at once: exactly one wins', async () => {
  const here = await signIn(), wanted = ['mango#42', 'papaya#7'];
  const all = await Promise.all(wanted.map(p => change(here, p)));
  assert.equal(all.filter(r => r.status === 204).length, 1);
  const winner = wanted[all.findIndex(r => r.status === 204)];
  assert.equal((await unlock(winner)).status, 204);
  assert.equal((await unlock(wanted.find(p => p !== winner))).status, 401);
});

test('a reset brings back the Vercel password without reviving old sessions', async () => {
  const before = await signIn();
  const changed = cookieOf(await change(before));
  await db.query('UPDATE owner_password SET hash = NULL, version = version + 1');
  assert.equal(await unlocked(before), false);
  assert.equal(await unlocked(changed), false);
  assert.equal((await unlock(NEW)).status, 401);
  assert.equal(await unlocked(await signIn()), true);
});

test('a changed password does nothing without the Vercel setting', async () => {
  const here = cookieOf(await change(await signIn()));
  delete process.env.OWNER_PASSWORD_HASH;
  assert.equal(await unlocked(here), false);
  assert.equal((await unlock(NEW)).status, 503);
});

test('until the first change, cookies are signed as before, so deploying signs nobody out', async () => {
  const exp = String(Date.now() + 60_000);
  const key = createHmac('sha256', HASH).update('daybook-session').digest();
  const sig = createHmac('sha256', key).update(exp).digest('hex');
  assert.equal(await unlocked({ cookie: `__Host-daybook=${exp}.${sig}` }), true);
});

test('a database error during the check gives no data', async () => {
  const here = await signIn();
  const log = console.error; console.error = () => {};
  setSql(async () => { throw new Error('database down'); });
  try {
    const r = await call(tasks, { headers: here });
    assert.deepEqual([r.status, r.body], [503, { error: 'Try again in a moment' }]);
  } finally { console.error = log; }
});

test('a private note and a missing one cost the same queries with a forged cookie', async () => {
  await db.query("INSERT INTO notes (slug, content, share_id, created_at, updated_at) VALUES ('shopping', 'secret', 's1', 1, 1)");
  const seen = [];
  setSql(async (strings, ...values) => { seen.push(strings.join('?')); return (await db.sql(strings, ...values)).rows; });
  const headers = { cookie: `__Host-daybook=${Date.now() + 60_000}.${'a'.repeat(64)}` };
  const run = async slug => { seen.length = 0; const r = await call(note, { query: { slug }, headers }); return [r.status, r.body, [...seen]]; };
  const priv = await run('shopping'), missing = await run('nothing-here');
  assert.deepEqual(priv, missing);
  assert.equal(priv[0], 404);
});
