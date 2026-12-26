import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, call } from './helpers.mjs';
import create from '../api/notes.js';
import note from '../api/notes/[slug].js';

let db;
beforeEach(async () => { db = await freshDb(); });

const BIG = '€'.repeat(1_300_000);   // 3.9 MB stored, though only 1.3 million characters
const make = (content = BIG, more = {}) => call(create, { method: 'POST', body: { content }, ...more });
const save = (slug, body, more = {}) => call(note, { method: 'PUT', query: { slug }, body, ...more });
async function fill() {   // 12 notes, 46.8 of the 50 MB
  const slugs = [];
  for (let i = 0; i < 12; i++) { const r = await make(); assert.equal(r.status, 201); slugs.push(r.body.slug); }
  return slugs;
}
const history = async slug => (await db.query('SELECT 1 FROM note_versions WHERE slug = $1', [slug])).rows.length;

test('new notes stop at 50 MB a day for one visitor', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 27, 0, 30) });
  await fill();
  const over = await make();
  assert.equal(over.status, 429);
  assert.equal(over.body.full, true);
  assert.equal((await make('a short note')).status, 201);   // still fits
  assert.equal((await make(BIG, { ip: '198.51.100.9' })).status, 201);
  t.mock.timers.setTime(Date.UTC(2026, 11, 27, 23, 30));   // same day
  assert.equal((await make()).status, 429);
  t.mock.timers.setTime(Date.UTC(2026, 11, 28, 0, 30));
  assert.equal((await make()).status, 201);
});

test('saves count too, history included, and a refused one changes nothing', async () => {
  const [slug] = await fill();
  const over = await save(slug, { content: 'y'.repeat(3_900_000), snapshot: true });   // same size, but the old text goes to history
  assert.equal(over.status, 429);
  assert.equal(over.body.full, true);
  const { rows: [row] } = await db.query('SELECT content FROM notes WHERE slug = $1', [slug]);
  assert.ok(row.content === BIG);
  assert.equal(await history(slug), 0);
});

test('growing notes by saving is limited like making them', async () => {
  const statuses = [];
  for (let i = 0; i < 13; i++) {
    const { body } = await call(create, { method: 'POST', body: { blank: true } });
    statuses.push((await save(body.slug, { content: BIG })).status);
  }
  assert.deepEqual(statuses, [...Array(12).fill(200), 429]);
});

test('editing one large note all day is fine: only what it adds counts', async () => {
  const { body: { slug } } = await make('0'.repeat(3_900_000));
  for (let i = 1; i <= 20; i++) assert.equal((await save(slug, { content: String(i % 10).repeat(3_900_000), snapshot: true })).status, 200, 'save ' + i);
  assert.ok(await history(slug) >= 1);
});

test('parallel notes cannot beat the storage limit', async () => {
  const all = await Promise.all(Array.from({ length: 15 }, () => make()));
  assert.equal(all.filter(r => r.status === 201).length, 12);
});

test('the owner has no storage limit', async () => {
  const [slug] = await fill();
  assert.equal((await make(BIG, { owner: true })).status, 201);
  assert.equal((await save(slug, { content: 'z'.repeat(3_900_000), snapshot: true }, { owner: true })).status, 200);
});

test('the note page says why it stopped saving', () => {
  const src = readFileSync(new URL('../public/note.js', import.meta.url), 'utf8');
  const full = src.indexOf('e.data.full'), tries = src.indexOf("setStatus('Too many tries");
  assert.ok(full > 0 && full < tries, 'checked before the general 429 message');
  assert.match(src, /Daily storage limit reached/);
});

test('a save that fails leaves nothing behind in the history', async () => {
  const { body: { slug } } = await make('x'.repeat(3_900_000));
  const bad = await save(slug, { content: '\u0000', snapshot: true });   // Postgres refuses this character
  assert.notEqual(bad.status, 200);
  assert.equal(await history(slug), 0);
});

test('of two saves based on the same text, the later one is told and adds nothing', async () => {
  const { body: { slug } } = await make('first');
  const both = await Promise.all(['one', 'two'].map(content => save(slug, { content, snapshot: true, force: true })));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  const won = both.find(r => r.status === 200).body, lost = both.find(r => r.status === 409).body;
  assert.equal(lost.note.content, won.content);   // the page saves its text again, and keeps this one in the history
  assert.equal(await history(slug), 1);
});
