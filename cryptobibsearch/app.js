import { fold, parseBib, standalone } from '/cryptobibsearch/bib.js';

const DB = '/cryptobibsearch/db/';
const LS_KEY = 'cbs.key.v1';
const LS_PREFS = 'cbs.prefs.v1';
const LS_PICKED = 'cbs.picked.v1';
const PAGE = 50;

const $ = (sel) => document.querySelector(sel);
const enc = new TextEncoder();
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64e = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

const prefs = Object.assign({ hideEprint: false, format: 'cryptobib' }, loadJSON(LS_PREFS, {}));
const picked = new Set(loadJSON(LS_PICKED, []));

let meta, aesKey, index;
let rows = [];          // [key, authors, title, venue, year, raw]
let hay = [];           // per row: {k, a, t, v, all, p}
let byKey = new Map();  // lower-case key -> row index
let macros = null;      // {abbrev0: Map, abbrev3: Map}
let results = [];
let shown = 0;
let sel = -1;

// ---------------------------------------------------------------- crypto

async function deriveKey(password) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64d(meta.kdf.salt), iterations: meta.kdf.iterations }, base, 256);
  const hk = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('cbs/v1/enc') },
    hk, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}

async function openFile(name) {
  let res = await fetch(DB + name);
  if (!res.ok) {
    // e.g. a 404 cached while a new deployment was still propagating
    await new Promise((r) => setTimeout(r, 1500));
    res = await fetch(DB + name, { cache: 'reload' });
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${name}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12) }, aesKey, buf.subarray(12));
  const text = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  return JSON.parse(text);
}

// ---------------------------------------------------------------- unlock

function showLock(msg = '') {
  document.body.dataset.state = 'locked';
  $('#lock-msg').textContent = msg;
  $('#pw').focus();
}

async function tryUnlock(key) {
  aesKey = key;
  index = await openFile(meta.index); // throws if the key is wrong
  document.body.dataset.state = 'loading';
  await loadAll();
}

async function loadAll() {
  const total = index.chunks.reduce((s, c) => s + c[2], 0);
  let done = 0;
  const progress = () => { $('#progress').textContent = `Decrypting ${done.toLocaleString()} / ${total.toLocaleString()} entries…`; };
  progress();
  const parts = await Promise.all(index.chunks.map(async ([, file, n]) => {
    const part = await openFile(file);
    done += n; progress();
    return part;
  }));
  rows = parts.flat();
  hay = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const [key, a, t, v, y] = rows[i];
    const lower = key.toLowerCase();
    const p = lower.includes(':') ? lower.slice(0, lower.indexOf(':')) : '';
    const h = { lower, p, k: fold(key), a: ' ' + fold(a) + ' ', t: ' ' + fold(t) + ' ', v: ' ' + fold(v) + ' ' };
    h.all = h.t + h.a + h.v + ' ' + h.k + ' ' + y + ' ';
    hay[i] = h;
    byKey.set(lower, i);
  }
  $('#stats').textContent = `${rows.length.toLocaleString()} entries · CryptoBib ${index.date}`;
  document.body.dataset.state = 'ready';
  renderPicked();
  const q = new URLSearchParams(location.hash.slice(1)).get('q');
  if (q) $('#q').value = q;
  $('#q').focus();
  search();
  openFile(index.macros).then((m) => {
    macros = { abbrev0: parseBib(m.abbrev0).strings, abbrev3: parseBib(m.abbrev3).strings };
  });
}

$('#lock-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const pw = $('#pw').value;
  if (!pw) return;
  $('#unlock').disabled = true;
  $('#lock-msg').textContent = 'Deriving key…';
  try {
    const key = await deriveKey(pw);
    try { await tryUnlock(key); } catch (e) {
      if (e.name === 'OperationError') { $('#pw').select(); return showLock('Wrong password.'); }
      throw e;
    }
    if ($('#remember').checked) {
      localStorage.setItem(LS_KEY, JSON.stringify({ salt: meta.kdf.salt, key: b64e(await crypto.subtle.exportKey('raw', key)) }));
    }
  } catch (e) {
    showLock('Error: ' + e.message);
  } finally {
    $('#unlock').disabled = false;
    $('#pw').value = '';
  }
});

