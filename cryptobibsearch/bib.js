// Small BibTeX toolkit for CryptoBib, shared by the browser page and the
// build script (scripts/build_cryptobibsearch.mjs). No dependencies.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = {
  jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June',
  jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December',
};

// A field value is a list of tokens joined by '#':
//   {s: '...'}  literal text (outer quotes/braces removed)
//   {m: 'name'} macro reference (lower-cased)
//   {n: '123'}  bare number
export function parseBib(text, { raw = false } = {}) {
  const entries = [];
  const strings = new Map();
  const len = text.length;
  let i = 0;

  const isSpace = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t';
  const skipSpace = () => { while (i < len && isSpace(text[i])) i++; };
  const readIdent = () => {
    const start = i;
    while (i < len && /[A-Za-z0-9_\-:.+/']/.test(text[i])) i++;
    return text.slice(start, i);
  };
  const readBalanced = () => { // at '{'; returns inner text
    let depth = 0;
    const start = i + 1;
    for (; i < len; i++) {
      const c = text[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) { i++; return text.slice(start, i - 1); } }
    }
    throw new Error('unbalanced braces near offset ' + start);
  };
  const readQuoted = () => { // at '"'
    let depth = 0;
    const start = i + 1;
    for (i++; i < len; i++) {
      const c = text[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '"' && depth === 0) { i++; return text.slice(start, i - 1); }
    }
    throw new Error('unterminated string near offset ' + start);
  };
  const readValue = () => {
    const tokens = [];
    for (;;) {
      skipSpace();
      const c = text[i];
      if (c === '"') tokens.push({ s: readQuoted() });
      else if (c === '{') tokens.push({ s: readBalanced() });
      else if (/[0-9]/.test(c)) { const start = i; while (i < len && /[0-9]/.test(text[i])) i++; tokens.push({ n: text.slice(start, i) }); }
      else tokens.push({ m: readIdent().toLowerCase() });
      skipSpace();
      if (text[i] === '#') { i++; continue; }
      return tokens;
    }
  };

  while (i < len) {
    const at = text.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    const type = readIdent().toLowerCase();
    skipSpace();
    const open = text[i];
    if (open !== '{' && open !== '(') continue;
    const close = open === '{' ? '}' : ')';
    if (type === 'comment' || type === 'preamble') {
      if (open === '{') readBalanced(); else i = text.indexOf(')', i) + 1;
      continue;
    }
    i++;
    if (type === 'string') {
      skipSpace();
      const name = readIdent().toLowerCase();
      skipSpace();
      if (text[i] === '=') i++;
      strings.set(name, readValue());
      skipSpace();
      if (text[i] === close) i++;
      continue;
    }
    skipSpace();
    const keyStart = i;
    while (i < len && text[i] !== ',' && text[i] !== close && !isSpace(text[i])) i++;
    const key = text.slice(keyStart, i);
    const fields = [];
    for (;;) {
      skipSpace();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === close || i >= len) { i++; break; }
      const name = readIdent().toLowerCase();
      if (!name) throw new Error('cannot parse field in entry ' + key);
      skipSpace();
      if (text[i] !== '=') throw new Error('expected "=" in entry ' + key + ' field ' + name);
      i++;
      fields.push([name, readValue()]);
    }
    const entry = { type, key, fields };
    if (raw) entry.raw = text.slice(at, i);
    entries.push(entry);
  }
  return { entries, strings };
}

export function field(entry, name) {
  for (const [n, v] of entry.fields) if (n === name) return v;
  return null;
}

// Resolve a token list to text. Month macros resolve to month names.
export function resolve(tokens, strings, depth = 0) {
  if (!tokens) return '';
  let out = '';
  for (const t of tokens) {
    if (t.s !== undefined) out += t.s;
    else if (t.n !== undefined) out += t.n;
    else if (strings && strings.has(t.m) && depth < 20) out += resolve(strings.get(t.m), strings, depth + 1);
    else if (MONTH_NAMES[t.m]) out += MONTH_NAMES[t.m];
    else out += t.m;
  }
  return out;
}

// Expand macros but keep the BibTeX month macros (jan..dec) symbolic.
function expandTokens(tokens, strings, depth = 0) {
  const out = [];
  for (const t of tokens) {
    if (t.m !== undefined && strings.has(t.m) && depth < 20) out.push(...expandTokens(strings.get(t.m), strings, depth + 1));
    else out.push(t);
  }
  return out;
}

// Merge adjacent literal tokens ("a" # "b" -> "ab").
function mergeTokens(tokens) {
  if (tokens.length === 1) return tokens;
  const merged = [];
  for (const t of tokens) {
    const lit = t.s !== undefined ? t.s : t.n;
    const last = merged[merged.length - 1];
    if (lit !== undefined && last && last.s !== undefined) last.s += lit;
    else merged.push(lit !== undefined ? { s: lit } : t);
  }
  return merged;
}

function formatTokens(tokens) {
  return tokens.map((t) => t.s !== undefined ? (t.s.includes('"') ? `{${t.s}}` : `"${t.s}"`) : t.n !== undefined ? t.n : t.m).join(' # ');
}

function formatEntry(type, key, fields) {
  const typeName = { inproceedings: 'InProceedings', article: 'Article', misc: 'Misc', book: 'Book',
    incollection: 'InCollection', techreport: 'TechReport', manual: 'Manual', unpublished: 'Unpublished',
    phdthesis: 'PhdThesis', mastersthesis: 'MastersThesis', proceedings: 'Proceedings' }[type] || type;
  const lines = fields.map(([name, tokens]) => {
    let v = formatTokens(tokens);
    if (name === 'author' || name === 'editor') v = v.replace(/ and /g, ' and\n' + ' '.repeat(18));
    return '  ' + (name + ' =').padEnd(15) + v + ',';
  });
  return `@${typeName}{${key},\n${lines.join('\n')}\n}`;
}

