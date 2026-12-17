# Share notes with friends, lock the rest: design

## Why
I want friends to use the notes part of Daybook. Their notes must stay separate
from each other's and from mine, and nobody but me should reach my tasks,
journal or existing notes.

## Goals
- Friends can create and use notes with no sign-in.
- Tasks, journal and all notes that exist today open only with my password.
- A note can't be found by guessing, listing or stumbling on its address.

## Non-goals
- Friend accounts, or recovering a note whose link is lost.
- Sharing tasks or the journal.
- Hiding notes from whoever runs the database.

## Anti-goals
- Any error or missing setting that leaves private data open.
- Losing an unsent task or journal change because the app was locked.

## Approaches
- **A. Separate notes site with its own database.** Strongest separation, but a
  second site to set up. Recommended, not chosen.
- **B. One site, with tasks and journal behind a password (chosen).** One site to
  run. My data and friends' notes share a database and a web address, so the
  server checks and the safe display of notes matter more.
- C. Accounts for everyone. Ruled out: no sign-in wanted.

## Design

### What people see
| Address | Friend | Me, unlocked |
|---|---|---|
| `/`, `/classic.html` | Password page with a link to Notes | Daybook as today |
| `/n` | "My notes" for this browser, and New note | Same |
| `/n/<long random link>` | Opens and edits that note | Same |
| `/n/<existing note>` | "Doesn't exist or is private" | Opens as today |
| `/s/<id>` | View only | View only |

- The Daybook logo on note pages goes to My notes, not to tasks.
- The editable address box is removed. The note's title names it in the list.
- My notes lists every note made or opened in that browser, not just the last 8.
  It tells people to save their links, because clearing the browser loses the list.

### My password
- At least 12 characters. A local command turns it into a scrypt hash, which goes
  in the `OWNER_PASSWORD_HASH` setting. The password itself is never stored.
- If the setting is missing, private data stays locked (fail closed).
- Unlocking sets a signed, expiring cookie: HttpOnly, Secure, SameSite=Lax, 30 days.
  Its signing key comes from the hash, so changing the password locks every device.
- Every tasks and journal request checks the cookie on the server, before any query.
- Requests that change data must come from the site's own origin.

### Locking and the browser copy
- A "locked" answer (401) keeps queued changes and shows the password page. Today
  the queue discards a change on any 4xx, so both task pages need this fix.
- While locked, the pages don't show tasks or journal saved in the browser.
- A Lock button sends unsent changes, then clears the saved tasks and journal and
  the cookie. If changes can't be sent, it warns before clearing them.

### Notes
- The server creates addresses from 16 random bytes, written as 32 hex characters.
  Saving to an address that doesn't exist returns "not found" instead of creating it.
- A note is created on its first save, so opening New note leaves nothing behind.
- `notes` gains `owner_only BOOLEAN NOT NULL DEFAULT TRUE`, so every existing note
  becomes private. New notes are explicitly saved with `FALSE`.
- Private and missing notes give the same answer to anyone who isn't unlocked.
- No endpoint lists notes. View-only answers never include the edit address.
- Note passwords stay. As today, a view-only link works without the password.
- Existing view-only links keep working. Existing edit links stop working for others.

### Protection against abuse
- Per-visitor limits, counted in the database: 10 wrong passwords per 15 minutes
  (my password and note passwords), and 30 new notes per hour.
- Visitor addresses are stored only as keyed hashes and deleted within a day.
- The 4 MB note limit stays.

### Safe display
- I may open a friend's note while unlocked, so a note must never run code. Content
  goes only through the editor's allowed formatting; dangerous links and markup are
  dropped. Tests cover this for notes, view-only pages and history.
- Headers: `Referrer-Policy: no-referrer` (links are secrets), `nosniff`, no framing,
  and `noindex` on note pages.

## Rollout
1. Back up the database.
2. Try the change on a copy of the data.
3. Set the password hash, update the live database, then deploy.
4. Check the live site from a private window before sending links.

Live steps happen only with my go-ahead.

## Tests
- No cookie, or a forged or expired one: every tasks and journal action is refused.
- Missing password setting: still refused.
- Existing notes: read, save, delete and history are refused without the cookie.
- Unknown addresses never create notes; view-only links can't edit.
- Limits trigger. Queued changes survive locking and unlocking.
- Malicious note content doesn't run.

## Left to the builder
- Wording and styling, matching the current pages.
- File layout for the shared server checks.
