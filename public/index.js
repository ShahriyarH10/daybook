import * as THREE from '/vendor/three.js';
import { OrbitControls, CSS2DRenderer, CSS2DObject, EffectComposer, RenderPass, UnrealBloomPass } from '/vendor/three.js';
import { doneOnDay, insertLine } from '/lib/done-today.js';
import { outboxAction, ownerState, showLockScreen, lockNow, lockWithOtherTabs, isLockedHere, answerUnsaved } from '/lib/lock.js';
import { makeOutbox } from '/lib/outbox.js';
import { showChangePassword } from '/lib/change-password.js';

/* ═════════ data layer (same API + localStorage as classic) ═════════ */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + Date.now() + Math.random().toString(36).slice(2, 6);
const API = '/api/tasks', JAPI = '/api/journal', LS = 'daybook_tasks_v1', LSJ = 'daybook_journal_v1';
let tasks = [], journal = [];
const load = k => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } };
const saveLS = () => { if (isLockedHere()) return; try { localStorage.setItem(LS, JSON.stringify(tasks)); localStorage.setItem(LSJ, JSON.stringify(journal)); } catch {} };
/* Writes go through a persistent outbox: queued in localStorage, sent in order,
   and kept for retry on network/5xx errors so nothing is silently lost. */
const outbox = makeOutbox(localStorage);
let flushing = null, warned = false;
const req = (url, method, body) => { outbox.push({ url, method, body }); return flush(); };
function flush() {
  return flushing ??= outbox.alone(async () => {
    while (outbox.size()) {
      const op = outbox.first();
      let r;
      try { r = await fetch(op.url, { method: op.method, headers: { 'Content-Type': 'application/json' }, body: op.body && JSON.stringify(op.body) }); }
      catch { r = null; }
      const next = outboxAction(r && r.status);
      if (next === 'locked') { showLockScreen({ onUnlock: flush }); return false; }   // keep queued until unlocked
      if (next === 'retry') {   // transient: keep queued, retry later
        if (!warned) { warned = true; toast('Offline. Changes are kept on this device and will sync'); }
        return false;
      }
      outbox.shift();
      if (next === 'drop') { console.error('Save rejected', op, r.status); toast('A change was rejected by the server'); }
      if (r.ok && op.method === 'POST' && op.url === JAPI) {
        // Server may merge into an existing entry for that date — adopt its id.
        const e = await r.json().catch(() => null);
        if (e && e.id !== op.body.id) {
          const j = journal.find(x => x.id === op.body.id); if (j) j.id = e.id;
          outbox.update(o => { if (o.url === `${JAPI}/${op.body.id}`) o.url = `${JAPI}/${e.id}`; });
          saveLS(); sync();
        }
      }
    }
    if (warned) { warned = false; toast('All changes synced'); }
    return true;
  }).finally(() => { flushing = null; });
}
addEventListener('online', flush);
setInterval(() => outbox.size() && flush(), 30000);

const CATS = {
  academics: { label: 'Academics', color: '#7FA3C8' },
  work:      { label: 'Work',      color: '#E2B55A' },
  personal:  { label: 'Personal',  color: '#9DB58C' },
  coding:    { label: 'Coding',    color: '#B892C9' },
  other:     { label: 'Other',     color: '#C9BFB0' },
};
const JCOLOR = '#E8743F';
const normCat = c => { c = (c || 'other').toLowerCase().trim(); return Object.hasOwn(CATS, c) ? c : 'other'; };
const normPri = p => (p || 'medium').toLowerCase().trim();
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const isOv = t => t.due && !t.done && t.due < todayISO();
const isTd = t => t.due && !t.done && t.due === todayISO();
const fmt = s => s ? new Date(s.slice(0,10) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';

/* ═════════ three.js scene ═════════ */
const stage = $('stage');
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x0b0a10, 0.0009);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 2000);
camera.position.set(0, 420, 900);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
stage.appendChild(renderer.domElement);
const labelR = new CSS2DRenderer();
labelR.setSize(innerWidth, innerHeight);
labelR.domElement.id = 'labels';
document.body.appendChild(labelR.domElement);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.6, 0.6, 0.15);
composer.addPass(bloom);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.06;
controls.autoRotate = true; controls.autoRotateSpeed = 0.35;
controls.minDistance = 40; controls.maxDistance = 1100;

scene.add(new THREE.AmbientLight(0xffffff, 0.35));
const keyLight = new THREE.PointLight(0xffb48a, 3, 0, 0); scene.add(keyLight);

