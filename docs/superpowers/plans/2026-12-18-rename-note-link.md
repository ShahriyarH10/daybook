# Rename a note's link Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Editing the `/n/` part of a note renames that same note, and its earlier links keep working.

**Architecture:** `notes.slug` stays the permanent key. A new `notes.name` column holds the current name, and a new `note_names` table maps every chosen name to its note. The API resolves a name to the row and always answers with the current address (`name || slug`); the page moves itself there.

**Tech Stack:** Vercel functions, Postgres (PGlite in tests), vanilla JS, `node --test`.

**Spec:** docs/superpowers/specs/2026-12-18-rename-note-link-design.md

## Global Constraints

- No commits: leave changes in the working tree for the owner to review.
- Schema changes are additive and safe to re-run.
- Notes keep opening if the code runs before `schema.sql` is re-run (Postgres error `42P01`).
- Download file names stay based on the first line of text.

## Review Focus

- Old link to a password note, no password given: 401 with no new name in the response.
- Old link to a private note, not unlocked: the same 404 as a missing note.
- Someone creates a new note at a name another note used to have: 409.
- A tab still open on the old link keeps saving into the same note.
- Unsent text stored in the browser under the old link survives the move to the new one.

---

### Task 1: Server: names that point at a note

**Files:**
- Modify: `schema.sql`, `api/_notes.js`, `api/_limits.js`, `api/notes.js`, `api/notes/[slug].js`
- Test: `test/notes-rename.test.mjs` (create)

**Interfaces:**
- Produces: `PUT /api/notes/:address` with body `{ rename: string }` -> 200 note JSON whose `slug` is the new name; 400 `{error:'Invalid note name'}`; 409 `{error:'That name is taken', taken:true}`; 429.
- Produces: `rowToNote(row).slug === row.name || row.slug`.
- Produces: `RENAME = ['rename', 30, 60 * 60_000]` in `_limits.js`.

- [ ] **Step 1: Write failing tests**, one per line: rename keeps text, history, password, share id and leaves one row; original random link and every intermediate name return the current `slug`; save through an old link lands in the note; rename to another note's slug, current name, or former name is 409 and changes nothing; creating at a former name is 409; renaming back to an own former name is 200; invalid and random-shaped names are 400; password note: rename without password 401, old-link GET without password 401 and body has no `slug`; private note: rename by non-owner 404, old link by non-owner 404, owner rename stays private; delete through an old link removes the note and frees its names; 31st rename in an hour 429; cross-site rename 403; with `note_names` and `notes.name` dropped, GET and named/random create still work.
- [ ] **Step 2:** Run `node --test test/notes-rename.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Schema: `ALTER TABLE notes ADD COLUMN IF NOT EXISTS name TEXT` and `note_names (name TEXT PRIMARY KEY, slug TEXT NOT NULL REFERENCES notes(slug) ON DELETE CASCADE)`. In `_notes.js`: `findNote(sql, address): Promise<row|undefined>` resolving `note_names.name` first, then `notes.slug`, with the `42P01` fallback. Rename is one statement: claim the name in `note_names` (no-op if it is already this note's, no row if it is anyone else's) and set `notes.name` from the claim. A chosen-name create also claims its name in the same statement; unique violation `23505` -> 409. All history/update/delete queries use `row.slug`.
- [ ] **Step 4:** Run `npm test`. Expected: all PASS.

### Task 2: Page: the link is the title, editing it renames

**Files:**
- Modify: `public/note.js`, `public/note.html`, `public/notes.js`, `public/lib/note-copy.js`, `README.md`
- Test: `test/note-copy.test.mjs`, `test/notes-pages.test.mjs`

**Interfaces:**
- Consumes: Task 1's `PUT {rename}` and `note.slug` as current address.
- Produces: `moveCopy(storage, from: string, to: string): void` in `note-copy.js`, moving `note:` and `note-unsent:` keys.

- [ ] **Step 1: Write failing tests**: `moveCopy` carries an unsent copy to the new address and leaves nothing under the old one; `renderNotes` shows `/n/party-plan` for `{slug:'party-plan', title:'Buy cake'}` and renders markup in a slug as text; `note.js` no longer contains `Copy it there`.
- [ ] **Step 2:** Run both test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `adopt(address)` in `note.js` moves local copy, `pw:` session key and My notes entry, sets `slug`, `history.replaceState`; called after GET (before the unsent check), after PUT, and after live refresh. `changeAddress` for a saved note saves pending text, sends `{rename}`, toasts `Renamed. The old link still works` or `/n/<name> is taken. Pick another name`. Hide `#doc-title` in the editable view; tab title, My notes and Recent notes show the address. Update the README's Documents section.
- [ ] **Step 4:** Run `npm test`. Expected: all PASS.

### Task 3: Try it in a real browser

- [ ] **Step 1:** `npm run dev:local`; create a note, rename it, open the old link, try a taken name, check My notes, check a password note.
- [ ] **Step 2:** Fix anything found (test first) and re-run `npm test`.
