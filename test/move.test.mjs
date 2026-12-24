import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { sendUnsent, pack, unpack, safePath, moveStep, moveTarget } from '../public/lib/move.js';
import { listNotes, listTrash, rememberNote, trashNote, forgetNote } from '../public/lib/my-notes.js';
import { listSpare, dropSpare } from '../public/lib/spare-texts.js';
import { clearPrivateData, unsentLostByLock } from '../public/lib/lock.js';

const fresh = () => new JSDOM('', { url: 'https://x.test/' }).window.localStorage;
const dump = s => Object.fromEntries(Object.keys(s).sort().map(k => [k, s.getItem(k)]));
const unsent = (s, slug, content, base = '5') => { s.setItem('note:' + slug, content); s.setItem('note-unsent:' + slug, base); };
let day, pad, session;
beforeEach(() => {
  day = fresh(); pad = fresh(); session = fresh();
  rememberNote(day, { slug: 'trip', title: 'trip', updated: 3, private: false });
  rememberNote(day, { slug: 'diary', title: 'diary', updated: 9, private: true });
  trashNote(day, 'gone');
  day.setItem('note-key:trip', 'k3y'); day.setItem('doc-dark', '1');
  day.setItem('new-note-draft', '<p>draft</p>'); day.setItem('new-note-draft:party', '<p>p</p>');
  unsent(day, 'trip', '<p>unsent</p>');
  day.setItem('note:diary', 'already saved');
  for (const k of ['daybook_tasks_v1', 'daybook_journal_v1', 'daybook_outbox_v1', 'daybook_locked']) day.setItem(k, 'PLANNER');
});

test('lists, keys, settings and unsaved text arrive; the planner stays behind', () => {
  const { data, tooBig } = pack(day);
  assert.deepEqual(tooBig, []);
  assert.doesNotMatch(JSON.stringify(data), /PLANNER|daybook_|already saved/);
  unpack(pad, data);
  assert.deepEqual(listNotes(pad).map(n => [n.slug, n.updated, n.private]), [['diary', 9, true], ['trip', 3, false]]);
  assert.deepEqual(listTrash(pad), listTrash(day));
  for (const k of ['note-key:trip', 'doc-dark', 'new-note-draft', 'new-note-draft:party', 'note:trip', 'note-unsent:trip']) assert.equal(pad.getItem(k), day.getItem(k), k);
});

test('packing changes nothing on daybook', () => {
  const before = dump(day); pack(day); assert.deepEqual(dump(day), before);
});

test('arriving twice changes nothing more', () => {
  const { data } = pack(day);
  unpack(pad, data); const once = dump(pad);
  unpack(pad, data); assert.deepEqual(dump(pad), once);
});

test('what Notepad already has wins, and the lists merge', () => {
  rememberNote(pad, { slug: 'trip', title: 'trip', updated: 50, private: false });
  rememberNote(pad, { slug: 'mine', title: 'mine', updated: 1, private: false });
  trashNote(pad, 'diary');
  unsent(pad, 'trip', 'newer', '50'); pad.setItem('note-key:trip', 'own'); pad.setItem('doc-dark', '0');
  unpack(pad, pack(day).data);
  assert.deepEqual(listNotes(pad).map(n => [n.slug, n.updated]), [['trip', 50], ['mine', 1]]);
  assert.deepEqual([pad.getItem('note:trip'), pad.getItem('note-unsent:trip'), pad.getItem('note-key:trip'), pad.getItem('doc-dark')], ['newer', '50', 'own', '0']);
});

test('text Notepad saved after the move is not replaced by an older unsaved copy', () => {
  pad.setItem('note:trip', 'saved on notepad');
  unpack(pad, pack(day).data);
  assert.equal(pad.getItem('note:trip'), 'saved on notepad');
  assert.equal(pad.getItem('note-unsent:trip'), null);
});

test('anything that is not note data is dropped', () => {
  unpack(pad, { evil: 'x', daybook_locked: '1', 'moved-in': '1', 'note-key:../up': 'x', 'note-key:ok': 7, 'note:lonely': 'no mark', 'my-notes': '[{"slug":"<img>"},{"slug":"fine","updated":"x"},null]', 'trash-notes': '{bad' });
  assert.deepEqual(Object.keys(dump(pad)), ['moved-in', 'my-notes']);
  assert.deepEqual(listNotes(pad), [{ slug: 'fine', title: 'fine', updated: 0, private: false }]);
  for (const junk of [null, 'text', 5, []]) unpack(pad, junk);
});

test('text too large for an address is handed back, not cut or dropped', () => {
  unsent(day, 'huge', 'x'.repeat(2_000_000));
  const { data, tooBig } = pack(day);
  assert.deepEqual(tooBig.map(t => [t.name, t.content.length]), [['huge', 2_000_000]]);
  assert.equal(data['note:huge'], undefined);
  assert.equal(data['note:trip'], '<p>unsent</p>');
  assert.ok(encodeURIComponent(JSON.stringify(data)).length < 1_000_000);
});