/* starfield + drifting dust */
function makeStars(n, spread, size, color) {
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) p[i] = (Math.random() - 0.5) * spread;
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ size, color, transparent: true, opacity: 0.8, depthWrite: false, sizeAttenuation: true }));
}
const stars = makeStars(2500, 2400, 1.6, 0xffffff); scene.add(stars);
const dust = makeStars(600, 700, 2.4, 0xc9bfb0); dust.material.opacity = 0.25; scene.add(dust);

/* glow sprite texture */
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();

/* ═════════ graph model ═════════ */
const nodes = new Map();   // id -> node
const links = [];          // {a,b,line,pulses}
const pickables = [];
const root = new THREE.Group(); scene.add(root);
const clock = new THREE.Clock();

function makeNode({ id, kind, color, radius, label, labelClass, data }) {
  const group = new THREE.Group();
  const col = new THREE.Color(color);
  const mat = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: kind === 'core' ? 1.4 : 0.55, roughness: 0.35, metalness: 0.2, transparent: true });
  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, kind === 'task' ? 2 : 4), mat);
  group.add(mesh);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.setScalar(radius * 5); group.add(halo);
  if (kind !== 'task') {   // orbit ring
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.7, radius * 0.04, 8, 80), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.5 }));
    ring.rotation.x = Math.PI / 2.4; group.add(ring); group.userData.ring = ring;
  }
  const el = document.createElement('div');
  el.className = 'lbl ' + labelClass; el.innerHTML = label; el.style.setProperty('--c', color);
  el.addEventListener('click', e => { e.stopPropagation(); select(id); });
  const lbl = new CSS2DObject(el); group.add(lbl);
  group.scale.setScalar(0.001);
  mesh.userData.id = id; pickables.push(mesh);
  root.add(group);
  const node = { id, kind, group, mesh, halo, el, lbl, color: col, radius, data, target: new THREE.Vector3(), pos: group.position, born: clock.elapsedTime, phase: Math.random() * 6.28, scale: 0.001, dying: false };
  nodes.set(id, node);
  return node;
}

function makeLink(a, b, color) {
  const pts = 24, geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts * 3), 3));
  geo.setDrawRange(0, 0);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
  root.add(line);
  const pulse = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  pulse.scale.setScalar(b.kind === 'task' ? 7 : 14); root.add(pulse);
  const l = { a, b, line, pulse, pts, t: Math.random(), speed: 0.15 + Math.random() * 0.2, born: clock.elapsedTime };
  links.push(l); return l;
}
const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
function setCurve(a, b) {
  curve.v0.copy(a); curve.v2.copy(b);
  curve.v1.copy(a).add(b).multiplyScalar(0.5);
  curve.v1.y += a.distanceTo(b) * 0.18;
}

/* ═════════ layout: core → hubs (ring) → tasks (fibonacci shell) ═════════ */
const CORE = 'core', JHUB = 'hub:journal';
function fib(i, n, r) {
  const y = 1 - (i + 0.5) / n * 2, rad = Math.sqrt(1 - y * y), th = i * 2.39996;
  return new THREE.Vector3(Math.cos(th) * rad * r, y * r, Math.sin(th) * rad * r);
}
function sync() {
  if (!nodes.has(CORE)) makeNode({ id: CORE, kind: 'core', color: '#E8743F', radius: 22, label: 'Daybook', labelClass: 'lbl-core' });
  const hubIds = [...Object.keys(CATS).map(c => 'hub:' + c), JHUB];
  const wanted = new Set([CORE, ...hubIds]);

  hubIds.forEach((hid, i) => {
    const isJ = hid === JHUB, cat = hid.slice(4);
    const color = isJ ? JCOLOR : CATS[cat].color;
    const items = isJ ? journal : tasks.filter(t => normCat(t.category) === cat);
    const pending = isJ ? journal.length : items.filter(t => !t.done).length;
    const label = `${isJ ? 'Journal' : CATS[cat].label}<small>${isJ ? items.length : pending + '/' + items.length}</small>`;
    let h = nodes.get(hid);
    if (!h) { h = makeNode({ id: hid, kind: 'hub', color, radius: 11, label, labelClass: 'lbl-hub', data: { cat: isJ ? 'journal' : cat } }); makeLink(nodes.get(CORE), h, color); }
    else h.el.innerHTML = label;
    const ang = i / hubIds.length * Math.PI * 2;
    h.target.set(Math.cos(ang) * 230, Math.sin(i * 1.7) * 60, Math.sin(ang) * 230);

    const shellR = 55 + Math.sqrt(items.length) * 14;
    const sorted = isJ ? items.slice(0, 14) : [...items].sort((a, b) => a.done - b.done || (a.due || '9').localeCompare(b.due || '9'));
    sorted.forEach((it, k) => {
      const id = (isJ ? 'j:' : 't:') + it.id; wanted.add(id);
      const outward = h.target.clone().normalize().multiplyScalar(shellR * 0.5);
      const pos = fib(k, sorted.length, shellR).add(outward).add(h.target);
      let n = nodes.get(id);
      const pri = normPri(it.priority);
      const r = isJ ? 4.5 : pri === 'high' ? 6.5 : pri === 'medium' ? 5 : 3.8;
      const title = isJ ? fmt(it.date) + ' · ' + (it.content || '').slice(0, 28) : it.title;
      const cls = 'lbl-task' + (it.done ? ' done' : '') + (!isJ && isOv(it) ? ' late' : '');
      if (n && n.data.cat !== (isJ ? 'journal' : cat)) { kill(n); n = null; }   // moved category → respawn with flourish
      if (!n) {
        n = makeNode({ id, kind: 'task', color, radius: r, label: '<span>' + esc(title) + '</span>', labelClass: cls, data: { cat: isJ ? 'journal' : cat } });
        n.group.position.copy(h.target); makeLink(h, n, color);
      } else { n.el.className = 'lbl ' + cls; n.el.innerHTML = '<span>' + esc(title) + '</span>'; }
      n.data.item = it; n.data.isJ = isJ; n.radius = r;
      n.mesh.scale.setScalar(r / n.mesh.geometry.parameters.radius);
      n.target.copy(pos);
      const done = !isJ && it.done;
      n.mesh.material.emissiveIntensity = done ? 0.08 : 0.6;
      n.mesh.material.color.set(done ? '#55524c' : color);
      n.halo.material.opacity = done ? 0.08 : 0.5;
      n.overdue = !isJ && isOv(it);
    });
  });
  for (const n of nodes.values()) if (!wanted.has(n.id) && !n.dying) kill(n);
  stats(); applySearch();
}
function kill(n) {
  n.dying = clock.elapsedTime; burst(n.group.position, n.color, 40);
  nodes.delete(n.id); dead.add(n);
}
const dead = new Set();

