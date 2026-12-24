# Split Daybook and Notepad Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve tasks and journal at `daybook.shahriyar.site` and notes at `notepad.shahriyar.site/<name>`, with every old link and each browser's saved notes carried over.

**Architecture:** One Vercel project and database. `vercel.json` routes by host, and page code builds note links from the host it runs on, so notes also keep working on daybook until the switch. The switch (Task 5) adds the redirects and a one-time storage move through a small page on daybook.

**Tech Stack:** Vercel functions and routing, Postgres (PGlite in tests), vanilla JS modules, `node --test`, jsdom.

**Spec:** docs/superpowers/specs/2026-12-25-split-notepad-design.md

## Global Constraints

- No commits: leave changes in the working tree for the owner to review.
- No database changes and no new dependencies.
- Hosts: `daybook.shahriyar.site`, `notepad.shahriyar.site`. Local: `daybook.localhost:5178`, `notepad.localhost:5178`.
- Redirects from daybook to notepad are 307 (`"permanent": false`).
- No inline scripts; the Content-Security-Policy stays as it is.
- Tasks 1-4 must leave `daybook.shahriyar.site/n/...` working exactly as today.
- Run the full suite as parallel groups of test files in one tool call. Every file still runs.

## Review Focus

- A crafted `notepad.shahriyar.site/#moved=...` link: ignored, storage unchanged (Task 4).
- Moving twice, or into a Notepad that already has notes: lists merge, and newer Notepad text is never replaced (Task 4).
- Storage blocked or full in the browser: the page opens without looping between the sites (Task 4).
- An existing note named `new` or `api`: opens, saves and copies its link at `/n/<name>` (Task 2).
- An old link with capitals or a final slash, or `/new?name=x`: lands on the same note or name (Task 5).

---

### Task 1: Routing by host, and a local server for both sites

**Files:**
- Rename: `public/index.html` -> `public/planner.html`, `public/index.js` -> `public/planner.js`
- Modify: `vercel.json`, `scripts/dev.mjs`, `api/_auth.js`, `public/classic.html` (any link to `/index.html`)
- Create: `scripts/routes.mjs`
- Test: `test/sites.test.mjs` (create); `test/notes-pages.test.mjs`, `test/hardening.test.mjs` and others that read `public/index.*`

**Interfaces:**
- Produces: `route(config, host: string, path: string): { redirect?: string, status?: number, file?: string, headers: Record<string,string> }` in `scripts/routes.mjs`. It applies `vercel.json` in Vercel's order: redirects, existing files, rewrites; supports `has: [{type:'host'}]`, `:name` and `:name(regex)`. Used by `dev.mjs` and the tests.
- Produces: on a host starting `notepad.`, `requireOwner(req, res)` answers 404 `{error:'Not found'}` before checking the cookie.

- [ ] **Step 1: Write failing tests** in `test/sites.test.mjs`:
  - notepad host: `/` -> `/notes.html`; `/a7k39x2m`, `/Party-Plan`, `/new`, `/s/abc`, `/n/api` -> `/note.html`; `/n` -> `/notes.html`; `/note.js` -> itself; `/planner.html` and `/classic.html` redirect to `https://daybook.shahriyar.site/` and `/classic.html`; every page has `X-Robots-Tag: noindex, nofollow`.
  - daybook host and `x.vercel.app`: `/` -> `/planner.html`; `/index.html` redirects to `/`; `/n`, `/n/abc`, `/new`, `/s/abc` as today; `/abc` is not `/note.html`.
  - owner calls to `api/tasks.js`, `api/tasks/[id].js`, `api/journal.js`, `api/journal/[id].js` with notepad host and origin are 404, and 200 for a daybook GET of tasks.