$('#forget').addEventListener('click', () => {
  localStorage.removeItem(LS_KEY);
  location.reload();
});

// ---------------------------------------------------------------- search

const FIELDS = { a: 'a', author: 'a', t: 't', title: 't', y: 'y', year: 'y', v: 'v', venue: 'v', k: 'k', key: 'k' };

function parseQuery(q) {
  const out = { terms: [], neg: [], a: [], t: [], k: [], v: [], y: null, exact: q.trim().toLowerCase() };
  const re = /(-?)(?:([A-Za-z]+):)?(?:"([^"]*)"?|(\S+))/g;
  let m;
  while ((m = re.exec(q))) {
    let [, minus, f, phrase, word] = m;
    let val = phrase ?? word ?? '';
    if (f && !FIELDS[f.toLowerCase()]) { val = f + ':' + val; f = null; } // e.g. C:BonBoySch11
    const name = f ? FIELDS[f.toLowerCase()] : null;
    if (name === 'y') {
      const r = val.match(/^(>=?|<=?)?(\d{4})?(?:-(\d{4})?)?$/);
      if (r) {
        let lo = 0, hi = 9999;
        if (r[1]) { if (r[1][0] === '>') lo = +r[2] + (r[1] === '>' ? 1 : 0); else hi = +r[2] - (r[1] === '<' ? 1 : 0); }
        else if (val.includes('-')) { lo = r[2] ? +r[2] : 0; hi = r[3] ? +r[3] : 9999; }
        else if (r[2]) lo = hi = +r[2];
        out.y = [lo, hi];
      }
      continue;
    }
    const f2 = fold(val);
    if (!f2) continue;
    if (minus && !name) out.neg.push(f2);
    else if (name) out[name].push(f2);
    else out.terms.push(f2);
  }
  return out;
}

function search() {
  const raw = $('#q').value.trim();
  history.replaceState(null, '', raw ? '#q=' + encodeURIComponent(raw) : location.pathname);
  results = []; shown = 0; sel = -1;
  if (!raw) { $('#results').innerHTML = ''; $('#count').textContent = ''; $('#more').hidden = true; $('#help').hidden = false; return; }
  $('#help').hidden = true;
  const t0 = performance.now();
  const q = parseQuery(raw);
  const scored = [];
  for (let i = 0; i < hay.length; i++) {
    const h = hay[i];
    const year = rows[i][4];
    if (prefs.hideEprint && h.p === 'eprint') continue;
    if (q.y && (year < q.y[0] || year > q.y[1])) continue;
    let ok = true, s = 0;
    for (const w of q.terms) {
      if (!h.all.includes(w)) { ok = false; break; }
      const st = h.t.includes(' ' + w) ? 4 : h.t.includes(w) ? 2 : 0;
      const sa = h.a.includes(' ' + w) ? 4 : h.a.includes(w) ? 1 : 0;
      // A key fragment only counts when the word is not already a title/author match
      // (keys repeat author names, which would double-count them).
      s += st + sa + (!st && !sa && h.k.includes(w) ? 3 : 0) + (h.v.includes(' ' + w) ? 1 : 0);
    }
    if (!ok) continue;
    for (const w of q.neg) if (h.all.includes(w)) { ok = false; break; }
    for (const w of q.a) if (ok && !h.a.includes(w)) ok = false;
    for (const w of q.t) if (ok && !h.t.includes(w)) ok = false;
    for (const w of q.k) if (ok && !h.k.includes(w)) ok = false;
    if (ok && q.v.length) ok = q.v.some((w) => h.p === w || h.v.includes(' ' + w + ' '));
    if (!ok) continue;
    if (h.lower === q.exact) s += 1000;
    scored.push([s, year, h.p === 'eprint' ? 0 : 1, i]);
  }
  scored.sort((x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2]);
  results = scored.map((x) => x[3]);
  const ms = performance.now() - t0;
  $('#count').textContent = `${results.length.toLocaleString()} result${results.length === 1 ? '' : 's'} · ${ms.toFixed(0)} ms`;
  $('#results').innerHTML = '';
  renderMore();
  if (results.length) select(0, false);
}

