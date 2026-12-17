# Share Notes, Lock the Rest: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Friends can use notes without signing in, while tasks, journal and every existing note open only with the owner's password.

**Architecture:** Vercel functions check a signed owner cookie before any private query. Notes are reached only by server-made random addresses; existing notes are flagged `owner_only`. Note pages run under a CSP that allows no inline scripts, so a hostile note can't use the owner's session.

**Tech Stack:** Vercel functions, Neon Postgres, plain HTML/JS, TipTap, `node --test`. New dev-only dependencies: `@electric-sql/pglite` (in-memory Postgres), `jsdom`. `marked@12.0.2` becomes a dev dependency bundled into the editor.

**Spec:** `docs/superpowers/specs/2026-12-17-share-notes-design.md`

## Global Constraints

- `.env` points at the live database. Never load it, connect to it, push or deploy before Task 7's go-ahead. Tests and local runs use PGlite only.
- Work on branch `share-notes`. Stage files by name.
- Owner password: at least 12 characters. Only its scrypt hash is stored, in `OWNER_PASSWORD_HASH`. If that is missing or malformed, private data stays locked.
- Cookie: `__Host-daybook`, HttpOnly, Secure, SameSite=Lax, Path=/, 30 days.
- Limits per visitor: 10 wrong passwords per 15 minutes; 30 new notes per hour. Visitor addresses are stored only as keyed hashes, for under a day.
- Note address: 16 random bytes as 32 lowercase hex characters. Note limit stays 4,000,000 characters.
- Private and missing notes give identical answers: 404 `{ "error": "Not found" }`.
- No endpoint lists notes. View-only answers never include the edit address.
- Match the look and plain wording of the current pages.

## Review Focus

1. Locking in one tab while another is open: the other tab must lock too, and not write tasks back into browser storage. (Task 5)
2. A private note's saved browser copy after locking: a 404 must never fall back to showing that copy. (Tasks 5, 6)
3. Typing on while a new note's first save is in flight: one note is created, with the later text saved to it. (Task 6)
4. Saving a note that was deleted on another device: it isn't recreated; the text stays in this browser and the page says so. (Tasks 3, 6)
5. A password-protected note left open and autosaving: correct passwords never use up the wrong-password limit. (Task 3)

## File Map

| File | Responsibility |
|---|---|
| `api/_db.js` | The one database entry point, replaceable in tests |
| `api/_auth.js` | Owner password, cookie, origin check |
| `api/_limits.js` | Per-visitor counters |
| `api/owner.js` | Unlock, lock, status |
| `api/notes.js` | Create a note |
| `public/lib/lock.js` | Password page, lock action, outbox decision |
| `public/lib/my-notes.js` | This browser's note list |
| `public/notes.html`, `public/notes.js` | My notes page |
| `public/note.js` | Script moved out of `note.html` |
| `scripts/hash-password.mjs` | Makes `OWNER_PASSWORD_HASH` |
| `scripts/dev.mjs` | Local site on PGlite |
| `test/helpers.mjs` | Test database and fake requests |

---

### Task 1: Owner password and cookie

**Files:** Create `api/_db.js`, `api/_auth.js`, `api/_limits.js`, `api/owner.js`, `scripts/hash-password.mjs`, `test/helpers.mjs`, `test/owner.test.mjs`. Modify `schema.sql`, `package.json`, `package-lock.json`.

