import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, call } from './helpers.mjs';
import tasks from '../api/tasks.js';
import task from '../api/tasks/[id].js';
import journal from '../api/journal.js';
import entry from '../api/journal/[id].js';

const HASH = process.env.OWNER_PASSWORD_HASH;
let db;
beforeEach(async () => {
  process.env.OWNER_PASSWORD_HASH = HASH;
  db = await freshDb();
  await db.exec(`INSERT INTO tasks (id, title, created_at) VALUES ('t1', 'SECRET task', 1);
    INSERT INTO journal_entries VALUES ('j1', '2026-12-01', 'SECRET entry', 1, 1)`);
});
const ALL = [
  ['GET tasks', tasks, { method: 'GET' }],
  ['POST tasks', tasks, { method: 'POST', body: { id: 't2', title: 'new' } }],
  ['PATCH task', task, { method: 'PATCH', query: { id: 't1' }, body: { title: 'changed' } }],
  ['DELETE task', task, { method: 'DELETE', query: { id: 't1' } }],
  ['GET journal', journal, { method: 'GET' }],
  ['POST journal', journal, { method: 'POST', body: { id: 'j2', date: '2026-12-01', content: 'overwritten' } }],
  ['PATCH entry', entry, { method: 'PATCH', query: { id: 'j1' }, body: { content: 'changed' } }],
  ['DELETE entry', entry, { method: 'DELETE', query: { id: 'j1' } }]
];
const rows = async () => JSON.stringify([(await db.query('SELECT * FROM tasks')).rows, (await db.query('SELECT * FROM journal_entries')).rows]);

for (const [name, handler, req] of ALL) {
  test(`${name}: refused without the cookie or a configured password`, async () => {
    const before = await rows();
    for (const configured of [true, false]) {
      if (!configured) delete process.env.OWNER_PASSWORD_HASH;
      const r = await call(handler, req);
      assert.equal(r.status, 401);
      assert.deepEqual(r.body, { error: 'Locked', ownerLocked: true });
    }
    assert.equal(await rows(), before);
  });
  if (req.method !== 'GET') test(`${name}: refused from another site even when unlocked`, async () => {
    const before = await rows();
    assert.equal((await call(handler, { ...req, owner: true, headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal(await rows(), before);
  });
}

test('works when unlocked', async () => {
  const expected = [200, 201, 200, 204, 200, 201, 200, 204], got = [];
  for (const [, handler, req] of ALL) got.push(await call(handler, { ...req, owner: true }));
  assert.deepEqual(got.map(r => r.status), expected);
  assert.equal(got[0].body[0].title, 'SECRET task');
  assert.equal(got[2].body.title, 'changed');
  assert.equal(got[4].body[0].content, 'SECRET entry');
  assert.equal(got[5].body.id, 'j1');
  assert.equal(got[0].headers['cache-control'], 'no-store');
  assert.deepEqual((await call(tasks, { owner: true })).body.map(t => t.id), ['t2']);
});