function highlighter(raw) {
  const q = parseQuery(raw);
  const words = [...q.terms, ...q.a, ...q.t].flatMap((w) => w.split(' ')).filter((w) => w.length > 1 && !w.includes(':'));
  if (!words.length) return esc;
  const re = new RegExp('(' + words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  return (s) => String(s).split(re).map((part, j) => (j % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
}

function links(raw) {
  const e = parseBib(raw).entries[0];
  if (!e) return '';
  const get = (n) => { const f = e.fields.find(([k]) => k === n); return f && f[1][0] && f[1][0].s; };
  const out = [];
  const doi = get('doi');
  const url = get('url');
  if (doi) out.push(`<a href="https://doi.org/${esc(doi)}" target="_blank" rel="noreferrer noopener">DOI</a>`);
  if (url) out.push(`<a href="${esc(url)}" target="_blank" rel="noreferrer noopener">${/eprint\.iacr\.org/.test(url) ? 'ePrint' : 'URL'}</a>`);
  return out.join('');
}

function renderMore() {
  const hl = highlighter($('#q').value);
  const frag = document.createDocumentFragment();
  for (const i of results.slice(shown, shown + PAGE)) {
    const [key, a, t, v, y, raw] = rows[i];
    const li = document.createElement('li');
    li.className = 'r';
    li.dataset.i = i;
    li.innerHTML = `
      <div class="t">${hl(t)}</div>
      <div class="a">${hl(a)}</div>
      <div class="m"><span class="v">${esc(v)}</span>${y && !v.includes(String(y)) ? ` · <span class="y">${y}</span>` : ''}</div>
      <div class="act">
        <button type="button" class="key" data-act="key" title="Copy key">${esc(key)}</button>
        <button type="button" data-act="bib">Copy BibTeX</button>
        <button type="button" data-act="show" aria-expanded="false">Show</button>
        <button type="button" data-act="pick" class="pick${picked.has(key) ? ' on' : ''}" aria-pressed="${picked.has(key)}">${picked.has(key) ? '✓ Picked' : '+ Pick'}</button>
        ${links(raw)}
      </div>
      <pre class="bib" hidden></pre>`;
    frag.append(li);
  }
  $('#results').append(frag);
  shown = Math.min(results.length, shown + PAGE);
  $('#more').hidden = shown >= results.length;
  $('#more').textContent = `Show more (${(results.length - shown).toLocaleString()} left)`;
}

// ---------------------------------------------------------------- bibtex

function bibOf(i, format = prefs.format) {
  const raw = rows[i][5];
  const out = [];
  const one = (r) => {
    if (format === 'cryptobib' || !macros) return r;
    const e = parseBib(r).entries[0];
    return standalone(e, macros[format]);
  };
  out.push(one(raw));
  const cr = raw.match(/crossref\s*=\s*["{]([^"}]+)["}]/i);
  if (cr && byKey.has(cr[1].toLowerCase())) out.push(one(rows[byKey.get(cr[1].toLowerCase())][5]));
  return out.join('\n\n');
}

async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast('Copied ' + what);
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 1600);
}

function act(li, kind) {
  const i = +li.dataset.i;
  const key = rows[i][0];
  if (kind === 'key') copy(key, key);
  else if (kind === 'bib') copy(bibOf(i), 'BibTeX for ' + key);
  else if (kind === 'show') {
    const pre = li.querySelector('.bib');
    const btn = li.querySelector('[data-act=show]');
    pre.hidden = !pre.hidden;
    if (!pre.hidden) pre.textContent = bibOf(i);
    btn.textContent = pre.hidden ? 'Show' : 'Hide';
    btn.setAttribute('aria-expanded', String(!pre.hidden));
  } else if (kind === 'pick') {
    if (picked.has(key)) picked.delete(key); else picked.add(key);
    const btn = li.querySelector('[data-act=pick]');
    btn.classList.toggle('on', picked.has(key));
    btn.setAttribute('aria-pressed', String(picked.has(key)));
    btn.textContent = picked.has(key) ? '✓ Picked' : '+ Pick';
    renderPicked();
  }
}

function renderPicked() {
  localStorage.setItem(LS_PICKED, JSON.stringify([...picked]));
  $('#picked').hidden = picked.size === 0;
  $('#picked-n').textContent = `${picked.size} picked`;
}

function pickedRows() { return [...picked].map((k) => byKey.get(k.toLowerCase())).filter((i) => i !== undefined); }

$('#picked-cite').addEventListener('click', () => copy(`\\cite{${[...picked].join(',')}}`, `\\cite for ${picked.size} entries`));
$('#picked-bib').addEventListener('click', () => copy(pickedRows().map((i) => bibOf(i)).join('\n\n'), `BibTeX for ${picked.size} entries`));
$('#picked-clear').addEventListener('click', () => {
  picked.clear(); renderPicked();
  document.querySelectorAll('.pick.on').forEach((b) => { b.classList.remove('on'); b.textContent = '+ Pick'; b.setAttribute('aria-pressed', 'false'); });
});

// ---------------------------------------------------------------- UI wiring

function select(n, scroll = true) {
  const items = $('#results').children;
  if (!items.length) return;
  n = Math.max(0, Math.min(items.length - 1, n));
  if (items[sel]) items[sel].classList.remove('sel');
  sel = n;
  items[sel].classList.add('sel');
  if (scroll) items[sel].scrollIntoView({ block: 'nearest' });
}

let timer;
$('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 120); });
$('#q').addEventListener('keydown', (ev) => {
  const items = $('#results').children;
  if (ev.key === 'ArrowDown') { ev.preventDefault(); if (sel === items.length - 1 && !$('#more').hidden) renderMore(); select(sel + 1); }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); select(sel - 1); }
  else if (ev.key === 'Enter') {
    ev.preventDefault();
    clearTimeout(timer);
    if (!items[sel]) { search(); return; }
    act(items[sel], ev.shiftKey ? 'bib' : ev.altKey ? 'pick' : 'key');
  } else if (ev.key === 'Escape') { $('#q').value = ''; search(); }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === '/' && document.activeElement !== $('#q') && document.body.dataset.state === 'ready') { ev.preventDefault(); $('#q').focus(); $('#q').select(); }
});
$('#results').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const li = btn.closest('li');
  select([...$('#results').children].indexOf(li), false);
  act(li, btn.dataset.act);
});
$('#more').addEventListener('click', renderMore);

