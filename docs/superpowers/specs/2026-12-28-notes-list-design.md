# An easier notes list

Approved in conversation on 2026-12-28.

**Why.** Finding the right note is slow: most are called something like `/a7k39x2m`, there is no
search, and the buttons on every row are louder than the notes.

**Goals**
- Each row shows the note's link name (still its title, as decided on 2026-12-18) with the first line
  of its text underneath as a hint.
- Search filters while typing, by link name and first line.
- Rows are grouped by date. The whole row opens the note.
- Copy link and Remove from list move into a menu on the row. Removing can be undone.
- The "only in this browser" warning is one line below the list. Recently deleted is closed, with a count.
- Colours and fonts stay as they are, so the list matches the editor.

**Non-goals.** Searching the full text. Listing notes on the server. Folders, pins, sorting choices.

**Anti-goals.** A first line shown for a private or password-protected note, or for one whose state
isn't known.

**Constraints**
- First lines come from the copy this browser already keeps. A note only ever opened here has none.
- Lists made before this don't say which notes have a password. The page asks once per note, without
  the owner's cookie, whether it opens freely; until then no first line is shown.

**Approaches**
1. *Quieter rows with first line, search and date groups.* (picked)
2. *Restyle the rows only.* Random names stay unreadable; rejected.
3. *A grid of preview cards.* Shows more text to onlookers and fits fewer notes; rejected.
