// Imported first by the note pages: they start only once this browser's notes are here
import { moveStep } from './move.js';
import { MOVE_ON, onNotepad } from './sites.js';

if (globalThis.location && globalThis.history && onNotepad()) {
  const part = name => { try { return window[name]; } catch { return null; } };   // blocked storage throws here
  const { go, clean } = moveStep({ url: new URL(location.href), storage: part('localStorage'), session: part('sessionStorage'), on: MOVE_ON,
    newCode: () => crypto.randomUUID() });
  if (go) { location.replace(go); await new Promise(() => {}); }   // never continues: /new would make a note first
  if (clean) history.replaceState(null, '', clean);
}