**Interfaces (produces):**
- `_db.js`: `sql` (tagged template resolving to a row array; connects to Neon on first use), `setSql(fn)` for tests.
- `_auth.js`: `isOwner(req): boolean`; `requireOwner(req, res): boolean` (sends 401 `{ error: 'Locked', ownerLocked: true }` when false); `sameOrigin(req, res): boolean` (GET passes; otherwise `Origin` must exist and its host equal `Host`, else sends 403); `makeToken(now): string`; `ownerConfigured(): boolean`.
- `_limits.js`: `take(req, kind, limit, windowMs): Promise<boolean>` (atomically counts one; false when over); `refund(req, kind, windowMs): Promise<void>`; constants `WRONG_PW = ['password', 10, 900000]`, `NEW_NOTE = ['create', 30, 3600000]`.
- `api/owner.js`: GET → `{ unlocked }`; POST `{ password }` → 204 and cookie, 401 wrong, 429 limited, 503 not configured; DELETE → 204 and expired cookie.
- `helpers.mjs`: `freshDb()` (PGlite loaded with `schema.sql`, passed to `setSql`), `call(handler, { method, query, body, headers, owner, ip })` → `{ status, body, headers }`. It sends a matching Origin by default; `owner: true` adds a valid cookie. Exports `TEST_PASSWORD`.

- [ ] **Step 1:** Create branch `share-notes`. Run `npm i -D @electric-sql/pglite jsdom marked@12.0.2`.
- [ ] **Step 2:** Append to `schema.sql`:

```sql
-- Notes that only the owner can open by address. Existing notes become private;
-- new ones are saved with FALSE explicitly.
ALTER TABLE notes ADD COLUMN IF NOT EXISTS owner_only BOOLEAN NOT NULL DEFAULT TRUE;

-- Abuse limits. visitor is a keyed hash, never a raw address. Rows are deleted within a day.
CREATE TABLE IF NOT EXISTS rate_limits (
  visitor       TEXT NOT NULL,
  kind          TEXT NOT NULL,
  window_start  BIGINT NOT NULL,
  hits          INTEGER NOT NULL,
  PRIMARY KEY (visitor, kind, window_start)
);
```

- [ ] **Step 3:** Write failing tests in `test/owner.test.mjs`:
  - `right password unlocks`: POST is 204; `Set-Cookie` matches `/^__Host-daybook=/` and contains `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, `Max-Age=2592000`; GET with that cookie gives `{ unlocked: true }`.
  - `bad cookies are refused`: missing, altered signature, altered expiry, expired, and signed under a different password hash all make `isOwner` false without throwing.
  - `missing or malformed OWNER_PASSWORD_HASH stays locked`: POST is 503 and a previously valid cookie is refused.
  - `eleventh wrong password is limited`: ten are 401, the next is 429 even with the right password; another `ip` still gets 204.
  - `right passwords do not use the limit`: 15 correct POSTs are all 204.
  - `non-text password is 401, not a crash`: `{ password: {} }` and an empty body.
  - `writes from another site are refused`: POST with `Origin: https://evil.example`, and with no Origin, is 403.
  - `limits hold no raw address`: `rate_limits` text doesn't contain the test IP; rows older than 23 hours are gone after the next `take`.
- [ ] **Step 4:** Run `node --test test/owner.test.mjs`. Expected: FAIL, modules missing.
- [ ] **Step 5:** Implement. Token is `<expiryMs>.<hex HMAC-SHA256 of expiryMs>`, key `HMAC(OWNER_PASSWORD_HASH, 'daybook-session')`, compared with `timingSafeEqual` after a length check. Reuse `hashPassword`/`checkPassword` from `api/_notes.js`, but treat an absent hash as refused (`checkPassword` returns true for one). `take` runs before the scrypt check, and `refund` after a correct password, so parallel guesses can't beat the limit. The visitor hash is an HMAC of the first `x-forwarded-for` value keyed by `DATABASE_URL` (tests set a dummy). `hash-password.mjs` prompts without echo, rejects under 12 characters, and prints only the hash.
- [ ] **Step 6:** Run `npm test`. Expected: all pass.
- [ ] **Step 7:** Commit the spec, this plan and the task's files: `feat: add owner password and abuse limits`.

### Task 2: Lock tasks and journal

**Files:** Modify `api/tasks.js`, `api/tasks/[id].js`, `api/journal.js`, `api/journal/[id].js`. Create `test/private-api.test.mjs`.

