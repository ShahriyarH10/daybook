import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { keepCopy, markSent, unsentCopy } from '../public/lib/note-copy.js';

let storage;
beforeEach(() => { storage = new JSDOM('', { url: 'https://daybook.test/' }).window.localStorage; });

test('text that never reached the server comes back', () => {
  keepCopy(storage, 'a', 'mine', 5);
  assert.deepEqual(unsentCopy(storage, 'a', { content: 'old', updated: 5 }), { content: 'mine', changedElsewhere: false });
  assert.deepEqual(unsentCopy(storage, 'a', { content: 'theirs', updated: 9 }), { content: 'mine', changedElsewhere: true });
});
test('sent, identical or unmarked copies are ignored', () => {
  keepCopy(storage, 'a', 'mine', 5);
  assert.equal(unsentCopy(storage, 'a', { content: 'mine', updated: 6 }), null);
  markSent(storage, 'a');
  assert.equal(unsentCopy(storage, 'a', { content: 'newer', updated: 9 }), null);
  storage.setItem('note:b', 'stale copy from before');
  assert.equal(unsentCopy(storage, 'b', { content: 'x', updated: 1 }), null);
});
test('full storage is reported', () => assert.equal(keepCopy({ setItem() { throw new Error('full'); } }, 'a', 'x', 1), false));
test('an empty copy from a page that never loaded the note is not unsent text', () => {
  const m = new Map(), storage = { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) };
  keepCopy(storage, 'a', '', 0);
  assert.equal(unsentCopy(storage, 'a', { content: 'real', updated: 9 }), null);
  keepCopy(storage, 'a', 'typed offline', 0);
  assert.equal(unsentCopy(storage, 'a', { content: 'real', updated: 9 }).content, 'typed offline');
});

test('notes never ask which version to keep, and never save before loading', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../public/note.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Keep mine|Load theirs/);
  assert.match(src, /if \(readOnly \|\| viewing \|\| !ready\) return false;/);
});
