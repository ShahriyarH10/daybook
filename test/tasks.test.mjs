import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextCompletedAt, rowToTask } from '../api/_tasks.js';

test('stamps now when task becomes done', () => assert.equal(nextCompletedAt(false, true, null, 1000), 1000));
test('clears when task is reopened', () => assert.equal(nextCompletedAt(true, false, 500, 1000), null));
test('keeps completed_at when done unchanged', () => {
  assert.equal(nextCompletedAt(true, true, 500, 1000), 500);
  assert.equal(nextCompletedAt(false, false, null, 1000), null);
});
test('re-completion stamps new time', () => {
  const reopened = nextCompletedAt(true, false, 500, 900);
  assert.equal(nextCompletedAt(false, true, reopened, 2000), 2000);
});
test('rowToTask maps completed_at', () => {
  const base = { id: 'a', title: 't', category: 'work', priority: 'low', due: null, notes: '', done: true, created_at: '1' };
  assert.equal(rowToTask({ ...base, completed_at: '1700' }).completed, 1700);
  assert.equal(rowToTask({ ...base, completed_at: null }).completed, null);
});
