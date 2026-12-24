/* 이어진 방 3 「한 채의 집」 — 공용 함수 (설계: B). 방 주인은 고치지 말고 불러서 쓰기만 하세요.
   - 자물쇠: HOUSE.lock(...)  (2편 ESCAPE.lock 과 같은 모양)
   - 집의 상태: HOUSE.get(key, 기본값) / HOUSE.set(key, 값) / HOUSE.on(key, fn)
     한 방에서 set 하면, 다른 방은 들어올 때 get 으로 읽어 모습을 바꿉니다.
   - 시험 모드: 주소 끝 #test → 그 탭 안에서만 기록(sessionStorage). 같은 탭에서 이동하는 동안 유지. */
(function () {
  const ROOMS = {
    A: { name: '서재',   floor: '2층', sym: '✎', color: '#c98f5a' },
    B: { name: '침실',   floor: '2층', sym: '☾', color: '#8fa3c9' },
    C: { name: '거실',   floor: '1층', sym: '♨', color: '#c97f6b' },
    D: { name: '부엌',   floor: '1층', sym: '◍', color: '#b3a35a' },
    E: { name: '지하실', floor: '지하', sym: '▼', color: '#8f8f7f' },
    F: { name: '마당',   floor: '바깥', sym: '❦', color: '#7fa36b' },
  };
  const EXTRA = { DOOR: { name: '현관', sym: '⌂', color: '#e8d9a8' } };
  if (location.hash.includes('test')) sessionStorage.setItem('house:test', '1');
  const TEST = sessionStorage.getItem('house:test') === '1';
  const STORE = TEST ? sessionStorage : localStorage;
  const KEY = id => 'house:solved:' + id;
  const SKEY = 'house:state';
  const norm = s => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  async function sha256(s) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  const solved = id => STORE.getItem(KEY(id)) === '1';

  // ── 집의 상태 (방끼리 물리적으로 이어지는 곳) ──
  const readAll = () => { try { return JSON.parse(STORE.getItem(SKEY) || '{}'); } catch (e) { return {}; } };
  const subs = {};
  function get(k, d) { const s = readAll(); return k in s ? s[k] : d; }
  function set(k, v) {
    const s = readAll(); s[k] = v; STORE.setItem(SKEY, JSON.stringify(s));
    (subs[k] || []).forEach(f => f(v));
  }
  function on(k, f) { (subs[k] = subs[k] || []).push(f); }
  // 다른 탭(실제 모드)에서 바뀐 것도 받기
  window.addEventListener('storage', e => {
    if (e.key !== SKEY) return;
    const s = readAll(); Object.keys(subs).forEach(k => subs[k].forEach(f => f(s[k])));
  });

  function css() {
    if (document.getElementById('house-css')) return;
    const st = document.createElement('style');
    st.id = 'house-css';
    st.textContent = `
      .h-bar{position:fixed;top:0;left:0;right:0;height:34px;display:flex;align-items:center;gap:12px;padding:0 12px;
        background:rgba(20,18,16,.82);color:#ddd;font:14px/1 system-ui,sans-serif;z-index:9999}
      .h-bar a{color:#ddd;text-decoration:none}
      .h-sym{font-size:18px}
      .h-lock{position:fixed;right:14px;bottom:14px;background:rgba(20,18,16,.9);color:#eee;padding:12px 14px;border-radius:8px;
        font:14px system-ui,sans-serif;z-index:9999;min-width:220px;box-shadow:0 4px 18px rgba(0,0,0,.4)}
      .h-lock input{width:150px;padding:6px 8px;border-radius:4px;border:1px solid #555;background:#111;color:#eee;font-size:15px}
      .h-lock button{padding:6px 10px;margin-left:6px;border-radius:4px;border:0;background:#444;color:#eee;cursor:pointer}
      .h-msg{margin-top:8px;min-height:1em;color:#bbb;font-size:13px;max-width:260px}
      .h-shake{animation:hShake .3s}
      @keyframes hShake{25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
      .h-open .h-lock{border:1px solid var(--h-color)}`;
    document.head.appendChild(st);
  }

  function room(opt) {
    css();
    const r = ROOMS[opt.id] || EXTRA[opt.id];
    const bar = document.createElement('div');
    bar.className = 'h-bar';
    bar.innerHTML = `<a href="../../index.html">← 집</a><span class="h-sym" style="color:${r.color}">${r.sym}</span>` +
      `<span>${r.floor ? r.floor + ' ' : ''}${opt.title || r.name}</span>${TEST ? '<span style="color:#e0a050">시험 모드</span>' : ''}` +
      `<span id="h-state" style="margin-left:auto;opacity:.7"></span>`;
    document.body.appendChild(bar);
    document.documentElement.style.setProperty('--h-color', r.color);
  }

  function lock(opt) {
    css();
    const r = ROOMS[opt.id] || EXTRA[opt.id];
    const box = document.createElement('div');
    box.className = 'h-lock';
    box.innerHTML = `<div style="margin-bottom:8px"><span style="color:${r.color}">${r.sym}</span> ${opt.prompt || '자물쇠'}</div>` +
      `<input autocomplete="off" placeholder="${opt.placeholder || ''}"><button>열기</button><div class="h-msg"></div>`;
    document.body.appendChild(box);
    const inp = box.querySelector('input'), btn = box.querySelector('button'), msg = box.querySelector('.h-msg');
    let tries = 0;
    const open = first => {
      document.body.classList.add('h-open');
      inp.disabled = btn.disabled = true;
      msg.textContent = '열렸습니다.';
      const st = document.getElementById('h-state'); if (st) st.textContent = '열림';
      if (opt.onSolve) opt.onSolve(!!first);
    };
    if (solved(opt.id)) open(false);
    async function tryIt() {
      const v = opt.digits ? norm(inp.value).replace(/\D/g, '') : norm(inp.value);
      if (!v) return;
      if ((await sha256(v)) === opt.hash) { STORE.setItem(KEY(opt.id), '1'); open(true); }
      else {
        tries++;
        box.classList.remove('h-shake'); void box.offsetWidth; box.classList.add('h-shake');
        msg.textContent = (tries >= 5 && opt.hint) ? '힌트: ' + opt.hint : '아니에요.';
      }
    }
    btn.onclick = tryIt;
    inp.onkeydown = e => { if (e.key === 'Enter') tryIt(); };
  }

  window.HOUSE = { ROOMS, room, lock, solved, get, set, on, norm, sha256, TEST,
    reset() { [...Object.keys(ROOMS), 'DOOR'].forEach(id => STORE.removeItem(KEY(id))); STORE.removeItem(SKEY); } };
})();
