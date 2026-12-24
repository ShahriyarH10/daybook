import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The header button must not pass its click event to openJournal as the entry.
test('journal button opens today, not the click event', () => {
  const js = readFileSync(new URL('../public/planner.js', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /\$\('b-journal'\)\.onclick = openJournal;/);
  assert.match(js, /\$\('b-journal'\)\.onclick = \(\) => openJournal\(\);/);
});