/* push overlapping labels apart in screen space (nearest node keeps its spot) */
const BASE_DY = { core: 48, hub: 30, task: 20 };
function declutter() {
  const items = [];
  for (const n of nodes.values()) {
    const el = n.lbl.element;
    if (el.style.display === 'none' || +el.style.opacity < 0.15) { el.style.marginTop = ''; continue; }
    items.push({ n, el, d: camera.position.distanceToSquared(n.group.position), base: BASE_DY[n.kind] || 0 });
  }
  for (const it of items) it.el.style.marginTop = it.base + 'px';
  for (const it of items) { const r = it.el.getBoundingClientRect(); it.x0 = r.left; it.x1 = r.right; it.y0 = r.top; it.y1 = r.bottom; }
  items.sort((a, b) => (a.n.kind === 'core' ? -1 : 0) - (b.n.kind === 'core' ? -1 : 0) || a.d - b.d);
  const placed = [];
  for (const it of items) {
    let shift = 0, moved = true;
    for (let guard = 0; moved && guard < 12; guard++) {
      moved = false;
      for (const p of placed) {
        if (it.x0 < p.x1 && it.x1 > p.x0 && it.y0 + shift < p.y1 + 2 && it.y1 + shift > p.y0 - 2) { shift = p.y1 + 2 - it.y0; moved = true; }
      }
    }
    if (shift) it.el.style.marginTop = (it.base + shift) + 'px';
    it.y0 += shift; it.y1 += shift; placed.push(it);
  }
}
function dispose(n) {
  root.remove(n.group); n.lbl.element.remove();
  const i = pickables.indexOf(n.mesh); if (i >= 0) pickables.splice(i, 1);
  for (let j = links.length - 1; j >= 0; j--) if (links[j].b === n || links[j].a === n) { root.remove(links[j].line, links[j].pulse); links.splice(j, 1); }
}

/* particle bursts */
const bursts = [];
function burst(at, color, n = 60) {
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), v = [];
  for (let i = 0; i < n; i++) { p.set([at.x, at.y, at.z], i * 3); v.push(new THREE.Vector3().randomDirection().multiplyScalar(40 + Math.random() * 70)); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 4, map: glowTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  root.add(pts); bursts.push({ pts, v, life: 0 });
}
/* shockwave ring */
const waves = [];
function wave(at, color) {
  const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.position.copy(at); m.lookAt(camera.position); root.add(m); waves.push({ m, life: 0 });
}

/* ═════════ camera flights ═════════ */
let flight = null;
function flyTo(target, dist) {
  const dir = camera.position.clone().sub(controls.target).normalize();
  flight = { t: 0, fromP: camera.position.clone(), fromT: controls.target.clone(), toT: target.clone(), toP: target.clone().add(dir.multiplyScalar(dist)) };
}
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

