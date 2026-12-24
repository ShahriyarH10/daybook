# Split Daybook and Notepad

Approved in conversation on 2026-12-25. Items marked *(builder's call)* were settled while writing this up.

**Why.** Notes are a tool to share with friends; tasks and journal are a private planner. Each
should have its own address: `daybook.shahriyar.site` and `notepad.shahriyar.site/<name>`.

**Goals**
- Daybook keeps tasks, journal, classic view and the lock, with a link to Notepad.
- Notepad opens on My notes. A note lives at `/<name>`: random at first, renamable, as today.
- Notepad has its own name in the header and tab title. Tasks and journal can't be reached there.
- Every shared edit link and view-only link on daybook opens the same note on notepad.
- Each browser's list, Recently deleted, maker keys and view settings move over on its first visit.
  Unsaved edits are saved first.
- Reserved names (`new`, `n`, `s`, `api`...) are refused for new notes and renames. An existing note
  with such a name keeps working at `/n/<name>`.

**Non-goals.** Accounts, one unlock shared by both sites, changes to the editor or the database tables.

**Anti-goals.** A shared link that stops working. Text lost in the move. A crafted link that puts
text or list entries into someone's Notepad.

**Constraints**
- Browsers keep storage and the unlock cookie per site. Notepad needs its own unlock and Lock button;
  locking one site doesn't lock the other *(builder's call)*.
- Vercel serves existing files before rewrites, so `/` can only differ by site if there is no
  `public/index.html`. The Daybook page becomes `planner.html` *(builder's call)*.
- The notepad domain must be added in Vercel and DNS by the owner. Until then, notes keep working on daybook.

**Approaches**
1. *One project and database, two domains, routed by host.* (picked) One codebase and one deployment.
2. *Two projects sharing the database.* Duplicated API, password and lock code, and two deployments,
   for no visible difference.
3. *Only redirect to a path on the same site.* Doesn't give notes their own address.

**The move** *(builder's call)*
- An old daybook link redirects to notepad, marked as coming from daybook. A browser that hasn't moved
  goes once to a small page on daybook, which reads its storage and returns to notepad with the data
  in the part of the address that is never sent to a server.
- Notepad starts every move with a one-time code and ignores data that doesn't carry it back.
- Later visits through an old link look again, for text left in an old daybook tab. Only what hasn't arrived
  before is brought in, so notes taken off the list stay off.
- Unsaved edits are saved to the server from daybook. Edits it can't save (a note with a password, or one
  that changed elsewhere) are carried over; My notes marks them, and opening the note restores them.
  If Notepad has its own text for that note, both are kept: My notes offers daybook's as a download. Edits too large to carry are offered as a download before moving on.
- Nothing is deleted from daybook's storage by the move.

**Going live**
1. Deploy everything except the switch. Daybook behaves as before.
2. The owner adds the notepad domain; check that it serves notes.
3. Turn on the switch: the redirects from daybook, and the move.

Redirects are temporary (307), so browsers don't remember them if the switch has to be undone.
