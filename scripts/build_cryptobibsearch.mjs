#!/usr/bin/env node
// Builds the encrypted CryptoBib index served at /cryptobibsearch.
//
//   node scripts/build_cryptobibsearch.mjs            # asks for the password
//   CBS_PASSWORD=... node scripts/build_cryptobibsearch.mjs
//
// Options:
//   --src DIR   use crypto.bib, abbrev0.bib, abbrev3.bib from DIR instead of downloading
//   --rekey     encrypt with a new password (otherwise it must match the current one)
//
// Output: cryptobibsearch/meta.json (salt, KDF params, index file name) and
// encrypted chunks in cryptobibsearch/db/. Chunk names and IVs are keyed hashes of the content,
// so a rebuild with unchanged data writes nothing and git sees no diff; when
// CryptoBib changes, only the affected years' chunks are rewritten.
//
// Crypto: PBKDF2-SHA256(password, salt, 600k) -> HKDF -> AES-256-GCM key
// (+ HMAC key for names/IVs). Each .bin is iv(12) || AES-GCM(gzip(JSON)).

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, pbkdf2Sync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { authorList, field, latexToText, parseBib, resolve } from '../cryptobibsearch/bib.js';

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'cryptobibsearch', 'db');
const META = join(ROOT, 'cryptobibsearch', 'meta.json');
const SOURCE = 'https://cryptobib.di.ens.fr/cryptobib/static/files/';
const FILES = ['crypto.bib', 'abbrev0.bib', 'abbrev3.bib'];
const ITERATIONS = 600000;
const MIN_ENTRIES = 50000; // refuse to publish an obviously truncated download

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? (args[i + 1] ?? true) : undefined; };

function die(msg) { console.error('error: ' + msg); process.exit(1); }

async function readSources() {
  const src = opt('--src');
  const out = {};
  for (const f of FILES) {
    if (typeof src === 'string') out[f] = readFileSync(join(src, f), 'utf8');
    else {
      const res = await fetch(SOURCE + f, { headers: { 'User-Agent': 'cryptobibsearch-build' } });
      if (!res.ok) die(`download ${f}: HTTP ${res.status}`);
      out[f] = await res.text();
    }
  }
  return out;
}

function promptHidden(question) {
  return new Promise((done) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let s = '';
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData);
          process.stdout.write('\n');
          return done(s);
        }
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (c === '\u007f' || c === '\b') s = s.slice(0, -1); else s += c;
      }
    };
    stdin.on('data', onData);
  });
}

function deriveKeys(password, salt, iterations) {
  const master = pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, 32, 'sha256');
  const hk = (info) => Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, 32));
  return { enc: hk('cbs/v1/enc'), mac: hk('cbs/v1/mac') };
}

function open(keys, file) {
  const buf = readFileSync(join(OUT, file));
  const d = createDecipheriv('aes-256-gcm', keys.enc, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return JSON.parse(gunzipSync(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()])));
}

function seal(keys, obj, written) {
  const json = Buffer.from(JSON.stringify(obj), 'utf8');
  const mac = createHmac('sha256', keys.mac).update(json).digest();
  const name = mac.subarray(0, 10).toString('hex') + '.bin';
  written.add(name);
  if (existsSync(join(OUT, name))) return name; // same content, already encrypted
  const iv = mac.subarray(10, 22);
  const c = createCipheriv('aes-256-gcm', keys.enc, iv);
  const ct = Buffer.concat([c.update(gzipSync(json, { level: 9 })), c.final()]);
  writeFileSync(join(OUT, name), Buffer.concat([iv, ct, c.getAuthTag()]));
  return name;
}

function chunkOf(year) {
  if (!year) return 'undated';
  if (year < 2000) return 'pre2000';
  if (year < 2010) return '2000s';
  return String(year);
}

function buildRows(cryptoBib, abbrev3) {
  const { entries } = parseBib(cryptoBib, { raw: true });
  if (entries.length < MIN_ENTRIES) die(`only ${entries.length} entries parsed; refusing to publish`);
  const strings = parseBib(abbrev3).strings;
  const byKey = new Map(entries.map((e) => [e.key.toLowerCase(), e]));
  const chunks = new Map();
  for (const e of entries) {
    const parent = (() => {
      const x = field(e, 'crossref');
      return x ? byKey.get(resolve(x).toLowerCase()) : null;
    })();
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

async function main() {
  mkdirSync(OUT, { recursive: true });
  const oldMeta = existsSync(META) ? JSON.parse(readFileSync(META, 'utf8')) : null;
  const rekey = !!opt('--rekey') || !oldMeta;

  let password = process.env.CBS_PASSWORD;
  if (!password) {
    if (!process.stdin.isTTY) die('set CBS_PASSWORD');
    password = await promptHidden('Password: ');
    if (rekey && password !== await promptHidden('Repeat password: ')) die('passwords differ');
  }
  if (password.length < 8) die('use a password of at least 8 characters');

  let salt, iterations;
  if (rekey) {
    salt = randomBytes(16);
    iterations = ITERATIONS;
  } else {
    salt = Buffer.from(oldMeta.kdf.salt, 'base64');
    iterations = oldMeta.kdf.iterations;
    try { open(deriveKeys(password, salt, iterations), oldMeta.index); }
    catch { die('password does not match the current database (use --rekey to change the password)'); }
  }
  const keys = deriveKeys(password, salt, iterations);

  const src = await readSources();
  const date = (src['crypto.bib'].match(/Date:\s*\n%\s*(\d{4}-\d{2}-\d{2})/) || [])[1] || '';
  const { count, chunks } = buildRows(src['crypto.bib'], src['abbrev3.bib']);

  const written = new Set();
  const stripComments = (t) => t.split('\n').filter((l) => !l.startsWith('%') && l.trim()).join('\n');
  const macros = seal(keys, { abbrev0: stripComments(src['abbrev0.bib']), abbrev3: stripComments(src['abbrev3.bib']) }, written);
  const order = [...chunks.keys()].sort((a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0));
  const list = order.map((id) => [id, seal(keys, chunks.get(id), written), chunks.get(id).length]);
  const index = seal(keys, { v: 1, date, count, macros, chunks: list }, written);

  const meta = { v: 1, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: salt.toString('base64') }, index };
  writeFileSync(META, JSON.stringify(meta, null, 2) + '\n');
  for (const f of readdirSync(OUT)) if (f.endsWith('.bin') && !written.has(f)) unlinkSync(join(OUT, f));

  const changed = !oldMeta || oldMeta.index !== index;
  console.log(`CryptoBib ${date}: ${count} entries in ${list.length} chunks — ${changed ? 'updated' : 'no changes'}`);
}

main().catch((e) => die(e.stack || String(e)));
