// In-memory Postgres and fake requests. Never touches the real database.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '../api/_notes.js';
import { setSql } from '../api/_db.js';
import { makeToken } from '../api/_auth.js';

export const TEST_PASSWORD = 'correct horse battery';
export const SCHEMA = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
process.env.DATABASE_URL = 'postgres://test.invalid/none';
process.env.OWNER_PASSWORD_HASH = hashPassword(TEST_PASSWORD);

export async function freshDb() {
  const db = new PGlite();
  await db.exec(SCHEMA);
  setSql(async (strings, ...values) => (await db.sql(strings, ...values)).rows);
  return db;
}

export async function call(handler, { method = 'GET', query = {}, body, headers = {}, owner = false, ip = '203.0.113.7' } = {}) {
  const req = { method, query, body, headers: { host: 'daybook.test', origin: 'https://daybook.test', 'x-forwarded-for': ip, ...headers } };
  if (owner) req.headers.cookie = `__Host-daybook=${makeToken(Date.now())}`;
  const out = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(k, v) { out.headers[k.toLowerCase()] = v; return res; },
    status(s) { out.status = s; return res; },
    json(b) { out.body = JSON.parse(JSON.stringify(b)); return res; },
    end() { return res; }
  };
  await handler(req, res);
  return out;
}