/* ═════════ interaction ═════════ */
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let labelMode = 'auto';
let hovered = null, selected = null, downAt = null;
renderer.domElement.addEventListener('pointermove', e => {
  mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects(pickables)[0];
  hovered = hit ? nodes.get(hit.object.userData.id) : null;
  renderer.domElement.style.cursor = hovered ? 'pointer' : 'grab';
});
renderer.domElement.addEventListener('pointerdown', e => downAt = [e.clientX, e.clientY]);
renderer.domElement.addEventListener('pointerup', e => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  if (hovered) select(hovered.id); else closePanel();
});

function select(id) {
  const n = nodes.get(id); if (!n) return;
  selected = n; controls.autoRotate = false; $('b-spin').textContent = 'Resume orbit';
  wave(n.group.position, n.color);
  flyTo(n.target, n.kind === 'core' ? 700 : n.kind === 'hub' ? 280 : 150);
  showPanel(n);
}
function closePanel() { $('panel').classList.remove('open'); selected = null; }
$('p-x').onclick = closePanel;

function showPanel(n) {
  const b = $('p-body'); let h = '';
  if (n.kind === 'core') {
    const done = tasks.filter(t => t.done).length, pct = tasks.length ? Math.round(done / tasks.length * 100) : 0;
    h = `<span class="chip" style="color:var(--accent)">Overview</span><h2>Your day at a glance</h2>
      <div style="font-size:13px;color:var(--ink-s)">${pct}% complete</div><div class="ring"><div style="width:0" data-w="${pct}%"></div></div>
      <ul>${Object.keys(CATS).map(c => { const l = tasks.filter(t => normCat(t.category) === c); return `<li data-go="hub:${c}"><span style="color:${CATS[c].color}">${CATS[c].label}</span><span>${l.filter(t => !t.done).length} open</span></li>`; }).join('')}
      <li data-go="${JHUB}"><span style="color:${JCOLOR}">Journal</span><span>${journal.length} entries</span></li></ul>`;
  } else if (n.kind === 'hub') {
    const c = n.data.cat;
    if (c === 'journal') {
      h = `<span class="chip" style="color:${JCOLOR}">Journal</span><h2>Entries</h2><ul>${journal.map(j => `<li data-go="j:${esc(j.id)}"><span>${esc((j.content || '(empty)').slice(0, 40))}</span><span>${fmt(j.date)}</span></li>`).join('') || '<li>No entries yet</li>'}</ul>
        <div class="acts"><button class="btn btn-accent" data-act="journal">Write today</button></div>`;
    } else {
      const l = tasks.filter(t => normCat(t.category) === c), col = CATS[c].color;
      const row = t => `<li data-go="t:${esc(t.id)}" class="${t.done ? 'done' : ''}" style="--dc:${isOv(t) ? 'var(--rose)' : col}"><span>${esc(t.title)}</span><span style="color:${isOv(t) ? 'var(--rose)' : ''}">${fmt(t.due)}</span></li>`;
      const open = l.filter(t => !t.done), dn = l.filter(t => t.done);
      h = `<span class="chip" style="color:${col}">${CATS[c].label}</span><h2>${open.length} open of ${l.length}</h2>
        ${open.length ? `<div class="sh">Open</div><ul>${open.map(row).join('')}</ul>` : ''}
        ${dn.length ? `<div class="sh">Done</div><ul>${dn.map(row).join('')}</ul>` : ''}
        ${l.length ? '' : '<ul><li>Nothing here yet</li></ul>'}
        <div class="acts"><button class="btn btn-accent" data-act="add" data-cat="${c}">＋ Add to ${CATS[c].label}</button></div>`;
    }
  } else if (n.data.isJ) {
    const j = n.data.item;
    h = `<span class="chip" style="color:${JCOLOR}">Journal · ${fmt(j.date)}</span><h2>${new Date(j.date.slice(0,10) + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2><p>${esc(j.content) || '<i>Empty</i>'}</p>
      <div class="wc">${wc(j.content)} words</div>
      <div class="acts"><button class="btn btn-accent" data-act="jedit">✎ Edit</button><button class="btn btn-ghost" data-act="jprev" title="Older entry">← Older</button><button class="btn btn-ghost" data-act="jnext" title="Newer entry">Newer →</button><button class="btn btn-ghost" data-act="jcopy">Copy</button><button class="btn btn-danger" data-act="jdel">Delete</button></div>`;
  } else {
    const t = n.data.item, c = normCat(t.category), p = normPri(t.priority);
    h = `<div class="meta"><span class="chip" style="color:${CATS[c].color}">${CATS[c].label}</span><span class="chip" style="color:${p === 'high' ? 'var(--rose)' : p === 'low' ? 'var(--sage)' : 'var(--gold)'}">${p[0].toUpperCase() + p.slice(1)}</span>
      ${t.due ? `<span class="chip" style="color:${isOv(t) ? 'var(--rose)' : isTd(t) ? 'var(--accent)' : 'var(--ink-s)'}">${fmt(t.due)}${isOv(t) ? ' · overdue' : isTd(t) ? ' · today' : ''}</span>` : ''}
      ${t.done ? '<span class="chip" style="color:var(--sage)">Done</span>' : ''}</div>
      <h2>${esc(t.title)}</h2>${t.notes ? `<p>${esc(t.notes)}</p>` : ''}
      <div class="acts"><button class="btn btn-accent" data-act="toggle">${t.done ? '↺ Reopen' : '✓ Complete'}</button><button class="btn btn-ghost" data-act="edit">Edit</button><button class="btn btn-danger" data-act="del">Delete</button></div>`;
  }
  b.innerHTML = h; $('panel').classList.add('open');
  requestAnimationFrame(() => b.querySelectorAll('[data-w]').forEach(d => d.style.width = d.dataset.w));
  b.querySelectorAll('[data-go]').forEach(li => li.onclick = () => select(li.dataset.go));
  b.querySelectorAll('[data-act]').forEach(btn => btn.onclick = () => act(btn.dataset.act, n, btn.dataset.cat));
}

