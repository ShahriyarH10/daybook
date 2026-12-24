// What Vercel does with an address, from vercel.json: redirects, then existing files, then rewrites.
// Covers only the patterns that file uses.
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const isFile = p => { try { const f = PUBLIC + decodeURIComponent(p); return !p.includes('..') && existsSync(f) && statSync(f).isFile(); } catch { return false; } };

// ':name' and ':name(regex)' become named groups; plain groups stay as they are
const toRe = src => new RegExp('^' + src.replace(/:(\w+)(\((?:[^()]|\\.)*\))?/g, (_, name, re) => `(?<${name}>${re ? re.slice(1, -1) : '[^/]+'})`) + '$');
const fill = (to, m) => to.replace(/(?<=[/=]):(\w+)/g, (_, k) => m.groups[k]).replace(/\$(\d)/g, (_, i) => m[i]);

export function route(config, host, address) {
  const [path, query = ''] = address.split(/\?(.*)/s);
  const match = r => (r.has || []).every(h => h.type === 'host' && h.value === host) && toRe(r.source).exec(path);
  const headers = {};
  for (const r of config.headers || []) if (match(r)) for (const h of r.headers) headers[h.key] = h.value;

  if (config.trailingSlash === false && path !== '/' && path.endsWith('/')) return { redirect: path.slice(0, -1) + (query && '?' + query), status: 308, headers };
  for (const r of config.redirects || []) {
    const m = match(r);
    if (!m) continue;
    const to = fill(r.destination, m);
    return { redirect: to + (query && (to.includes('?') ? '&' : '?') + query), status: r.permanent ? 308 : 307, headers };
  }
  if (isFile(path)) return { file: path, headers };
  for (const r of config.rewrites || []) {
    const m = match(r);
    if (m) return { file: fill(r.destination, m), headers };
  }
  return { file: path, headers };
}
