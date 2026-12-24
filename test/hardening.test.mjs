import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, call, TEST_PASSWORD } from './helpers.mjs';
import owner from '../api/owner.js';
import create from '../api/notes.js';
import note from '../api/notes/[slug].js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
let db;
beforeEach(async () => { db = await freshDb(); });

test('every page only runs scripts from this site', () => {
  const { headers } = JSON.parse(read('vercel.json'));
  const all = Object.fromEntries(headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]));
  assert.match(all['Content-Security-Policy'] || '', /script-src 'self';/);
  assert.match(all['Content-Security-Policy'], /connect-src 'self';/);
  for (const f of ['planner', 'classic', 'note', 'notes']) {
    assert.doesNotMatch(read(`public/${f}.html`), /<script(?![^>]*\ssrc="\/)[^>]*>|<[^>]+\son[a-z]+=/i, f);
  }
  for (const f of ['planner.js', 'classic.js']) assert.doesNotMatch(read('public/' + f), /unpkg|from ['"]https?:|from ['"]three/, f);
});

test('ids and categories are escaped in page markup', () => {
  for (const f of ['planner.js', 'classic.js']) {
    const src = read('public/' + f);
    assert.doesNotMatch(src, /data-id="\$\{t\.id\}"|data-go="[jt]:\$\{[jt]\.id\}"/, f);
    const esc = new Function('return ' + /const esc\s*=\s*(.*);\n/.exec(src)[1])();
    assert.equal(esc(`"><img src=x>'&`), '&quot;&gt;&lt;img src=x&gt;&#39;&amp;', f);
    assert.equal(esc(undefined), '', f);
  }
});

test('one IPv6 network shares one password limit', async () => {
  const guess = (ip, password = 'wrong') => call(owner, { method: 'POST', body: { password }, ip });
  for (let i = 1; i <= 10; i++) assert.equal((await guess(`2001:db8:1:2::${i}`)).status, 401);
  assert.equal((await guess('2001:db8:1:2:aaaa:bbbb:cccc:dddd', TEST_PASSWORD)).status, 429);
  assert.equal((await guess('2001:db8:1:3::1', TEST_PASSWORD)).status, 204);
  assert.equal((await guess('::ffff:192.0.2.1', TEST_PASSWORD)).status, 204);
});

test('history of one note cannot grow without limit', async () => {
  const { body: a } = await call(create, { method: 'POST', body: { content: 'start' } });
  for (let i = 0; i < 8; i++) {
    const r = await call(note, { method: 'PUT', query: { slug: a.slug }, body: { content: String(i).repeat(3_900_000), snapshot: true, force: true } });
    assert.equal(r.status, 200);
  }
  const { rows: [r] } = await db.query('SELECT sum(length(content))::int AS size, count(*)::int AS n FROM note_versions');
  assert.ok(r.size <= 20_000_000, String(r.size));
  assert.ok(r.n >= 1);
});

test('very long note passwords are refused', async () => {
  const { body: a } = await call(create, { method: 'POST', body: { content: 'x' } });
  assert.equal((await call(note, { method: 'PUT', query: { slug: a.slug }, body: { newPassword: 'p'.repeat(1025) } })).status, 400);
});