**Interfaces:** Consumes `sql`, `requireOwner`, `sameOrigin`, `freshDb`, `call`.

- [ ] **Step 1:** Write failing tests, looping over all eight method and endpoint pairs (GET/POST tasks, PATCH/DELETE task, GET/POST journal, PATCH/DELETE entry):
  - `refused without the cookie`: 401 with `ownerLocked: true`, no row content in the body, and rows unchanged in the database.
  - `refused with no password configured`: the same 401.
  - `cross-site writes refused even when unlocked`: 403 and rows unchanged.
  - `works when unlocked`: create, read, change and delete succeed with today's response shapes.
- [ ] **Step 2:** Run `node --test test/private-api.test.mjs`. Expected: FAIL, 200 instead of 401.
- [ ] **Step 3:** In each handler, use `sql` from `_db.js` and make the first line `if (!sameOrigin(req, res) || !requireOwner(req, res)) return;`. Set `Cache-Control: no-store`.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit: `feat: lock tasks and journal`.

### Task 3: Note access rules

**Files:** Create `api/notes.js`, `test/notes-api.test.mjs`. Modify `api/_notes.js`, `api/notes/[slug].js`, `api/shared/[id].js`.

**Interfaces (produces):**
- `POST /api/notes { content }` → 201 note; 400 empty or non-text; 413 over the limit; 429 limited.
- `_notes.js`: `newSlug(): string`; `rowToNote` adds `private: boolean` for edit-address answers only.
- `/api/notes/:slug`: GET, PUT and DELETE return 404 when the note is missing, or private and not unlocked.

- [ ] **Step 1:** Write failing tests:
  - `new notes get a random address`: slug matches `/^[0-9a-f]{32}$/`; stored `owner_only` is false; a client-sent `slug` or `owner_only` is ignored.
  - `two friends' notes stay separate`: changing or deleting one leaves the other and its history untouched.
  - `private equals missing`: for GET, GET history, GET version, PUT (with and without `force`) and DELETE, a visitor gets the same status and body for a private and an unknown address; the private row is unchanged.
  - `owner opens private notes`: all of those work with the cookie, and `private` is true.
  - `saving to an unknown or deleted address is 404 and creates nothing`.
  - `one note's version id does not open through another note`: 404.
  - `view-only`: works for private and password notes; has no `slug`, `shareId` or `private`; PUT and DELETE are 405; an edit address used as a share id is 404.
  - `note passwords`: the eleventh wrong guess is 429; 50 requests with the correct password all succeed; an empty password is 401 and uses no guess.
  - `31st new note in an hour is 429`.
  - `cross-site note writes are 403`.
  - `re-running schema.sql keeps friends' notes public`: `owner_only` is still false.
- [ ] **Step 2:** Run `node --test test/notes-api.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement. Do the private check before the password check. Replace the upsert with an `UPDATE ... WHERE slug RETURNING *`, with 404 when nothing returns. Keep conflict, history and snapshot behavior.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit: `feat: give notes unguessable addresses and keep existing ones private`.

### Task 4: Safe note display and local site

**Files:** Create `public/note.js`, `scripts/dev.mjs`, `test/note-safety.test.mjs`. Modify `public/note.html`, `src/editor.js`, `public/vendor/editor.js`, `vercel.json`, `package.json`.

**Interfaces (produces):** `editor.js` also exports `markdownToHtml(text): string`. `npm run dev:local` serves `http://localhost:5178` from PGlite, applying the rewrites and headers in `vercel.json`, with dev password `local-dev-password` and one seeded private note, `old-note`.