function act(a, n, cat) {
  if (a === 'add') return openModal(null, cat);
  if (a === 'journal') return openJournal();
  if (n.data.isJ) {
    const j = n.data.item, i = journal.findIndex(x => x.id === j.id);
    if (a === 'jedit') return openJournal(j);
    if (a === 'jprev') return journal[i + 1] ? select('j:' + journal[i + 1].id) : toast('No older entries');
    if (a === 'jnext') return journal[i - 1] ? select('j:' + journal[i - 1].id) : toast('No newer entries');
    if (a === 'jcopy') { navigator.clipboard?.writeText(j.content || ''); return toast('Copied'); }
    if (a === 'jdel') {
      if (!confirm('Delete this journal entry?')) return;
      journal = journal.filter(x => x.id !== j.id); saveLS(); req(`${JAPI}/${j.id}`, 'DELETE');
      closePanel(); sync(); return toast('Entry deleted');
    }
  }
  const t = n.data.item;
  if (a === 'toggle') {
    t.done = !t.done; t.completed = t.done ? Date.now() : null; saveLS(); req(`${API}/${t.id}`, 'PATCH', { done: t.done });
    if (t.done) { burst(n.group.position, new THREE.Color('#9DB58C'), 90); wave(n.group.position, new THREE.Color('#9DB58C')); toast('Task complete'); }
    n.spin = 1; sync(); showPanel(n);
  } else if (a === 'edit') openModal(t);
  else if (a === 'del') {
    tasks = tasks.filter(x => x.id !== t.id); saveLS(); req(`${API}/${t.id}`, 'DELETE');
    closePanel(); sync(); toast('Task deleted');
  }
}

/* ── modal ── */
let editing = null;
function openModal(t, cat) {
  editing = t;
  $('m-h').textContent = t ? 'Edit task' : 'New task';
  $('m-title').value = t?.title || ''; $('m-cat').value = t ? normCat(t.category) : (cat || 'personal');
  $('m-pri').value = t ? normPri(t.priority) : 'medium'; $('m-due').value = t?.due || ''; $('m-notes').value = t?.notes || '';
  $('ov').classList.add('open'); setTimeout(() => $('m-title').focus(), 50);
}
const closeModal = () => $('ov').classList.remove('open');
$('m-cancel').onclick = closeModal;
$('ov').onclick = e => { if (e.target.id === 'ov') closeModal(); };
$('m-save').onclick = () => {
  const title = $('m-title').value.trim(); if (!title) { $('m-title').focus(); return; }
  const v = { title, category: $('m-cat').value, priority: $('m-pri').value, due: $('m-due').value, notes: $('m-notes').value.trim() };
  if (editing) { Object.assign(editing, v); req(`${API}/${editing.id}`, 'PATCH', v); toast('Saved'); }
  else { const t = { id: uid('t'), ...v, done: false, created: Date.now() }; tasks.unshift(t); req(API, 'POST', t); toast('Added to ' + CATS[v.category].label); }
  const id = 't:' + (editing ? editing.id : tasks[0].id);
  saveLS(); closeModal(); sync();
  setTimeout(() => { const n = nodes.get(id); if (n) { wave(n.target, n.color); select(id); } }, 350);
};
$('m-title').onkeydown = e => { if (e.key === 'Enter') $('m-save').click(); };
$('b-add').onclick = () => openModal(null, selected?.data?.cat && CATS[selected.data.cat] ? selected.data.cat : null);

