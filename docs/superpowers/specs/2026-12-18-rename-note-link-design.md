# Rename a note's link

Approved in conversation on 2026-12-18.

**Why.** A random link is fine to copy and keep, but hard to remember. Whoever wants one they
can remember should be able to change that part to a familiar name.

**Goals**
- A new note gets a random link, as today. That link is also its title.
- Editing the link in the top bar renames the same note: same text, history and password.
- Every earlier link keeps working and lands on the current one.
- A taken name is refused and nothing changes.
- The top bar, My notes, Recent notes and the browser tab show the link name. The first line
  of the text is no longer a title.

**Non-goals.** Listing or removing a note's old names. Changing view-only links.

**Anti-goals.** An old link that stops working. An old link that reveals the new name of a note
the visitor couldn't open anyway (private, or password not given). A rename that leaves a second copy.

**Constraints**
- Anyone who can edit the note can rename it; a note's password applies.
- Downloaded files stay named from the first line, so they don't give away the edit link.
- The live site must keep opening notes if the code is deployed before `schema.sql` is re-run.

**Approaches**
1. *Change the note's primary key and keep a redirect table.* One address per row, but it
   rewrites the key that version history hangs off and needs a constraint migration.
2. *Keep the key, add a current name and a table of names pointing at it.* (picked) Old links
   work by construction, and the migration only adds things.
3. *Copy to the new name.* What the app does today. Two notes that drift apart; rejected.

**Left to the builder.** Endpoint shape, rate limit, local-storage handling.