- [ ] **Step 1:** Write failing tests:
  - `hostile content is dropped` (jsdom, `createEditor`, then `getHTML()`), for content given as HTML and through `markdownToHtml`: `<script>`, `<img onerror>`, `<svg onload>`, `<iframe srcdoc>`, and links to `javascript:`, `JaVaScRiPt:` and `data:text/html`. The output has no script, svg, iframe, `on*` attribute, or such link.
  - `normal formatting survives`: headings, table, checklist, https link, data-image, color and font size.
  - `note pages allow no inline script`: `note.html` has no inline `<script>` or `on*=` attribute and loads no script from another site; the headers on `/n`, `/n/:slug`, `/notes`, `/notes/:slug`, `/new`, `/s/:id`, `/note.html` and `/notes.html` carry the policy below.
- [ ] **Step 2:** Run `node --test test/note-safety.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Move the module script to `public/note.js` unchanged, replace the CDN `marked` import with `markdownToHtml`, and run `npm run build:editor`.
- [ ] **Step 4:** Add headers in `vercel.json`. Everywhere: `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`. On the note paths: `X-Robots-Tag: noindex, nofollow` and this `Content-Security-Policy`:

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' https: data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

- [ ] **Step 5:** Write `scripts/dev.mjs`. It must never read `.env`.
- [ ] **Step 6:** Run `npm test`. Expected: all pass. Run `npm run dev:local`, unlock through the API, open `/n/old-note`, and check typing, images, print and each download with no CSP errors in the console.
- [ ] **Step 7:** Commit: `feat: stop notes from running code`.

### Task 5: Password page and Lock button

**Files:** Create `public/lib/lock.js`, `public/lib/my-notes.js`, `test/lock.test.mjs`. Modify `public/index.html`, `public/classic.html`.

**Interfaces (produces):**
- `lock.js`: `outboxAction(status: number | null): 'retry' | 'locked' | 'done' | 'drop'`; `ownerState(): Promise<'unlocked' | 'locked' | 'offline'>`; `showLockScreen(): void`; `lockNow({ flush, pending }): Promise<boolean>`; `clearPrivateData(storage): void`.
- `my-notes.js`, stored under `my-notes` as `[{ slug, title, updated, private }]`, newest first: `listNotes(storage)`, `rememberNote(storage, entry)`, `forgetNote(storage, slug)`, `hidePrivateTitles(storage)`. `listNotes` imports old `recent-notes` entries once, using the address as the title, and treats corrupt data as empty.

- [ ] **Step 1:** Write failing tests:
  - `outboxAction`: null, 500, 503 and 429 → `retry`; 401 → `locked`; 200, 204 and 404 → `done`; 400 → `drop`.
  - `clearPrivateData`: removes `daybook_tasks_v1`, `daybook_journal_v1`, `daybook_outbox_v1`, and `note:` and `note-discarded:` copies of private notes; keeps those of other notes; private list entries keep their address but lose their title; sets `daybook_locked` to `1`.
  - `my-notes`: the import, no duplicates, more than 8 kept, corrupt data.
  - `both task pages`: source uses `outboxAction`, and calls `ownerState` before first loading saved tasks.
- [ ] **Step 2:** Run `node --test test/lock.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement the two modules. `ownerState` returns `locked` when offline with `daybook_locked` set. `showLockScreen` covers the page, removes rendered private content, and has a password field, Unlock, and a "Go to Notes" link to `/n`. Messages: "Wrong password", "Too many tries. Wait 15 minutes", "Can't connect. Try again". Success clears `daybook_locked` and reloads.
- [ ] **Step 4:** Wire both pages. On `locked`, `flush` leaves the change queued, returns false and shows the password page. Add a Lock button. `lockNow` sends pending changes, asks before discarding any that remain, calls `DELETE /api/owner`, and clears data only after a 204. Otherwise it says "Couldn't lock. Check your connection". A `storage` event setting `daybook_locked` reloads other tabs, which must not save on the way out.
- [ ] **Step 5:** Run `npm test`. Expected: all pass.
- [ ] **Step 6:** In the browser on `dev:local`, for both pages: the locked page shows no tasks; unlock and add a task; delete the cookie, edit the task, see the password page, unlock, and find the edit saved; lock with two tabs open and confirm both lock and storage is cleared.
- [ ] **Step 7:** Commit: `feat: add password page and lock button`.

