import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The header button must not pass its click event to openJournal as the entry.
test('journal button opens today, not the click event', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /\$\('b-journal'\)\.onclick = openJournal;/);
  assert.match(html, /\$\('b-journal'\)\.onclick = \(\) => openJournal\(\);/);
});
