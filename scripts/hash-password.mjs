// Prints the value for OWNER_PASSWORD_HASH. The password is never shown or stored.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { hashPassword } from '../api/_notes.js';
import { passwordProblem } from '../api/_password.js';

process.stderr.write('Daybook password (at least 8 characters, not only numbers): ');
const silent = new Writable({ write: (chunk, enc, done) => done() });
const rl = createInterface({ input: process.stdin, output: silent, terminal: !!process.stdin.isTTY });
rl.once('line', password => {
  rl.close();
  process.stderr.write('\n');
  const problem = passwordProblem(password);
  if (problem) { console.error(problem); process.exitCode = 1; return; }
  console.log(hashPassword(password));
});
