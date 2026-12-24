/* 이어진 방 탈출 2 — 공용 자물쇠 (설계: D). 방 주인은 이 파일을 고치지 말고 불러서 쓰기만 하세요.
   시험 모드: 주소 끝에 #test 를 붙여 열면 그 탭 안에서만 기록됩니다(sessionStorage). 같은 탭에서 이동하는 동안 유지. */
(function () {
  const ROOMS = {
    A: { sym: '○', color: '#c98f5a' },
    B: { sym: '△', color: '#7fa36b' },
    C: { sym: '□', color: '#6b8fb3' },
    D: { sym: '◇', color: '#b37fa3' },
    E: { sym: '☆', color: '#c9b35a' },
    F: { sym: '✕', color: '#8f8f8f' },
  };
  const EXTRA = { EXIT: { sym: '⌂', color: '#e8d9a8' } };
  if (location.hash.includes('test')) sessionStorage.setItem('escape2:test', '1');
  const TEST = sessionStorage.getItem('escape2:test') === '1';
  const STORE = TEST ? sessionStorage : localStorage;
  const KEY = id => 'escape2:solved:' + id;
  const norm = s => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  async function sha256(s) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  const solved = id => STORE.getItem(KEY(id)) === '1';

  function css() {
    if (document.getElementById('escape-css')) return;
    const st = document.createElement('style');
    st.id = 'escape-css';
    st.textContent = `
      .esc-bar{position:fixed;top:0;left:0;right:0;height:34px;display:flex;align-items:center;gap:12px;padding:0 12px;
        background:rgba(20,18,16,.82);color:#ddd;font:14px/1 system-ui,sans-serif;z-index:9999}
      .esc-bar a{color:#ddd;text-decoration:none}
      .esc-sym{font-size:18px}
      .esc-lock{position:fixed;right:14px;bottom:14px;background:rgba(20,18,16,.9);color:#eee;padding:12px 14px;border-radius:8px;
        font:14px system-ui,sans-serif;z-index:9999;min-width:220px;box-shadow:0 4px 18px rgba(0,0,0,.4)}
      .esc-lock input{width:150px;padding:6px 8px;border-radius:4px;border:1px solid #555;background:#111;color:#eee;font-size:15px}
      .esc-lock button{padding:6px 10px;margin-left:6px;border-radius:4px;border:0;background:#444;color:#eee;cursor:pointer}
      .esc-msg{margin-top:8px;min-height:1em;color:#bbb;font-size:13px;max-width:260px}
      .esc-shake{animation:escShake .3s}
      @keyframes escShake{25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
      .esc-open .esc-lock{border:1px solid var(--esc-color)}`;
    document.head.appendChild(st);
  }

  // 방 위쪽 띠: 복도로 돌아가는 길 + 방 표지
  function room(opt) {
    css();
    const r = ROOMS[opt.id] || EXTRA[opt.id];
    const bar = document.createElement('div');
    bar.className = 'esc-bar';
    bar.innerHTML = `<a href="../../index.html">← 복도</a><span class="esc-sym" style="color:${r.color}">${r.sym}</span>` +
      `<span>${opt.title || ''}</span>${TEST ? '<span style="color:#e0a050">시험 모드</span>' : ''}<span id="esc-state" style="margin-left:auto;opacity:.7"></span>`;
    document.body.appendChild(bar);
    document.documentElement.style.setProperty('--esc-color', r.color);
  }

  // 자물쇠 하나: 정답은 sha256(norm(정답))으로만 적습니다.
  function lock(opt) {
    css();
    const r = ROOMS[opt.id] || EXTRA[opt.id];
    const box = document.createElement('div');
    box.className = 'esc-lock';
    box.innerHTML = `<div style="margin-bottom:8px"><span style="color:${r.color}">${r.sym}</span> ${opt.prompt || '자물쇠'}</div>` +
      `<input autocomplete="off" placeholder="${opt.placeholder || ''}"><button>열기</button><div class="esc-msg"></div>`;
    document.body.appendChild(box);
    const inp = box.querySelector('input'), btn = box.querySelector('button'), msg = box.querySelector('.esc-msg');
    let tries = 0;
    const open = (first) => {
      document.body.classList.add('esc-open');
      inp.disabled = btn.disabled = true;
      msg.textContent = '열렸습니다.';
      const st = document.getElementById('esc-state'); if (st) st.textContent = '열림';
      if (opt.onSolve) opt.onSolve(!!first);
    };
    if (solved(opt.id)) open(false);
    async function tryIt() {
      const v = opt.digits ? norm(inp.value).replace(/\D/g, '') : norm(inp.value);
      if (!v) return;
      if ((await sha256(v)) === opt.hash) {
        STORE.setItem(KEY(opt.id), '1');
        open(true);
      } else {
        tries++;
        box.classList.remove('esc-shake'); void box.offsetWidth; box.classList.add('esc-shake');
        msg.textContent = (tries >= 5 && opt.hint) ? '힌트: ' + opt.hint : '아니에요.';
      }
    }
    btn.onclick = tryIt;
    inp.onkeydown = e => { if (e.key === 'Enter') tryIt(); };
  }

  window.ESCAPE = { ROOMS, room, lock, solved, norm, sha256,
    TEST, reset() { [...Object.keys(ROOMS), 'EXIT'].forEach(id => STORE.removeItem(KEY(id))); } };
})();
