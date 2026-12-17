// Prints the value for OWNER_PASSWORD_HASH. The password is never shown or stored.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { hashPassword } from '../api/_notes.js';

process.stderr.write('Daybook password (at least 12 characters): ');
const silent = new Writable({ write: (chunk, enc, done) => done() });
const rl = createInterface({ input: process.stdin, output: silent, terminal: !!process.stdin.isTTY });
rl.once('line', password => {
  rl.close();
  process.stderr.write('\n');
  if (password.length < 12) { console.error('Too short. Use at least 12 characters.'); process.exitCode = 1; return; }
  console.log(hashPassword(password));
});
