# Journal "Done today" list — design

## Why
I forget to look at my tasks when I write my journal, and the journal is mostly
where I write about what I got done. The journal panel should put that day's
finished tasks in front of me while I write.

## Goals
- The journal panel shows the tasks finished on the day being written.
- Clicking a task inserts its title into the entry at the cursor.

## Non-goals
- Editing or ticking tasks from the journal panel.
- Storing the list inside the saved entry.
- Back-filling tasks finished before this ships. They have no completion time.

## Anti-goals
- The entry text must never change unless I click to insert something.

## Approaches
- **A. A "Done today" list above the text box, click to insert (chosen).** It
  prompts without touching the entry. It costs a little panel space.
- B. Pre-fill blank entries with a list of finished tasks. It's zero effort, but
  it's in the way when unwanted and goes stale as tasks get finished later.
- C. Attach the list to the saved entry for later reading. It doesn't help while
  writing.

## Design
- **Data:** add `completed_at BIGINT` (nullable) to `tasks`, via
  `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at BIGINT;` in `schema.sql`.
- **API** (`api/tasks/[id].js`, `api/tasks.js`): when `done` goes false → true,
  set `completed_at = now`. When it goes true → false, set it to `NULL`. Return
  it as `completed` from `rowToTask`.
- **Client** (`public/index.html`): toggling done sets or clears `t.completed`
  locally too, so the offline cache and localStorage path stay correct.
- **Panel** (`openJournal`): above the textarea, a "Done today" chip list of
  tasks where `done` is true and the local date of `completed` equals the entry's
  day, for both today and past days. Each chip uses that task's category colour.
  Clicking a chip inserts `- <title>\n` at the cursor and updates the word count.
  When there are none, the panel shows one muted line: "Nothing ticked off yet".

## Left to the builder
- Exact chip styling, reusing the existing chip classes.
- Whether `classic.html` gets the same feature. My call: not in this change.