- [ ] **Step 2:** Run `node --test test/sites.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** The notepad catch-all is `/:slug([A-Za-z0-9][A-Za-z0-9_-]*)`. `dev.mjs` maps `*.localhost` to `*.shahriyar.site` for matching and maps it back in `Location`; plain `localhost` behaves as daybook. Update tests that read the renamed files.
- [ ] **Step 4:** Run the full suite. Expected: all PASS.

### Task 2: Note links and reserved names

**Files:**
- Create: `public/lib/sites.js`
- Modify: `public/lib/note-name.js`, `public/note.js`, `public/note.html`, `public/notes.js`, `public/notes.html`, `api/notes.js`
- Test: `test/sites.test.mjs`, `test/notes-api.test.mjs`, `test/notes-rename.test.mjs`, `test/notes-pages.test.mjs`

**Interfaces:**
- Consumes: Task 1's routes.
- Produces, in `note-name.js`: `isReserved(name: string): boolean` for `new n notes s api lib vendor move index note planner classic tasks journal unlock login settings help about`; `cleanName` returns `null` for those.
- Produces, in `sites.js`: `onNotepad(host = location.host): boolean`; `notePath(slug, host = location.host): string` (`/<slug>` on notepad unless reserved, otherwise `/n/<slug>`, slug URI-encoded); `homePath(host)` (`/` or `/n`); `otherSite(name: 'daybook'|'notepad', loc = location): string` (origin with the first host label swapped); `parsePath(pathname): { kind: 'new'|'shared'|'note', key: string|null }`.

- [ ] **Step 1: Write failing tests**:
  - `notePath('trip','notepad.shahriyar.site') === '/trip'`; `notePath('api', same) === '/n/api'`; `notePath('trip','daybook.shahriyar.site') === '/n/trip'`.
  - `parsePath` for `/new`, `/s/x`, `/n/x`, `/notes/x`, `/x`, `/n/new`.
  - `otherSite('daybook', new URL('http://notepad.localhost:5178/x')) === 'http://daybook.localhost:5178'`.
  - creating or renaming to `new` and `api` is 400 `{error:'That name is reserved', reserved:true}`; a row inserted directly with slug `api` still answers GET and PUT with 200.
  - `renderNotes` and `renderTrash` show `/party-plan` on notepad and `/n/party-plan` elsewhere.
- [ ] **Step 2:** Run those files. Expected: FAIL.
- [ ] **Step 3: Implement.** Replace every hard-coded `/n/` and `/n` in the note pages with these helpers, including the prefix in front of the address box. On load, `history.replaceState` to `notePath(slug)` if the address differs. A reserved name shows `That name is reserved. Pick another`.
- [ ] **Step 4:** Run the full suite. Expected: all PASS.

### Task 3: Notepad's own name, unlock and lock

**Files:**
- Modify: `public/note.html`, `public/note.js`, `public/notes.html`, `public/notes.js`, `public/lib/lock.js`
- Test: `test/lock.test.mjs`, `test/notes-pages.test.mjs`

**Interfaces:**
- Produces: `showLockScreen({ onUnlock, site = 'daybook' })`. For `'notepad'`: heading `Notepad`, text `Enter the password to open private notes.`, link `Back to My notes` to `homePath()`.

- [ ] **Step 1: Write failing tests**: the lock screen's text for each site; note pages contain `Notepad` and no `Day<span>book</span>` or `· Daybook`; the missing-note page's `Unlock private notes` is a button that opens the lock screen instead of a link to `/`; My notes has `id="b-lock"` and `id="b-unlock"`, both hidden in the HTML.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3: Implement.** My notes asks `GET /api/owner`: unlocked shows Lock (`lockNow` with nothing pending); locked shows Unlock only if this browser lists a private note. Unlocking reloads the page. Messages that say `Unlock Daybook` say `Unlock private notes`.
- [ ] **Step 4:** Run the full suite. Expected: all PASS.

### Task 4: Moving a browser's notes across

**Files:**
- Create: `public/lib/move.js`, `public/lib/move-in.js`, `public/move.html`, `public/move.js`
- Modify: `public/note.js`, `public/notes.js` (first import is `move-in.js`), `public/lib/sites.js`, `vercel.json` (noindex on `/move.html`)
- Test: `test/move.test.mjs` (create)

**Interfaces:**
- Produces, in `sites.js`: `export const MOVE_ON = false`.
- Produces, in `move.js`:
  - `sendUnsent(storage, put: (slug, body) => Promise<number>): Promise<void>` saves each `note-unsent:` copy; on 409 repeats with `{force:true, snapshot:true}`; clears the unsent mark only on 200.
  - `pack(storage): { data: object, tooBig: {name, content}[] }` holds `my-notes`, `trash-notes`, `note-key:*`, `doc-outline|doc-full|doc-dark`, remaining unsent copies and `new-note-draft*`. The encoded data stays under 1,000,000 characters; texts that don't fit go in `tooBig`.
  - `unpack(storage, data): void` accepts only those keys, with string values and valid slugs. Lists merge by slug, newest first. Existing Notepad keys, texts and settings win.
  - `safePath(to): string` returns `to` when it matches `/^\/(?:(?:n|s)\/)?[A-Za-z0-9_-]*(?:\?name=[a-z0-9_-]+)?$/`, otherwise `/`.
  - `moveStep({ url, storage, session, on, newCode }): { go?: string, clean?: string }` decides what a notepad page does. The code is kept in session key `move-code`; storage key `moved-in` marks a finished move.

- [ ] **Step 1: Write failing tests**:
  - `pack` then `unpack` into empty storage gives equal lists, keys, settings and unsent copies; tasks, journal and outbox keys are never packed.
  - unpacking twice changes nothing; a Notepad copy or key already present is kept.
  - `sendUnsent`: 200 clears the mark; 409 forces with a snapshot; 401, 404 and 0 keep it; an empty copy with base `0` is not sent.
  - a 2,000,000-character unsent copy ends up in `tooBig`, not in `data`.
  - `moveStep`: `/` not moved, or any path with `?from=daybook` not moved -> `go` to `<daybook>/move.html?to=<path>&code=<code>`; another note path -> neither; already moved -> `clean` without `from`; `#moved=` with the right code -> unpacks, sets `moved-in`, `clean`; with a wrong or missing code -> storage unchanged, `clean`; storage that throws -> no `go`; `on: false` -> neither.
  - `safePath('//evil.example')`, `safePath('https://evil.example')`, `safePath('/\\evil')` are `/`.
