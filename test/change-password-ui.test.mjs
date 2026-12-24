import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { showChangePassword } from '../public/lib/change-password.js';

let win, sent, notes, locked;
beforeEach(() => {
  win = new JSDOM('<!DOCTYPE html><body></body>', { url: 'https://daybook.test/' }).window;
  globalThis.document = win.document;
  sent = []; notes = []; locked = 0;
});
const respond = (status, body) => { globalThis.fetch = async (url, o) => { sent.push([url, o.method, JSON.parse(o.body)]); if (!status) throw new TypeError('offline'); return new Response(body ? JSON.stringify(body) : null, { status }); }; };
const open = () => showChangePassword({ notify: m => notes.push(m), onLocked: () => locked++ });
const dialog = () => document.getElementById('change-password');
const submit = async (current = 'old password', next = 'mango#42', again = next) => {
  const [a, b, c] = dialog().querySelectorAll('input');
  a.value = current; b.value = next; c.value = again;
  dialog().querySelector('form').dispatchEvent(new win.Event('submit', { cancelable: true }));
  await new Promise(r => setTimeout(r, 10));
};
const message = () => dialog().querySelector('[role=alert]').textContent;

test('opens once, with three password fields', () => {
  open(); open();
  assert.equal(document.querySelectorAll('#change-password').length, 1);
  assert.deepEqual([...dialog().querySelectorAll('input')].map(i => [i.type, i.autocomplete]), [['password', 'current-password'], ['password', 'new-password'], ['password', 'new-password']]);
});

test('new passwords that differ are not sent', async () => {
  respond(204); open();
  await submit('old password', 'mango#42', 'mango#43');
  assert.deepEqual(sent, []);
  assert.equal(message(), 'The new passwords don’t match');
});

test('success closes the dialog and says so', async () => {
  respond(204); open();
  await submit();
  assert.deepEqual(sent, [['/api/owner', 'PUT', { current: 'old password', next: 'mango#42' }]]);
  assert.equal(dialog(), null);
  assert.deepEqual(notes, ['Password changed']);
});

for (const [status, body, text] of [
  [400, { error: 'Use at least 8 characters' }, 'Use at least 8 characters'],
  [403, null, 'Current password is wrong'],
  [429, null, 'Too many tries. Wait 15 minutes'],
  [409, null, 'Your password was just changed on another device. Close this and try again'],
  [500, null, 'Couldn’t change it. Try again'],
  [0, null, 'Can’t connect. Check your connection and try again']
]) test(`answer ${status} keeps the dialog open: ${text}`, async () => {
  respond(status, body); open();
  await submit();
  assert.equal(message(), text);
  assert.equal(dialog().querySelector('button.main').disabled, false);
  assert.deepEqual(notes, []);
});

test('an expired session closes the dialog and asks for the password', async () => {
  respond(401); open();
  await submit();
  assert.equal(dialog(), null);
  assert.equal(locked, 1);
});

test('Cancel and Escape close without sending', () => {
  respond(204);
  open(); dialog().querySelector('[data-cancel]').click();
  assert.equal(dialog(), null);
  open(); dialog().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(dialog(), null);
  assert.deepEqual(sent, []);
});

test('typing in the dialog does not trigger the page’s shortcuts', () => {
  let heard = 0; document.addEventListener('keydown', () => heard++);
  open(); dialog().querySelector('input').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'n', bubbles: true }));
  assert.equal(heard, 0);
});

test('both task pages have the key button', () => {
  const read = f => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
  assert.match(read('planner.html'), /id="b-password"[\s\S]*id="b-lock"/);
  assert.match(read('classic.html'), /id="b-password"[\s\S]*id="b-lock"[\s\S]*id="m-password"[\s\S]*id="m-lock"/);
  for (const f of ['planner.js', 'classic.js']) assert.match(read(f), /showChangePassword\(/, f);
});
