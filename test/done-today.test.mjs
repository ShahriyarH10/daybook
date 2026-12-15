import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneOnDay, localDay, insertLine } from '../public/lib/done-today.js';

const at = (y, m, d, h, min) => new Date(y, m - 1, d, h, min).getTime(); // local time
test('returns tasks finished that day, oldest first', () => {
  const ts = [{ id: 'b', done: true, completed: at(2026,12,16,15,0) },
              { id: 'a', done: true, completed: at(2026,12,16,9,0) },
              { id: 'c', done: true, completed: at(2026,12,15,9,0) },
              { id: 'd', done: false, completed: null }];
  assert.deepEqual(doneOnDay(ts, '2026-12-16').map(t => t.id), ['a', 'b']);
});
test('uses local day near midnight', () =>
  assert.equal(localDay(at(2026,12,16,23,30)), '2026-12-16'));
test('skips done tasks without completed', () =>
  assert.deepEqual(doneOnDay([{ id: 'x', done: true, completed: null }, { id: 'y', done: true }], '2026-12-16'), []));
test('insertLine at start', () =>
  assert.deepEqual(insertLine('', 0, 'Essay'), { text: '- Essay\n', pos: 8 }));
test('insertLine mid-line adds newline first', () =>
  assert.deepEqual(insertLine('Today was', 9, 'Essay'), { text: 'Today was\n- Essay\n', pos: 18 }));
test('insertLine keeps text after cursor', () =>
  assert.deepEqual(insertLine('a\nb', 2, 'X'), { text: 'a\n- X\nb', pos: 6 }));
