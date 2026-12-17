// Local site at http://localhost:5178 with a throwaway in-memory database.
// Never reads .env, so it can't reach the real data.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { setSql } from '../api/_db.js';
import { hashPassword } from '../api/_notes.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 5178, PASSWORD = 'local-dev-password';
process.env.DATABASE_URL = 'postgres://local.invalid/none';
process.env.OWNER_PASSWORD_HASH = hashPassword(PASSWORD);

const db = new PGlite();
await db.exec(readFileSync(join(ROOT, 'schema.sql'), 'utf8'));
await db.query(`INSERT INTO notes (slug, content, share_id, created_at, updated_at) VALUES ('old-note', '# Old note', 'old-share', $1, $1)`, [Date.now()]);
await db.query(`INSERT INTO tasks (id, title, created_at) VALUES ('seed', 'Seeded private task', $1)`, [Date.now()]);
setSql(async (strings, ...values) => (await db.sql(strings, ...values)).rows);

// The subset of Vercel's path patterns that vercel.json uses
const toRe = src => new RegExp('^' + src.replace(/:\w+/g, '[^/]+') + '$');
const { headers, rewrites } = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
const API = [
  [/^\/api\/(owner|tasks|journal|notes)$/, m => [`${m[1]}.js`, {}]],
  [/^\/api\/(tasks|journal|shared)\/([^/]+)$/, m => [`${m[1]}/[id].js`, { id: decodeURIComponent(m[2]) }]],
  [/^\/api\/notes\/([^/]+)$/, m => ['notes/[slug].js', { slug: decodeURIComponent(m[1]) }]]
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`), path = url.pathname;
  if (path !== '/' && path.endsWith('/')) { res.writeHead(308, { Location: path.slice(0, -1) + url.search }); return res.end(); }   // trailingSlash: false
  for (const h of headers) if (toRe(h.source).test(path)) h.headers.forEach(x => res.setHeader(x.key, x.value));
  res.setHeader('Cache-Control', 'no-cache'); // as Vercel does: always revalidate
  res.status = s => { res.statusCode = s; return res; };
  res.json = b => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(b)); return res; };
  try {
    for (const [re, to] of API) {
      const m = re.exec(path);
      if (!m) continue;
      const [file, params] = to(m), chunks = [];
      for await (const c of req) chunks.push(c);
      req.query = { ...Object.fromEntries(url.searchParams), ...params };
      req.body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
      return await (await import('../api/' + file)).default(req, res);
    }
    const hit = rewrites.slice(0, -1).find(r => toRe(r.source).test(path));
    const file = normalize(hit ? hit.destination : path === '/' ? '/index.html' : decodeURIComponent(path));
    const data = await readFile(join(ROOT, 'public', file));
    res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(err);
    res.status(err.code === 'ENOENT' ? 404 : 500).end();
  }
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}  password: ${PASSWORD}`));
