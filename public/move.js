// On daybook: saves unsent text, then hands this browser's notes to notepad
import { arrivalMark, markOffered, moveTarget, newlyTooBig, pack, putNote, sendUnsent } from '/lib/move.js';
import { downloadText } from '/lib/spare-texts.js';

const $ = id => document.getElementById(id);
const target = moveTarget(new URL(location.href));

async function run() {
  let packed = { data: {}, tooBig: [] };
  try { await sendUnsent(localStorage, putNote); packed = pack(localStorage); packed.tooBig = newlyTooBig(localStorage, packed.tooBig); } catch (err) { console.error(err); }
  const go = () => location.replace(target + arrivalMark(new URLSearchParams(location.search).get('code'), packed.data));
  if (!packed.tooBig.length) return go();
  $('title').textContent = 'Some unsaved text is too large to move';
  $('list').replaceChildren(...packed.tooBig.map(({ name, content }) => {
    const li = document.createElement('li'), label = document.createElement('span'), b = document.createElement('button');
    label.textContent = name; b.textContent = 'Download';
    b.onclick = () => downloadText(name, content);
    li.append(label, b);
    return li;
  }));
  $('big').hidden = $('go').hidden = false;
  $('go').onclick = () => { markOffered(localStorage, packed.tooBig); go(); };
}
if (target) run(); else location.replace('/');
