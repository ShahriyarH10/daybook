# Journal "Done today" List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the tasks finished on the journal entry's day above the journal text box, and insert a task into the entry when you click it.

**Architecture:** Tasks gain a nullable `completed_at` (ms epoch), which the API sets when a task becomes done and clears when it's reopened. Pure helpers hold the decisions: `nextCompletedAt` on the server and `doneOnDay` / `insertLine` in a small browser ES module. Both are unit-tested with `node:test`. `openJournal` in `public/index.html` renders the chip row from those helpers.

**Tech Stack:** Vanilla JS ES modules, Vercel serverless functions, Neon Postgres (`@neondatabase/serverless`), Node's built-in `node:test` (Node 26; no new dependencies).

**Spec:** `docs/superpowers/specs/2026-12-16-journal-done-today-design.md`

## Global Constraints

- The entry text changes only when the user clicks a chip.
- Day matching uses the browser's **local** calendar day (`YYYY-MM-DD`, the same format as `todayISO()`).
- The inserted text is exactly `- <title>\n`.
- The empty-state copy is exactly `Nothing ticked off yet`.
- The row heading is exactly `Done today`.
- No back-fill: tasks with `completed` null never appear.
- `classic.html` is out of scope.
- No new npm dependencies.

## Review Focus

- **Editing a finished task's title or notes:** a PATCH without `done` must keep the existing `completed_at` (test `keeps completed_at when done unchanged`, Task 1).
- **Reopen then re-complete:** the task moves to the day it was re-completed (test `re-completion stamps new time`, Task 1).
- **Finished at 23:30 local:** it shows on that local day, not the UTC day (test `uses local day near midnight`, Task 2).
- **Legacy done tasks with no `completed`:** they're excluded and nothing crashes (test `skips done tasks without completed`, Task 2).
- **Titles containing `<`, `&` or quotes:** the chip renders them as text through `esc()`, and the inserted text is the raw title (manual check, Task 2 Step 6).

---

### Task 1: Record completion time on the server

**Files:**
- Modify: `schema.sql`
- Create: `api/_tasks.js` (shared `rowToTask`, `nextCompletedAt`)
- Modify: `api/tasks.js`, `api/tasks/[id].js` (import from `_tasks.js` and delete their local `rowToTask`)
- Create: `test/tasks.test.mjs`
- Modify: `package.json` (add script `"test": "node --test test/"`)

**Interfaces:**
- Produces: `nextCompletedAt(prevDone: boolean, nextDone: boolean, prevCompletedAt: number|null, now: number) -> number|null`
- Produces: `rowToTask(row) -> { id, title, category, priority, due, notes, done, created, completed: number|null }`. Here `completed` is `Number(row.completed_at)`, or `null` when the column is null.
- API JSON for tasks now includes `completed`.

- [ ] **Step 1: Write the failing tests** in `test/tasks.test.mjs`, importing from `../api/_tasks.js`:

```js
test('stamps now when task becomes done', () => assert.equal(nextCompletedAt(false, true, null, 1000), 1000));
test('clears when task is reopened',      () => assert.equal(nextCompletedAt(true, false, 500, 1000), null));
test('keeps completed_at when done unchanged', () => {
  assert.equal(nextCompletedAt(true, true, 500, 1000), 500);
  assert.equal(nextCompletedAt(false, false, null, 1000), null);
});
test('re-completion stamps new time', () => {
  const reopened = nextCompletedAt(true, false, 500, 900);
  assert.equal(nextCompletedAt(false, true, reopened, 2000), 2000);
});
test('rowToTask maps completed_at', () => {
  const base = { id: 'a', title: 't', category: 'work', priority: 'low', due: null, notes: '', done: true, created_at: '1' };
  assert.equal(rowToTask({ ...base, completed_at: '1700' }).completed, 1700);
  assert.equal(rowToTask({ ...base, completed_at: null }).completed, null);
});
```

- [ ] **Step 2: Run `npm test`.** Expected: FAIL, because `api/_tasks.js` doesn't exist.

- [ ] **Step 3: Implement `api/_tasks.js`.** Move `rowToTask` here unchanged and add the `completed` field. `nextCompletedAt` returns `now` on false→true, `null` on true→false, and otherwise `prevCompletedAt`. The file has no DB import, so the tests stay offline.

- [ ] **Step 4: Run `npm test`.** Expected: all 5 tests pass.

- [ ] **Step 5: Wire up the API and the schema.**
  - In `schema.sql`, append `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at BIGINT;`.
  - In `api/tasks/[id].js` PATCH, compute `completed_at = nextCompletedAt(current.done, done, current.completed_at === null ? null : Number(current.completed_at), Date.now())` and add it to the `UPDATE ... SET`.
  - In `api/tasks.js` POST, insert `completed_at` as `done ? Date.now() : null`.
  - Both files import `rowToTask` from `./_tasks.js` or `../_tasks.js`.

- [ ] **Step 6: Verify.**
  - `npm test` passes.
  - `node --check api/tasks.js && node --check "api/tasks/[id].js"` exits 0.

