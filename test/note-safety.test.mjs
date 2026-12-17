import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><div id="e"></div>', { url: 'https://daybook.test/n/x' });
const { window } = dom;
for (const k of ['window', 'document', 'navigator', 'DOMParser', 'Node', 'Element', 'HTMLElement', 'MutationObserver', 'getComputedStyle', 'KeyboardEvent', 'ClipboardEvent', 'DragEvent', 'Event']) {
  if (window[k] !== undefined || k === 'window') Object.defineProperty(globalThis, k, { value: k === 'window' ? window : window[k], configurable: true, writable: true });
}
globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);
globalThis.cancelAnimationFrame = clearTimeout;
globalThis.innerHeight = 800; globalThis.innerWidth = 1200;
const { createEditor, markdownToHtml } = await import('../public/vendor/editor.js');

function render(content) {
  const editor = createEditor({ element: document.getElementById('e'), content: '', placeholder: '', onUpdate() {}, onSelectionUpdate() {} });
  editor.commands.setContent(content, false);
  const out = editor.getHTML(), live = editor.view.dom.innerHTML;
  editor.destroy();
  return [out, live];
}

const HOSTILE = `<p>start</p><script>alert(1)</script><img src="x" onerror="alert(1)"><svg onload="alert(1)"><circle/></svg>
<iframe srcdoc="<script>alert(1)</script>"></iframe><p onclick="alert(1)">p</p>
<p><a href="javascript:alert(1)">a</a><a href="JaVaScRiPt:alert(1)">b</a><a href="java&#10;script:alert(1)">c</a><a href="data:text/html,<script>alert(1)</script>">d</a></p>`;

function assertSafe(html) {
  const t = document.createElement('template'); t.innerHTML = html;
  assert.equal(t.content.querySelectorAll('script,svg,iframe,object,embed,style,form').length, 0, html);
  for (const el of t.content.querySelectorAll('*')) for (const a of el.attributes) {
    assert.doesNotMatch(a.name, /^on/i);
    if (a.name === 'href') assert.doesNotMatch(a.value.replace(/[\s\x00-\x1f]/g, ''), /^(javascript|data|vbscript):/i);
  }
}

test('hostile content is dropped', () => { for (const h of render(HOSTILE)) { assertSafe(h); assert.match(h, /start/); } });

test('a note cannot restyle or cover the page', () => {
  const evil = '#000;position:fixed;inset:0;z-index:99999';
  const [h, live] = render(`<p><a class="overlay open" href="https://evil.example/"><mark data-color="${evil}">x</mark></a>
    <span style="color:red;position:fixed;font-size:16px;font-family:Lora;inset:0">y</span><mark data-color="url(https://evil.example/)">z</mark></p>
    <p class="overlay open" style="position:fixed;text-align:center">q</p><img class="overlay open" style="position:fixed" src="https://x.example/a.png">
    <table><tr><td class="overlay" style="position:fixed">c</td></tr></table>`);
  for (const out of [h, live]) assert.doesNotMatch(out, /fixed|inset|z-index|overlay|url\(/);
  for (const c of ['#ffe08a', 'rgb(255, 224, 138)', 'yellow']) assert.match(render(`<p><mark data-color="${c}">m</mark></p>`)[0], /<mark[^>]*background-color/);
});

test('text colour, size and font cannot smuggle in other styles', () => {
  const evil = `var(--x, ');position:fixed;inset:0;z-index:99999;x:(')`;
  for (const prop of ['color', 'font-size', 'font-family']) {
    for (const out of render(`<p><span style="${prop}: ${evil}">x</span></p>`)) assert.doesNotMatch(out, /fixed|inset|z-index|var\(/, prop);
  }
  assert.match(render('<p><span style="font-family: \'JetBrains Mono\', monospace">x</span></p>')[0], /JetBrains Mono/);
});

test('hostile markdown is dropped', () => {
  const md = 'start\n\n[a](javascript:alert(1)) [d](data:text/html,x)\n\n' + HOSTILE;
  for (const h of render(markdownToHtml(md))) { assertSafe(h); assert.match(h, /start/); }
});

test('normal formatting survives', () => {
  const [h] = render(`<h2>T</h2><p><a href="https://example.com">l</a> <span style="color: #ff0000; font-size: 18px">c</span></p>
    <table><tbody><tr><td><p>cell</p></td></tr></tbody></table><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>done</p></li></ul>
    <img src="data:image/png;base64,iVBORw0KGgo=">`);
  for (const re of [/<h2>T<\/h2>/, /href="https:\/\/example\.com"/, /color: (#ff0000|rgb\(255, 0, 0\))/, /font-size: 18px/, /<td/, /data-checked="true"/, /src="data:image\/png/]) assert.match(h, re);
});

test('old markdown notes still convert', () => {
  const h = markdownToHtml('# Hi\n\n- [x] done\n- [ ] open');
  assert.match(h, /<h1>Hi<\/h1>/);
  assert.match(h, /<ul data-type="taskList">\s*<li data-type="taskItem" data-checked="true">/);
  assert.match(h, /data-checked="false"/);
});

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' https: data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('note pages allow no inline script', () => {
  const html = read('public/note.html');
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc="\/)[^>]*>/);
  assert.doesNotMatch(html, /<[^>]+\son[a-z]+=/i);
  assert.doesNotMatch(read('public/note.js'), /import\(|from 'https?:/);
  const { headers } = JSON.parse(read('vercel.json'));
  const get = src => Object.fromEntries((headers.find(h => h.source === src)?.headers || []).map(h => [h.key, h.value]));
  for (const src of ['/n', '/n/:slug', '/notes', '/notes/:slug', '/new', '/s/:id', '/note.html', '/notes.html']) {
    assert.equal(get(src)['Content-Security-Policy'], CSP, src);
    assert.equal(get(src)['X-Robots-Tag'], 'noindex, nofollow', src);
  }
  const all = get('/(.*)');
  assert.deepEqual([all['Referrer-Policy'], all['X-Content-Type-Options'], all['X-Frame-Options']], ['no-referrer', 'nosniff', 'DENY']);
});
