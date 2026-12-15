// Helpers for the journal's "Done today" row. Pure: no DOM access.

const pad = n => String(n).padStart(2, '0');

/** Local calendar day ('YYYY-MM-DD') of a ms timestamp, same format as todayISO(). */
export function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Tasks completed on `day` (local), oldest completion first. Tasks without a completion time are skipped. */
export function doneOnDay(tasks, day) {
  return tasks
    .filter(t => t.done && t.completed != null && localDay(t.completed) === day)
    .sort((a, b) => a.completed - b.completed);
}

/** Insert "- title\n" at pos, starting a new line first if pos is mid-line. */
export function insertLine(text, pos, title) {
  const lead = pos > 0 && text[pos - 1] !== '\n' ? '\n' : '';
  const ins = `${lead}- ${title}\n`;
  return { text: text.slice(0, pos) + ins + text.slice(pos), pos: pos + ins.length };
}
