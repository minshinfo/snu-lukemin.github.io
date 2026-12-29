#!/usr/bin/env node
// Builds the CryptoBib search data served at /cryptobibsearch.
//
//   node scripts/build_cryptobibsearch.mjs             # download from cryptobib.di.ens.fr
//   node scripts/build_cryptobibsearch.mjs --src DIR   # use crypto.bib, abbrev0.bib, abbrev3.bib from DIR
//
// Output in cryptobibsearch/data/:
//   manifest.json   CryptoBib date, entry count, list of chunks
//   <chunk>.json    one entry per line: [key, authors, title, venue, year, raw BibTeX]
//   macros.json     abbrev0.bib / abbrev3.bib (for standalone BibTeX)
// Chunks are split by year, and the output is deterministic, so a rebuild with
// unchanged CryptoBib changes no file, and an update only touches recent years.

import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authorList, field, latexToText, parseBib, resolve } from '../cryptobibsearch/bib.js';

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'cryptobibsearch', 'data');
const SOURCE = 'https://cryptobib.di.ens.fr/cryptobib/static/files/';
const FILES = ['crypto.bib', 'abbrev0.bib', 'abbrev3.bib'];
const MIN_ENTRIES = 50000; // refuse to publish an obviously truncated download

function die(msg) { console.error('error: ' + msg); process.exit(1); }

async function readSources() {
  const i = process.argv.indexOf('--src');
  const src = i >= 0 ? process.argv[i + 1] : null;
  const out = {};
  for (const f of FILES) {
    if (src) out[f] = readFileSync(join(src, f), 'utf8');
    else {
      const res = await fetch(SOURCE + f, { headers: { 'User-Agent': 'cryptobibsearch-build' } });
      if (!res.ok) die(`download ${f}: HTTP ${res.status}`);
      out[f] = await res.text();
    }
  }
  return out;
}

function chunkOf(year) {
  if (!year) return 'undated';
  if (year < 2000) return 'pre2000';
  if (year < 2010) return '2000s';
  return String(year);
}

function buildChunks(cryptoBib, abbrev3) {
  const { entries } = parseBib(cryptoBib, { raw: true });
  if (entries.length < MIN_ENTRIES) die(`only ${entries.length} entries parsed; refusing to publish`);
  const strings = parseBib(abbrev3).strings;
  const byKey = new Map(entries.map((e) => [e.key.toLowerCase(), e]));
  const chunks = new Map();
  for (const e of entries) {
    const cr = field(e, 'crossref');
    const parent = cr ? byKey.get(resolve(cr).toLowerCase()) : null;
    const get = (name) => field(e, name) || (parent && field(parent, name));
    const txt = (name) => latexToText(resolve(get(name), strings));
    const prefix = e.key.includes(':') ? e.key.split(':')[0] : '';

    let venue;
    if (prefix === 'EPRINT') {
      const m = txt('howpublished').match(/(\d{4}\/\d+)/);
      venue = 'IACR ePrint ' + (m ? m[1] : '');
    } else if (get('journal')) {
      const vol = txt('volume'), num = txt('number');
      venue = txt('journal') + (vol ? ' ' + vol + (num ? `(${num})` : '') : '');
    } else {
      venue = txt('booktitle') || (parent && latexToText(resolve(field(parent, 'title'), strings)))
        || txt('howpublished') || txt('institution') || txt('school') || txt('organization') || txt('publisher');
    }
    const year = parseInt(resolve(get('year'), strings), 10) || 0;
    const row = [
      e.key,
      authorList(resolve(get('author') || get('editor'), strings)),
      latexToText(resolve(field(e, 'title'), strings)),
      venue,
      year,
      e.raw.replace(/[ \t]+$/gm, ''),
    ];
    const id = chunkOf(year);
    if (!chunks.has(id)) chunks.set(id, []);
    chunks.get(id).push(row);
  }
  return { count: entries.length, chunks };
}

// Write only if the content changed, so mtimes and git stay quiet.
function put(name, text) {
  const path = join(OUT, name);
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return false;
  writeFileSync(path, text);
  return true;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const src = await readSources();
  const date = (src['crypto.bib'].match(/Date:\s*\n%\s*(\d{4}-\d{2}-\d{2})/) || [])[1] || '';
  const { count, chunks } = buildChunks(src['crypto.bib'], src['abbrev3.bib']);

  const keep = new Set(['manifest.json', 'macros.json']);
  let changed = 0;
  const stripComments = (t) => t.split('\n').filter((l) => !l.startsWith('%') && l.trim()).join('\n');
  changed += put('macros.json', JSON.stringify({ abbrev0: stripComments(src['abbrev0.bib']), abbrev3: stripComments(src['abbrev3.bib']) }) + '\n');

  const order = [...chunks.keys()].sort((a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0));
  for (const id of order) {
    keep.add(id + '.json');
    // one entry per line keeps git diffs (and git's delta compression) small
    changed += put(id + '.json', '[\n' + chunks.get(id).map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
  }
  const manifest = { date, count, chunks: order.map((id) => [id, chunks.get(id).length]) };
  changed += put('manifest.json', JSON.stringify(manifest) + '\n');
  for (const f of readdirSync(OUT)) if (!keep.has(f)) { unlinkSync(join(OUT, f)); changed++; }

  console.log(`CryptoBib ${date}: ${count} entries in ${order.length} chunks — ${changed ? changed + ' files changed' : 'no changes'}`);
}

main().catch((e) => die(e.stack || String(e)));