/* ── journal ── */
const wc = t => ((t || '').trim().match(/\S+/g) || []).length;
function openJournal(entry) {
  const day = entry ? entry.date.slice(0, 10) : todayISO();
  let j = entry || journal.find(x => (x.date || '').slice(0, 10) === day);
  const hub = nodes.get(JHUB); selected = hub; flyTo(hub.target, 220); controls.autoRotate = false;
  const isToday = day === todayISO();
  const dayDone = doneOnDay(tasks, day);
  $('p-body').innerHTML = `<span class="chip" style="color:${JCOLOR}">Journal · ${isToday ? 'today' : fmt(day)}</span><h2>${new Date(day + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
    <div class="j-done"><div class="j-done-h">Done today</div>${dayDone.length ? dayDone.map((t, i) => `<button type="button" class="chip" data-i="${i}" style="color:${CATS[normCat(t.category)].color}">${esc(t.title)}</button>`).join('') : '<span class="j-done-none">Nothing ticked off yet</span>'}</div>
    <textarea id="j-txt" placeholder="How did today go?">${esc(j?.content || '')}</textarea>
    <div class="wc" id="j-wc">${wc(j?.content)} words</div>
    <div class="acts"><button class="btn btn-accent" id="j-save">Save entry</button><button class="btn btn-ghost" id="j-cancel">${j ? 'Cancel' : 'Close'}</button>${j ? '<button class="btn btn-danger" id="j-del">Delete</button>' : ''}${isToday ? '' : '<button class="btn btn-ghost" id="j-today">Today</button>'}</div>
    <div class="wc">Ctrl/⌘ + Enter to save</div>`;
  $('panel').classList.add('open');
  const txt = $('j-txt'); txt.focus(); txt.setSelectionRange(txt.value.length, txt.value.length);
  txt.oninput = () => $('j-wc').textContent = wc(txt.value) + ' words';
  $('p-body').querySelectorAll('.j-done .chip').forEach(b => b.onclick = () => {
    const r = insertLine(txt.value, txt.selectionStart, dayDone[+b.dataset.i].title);
    txt.value = r.text; txt.focus(); txt.setSelectionRange(r.pos, r.pos); txt.oninput();
  });
  const save = () => {
    const content = txt.value;
    if (j) { j.content = content; req(`${JAPI}/${j.id}`, 'PATCH', { content }); }
    else { j = { id: uid('j'), date: day, content }; journal.unshift(j); req(JAPI, 'POST', { id: j.id, date: day, content }); }
    txt.defaultValue = content; saveLS(); sync();
    burst(hub.group.position, new THREE.Color(JCOLOR), 70); toast('Journal saved');
    setTimeout(() => select('j:' + j.id), 400);
  };
  $('j-save').onclick = save;
  txt.onkeydown = e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); save(); } };
  $('j-cancel').onclick = () => j ? select('j:' + j.id) : closePanel();
  if ($('j-del')) $('j-del').onclick = () => act('jdel', nodes.get('j:' + j.id));
  if ($('j-today')) $('j-today').onclick = () => openJournal();
}
$('b-journal').onclick = () => openJournal();
$('b-password').onclick = () => showChangePassword({ notify: toast, onLocked: () => showLockScreen({ onUnlock: flush }) });
$('b-lock').onclick = () => lockNow({ flush, pending: outbox.size, unsaved, notify: toast });
// Typed but not saved: an open journal entry, or an open task form
function unsaved() {
  const j = $('j-txt');
  if (j && j.value !== j.defaultValue && $('panel').classList.contains('open')) return true;
  return $('ov').classList.contains('open') && ($('m-title').value !== (editing?.title || '') || $('m-notes').value !== (editing?.notes || ''));
}

/* ── search: dim non-matching nodes ── */
let query = '';
$('q').oninput = e => { query = e.target.value.trim().toLowerCase(); applySearch(); };
$('q').onkeydown = e => { if (e.key === 'Enter') { const m = [...nodes.values()].find(n => n.match && n.kind === 'task'); if (m) select(m.id); } };
function applySearch() {
  for (const n of nodes.values()) {
    const it = n.data?.item;
    const text = it ? ((it.title || '') + ' ' + (it.notes || '') + ' ' + (it.content || '')).toLowerCase() : '';
    n.match = !query || n.kind !== 'task' || text.includes(query);
    n.el.classList.toggle('dim', !n.match);
  }
}