test('many texts together stay under the limit too', () => {
  for (let i = 0; i < 5; i++) unsent(day, 'big' + i, 'y'.repeat(300_000));
  const { data, tooBig } = pack(day);
  assert.ok(encodeURIComponent(JSON.stringify(data)).length < 1_000_000);
  assert.equal(tooBig.length + Object.keys(data).filter(k => /^note:big/.test(k)).length, 5);
});

test('unsaved edits are saved first, and stay marked unless the server took them', async () => {
  for (const s of ['ok', 'clash', 'locked', 'deleted', 'offline']) unsent(day, s, 'text of ' + s);
  unsent(day, 'closed', '', '0');
  const sent = [];
  const answers = { trip: 200, ok: 200, clash: 409, locked: 401, deleted: 404, offline: 0 };
  await sendUnsent(day, async (slug, body) => { sent.push([slug, body]); return answers[slug]; });
  const marked = Object.keys(dump(day)).filter(k => k.startsWith('note-unsent:')).map(k => k.slice(12));
  assert.deepEqual(marked, ['clash', 'closed', 'deleted', 'locked', 'offline']);
  assert.deepEqual(sent.filter(([s]) => s === 'clash').map(([, b]) => b), [{ content: 'text of clash', baseUpdated: 5 }]);
  assert.equal(sent.some(([s]) => s === 'closed'), false);
});

const PAD = 'https://notepad.shahriyar.site', DAY = 'https://daybook.shahriyar.site';
const step = (address, o = {}) => moveStep({ url: new URL(PAD + address), storage: pad, session, on: true, newCode: () => 'c0de', ...o });
const arrival = (code, data = pack(day).data) => '#moved=' + encodeURIComponent(JSON.stringify({ code, data }));

test('a browser that has not moved goes to daybook once, from home or an old link', () => {
  assert.equal(step('/').go, DAY + '/move.html?to=%2F&code=c0de');
  assert.equal(session.getItem('move-code'), 'c0de');
  assert.equal(step('/n/trip?from=daybook').go, DAY + '/move.html?to=%2Fn%2Ftrip&code=c0de');
  assert.equal(step('/new?name=party&from=daybook').go, DAY + '/move.html?to=%2Fnew%3Fname%3Dparty&code=c0de');
  assert.deepEqual(step('/trip'), {});   // a friend opening a link stays here
  pad.setItem('moved-in', '1');
  assert.deepEqual(step('/'), {});
  assert.ok(step('/n/trip?from=daybook').go);   // an old link looks again: an old tab may have left text there
});

test('coming back with the right code brings the notes in', () => {
  step('/n/trip?from=daybook');
  assert.deepEqual(step('/n/trip' + arrival('c0de')), { clean: '/n/trip' });
  assert.notEqual(pad.getItem('moved-in'), null);
  assert.equal(listNotes(pad).length, 2);
  assert.equal(session.getItem('move-code'), null);
});

test('a crafted link brings nothing in', () => {
  const before = dump(pad);
  assert.deepEqual(step('/diary' + arrival('guess')), { clean: '/diary' });   // no move under way
  assert.deepEqual(step('/diary' + arrival(null)), { clean: '/diary' });
  step('/');
  assert.deepEqual(step('/' + arrival('guess')), { clean: '/' });
  assert.deepEqual(step('/#moved=%E0%A4%A'), { clean: '/' });
  assert.deepEqual(dump(pad), before);
});

test('a browser that blocks or fills storage never loops between the sites', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(step('/', { storage: blocked, session: blocked }).go, undefined);
  assert.equal(step('/', { session: blocked }).go, undefined);
  assert.equal(step('/', { storage: { getItem: () => null, setItem() { throw new Error('full'); }, removeItem() {} } }).go, undefined);
  assert.deepEqual(dump(pad), {});   // checking leaves nothing behind
});

test('nothing happens while the switch is off', () => {
  assert.deepEqual(step('/', { on: false }), {});
  assert.deepEqual(step('/n/x?from=daybook', { on: false }), {});
});

test('the way back is always a page on notepad', () => {
  for (const p of ['/', '/trip', '/n/api', '/s/xY_-9', '/new?name=party']) assert.equal(safePath(p), p);
  for (const p of ['//evil.example', 'https://evil.example', '/\\evil', '/a/b/c', '', null]) assert.equal(safePath(p), '/', String(p));
  assert.equal(moveTarget(new URL(DAY + '/move.html?to=//evil.example&code=abc')), PAD + '/');
  assert.equal(moveTarget(new URL('http://daybook.localhost:5178/move.html?to=/trip')), 'http://notepad.localhost:5178/trip');
  for (const host of ['daybook-abc.vercel.app', 'notepad.shahriyar.site', 'localhost:5178']) assert.equal(moveTarget(new URL(`https://${host}/move.html?to=/`)), null, host);
});