- [ ] **Step 7: Commit** `schema.sql api/_tasks.js api/tasks.js "api/tasks/[id].js" test/tasks.test.mjs package.json` with the message "Record when tasks are completed".

### Task 2: "Done today" row in the journal panel

**Files:**
- Create: `public/lib/done-today.js`
- Create: `test/done-today.test.mjs`
- Modify: `public/index.html` (`openJournal` around line 577; the toggle handler around line 541; a few CSS lines next to `.panel`)

**Interfaces:**
- Consumes: the task field `completed: number|null` from Task 1.
- Produces: `localDay(ms: number) -> 'YYYY-MM-DD'`. It uses local time, like `todayISO()`.
- Produces: `doneOnDay(tasks: Task[], day: string) -> Task[]`. It returns tasks where `done && completed != null && localDay(completed) === day`, oldest completion first.
- Produces: `insertLine(text: string, pos: number, title: string) -> { text: string, pos: number }`. It inserts `- ${title}\n` at `pos`. If `pos > 0` and the character before `pos` isn't `\n`, it puts a `\n` first. The returned `pos` is just after the inserted text.

- [ ] **Step 1: Write the failing tests** in `test/done-today.test.mjs`, importing from `../public/lib/done-today.js`:

```js
const at = (y, m, d, h, min) => new Date(y, m - 1, d, h, min).getTime(); // local time
test('returns tasks finished that day, oldest first', () => {
  const ts = [{ id: 'b', done: true, completed: at(2026,12,16,15,0) },
              { id: 'a', done: true, completed: at(2026,12,16,9,0) },
              { id: 'c', done: true, completed: at(2026,12,15,9,0) },
              { id: 'd', done: false, completed: null }];
  assert.deepEqual(doneOnDay(ts, '2026-12-16').map(t => t.id), ['a', 'b']);
});
test('uses local day near midnight', () =>
  assert.equal(localDay(at(2026,12,16,23,30)), '2026-12-16'));
test('skips done tasks without completed', () =>
  assert.deepEqual(doneOnDay([{ id: 'x', done: true, completed: null }, { id: 'y', done: true }], '2026-12-16'), []));
test('insertLine at start', () =>
  assert.deepEqual(insertLine('', 0, 'Essay'), { text: '- Essay\n', pos: 8 }));
test('insertLine mid-line adds newline first', () =>
  assert.deepEqual(insertLine('Today was', 9, 'Essay'), { text: 'Today was\n- Essay\n', pos: 18 }));
test('insertLine keeps text after cursor', () =>
  assert.deepEqual(insertLine('a\nb', 2, 'X'), { text: 'a\n- X\nb', pos: 6 }));
```

- [ ] **Step 2: Run `npm test`.** Expected: the new tests fail because the module is missing. The Task 1 tests still pass.

- [ ] **Step 3: Implement `public/lib/done-today.js`** with the three exports. It's a plain ES module with no DOM access.

- [ ] **Step 4: Run `npm test`.** Expected: all tests pass.

- [ ] **Step 5: Wire up `public/index.html`.**
  - Add `import { doneOnDay, insertLine } from '/lib/done-today.js';` at the top of the module script (line 203).
  - In the toggle handler (line 541), after `t.done = !t.done`, set `t.completed = t.done ? Date.now() : null`. The server stamps its own time; this keeps the local copy and localStorage correct until the next load.
  - In `openJournal`, between the `<h2>` and the `<textarea>`, render `<div class="j-done">` containing the label `Done today`. Under it, show one `<button class="chip" data-title="…" style="color:<category color>">` per task from `doneOnDay(tasks, day)`, with the title passed through `esc()`. If there are none, show `<span class="muted">Nothing ticked off yet</span>`.
  - For the category colour, use `CATS[normCat(t.category)].color`.
  - On chip click, set `txt.value` / `txt.setSelectionRange` from `insertLine(txt.value, txt.selectionStart, title)`, focus the text box, and run the same word-count update as `txt.oninput`. Take the title from the task object, not the escaped attribute.
  - CSS: `.j-done` is a wrapping flex row with a small gap and bottom margin. Reuse the existing `.chip` style and make it clickable with `cursor: pointer`.

- [ ] **Step 6: Verify in the browser** (`vercel dev`, after running the Step 5 `ALTER TABLE` from Task 1 on the database).
  1. Create a task titled `Read <ch. 3> & notes`, complete it, and press `j`. The chip shows that title literally.
  2. Put the cursor mid-sentence in the entry and click the chip. The text gets a newline, then `- Read <ch. 3> & notes`, and the word count updates.
  3. Reopen the task, then open the journal again. The chip is gone.
  4. Open yesterday's entry. It shows `Nothing ticked off yet` (or yesterday's tasks).
  5. Edit the title of a done task, then reopen the journal. It still appears under today.

- [ ] **Step 7: Commit** `public/lib/done-today.js test/done-today.test.mjs public/index.html` with the message "Show Done today tasks in the journal panel".