### Task 6: My notes and new notes

**Files:** Create `public/notes.html`, `public/notes.js`, `test/notes-pages.test.mjs`. Modify `public/note.html`, `public/note.js`, `vercel.json`.

**Interfaces:** Consumes `my-notes.js` and the Task 3 endpoints. Routes: `/n` and `/notes` → `notes.html`; `/new` → `note.html`; `/n/:slug` and `/notes/:slug` unchanged.

- [ ] **Step 1:** Write failing tests:
  - `routes`: the rewrites above.
  - `no guessable addresses`: `note.js` has no `Math.random` address and `note.html` has no `#slug` input.
  - `logo goes to My notes`: the brand link's `href` is `/n`.
  - `titles are shown as text`: rendering an entry titled `<img src=x onerror=alert(1)>` in jsdom creates no `img`.
- [ ] **Step 2:** Run `node --test test/notes-pages.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Build My notes: New note, title and last-edited date per note, Copy link, and Remove from list (which doesn't delete the note). Text: "These notes are listed only in this browser. Save the links you want to keep: if you clear your browser, the list is gone." Empty state: "No notes yet".
- [ ] **Step 4:** Update the editor:
  - `/new` creates with POST on the first non-empty save, then `history.replaceState` to `/n/<slug>`. Typing during that save is sent as a PUT afterwards, through the existing `saving`/`dirty` flow.
  - If the first save fails, keep the text under `note:draft` and restore it on the next `/new`. Clear it once saved.
  - Hide share, password, history and delete until the note exists. Deleting goes to `/n`.
  - A 404 on open shows "This note doesn't exist or is private" with links to My notes and `/`, and never the browser copy. Only a network failure or 5xx shows that copy.
  - A 404 on save shows "This note was deleted. Your text is kept in this browser" and stops saving.
  - A 429 shows "Too many tries. Wait a few minutes".
  - Titles come from the document's existing `docTitle()`.
- [ ] **Step 5:** Run `npm test`. Expected: all pass.
- [ ] **Step 6:** In the browser on `dev:local`, with two separate profiles or a private window: make a note in each and confirm neither list shows the other's. Type through a slowed first save and confirm one note is created. Delete an open note elsewhere, then type. Open `/n/old-note` locked and unlocked. Check the view-only link. Repeat the main steps at phone width.
- [ ] **Step 7:** Commit: `feat: add My notes and private new-note links`.

### Task 7: Guide, final check and rollout

**Files:** Modify `README.md`.

- [ ] **Step 1:** Update the README: the password command and setting, `npm run dev:local`, how notes are kept apart, what a link holder can do, and that changing the password locks every device. Remove "There's no login" and the old address text.
- [ ] **Step 2:** Run `npm test`, then review the whole branch against the spec. Fix what's found. Commit: `docs: explain private Daybook and shared notes`.
- [ ] **Step 3: STOP.** Ask the owner for a go-ahead that names each live action below.
- [ ] **Step 4:** Make a Neon backup branch. Make a second one, run `schema.sql` on it twice, and confirm row counts match and every existing note is `owner_only`.
- [ ] **Step 5:** The owner runs `node scripts/hash-password.mjs` and adds `OWNER_PASSWORD_HASH` in Vercel, so the password never enters this chat.
- [ ] **Step 6:** The owner closes every open Daybook tab on every device, after letting unsent changes sync (the old page drops queued changes when refused). Run `schema.sql` on the live database, then deploy. The old site keeps working between the two.
- [ ] **Step 7:** From a private window on the live site, confirm: `/api/tasks` and `/api/journal` are 401; an existing edit link says it's private; an existing view-only link works; a new note works; headers are present. Also confirm older Vercel deployment addresses aren't publicly reachable, since they run the old, open code. If anything private is reachable, take the site offline rather than rolling back to the open version.