test('the note pages wait for the move before doing anything else', () => {
  const read = f => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
  for (const f of ['note.js', 'notes.js']) assert.match(read(f), /^import '\.?\/lib\/move-in\.js';/, f);
  assert.match(read('move.html'), /<script type="module" src="\/move\.js">/);
  assert.doesNotMatch(read('move.html'), /<script(?![^>]*\ssrc="\/)[^>]*>|<[^>]+\son[a-z]+=/i);
});

test('an old link with extra parameters, or a name typed with capitals, still lands on its note', () => {
  const back = address => { pad.clear(); session.clear(); return moveTarget(new URL(step(address).go)); };
  for (const [from, to] of [
    ['/n/abc?from=daybook&fbclid=XY.z', '/n/abc'], ['/n/abc?from=daybook&utm_source=x&utm_medium=y', '/n/abc'], ['/?from=daybook&gclid=1', '/'],
    ['/new?from=daybook&name=Party', '/new?name=party'], ['/new?from=daybook&name=My+Trip', '/new?name=my-trip'], ['/new?from=daybook&name=%3Cb%3E', '/new']
  ]) assert.equal(back(from), PAD + to, from);
});

test('when both sites have text for a note, neither is lost', () => {
  pad.setItem('note:trip', 'saved on notepad'); pad.setItem('new-note-draft', 'pad draft');
  unpack(pad, pack(day).data);
  assert.deepEqual([pad.getItem('note:trip'), pad.getItem('new-note-draft')], ['saved on notepad', 'pad draft']);
  assert.deepEqual(listSpare(pad).map(t => [t.name, t.content]).sort(), [['new note', '<p>draft</p>'], ['trip', '<p>unsent</p>']]);
  unpack(pad, pack(day).data);
  assert.equal(listSpare(pad).length, 2);
  dropSpare(pad, listSpare(pad).find(t => t.name === 'trip').id);
  assert.deepEqual(listSpare(pad).map(t => t.name), ['new note']);
  unpack(pad, pack(day).data);
  assert.equal(listSpare(pad).length, 1);   // removed text does not come back
});

test('the same text on both sites is not kept twice', () => {
  pad.setItem('note:trip', '<p>unsent</p>');
  unpack(pad, pack(day).data);
  assert.deepEqual(listSpare(pad), []);
});

test('text left in an old daybook tab after the move arrives with the next old link', () => {
  unpack(pad, pack(day).data);
  forgetNote(pad, 'diary');
  rememberNote(day, { slug: 'late', title: 'late', updated: 20, private: false }); unsent(day, 'late', 'typed later', '20');
  unsent(day, 'trip', 'second thoughts');
  unpack(pad, pack(day).data);
  assert.equal(pad.getItem('note:late'), 'typed later');
  assert.deepEqual(listNotes(pad).map(n => n.slug).sort(), ['late', 'trip']);   // diary was taken off the list here
  assert.equal(pad.getItem('note:trip'), '<p>unsent</p>');
  assert.deepEqual(listSpare(pad).map(t => t.content), ['second thoughts']);
});

test('text that did not fit is tried again next time', () => {
  let full = true;
  const small = new Proxy(pad, { get: (t, k) => k === 'setItem' ? (a, b) => { if (full && b.includes('unsent')) throw new Error('full'); t.setItem(a, b); } : typeof t[k] === 'function' ? t[k].bind(t) : t[k], ownKeys: t => Reflect.ownKeys(t), getOwnPropertyDescriptor: (t, k) => Reflect.getOwnPropertyDescriptor(t, k) });
  unpack(small, pack(day).data);
  assert.equal(pad.getItem('note:trip'), null);
  full = false;
  unpack(small, pack(day).data);
  assert.equal(pad.getItem('note:trip'), '<p>unsent</p>');
  assert.equal(pad.getItem('note-unsent:trip'), '5');
});

test('locking clears spare text of private notes, and warns about it first', () => {
  pad.setItem('note:diary', 'x'); pad.setItem('new-note-draft', 'pad draft');
  unsent(day, 'diary', 'private words');
  unpack(pad, pack(day).data);
  pad.removeItem('note-unsent:trip');
  assert.deepEqual(unsentLostByLock(pad), ['diary']);
  clearPrivateData(pad);
  assert.doesNotMatch(JSON.stringify(dump(pad)), /private words/);
  assert.deepEqual(listSpare(pad).map(t => t.name), ['new note']);
});

test('text too large to move is offered once, and again only if it changes', async () => {
  const { newlyTooBig, markOffered } = await import('../public/lib/move.js');
  unsent(day, 'huge', 'x'.repeat(2_000_000));
  const first = newlyTooBig(day, pack(day).tooBig);
  assert.deepEqual(first.map(t => t.name), ['huge']);
  markOffered(day, first);
  assert.deepEqual(newlyTooBig(day, pack(day).tooBig), []);
  unsent(day, 'huge', 'y'.repeat(2_000_000));
  assert.equal(newlyTooBig(day, pack(day).tooBig).length, 1);
  assert.equal(day.getItem('note:huge').length, 2_000_000);
});
