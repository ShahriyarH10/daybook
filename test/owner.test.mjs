import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, call, TEST_PASSWORD } from './helpers.mjs';
import { hashPassword } from '../api/_notes.js';
import { isOwner, makeToken } from '../api/_auth.js';
import { take } from '../api/_limits.js';
import owner from '../api/owner.js';

const HASH = process.env.OWNER_PASSWORD_HASH;
const DAY = 86_400_000;
let db;
beforeEach(async () => { process.env.OWNER_PASSWORD_HASH = HASH; db = await freshDb(); });
const unlock = (password, opts = {}) => call(owner, { method: 'POST', body: { password }, ...opts });
const withCookie = token => ({ headers: { cookie: `a=b; __Host-daybook=${token}` } });

test('right password unlocks', async () => {
  const r = await unlock(TEST_PASSWORD);
  assert.equal(r.status, 204);
  const c = r.headers['set-cookie'];
  assert.match(c, /^__Host-daybook=/);
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) assert.ok(c.split('; ').includes(part), part);
  assert.deepEqual((await call(owner, { headers: { cookie: c.split(';')[0] } })).body, { unlocked: true });
  assert.deepEqual((await call(owner)).body, { unlocked: false });
});

test('locking expires the cookie', async () => {
  const r = await call(owner, { method: 'DELETE', owner: true });
  assert.equal(r.status, 204);
  assert.match(r.headers['set-cookie'], /^__Host-daybook=;.*Max-Age=0/);
});

test('bad cookies are refused', async () => {
  const now = Date.now(), good = makeToken(now), [exp, sig] = good.split('.');
  assert.equal(await isOwner(withCookie(good)), true);
  const flipped = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1);
  for (const bad of ['', 'x', '.', `${exp}.`, `${exp}.${flipped}`, `${exp}.é`, `${Number(exp) + 1}.${sig}`, makeToken(now - 31 * DAY)]) {
    assert.equal(await isOwner(withCookie(bad)), false, bad);
  }
  assert.equal(await isOwner({ headers: {} }), false);
  process.env.OWNER_PASSWORD_HASH = hashPassword(TEST_PASSWORD);
  assert.equal(await isOwner(withCookie(good)), false);
});

test('missing or malformed OWNER_PASSWORD_HASH stays locked', async () => {
  const good = makeToken(Date.now());
  for (const bad of [undefined, '', 'nonsense', 'ab:', ':', 'ab:cd']) {
    if (bad === undefined) delete process.env.OWNER_PASSWORD_HASH; else process.env.OWNER_PASSWORD_HASH = bad;
    assert.equal((await unlock(TEST_PASSWORD)).status, 503, String(bad));
    assert.equal(await isOwner(withCookie(good)), false);
  }
});

test('eleventh wrong password is limited', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await unlock('wrong')).status, 401);
  assert.equal((await unlock('wrong')).status, 429);
  assert.equal((await unlock(TEST_PASSWORD)).status, 429);
  assert.equal((await unlock(TEST_PASSWORD, { ip: '198.51.100.9' })).status, 204);
});

test('parallel guesses cannot beat the limit', async () => {
  const all = await Promise.all(Array.from({ length: 20 }, () => unlock('wrong')));
  assert.equal(all.filter(r => r.status === 401).length, 10);
});

test('right passwords do not use the limit', async () => {
  for (let i = 0; i < 15; i++) assert.equal((await unlock(TEST_PASSWORD)).status, 204);
});

test('non-text password is 401, not a crash', async () => {
  assert.equal((await unlock({})).status, 401);
  assert.equal((await call(owner, { method: 'POST' })).status, 401);
});

test('writes from another site are refused', async () => {
  for (const origin of ['https://evil.example', 'null', undefined]) {
    assert.equal((await unlock(TEST_PASSWORD, { headers: { origin } })).status, 403);
  }
});

test('limits hold no raw address and old rows are deleted', async () => {
  await db.query('INSERT INTO rate_limits VALUES ($1, $2, $3, 1)', ['old', 'password', Date.now() - DAY]);
  await take({ headers: { 'x-forwarded-for': '203.0.113.7' } }, 'password', 10, 900000);
  const { rows } = await db.query('SELECT * FROM rate_limits');
  assert.equal(rows.length, 1);
  assert.doesNotMatch(JSON.stringify(rows), /203\.0\.113\.7/);
});
