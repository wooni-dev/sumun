// [NET-6] 연결 칸: 수집기에서 받은 PC 전체 연결 줄을 main 창에 그린다(docs/ai/net6-cases.md, 결정 D-V1·D-V3~D-V6·D-V8).
// - conns_since({ q: { after } })로 바뀐 줄만 이어 받는다(한 번에 500줄 — 꽉 차서 오면 바로 이어 받음).
// - 글자는 textContent로만, 숨은 문자는 ⟨U+XXXX⟩(ui/text.js visible — HTTP 줄과 같은 규칙), 상대 이름에 hostNote(V14·V15·V17).
//   data-* 속성에도 표시를 거친 글자만 넣는다(V15).
// - HTTP 목록(#flows) 밖의 따로 목록, data-flow 없음·누르기 없음(상세 없음 — D-V8, V7·V8). HTTP 필터는 걸지 않는다(D-V4).
// - 칸마다 방향 격리(style.css — V16). 프로그램 이름이 길면 앞을 잘라 끝(확장자)이 보이게(V18). 경로가 없으면 "시작 기록 없음"(V20).
// - 상태 칸: 고정 문구 + 숫자(연결·지운 줄·놓친·버린·계정 모름 — D-V5·D-V6, V11·V23). 코어가 지운 줄(id 1..지운 줄 수)은 창에서도 지운다.
(() => {
  const call = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const stateEl = document.querySelector('[data-net-state]');
  const pausedEl = document.querySelector('[data-net-paused]');
  const list = document.querySelector('[data-net-list]');
  const rows = new Map();
  let after = 0;
  let evictedUpTo = 0;
  // 창도 코어와 같은 10,000줄까지만(넘으면 id가 작은 줄부터)
  const MAX_ROWS = 10000;
  const PROG_MAX = 80;

  const span = (col, text) => {
    const s = document.createElement('span');
    s.dataset.col = col;
    s.textContent = text;
    return s;
  };
  const cut = (s) => {
    const a = Array.from(s);
    return a.length > PROG_MAX ? `…${a.slice(a.length - (PROG_MAX - 1)).join('')}` : s;
  };

  function draw(c) {
    let li = rows.get(c.id);
    if (!li) {
      li = document.createElement('li');
      li.dataset.conn = String(c.id);
      rows.set(c.id, li);
      list.append(li);
    }
    const prog = visible(String(c.prog));
    const peer = visible(String(c.peer));
    const path = c.path ? visible(String(c.path)) : '';
    li.dataset.prog = prog;
    li.dataset.peer = peer;
    li.dataset.sent = String(c.sent);
    li.dataset.recv = String(c.recv);
    li.dataset.pid = String(c.pid);
    li.dataset.path = path;
    const kind = document.createElement('span');
    kind.dataset.kind = '';
    kind.textContent = '연결';
    const parts = [
      kind,
      span('prog', cut(prog)),
      span('pid', String(c.pid)),
      span('peer', peer + hostNote(String(c.peer))),
      span('sent', String(c.sent)),
      span('recv', String(c.recv)),
      span('path', path || '시작 기록 없음'),
    ];
    const kids = [];
    parts.forEach((p, i) => {
      if (i) kids.push(document.createTextNode(' '));
      kids.push(p);
    });
    li.replaceChildren(...kids);
  }

  function dropEvicted(n) {
    if (!(n > evictedUpTo)) return;
    for (let id = evictedUpTo + 1; id <= n; id++) {
      const li = rows.get(id);
      if (!li) continue;
      li.remove();
      rows.delete(id);
    }
    evictedUpTo = n;
  }

  function trim() {
    if (rows.size <= MAX_ROWS) return;
    const ids = [...rows.keys()].sort((a, b) => a - b);
    for (const id of ids.slice(0, rows.size - MAX_ROWS)) {
      rows.get(id).remove();
      rows.delete(id);
    }
  }

  const num = (v) => (Number.isSafeInteger(v) && v >= 0 ? String(v) : '0');

  async function tick() {
    try {
      const p = await call('conns_since', { q: { after } });
      for (const c of p.rows) {
        if (c.id > evictedUpTo) draw(c);
        if (c.rev > after) after = c.rev;
      }
      dropEvicted(Number(p.evicted) || 0);
      trim();
      // 바뀌었을 때만 쓴다 — 0.3초마다 같은 글자를 다시 쓰면 main 창의 다른 명령이 느려진다(O26 결함, net6-perf P1)
      const st = `${p.head} · 연결 ${rows.size} · 지운 줄 ${num(p.evicted)} · 놓친 ${num(p.lost)} · 버린 ${num(p.dropped)} · 계정 모름 ${num(p.unowned)}`;
      if (stateEl.textContent !== st) stateEl.textContent = st;
      const pz = p.paused ? '기록 멈춤 — 새 연결·크기는 다시 시작한 뒤부터' : '';
      if (pausedEl.textContent !== pz) pausedEl.textContent = pz;
      if (p.rows.length >= 500) return setTimeout(tick, 0);
    } catch (e) {
      stateEl.textContent = '수집기 상태 모름(앱과 연결 안 됨)';
    }
    setTimeout(tick, 300);
  }

  tick();
})();