/* ── misc HUD ── */
function stats() {
  const anim = (id, v) => { const el = $(id), from = +el.textContent || 0, t0 = performance.now();
    const step = now => { const k = Math.min(1, (now - t0) / 700); el.textContent = Math.round(from + (v - from) * ease(k)); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); };
  anim('s-total', tasks.length); anim('s-pend', tasks.filter(t => !t.done).length);
  anim('s-done', tasks.filter(t => t.done).length); anim('s-ov', tasks.filter(isOv).length);
}
let toastT; function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200); }
$('date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
$('b-home').onclick = () => { closePanel(); flyTo(new THREE.Vector3(), 620); };
$('b-spin').onclick = () => { controls.autoRotate = !controls.autoRotate; $('b-spin').textContent = controls.autoRotate ? 'Pause orbit' : 'Resume orbit'; };
const LM = ['auto', 'all', 'off'];
$('b-lbl').onclick = () => { labelMode = LM[(LM.indexOf(labelMode) + 1) % 3]; $('b-lbl').textContent = 'Labels: ' + labelMode; };
addEventListener('keydown', e => {
  if (e.target.matches('input,textarea,select')) { if (e.key === 'Escape') { closeModal(); e.target.blur(); } return; }
  if (e.key === 'n') { e.preventDefault(); openModal(); }
  if (e.key === 'j') { e.preventDefault(); openJournal(); }
  if (e.key === 'l') $('b-lbl').click();
  if (e.key === '/') { e.preventDefault(); $('q').focus(); }
  if (e.key === 'Escape') { closePanel(); closeModal(); }
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); labelR.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
});

