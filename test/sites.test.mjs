import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, call } from './helpers.mjs';
import { route } from '../scripts/routes.mjs';
import tasks from '../api/tasks.js';
import task from '../api/tasks/[id].js';
import journal from '../api/journal.js';
import entry from '../api/journal/[id].js';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const DAY = 'daybook.shahriyar.site', PAD = 'notepad.shahriyar.site', PREVIEW = 'daybook-abc.vercel.app';
const at = (host, path) => route(config, host, path);

test('notepad: home is My notes, and a note sits right after the slash', () => {
  for (const p of ['/', '/n', '/notes']) assert.equal(at(PAD, p).file, '/notes.html', p);
  for (const p of ['/a7k39x2m', '/Party-Plan', '/todo_list', '/new', '/s/abc', '/n/api', '/notes/abc']) assert.equal(at(PAD, p).file, '/note.html', p);
  for (const p of ['/note.js', '/lib/lock.js', '/vendor/editor.js', '/favicon.ico']) assert.equal(at(PAD, p).file, p, p);
  assert.notEqual(at(PAD, '/api/notes').file, '/note.html');
});

test('notepad: the planner pages go to daybook', () => {
  for (const p of ['/planner.html', '/index.html']) assert.equal(at(PAD, p).redirect, `https://${DAY}/`, p);
  assert.equal(at(PAD, '/classic.html').redirect, `https://${DAY}/classic.html`);
});

test('notepad: no page is offered to search engines, and all keep the security headers', () => {
  for (const p of ['/', '/new', '/a7k39x2m', '/s/abc', '/n/api', '/note.html']) {
    const { headers } = at(PAD, p);
    assert.equal(headers['X-Robots-Tag'], 'noindex, nofollow', p);
    assert.match(headers['Content-Security-Policy'], /script-src 'self';/, p);
  }
  assert.equal(at(DAY, '/').headers['X-Robots-Tag'], undefined);
});

test('daybook and preview addresses: home is the planner, and /name is not a note', () => {
  for (const host of [DAY, PREVIEW]) {
    assert.equal(at(host, '/').file, '/planner.html', host);
    assert.equal(at(host, '/index.html').redirect, '/', host);
    assert.equal(at(host, '/classic.html').file, '/classic.html', host);
    assert.notEqual(at(host, '/abc').file, '/note.html', host);
  }
  assert.equal(at(PREVIEW, '/n').file, '/notes.html');
  for (const p of ['/n/abc', '/new', '/s/abc']) assert.equal(at(PREVIEW, p).file, '/note.html', p);
});

test('nothing in public/ hides the home page rules', () => {
  // Vercel serves an existing index.html before it looks at the host
  assert.throws(() => readFileSync(new URL('../public/index.html', import.meta.url)));
});

beforeEach(freshDb);
test('tasks and journal do not exist on notepad, even unlocked', async () => {
  const headers = { host: PAD, origin: `https://${PAD}` };
  for (const [name, h] of Object.entries({ tasks, task, journal, entry })) {
    for (const method of ['GET', 'PUT']) {
      const r = await call(h, { method, owner: true, headers, query: { id: 'x' }, body: {} });
      assert.equal(r.status, 404, `${name} ${method}`);
      assert.deepEqual(r.body, { error: 'Not found' });
    }
  }
  assert.equal((await call(tasks, { owner: true, headers: { host: DAY } })).status, 200);
});

const sites = await import('../public/lib/sites.js').catch(() => ({}));
const names = await import('../public/lib/note-name.js');

test('links are short on notepad, except for names that mean something else there', () => {
  assert.equal(sites.notePath('trip', PAD), '/trip');
  assert.equal(sites.notePath('api', PAD), '/n/api');
  assert.equal(sites.notePath('trip', DAY), '/n/trip');
  assert.equal(sites.notePath('a"b', PAD), '/a%22b');
  assert.equal(sites.homePath(PAD), '/'); assert.equal(sites.homePath(DAY), '/n');
  assert.equal(sites.onNotepad('notepad.localhost:5178'), true); assert.equal(sites.onNotepad(DAY), false);
});

test('page addresses', () => {
  for (const [path, kind, key] of [['/new', 'new', null], ['/s/xY', 'shared', 'xY'], ['/n/x', 'note', 'x'], ['/notes/x', 'note', 'x'], ['/x', 'note', 'x'], ['/n/new', 'note', 'new'], ['/n/s', 'note', 's']]) assert.deepEqual(sites.parsePath(path), { kind, key }, path);
});

test('the other site keeps the rest of the address', () => {
  assert.equal(sites.otherSite('daybook', new URL('http://notepad.localhost:5178/x')), 'http://daybook.localhost:5178');
  assert.equal(sites.otherSite('notepad', new URL(`https://${DAY}/n/x`)), `https://${PAD}`);
});

test('every address the sites use themselves is reserved', () => {
  for (const n of ['new', 'n', 'notes', 's', 'api', 'lib', 'vendor', 'move']) { assert.equal(names.isReserved(n), true, n); assert.equal(names.cleanName(n), null, n); }
  assert.equal(names.isReserved('news'), false);
  assert.equal(names.cleanName('news'), 'news');
});

test('the note pages build links with the helpers only', () => {
  for (const f of ['note.js', 'notes.js']) assert.doesNotMatch(readFileSync(new URL('../public/' + f, import.meta.url), 'utf8'), /['"`]\/n(\/|['"`])/, f);
});

test('the switch: every old notes address on daybook opens the same thing on notepad', () => {
  const to = p => { const r = at(DAY, p); return [r.status, r.redirect]; };
  for (const [from, dest] of [
    ['/n', '/?from=daybook'], ['/notes', '/?from=daybook'],
    ['/n/abc', '/n/abc?from=daybook'], ['/n/OLD-Note', '/n/OLD-Note?from=daybook'], ['/notes/abc', '/n/abc?from=daybook'], ['/n/api', '/n/api?from=daybook'],
    ['/new', '/new?from=daybook'], ['/new?name=trip', '/new?from=daybook&name=trip'], ['/s/xY_-9', '/s/xY_-9']
  ]) assert.deepEqual(to(from), [307, `https://${PAD}${dest}`], from);
  assert.deepEqual(to('/n/abc/'), [308, '/n/abc']);   // and from there as above
  for (const p of ['/', '/classic.html', '/move.html', '/api/notes/x', '/api/shared/x']) assert.equal(at(DAY, p).redirect, undefined, p);
  for (const p of ['/n', '/n/abc', '/new', '/s/abc']) for (const host of [PAD, PREVIEW]) assert.equal(at(host, p).redirect, undefined, host + p);
  assert.equal(sites.MOVE_ON, true);
});
