// Changes waiting to be sent. Browser storage is the one copy, re-read on every use,
// so several open tabs share a single queue instead of overwriting each other's.
const KEY = 'daybook_outbox_v1';

export function makeOutbox(storage, locks = globalThis.navigator?.locks) {
  const overflow = [];   // only used when browser storage is full
  const stored = () => { try { const v = JSON.parse(storage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const write = list => {
    if (storage.getItem('daybook_locked') === '1') return true;   // locked: nothing private is saved
    try { storage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
  };
  return {
    size: () => stored().length + overflow.length,
    first: () => stored()[0] ?? overflow[0],
    push(op) { if (overflow.length || !write([...stored(), op])) overflow.push(op); },
    shift() { const list = stored(); if (list.length) { list.shift(); write(list); } else overflow.shift(); },
    update(fn) { const list = stored(); list.forEach(fn); write(list); overflow.forEach(fn); },
    // Runs fn while no other tab is sending, so nothing is sent twice
    alone: fn => locks ? locks.request('daybook-outbox', fn) : fn()
  };
}