/* ═════════ animation loop ═════════ */
const tmp = new THREE.Vector3();
function tick() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;

  if (flight) {
    flight.t = Math.min(1, flight.t + dt / 1.4); const k = ease(Math.max(0, flight.t));
    controls.target.lerpVectors(flight.fromT, flight.toT, k);
    camera.position.lerpVectors(flight.fromP, flight.toP, k);
    camera.position.y += Math.sin(k * Math.PI) * 40;   // arc
    if (selected && !nodes.has(selected.id)) selected = null;
    if (flight.t >= 1) flight = null;
  } else if (selected && nodes.has(selected.id)) controls.target.lerp(selected.target, 0.05);
  controls.update();

  stars.rotation.y += dt * 0.004; dust.rotation.y -= dt * 0.02; dust.rotation.x = Math.sin(t * 0.1) * 0.1;
  keyLight.position.set(Math.sin(t * .3) * 200, 150, Math.cos(t * .3) * 200);

  for (const n of nodes.values()) {
    // springy approach + float
    const fl = tmp.set(Math.sin(t * .8 + n.phase) * 2, Math.sin(t * 1.1 + n.phase) * 3, Math.cos(t * .7 + n.phase) * 2);
    if (n.kind === 'core') fl.multiplyScalar(0);
    n.group.position.lerp(fl.add(n.target), 1 - Math.pow(0.04, dt));
    // staggered grow-in with overshoot
    const age = t - n.born - (n.kind === 'hub' ? 0.4 : n.kind === 'task' ? 0.9 : 0);
    const ga = Math.min(1, Math.max(0, age)), grow = ga === 0 ? 0.001 : 1 + 2.7 * Math.pow(ga - 1, 3) + 1.7 * Math.pow(ga - 1, 2);
    let s = Math.max(0.001, grow);
    if (n === hovered || n === selected) s *= 1.35;
    n.scale += (s - n.scale) * 0.2; n.group.scale.setScalar(n.scale);
    n.mesh.rotation.y += dt * (0.3 + (n.spin || 0) * 12); if (n.spin) n.spin = Math.max(0, n.spin - dt);
    n.mesh.rotation.x += dt * 0.15;
    if (n.group.userData.ring) n.group.userData.ring.rotation.z += dt * (n.kind === 'core' ? 0.6 : 1.2);
    if (n.kind === 'core') { const p = 1 + Math.sin(t * 2) * 0.08; n.halo.scale.setScalar(n.radius * 6 * p); n.mesh.material.emissiveIntensity = 1.2 + Math.sin(t * 2) * 0.3; }
    if (n.overdue) { const p = (Math.sin(t * 5) + 1) / 2; n.mesh.material.emissive.set('#E86A6A'); n.halo.material.color.set('#E86A6A'); n.halo.material.opacity = 0.3 + p * 0.6; n.halo.scale.setScalar(n.radius * (5 + p * 3)); }
    else if (n.kind === 'task') { n.mesh.material.emissive.copy(n.mesh.material.color); n.halo.material.color.copy(n.color); }
    const vis = n.match === false ? 0.12 : 1;
    n.mesh.material.opacity += (vis - n.mesh.material.opacity) * 0.15;
    let lv = n.mesh.material.opacity;
    if (n.kind === 'task' && labelMode === 'auto') {
      const dist = camera.position.distanceTo(n.group.position);
      const focus = n === hovered || n === selected || (selected && selected.kind === 'hub' && n.data.cat === selected.data.cat);
      const near = Math.min(1, Math.max(0, (330 - dist) / 130));
      lv *= focus ? 1 : near;
    } else if (n.kind === 'task' && labelMode === 'off') lv = (n === hovered || n === selected) ? lv : 0;
    n.lbl.element.style.opacity = lv;
    n.lbl.element.classList.toggle('faded', lv < 0.15);
  }

  // dying nodes: implode + spin away
  for (const n of [...dead]) {
    const k = (t - n.dying) / 0.6;
    if (k >= 1) { dispose(n); dead.delete(n); continue; }
    n.group.scale.setScalar(Math.max(0.001, n.scale * (1 - k))); n.mesh.rotation.y += dt * 20;
    n.lbl.element.style.opacity = 1 - k;
  }

  // links: draw-in then live bezier + travelling pulse
  for (const l of links) {
    setCurve(l.a.group.position, l.b.group.position);
    const arr = l.line.geometry.attributes.position.array;
    for (let i = 0; i < l.pts; i++) { curve.getPoint(i / (l.pts - 1), tmp); arr[i * 3] = tmp.x; arr[i * 3 + 1] = tmp.y; arr[i * 3 + 2] = tmp.z; }
    l.line.geometry.attributes.position.needsUpdate = true;
    const drawn = Math.min(1, Math.max(0, (t - l.born - (l.b.kind === 'task' ? 0.8 : 0.2)) / 0.8));
    l.line.geometry.setDrawRange(0, Math.ceil(drawn * l.pts));
    const dim = (l.b.match === false) ? 0.05 : (selected && (l.a === selected || l.b === selected)) ? 0.95 : 0.4;
    l.line.material.opacity += (dim - l.line.material.opacity) * 0.1;
    l.t = (l.t + dt * l.speed) % 1;
    curve.getPoint(l.t, l.pulse.position);
    l.pulse.material.opacity = (selected && l.a !== selected && l.b !== selected) ? 0 : drawn * (l.b.match === false ? 0 : (l.b.data?.item?.done ? 0.15 : 0.9)) * Math.sin(l.t * Math.PI);
  }

  for (let i = bursts.length - 1; i >= 0; i--) {
    const b = bursts[i]; b.life += dt; const a = b.pts.geometry.attributes.position.array;
    b.v.forEach((v, j) => { v.multiplyScalar(0.96); a[j * 3] += v.x * dt; a[j * 3 + 1] += v.y * dt; a[j * 3 + 2] += v.z * dt; });
    b.pts.geometry.attributes.position.needsUpdate = true; b.pts.material.opacity = 1 - b.life / 1.4;
    if (b.life > 1.4) { root.remove(b.pts); bursts.splice(i, 1); }
  }
  for (let i = waves.length - 1; i >= 0; i--) {
    const w = waves[i]; w.life += dt; w.m.scale.setScalar(5 + w.life * 90); w.m.material.opacity = 1 - w.life / 0.9; w.m.lookAt(camera.position);
    if (w.life > 0.9) { root.remove(w.m); waves.splice(i, 1); }
  }

  composer.render(); labelR.render(scene, camera); declutter();
  requestAnimationFrame(tick);
}

/* ═════════ boot ═════════ */
async function boot() {
  lockWithOtherTabs(); answerUnsaved(unsaved);
  if (await ownerState() === 'locked') { $('loader').classList.add('gone'); return showLockScreen(); }
  tasks = load(LS); journal = load(LSJ);
  sync();
  tick();
  setTimeout(() => $('loader').classList.add('gone'), 300);
  flight = { t: 0, fromP: camera.position.clone(), fromT: new THREE.Vector3(), toT: new THREE.Vector3(), toP: new THREE.Vector3(0, 160, innerWidth < 760 ? 820 : 600) };
  flight.t = -0.4;   // brief hold before the fly-in
  // Push pending local changes first; if any remain unsent, keep local data rather than overwrite it.
  if (!(await flush())) return;
  const [tr, jr] = await Promise.all([fetch(API).catch(() => null), fetch(JAPI).catch(() => null)]);
  try { if (tr?.ok) { const r = await tr.json(); if (r.length || !tasks.length) tasks = r; } } catch {}
  try { if (jr?.ok) { const r = await jr.json(); if (r.length || !journal.length) journal = r.map(e => ({ ...e, date: String(e.date).slice(0, 10) })); } } catch {}
  saveLS(); sync();
}
boot();