- [ ] **Step 2:** Run `node --test test/move.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** `move-in.js` runs `moveStep` when `onNotepad()`; on `go` it calls `location.replace` and never resolves, so `/new` can't create a note first. On `clean` it uses `history.replaceState`. `move.js` (page) runs only on daybook and always returns to `otherSite('notepad')`, never to an address it was given. With `tooBig` texts it stops and shows `Some unsaved text is too large to move`, a Download button for each, and Continue.
- [ ] **Step 4:** Run the full suite. Expected: all PASS.
- [ ] **Step 5: Try both sites** with `npm run dev:local` in a browser: create, rename, share, delete and restore a note on notepad; unlock and lock there; tasks on daybook; `daybook.localhost:5178/n/old-note` still opens there.

### Task 5: The switch

Apply only after the owner has deployed Tasks 1-4 and `https://notepad.shahriyar.site/` serves My notes. Building and testing it locally beforehand is fine; keep it out of that first deploy as `docs/superpowers/plans/2026-12-25-split-notepad-switch.patch`.

**Files:**
- Modify: `vercel.json`, `public/lib/sites.js` (`MOVE_ON = true`), `README.md`
- Test: `test/sites.test.mjs`

- [ ] **Step 1: Write failing tests**: on the daybook host, 307 to `https://notepad.shahriyar.site`: `/n` and `/notes` -> `/?from=daybook`; `/n/:slug` and `/notes/:slug` -> `/n/:slug?from=daybook` (the page then shortens it, so reserved names work); `/new` -> `/new?from=daybook`; `/s/:id` -> `/s/:id`. `x.vercel.app` and notepad hosts don't redirect. `/move.html` and `/api/notes/x` on daybook don't redirect. `MOVE_ON` is true.
- [ ] **Step 2:** Run `node --test test/sites.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement**, and update the README: the two addresses, adding the domain in Vercel and DNS, the order of going live, separate locks, local addresses, link shapes.
- [ ] **Step 4:** Run the full suite. Expected: all PASS.
- [ ] **Step 5: Try the move locally**: with the switch off, make notes on daybook (one deleted, one with a password, one with unsaved text); turn it on, open an old link, and check that the note, list, Recently deleted, password rights and unsaved text are on notepad. Open `/n/OLD-NOTE/` and `/new?name=trip` from daybook too.
- [ ] **Step 6: After the second deploy**, check with `curl -sI` that `https://daybook.shahriyar.site/n/abc` is a 307 to notepad and `https://notepad.shahriyar.site/` is a 200.
