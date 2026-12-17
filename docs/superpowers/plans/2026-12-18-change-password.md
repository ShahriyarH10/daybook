# Change Owner Password Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner change the Daybook password from either task page.

**Architecture:** An `owner_password` row overrides `OWNER_PASSWORD_HASH`; its `version` is part of the cookie signing key. `PUT /api/owner` does the change with a compare-and-set on `version`.

**Tech Stack:** Vercel functions, Neon Postgres, plain HTML/JS, `node --test`, PGlite, jsdom. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-18-change-password-design.md`

## Global Constraints

- Tests and local runs use PGlite only. No `.env`, live database, merge or push until the owner says so.
- New password: at least 8 characters, not only numbers.
- Wrong current passwords share `WRONG_PW` (10 per 15 minutes) with unlocking.
- No row in `owner_password` means cookies are signed exactly as today.

## Review Focus

1. A missed `await` on the now-async owner check would fail open: every private endpoint is tested without a cookie.
2. A reset (`hash = NULL, version = version + 1`) must not revive cookies from before the change.
3. Two changes at once: exactly one wins.
4. Database error during the owner check: 503, no data.
5. A private and a missing note must do the same database work for a forged cookie, or timing reveals the note.

---

### Task 1: Server

**Files:** Create `api/_password.js`, `test/change-password.test.mjs`. Modify `schema.sql`, `api/_auth.js`, `api/owner.js`, the four tasks/journal handlers, `api/notes/[slug].js`, `scripts/hash-password.mjs`, `test/owner.test.mjs`, `README.md`.

**Interfaces (produces):**
- `passwordProblem(pw): string | null` in `_password.js`.
- `ownerState(): Promise<{ hash, version } | null>`, `tokenValid(req, state): boolean`, `isOwner(req): Promise<boolean>`, `requireOwner(req, res): Promise<boolean>` in `_auth.js`.
- `PUT /api/owner { current, next }`: 204 + new cookie; 400 `{ error }` rule broken; 401 locked; 403 wrong current; 409 changed elsewhere; 429 limited.

- [ ] Write `test/change-password.test.mjs` for the API contract and Review Focus 1-5; run it, expect FAIL.
- [ ] Implement; run `npm test`, expect all pass.
- [ ] Document the change and the reset command in the README. Commit.

### Task 2: Dialog and buttons

**Files:** Create `public/lib/change-password.js`, `test/change-password-ui.test.mjs`. Modify `public/index.html`, `public/classic.html`.

**Interfaces:** Consumes `PUT /api/owner`, `showLockScreen` from `lock.js`. Produces `showChangePassword({ notify, onLocked }): void`.

- [ ] Write jsdom tests: mismatch sends nothing; 204 closes and notifies; 400 shows the server's message; 403, 429, 409, network failure show their message and keep the dialog; 401 closes and calls `onLocked`; both pages have the button. Run, expect FAIL.
- [ ] Implement dialog; add key buttons `b-password` (both pages) and `m-password` (classic mobile). Run `npm test`, expect all pass.
- [ ] Try it in a real browser on `npm run dev:local`, desktop and phone width. Commit.