// Standalone BibTeX: every CryptoBib macro replaced by its text from the given
// abbrev file (month macros stay, since every style defines them).
export function standalone(entry, strings) {
  const fields = entry.fields
    .map(([name, tokens]) => [name, mergeTokens(expandTokens(tokens, strings))])
    .filter(([, tokens]) => !(tokens.length === 1 && tokens[0].s === ''));
  return formatEntry(entry.type, entry.key, fields);
}

// ---- LaTeX → plain Unicode (for display and search) -------------------------

const ACCENTS = {
  "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304',
  '.': '\u0307', u: '\u0306', v: '\u030C', H: '\u030B', c: '\u0327', k: '\u0328', r: '\u030A',
  d: '\u0323', b: '\u0331', t: '\u0361',
};
const SYMBOLS = {
  o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å',
  i: 'ı', j: 'ȷ', dh: 'ð', DH: 'Ð', th: 'þ', TH: 'Þ', ng: 'ŋ', NG: 'Ŋ', dj: 'đ', DJ: 'Đ',
  '&': '&', '%': '%', _: '_', '#': '#', $: '$', '{': '{', '}': '}', ' ': ' ', ',': ' ', ';': ' ', '!': '',
  textendash: '–', textemdash: '—', ldots: '…', dots: '…', cdot: '·', times: '×', infty: '∞',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', approx: '≈', cdots: '⋯', log: 'log', sqrt: '√',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ',
  tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ',
  Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', ell: 'ℓ',
  oplus: '⊕', otimes: '⊗', in: '∈', mathbb: '', mathcal: '', mathsf: '', mathrm: '', mathbf: '',
  textsc: '', textsf: '', texttt: '', textbf: '', textit: '', emph: '', textrm: '', mbox: '', url: '',
  mathit: '', mathtt: '', boldsymbol: '', operatorname: '', textsuperscript: '', textsubscript: '',
  rightarrow: '→', to: '→', leftarrow: '←', leftrightarrow: '↔', pm: '±', mid: '|', ast: '*',
  star: '⋆', circ: '∘', ne: '≠', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', langle: '⟨',
  rangle: '⟩', sim: '∼', equiv: '≡', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', forall: '∀',
  exists: '∃', neg: '¬', wedge: '∧', vee: '∨', ldotp: '.', colon: ':', quad: ' ', qquad: ' ',
  textquoteright: '’', textquoteleft: '‘', textregistered: '®', texttrademark: '™', copyright: '©',
};

export function latexToText(s) {
  if (!s) return '';
  if (!/[\\{}$~-]/.test(s)) return s.replace(/\s+/g, ' ').trim();
  let out = '';
  let i = 0;
  const n = s.length;
  // Read the argument of an accent/command: {x}, \cmd, or a single char.
  const readArg = () => {
    while (i < n && s[i] === ' ') i++;
    if (s[i] === '{') {
      let depth = 0; const start = i + 1;
      for (; i < n; i++) {
        if (s[i] === '{') depth++;
        else if (s[i] === '}') { depth--; if (!depth) { i++; return latexToText(s.slice(start, i - 1)); } }
      }
      return latexToText(s.slice(start));
    }
    if (s[i] === '\\') { const start = i; i++; while (i < n && /[A-Za-z]/.test(s[i])) i++; return latexToText(s.slice(start, i)); }
    return s[i++] || '';
  };
  while (i < n) {
    const c = s[i];
    if (c === '\\') {
      i++;
      let cmd = s[i] || '';
      if (/[A-Za-z]/.test(cmd)) { const start = i; while (i < n && /[A-Za-z]/.test(s[i])) i++; cmd = s.slice(start, i); }
      else i++;
      if (ACCENTS[cmd] && (cmd.length === 1)) {
        const arg = readArg();
        out += (arg === 'ı' ? 'i' : arg === 'ȷ' ? 'j' : arg).replace(/^(.)/u, '$1' + ACCENTS[cmd]);
      } else if (SYMBOLS[cmd] !== undefined) {
        out += SYMBOLS[cmd];
        if (/^[A-Za-z]+$/.test(cmd) && s[i] === ' ' && SYMBOLS[cmd] !== '') i++;
      } else {
        out += /^[A-Za-z]+$/.test(cmd) ? '' : cmd;
      }
    } else if (c === '{' || c === '}' || c === '$') i++;
    else if (c === '~') { out += ' '; i++; }
    else if (c === '-' && s[i + 1] === '-') {
      if (s[i + 2] === '-') { out += '—'; i += 3; } else { out += '–'; i += 2; }
    } else { out += c; i++; }
  }
  return out.normalize('NFC').replace(/\s+/g, ' ').trim();
}

// "A and B and C" -> "A, B, C"
export function authorList(s) {
  return latexToText(s).split(/\s+and\s+/).map((a) => a.trim()).filter(Boolean).join(', ');
}

// Lower-case, strip accents and punctuation, for substring search.
const FOLD = { ø: 'o', ł: 'l', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i', ð: 'd', þ: 'th', đ: 'd', ŋ: 'n', ȷ: 'j' };
export function fold(s) {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[øłßæœıðþđŋȷ]/g, (c) => FOLD[c])
    .replace(/[^a-z0-9:]+/g, ' ').trim();
}

export { MONTHS };
