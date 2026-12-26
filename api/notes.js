import { sql } from './_db.js';
import { isOwner, sameOrigin } from './_auth.js';
import { take, takeStorage, storageFull, NEW_NOTE } from './_limits.js';
import { isReserved } from '../public/lib/note-name.js';
import { SLUG_RE, MAX_LEN, hashKey, newKey, newShareId, newSlug, noNamesYet, purgeDeleted, rowToNote } from './_notes.js';

// Undefined when the address is taken, including as another note's current or former name
async function insertAt(slug, content, key) {
  const now = Date.now(), shareId = newShareId(), creator = hashKey(key);
  try {
    // Claims the name in the same statement, so a rename can't take it at the same moment
    const [row] = await sql`
      WITH n AS (
        INSERT INTO notes (slug, content, share_id, owner_only, creator_key, created_at, updated_at)
        SELECT ${slug}::text, ${content}::text, ${shareId}::text, FALSE, ${creator}::text, ${now}::bigint, ${now}::bigint
        WHERE NOT EXISTS (SELECT 1 FROM note_names WHERE name = ${slug})
        ON CONFLICT (slug) DO NOTHING
        RETURNING *),
      claim AS (INSERT INTO note_names (name, slug) SELECT slug, slug FROM n)
      SELECT * FROM n`;
    return row;
  } catch (err) {
    if (err?.code === '23505') return undefined;   // someone claimed it first
    if (!noNamesYet(err)) throw err;
  }
  const [row] = await sql`
    INSERT INTO notes (slug, content, share_id, owner_only, creator_key, created_at, updated_at)
    VALUES (${slug}, ${content}, ${shareId}, FALSE, ${creator}, ${now}, ${now})
    ON CONFLICT (slug) DO NOTHING
    RETURNING *`;
  return row;
}

// The shape of the first random links. Nobody may pick one, or they could take over a deleted note's link.
const RANDOM_RE = /^[0-9a-f]{32}$/;

// Creates a note, at the name the visitor chose or else at a random address.
// There is deliberately no way to list notes.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!sameOrigin(req, res)) return;
  // blank: a new note that wants its link before anything is written
  const blank = req.body?.blank === true && req.body.slug === undefined;
  const content = blank ? '' : req.body?.content;
  if (typeof content !== 'string' || (!blank && !content.trim())) return res.status(400).json({ error: 'Note is empty' });
  if (content.length > MAX_LEN) return res.status(413).json({ error: 'Note is too long' });
  let slug = null;   // null = pick a random one
  if (req.body.slug !== undefined) {
    slug = typeof req.body.slug === 'string' ? req.body.slug.toLowerCase() : '';
    if (isReserved(slug)) return res.status(400).json({ error: 'That name is reserved', reserved: true });
    if (!SLUG_RE.test(slug) || RANDOM_RE.test(slug)) return res.status(400).json({ error: 'Invalid note name' });
  }
  try {
    if (!(await take(req, ...NEW_NOTE))) return res.status(429).json({ error: 'Too many new notes' });
    if (!(await isOwner(req)) && !(await takeStorage(req, Buffer.byteLength(content)))) return storageFull(res);
    purgeDeleted().catch(err => console.error(err));   // housekeeping must never stop a note being made
    const key = newKey();
    let row;
    if (slug) row = await insertAt(slug, content, key);
    else for (let tries = 0; !row && tries < 5; tries++) row = await insertAt(newSlug(), content, key);
    if (!row && !slug) throw new Error('No free random address');
    if (!row) return res.status(409).json({ error: 'That name is taken', taken: true });
    return res.status(201).json({ ...rowToNote(row), key });   // the only time the key is shown
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
