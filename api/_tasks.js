export function rowToTask(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    priority: row.priority,
    due: row.due ? row.due.toISOString().slice(0, 10) : '',
    notes: row.notes || '',
    done: row.done,
    created: Number(row.created_at),
    completed: row.completed_at == null ? null : Number(row.completed_at)
  };
}

// When a task becomes done, stamp it; when reopened, clear; otherwise keep.
export function nextCompletedAt(prevDone, nextDone, prevCompletedAt, now) {
  if (!prevDone && nextDone) return now;
  if (prevDone && !nextDone) return null;
  return prevCompletedAt;
}