$('#hide-eprint').checked = prefs.hideEprint;
$('#format').value = prefs.format;
const savePrefs = () => localStorage.setItem(LS_PREFS, JSON.stringify(prefs));
$('#hide-eprint').addEventListener('change', (ev) => { prefs.hideEprint = ev.target.checked; savePrefs(); search(); });
$('#format').addEventListener('change', (ev) => {
  prefs.format = ev.target.value; savePrefs();
  document.querySelectorAll('.bib:not([hidden])').forEach((pre) => { pre.textContent = bibOf(+pre.closest('li').dataset.i); });
});

// ---------------------------------------------------------------- start

(async () => {
  try {
    const res = await fetch('/cryptobibsearch/meta.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    meta = await res.json();
  } catch (e) {
    return showLock('Could not load the database: ' + e.message);
  }
  if (!crypto.subtle || typeof DecompressionStream === 'undefined') return showLock('This browser is too old for this page.');
  const saved = loadJSON(LS_KEY, null);
  if (saved && saved.salt === meta.kdf.salt) {
    try {
      const key = await crypto.subtle.importKey('raw', b64d(saved.key), 'AES-GCM', true, ['decrypt']);
      await tryUnlock(key);
      return;
    } catch (e) {
      if (e.name !== 'OperationError') return showLock('Error: ' + e.message);
      localStorage.removeItem(LS_KEY);
    }
  }
  showLock();
})();
