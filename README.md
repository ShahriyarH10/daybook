# Daybook and Notepad

Two sites from one project:

- **Daybook** (`daybook.shahriyar.site`): a private task organizer and journal.
- **Notepad** (`notepad.shahriyar.site/<name>`): notes you can share with friends.

Both use a Postgres
database on [Neon](https://neon.tech) and serverless API functions on
[Vercel](https://vercel.com).

## Who can see what

- **Tasks, journal and notes from before random addresses** open only with the owner's password.
- **New notes** need no sign-in. The address is the key: anyone who has or guesses the edit link
  can read, change or delete the note, unless it has a password. A note gets a random 8-character
  address, or a name its writer chooses (`/party-plan`) — chosen names are easy to guess.
- **Each site has its own lock.** The password is the same, but unlocking or locking one leaves the other
  as it was. Changing the password signs out both everywhere. Tasks and journal don't exist on notepad.
- **View-only links** (`/s/<id>`) show a note without allowing edits. They work even when the
  note has a password. "Reset read-only link" in the note's menu stops the old link and makes a new one.
- **Deleting** keeps a note for 30 days: restore it from "Recently deleted" on My notes, in the browser
  that deleted it. After that it is wiped, and a random link is never handed out again.
- **Passwords**: the first password on a note can only be set by the browser that made it (it holds a
  key the server stores only as a hash), or by you when unlocked. Notes made before this have no key.
- **Limits** for each visitor (by network): 30 new notes an hour, 300 saves in 10 minutes, and 50 MB a day of
  new text, images and history. You have no storage limit while unlocked. The numbers are in `api/_limits.js`.
- No page or API lists notes. "My notes" (notepad's home page) is a list kept in each person's browser, so
  clearing the browser loses it. It shows a note's first line only if the note is neither private nor has a password. A lost link can't be recovered by the person who lost it.
- Whoever runs the database can read everything in it.

## Project structure

```
api/            serverless functions (files starting with _ are shared helpers)
  owner.js        unlock, lock, status
  tasks*, journal*  owner only
  notes*, shared*   notes by edit address, and view-only notes
public/         pages: planner.html and classic.html (tasks), notes.html (My notes), note.html (editor),
                move.html (hands a browser's notes from daybook to notepad)
src/editor.js   editor source, bundled to public/vendor/editor.js
src/            sources of public/vendor (`npm run build:editor`, `npm run build:three`)
scripts/        hash-password.mjs, dev.mjs, routes.mjs (reads vercel.json as Vercel does)
schema.sql      database tables; safe to run again
vercel.json     addresses of both sites and security headers
```

## 1. Create the Neon database

1. Sign up / log in at [neon.tech](https://neon.tech) and create a new project.
2. Open the **SQL Editor** for your project and run the contents of `schema.sql`
   (this creates the tables, and is safe to run again after an update).
3. Go to **Connection Details** and copy the **pooled connection string**
   (it looks like `postgresql://user:password@ep-xxxx-pooler.region.aws.neon.tech/dbname?sslmode=require`).
   Using the pooled connection is important for serverless functions.

## 2. Choose the owner password

```bash
npm install
node scripts/hash-password.mjs
```

Type a password of at least 8 characters, not only numbers. The command prints a scrypt hash
for the `OWNER_PASSWORD_HASH` setting. Without that setting, tasks and journal stay locked.

After that, change the password with the key icon next to Lock. That signs out your other
devices, and the new password (stored hashed, in the database) replaces the one from Vercel.

If you forget it, run this in Neon's SQL Editor to go back to the Vercel password:

```sql
UPDATE owner_password SET hash = NULL, version = version + 1;
```

Don't delete the row instead: that would let devices you signed out earlier back in.

## 3. Deploy to Vercel

Run `schema.sql` before deploying an update. You can deploy via the Vercel dashboard or CLI.

### Option A — Vercel dashboard
1. Push this project to a GitHub repo.
2. In Vercel, click **Add New Project** and import the repo.
3. Before deploying, go to **Settings → Environment Variables** and add:
   - `DATABASE_URL` = the pooled connection string from Neon
   - `OWNER_PASSWORD_HASH` = the hash from step 2
4. Deploy.

### Option B — Vercel CLI
```bash
npm i -g vercel
cd daybook
vercel
# follow the prompts, then add the env var:
vercel env add DATABASE_URL
# paste your Neon pooled connection string when prompted
vercel env add OWNER_PASSWORD_HASH
# paste the hash from step 2
vercel --prod
```

### The two addresses

Both domains belong to the same Vercel project. To add notepad, open **Settings → Domains**, add
`notepad.shahriyar.site`, and create the DNS record Vercel shows. The host names are written in
`vercel.json`; change them there if you use other domains.

Notes used to live at `daybook.shahriyar.site/n/<name>`. Moving them takes two deploys, in this order:

1. Deploy with `MOVE_ON = false` in `public/lib/sites.js`. Notes keep working on daybook. Add the
   domain and check that `https://notepad.shahriyar.site/` opens My notes.
2. Apply the switch and deploy again:
   `git apply docs/superpowers/plans/2026-12-25-split-notepad-switch.patch`. Old edit and view-only links now
   go to notepad, and each browser's list, Recently deleted and unsaved text move over the first time it
   opens notepad's home page or an old link. Old links look again later, for text left in an old daybook tab.

## 4. Local development

```bash
npm install
npm run dev:local
npm test
```

`dev:local` serves both sites, at `http://daybook.localhost:5178` and `http://notepad.localhost:5178`, with a throwaway in-memory
database, and prints a test password. It never reads `.env`, and neither do the tests, so
neither can touch real data.

## Favicon

The favicon is served from `public/favicon.svg` (modern browsers),
with `favicon.ico`, `favicon-32.png`, and `apple-touch-icon.png` as
fallbacks for older browsers, Safari pinned tabs, and iOS home screen
icons. Vercel serves everything in `public/` from the site root, so
`/favicon.ico` etc. resolve correctly once deployed — no extra config
needed.

## Documents

Open `notepad.shahriyar.site` for My notes and `/new` for a new note. A new note gets a short random address like
`a7k39x2m` as soon as it opens, and saves automatically. The address is the note's title. To rename it, click
it in the top bar, type a name and press Enter; every earlier link keeps opening the note. You
can also choose the name up front, or open `/<name>` and click **Start a note here**.

Names the sites use themselves (`new`, `api`, `s` and a few more, listed in `public/lib/note-name.js`)
can't be chosen. An older note with such a name stays at `/n/<name>`.

- **Formatting**: text styles (title, headings), fonts, font size, bold, italic, underline,
  strikethrough, text color, highlight, superscript and subscript, alignment, clear formatting
- **Structure**: bulleted, numbered and checklist items with indenting, quotes, code blocks,
  horizontal lines, tables (add or delete rows and columns, merge, split, header row), links,
  and images (insert, paste or drop; resized before saving)
- **Markdown shortcuts** while typing: `# `, `- `, `1. `, `[ ] `, `> `, `---`
- **Outline** of the document's headings, word and character count, reading time
- **Find and replace** (⌘/Ctrl+H) and a keyboard shortcut list (⌘/Ctrl+/)
- **Version history**: a snapshot at most every 5 minutes (last 50), viewable and restorable
- **Conflict protection** between tabs and devices, and live refresh while idle
- **Sharing**: a read-only link (`/s/<id>`), the edit link, and an optional password
- **Download** as Word (.doc), PDF (print), HTML, Markdown or plain text
- **View**: page or full width, light or dark page, outline on or off

The editor is built on [TipTap](https://tiptap.dev). Its bundle is checked in at
`public/vendor/editor.js`; after changing `src/editor.js`, rebuild it with `npm run build:editor`.

Notes written before
the rich-text editor are converted from plain text or Markdown when they are opened.
