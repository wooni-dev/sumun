// [NET-6] 연결 칸: 수집기에서 받은 PC 전체 연결 줄을 main 창에 그린다(docs/ai/net6-cases.md, 결정 D-V1·D-V3~D-V6·D-V8).
// - conns_since({ q: { after } })로 바뀐 줄만 이어 받는다(한 번에 500줄 — 꽉 차서 오면 바로 이어 받음).
// - 글자는 textContent로만, 숨은 문자는 ⟨U+XXXX⟩(ui/text.js visible — HTTP 줄과 같은 규칙), 상대 이름에 hostNote(V14·V15·V17).
//   data-* 속성에도 표시를 거친 글자만 넣는다(V15).
// - HTTP 목록(#flows) 밖의 따로 목록, data-flow 없음·누르기 없음(상세 없음 — D-V8, V7·V8). HTTP 필터는 걸지 않는다(D-V4).
// - 칸마다 방향 격리(style.css — V16). 프로그램 이름이 길면 앞을 잘라 끝(확장자)이 보이게(V18). 경로가 없으면 "시작 기록 없음"(V20).
// - 상태 칸: 고정 문구 + 숫자(연결·지운 줄·놓친·버린·계정 모름 — D-V5·D-V6, V11·V23). 코어가 지운 줄(id 1..지운 줄 수)은 창에서도 지운다.
// [NET-6b] - 중계 칸: 코어가 relay(줄 PID = 앱 자신의 PID — D-V2)라고 한 줄만 "프록시 중계". 칸은 모든 줄에 두어 줄마다 요소 수가 같다(V21).
//   - 프로그램 합계(D-V7): 응답의 progs를 따로 목록 [data-net-progs]에 — 줄이 밀려나도 남는다(V12). 글자 규칙은 줄과 같다.
// [NET-7] - 시작 시각 칸(줄 맨 앞, D-W1~D-W3): 코어가 준 started(유닉스 밀리초)를 data-started에, 지역 시각 HH:MM:SS를 [data-col=started]에. 모르면 "-".
//   - 한 작업에 100개(줄·합계)까지만 그리고 다음 작업으로 넘긴다 — 긴 이름 500줄을 한 번에 그리면 긴 작업 92~164ms(V5, 실측 e73c1c8).
// [NET-15] - 끝난 줄(코어의 ended > 0 — 프로그램 끝·TCP 끊김·UDP 60초 조용, D-H1·D-H6)은 메인 목록에서 빼 [data-net-history] 맨 위로 옮긴다.
//   같은 li(data-conn 그대로)에 data-ended(유닉스 밀리초)와 끝 시각 칸 [data-col=ended] HH:MM:SS. 상태 "연결 N"의 N = 메인 목록(살아 있는 줄) 수.
(() => {
  const call = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const stateEl = document.querySelector('[data-net-state]');
  const pausedEl = document.querySelector('[data-net-paused]');
  const list = document.querySelector('[data-net-list]');
  const progList = document.querySelector('[data-net-progs]');
  const histList = document.querySelector('[data-net-history]');
  const histCount = document.querySelector('[data-net-history-count]');
  const rows = new Map();
  // 합계: 열쇠(경로, 없으면 이름) → { li, rev }
  const sums = new Map();
  const MAX_SUMS = 1000;
  const CHUNK = 100;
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
  // [NET-7] 유닉스 밀리초 → 지역 시각 HH:MM:SS(24시간·두 자리 — 지역 설정 글자에 기대지 않음, D-W3)
  const two = (n) => String(n).padStart(2, '0');
  const hms = (ms) => { const t = new Date(ms); return `${two(t.getHours())}:${two(t.getMinutes())}:${two(t.getSeconds())}`; };

  // 경로가 없을 때의 고정 문구: 목록 이름(먼저 돌던 프로그램)과 시작 기록 없음을 구별(NET-12 D-P3)
  const noPath = (x) => (x.listed === true ? '경로 모름 — 먼저 돌던 프로그램' : '시작 기록 없음');

  function draw(c) {
    let li = rows.get(c.id);
    // [NET-15] 끝 시각(유닉스 밀리초 — 살아 있으면 0)
    const ended = Number.isSafeInteger(c.ended) && c.ended > 0 ? c.ended : 0;
    if (!li) {
      li = document.createElement('li');
      li.dataset.conn = String(c.id);
      rows.set(c.id, li);
      if (!ended) list.append(li);
    }
    if (ended && li.parentNode !== histList) histList.prepend(li);
    if (ended) li.dataset.ended = String(ended);
    else delete li.dataset.ended;
    const prog = visible(String(c.prog));
    const peer = visible(String(c.peer));
    const path = c.path ? visible(String(c.path)) : '';
    li.dataset.prog = prog;
    li.dataset.peer = peer;
    li.dataset.sent = String(c.sent);
    li.dataset.recv = String(c.recv);
    li.dataset.pid = String(c.pid);
    li.dataset.path = path;
    // [NET-7] 시작 시각(유닉스 밀리초 숫자 — 모르면 0, D-W2·D-W3)
    const started = Number.isSafeInteger(c.started) && c.started > 0 ? c.started : 0;
    li.dataset.started = String(started);
    if (c.relay === true) li.dataset.relay = '1';
    else delete li.dataset.relay;
    // [NET-12] 목록 이름 줄(경로 모름 — D-P3). 이름 글자가 아니라 listed 칸으로 구별(P8)
    if (c.listed === true) li.dataset.listed = '1';
    else delete li.dataset.listed;
    const kind = document.createElement('span');
    kind.dataset.kind = '';
    kind.textContent = '연결';
    const parts = [
      kind,
      ...(ended ? [span('ended', hms(ended))] : []),
      span('started', started ? hms(started) : '-'),
      span('prog', cut(prog)),
      span('pid', String(c.pid)),
      span('peer', peer + hostNote(String(c.peer))),
      span('sent', String(c.sent)),
      span('recv', String(c.recv)),
      span('path', path || noPath(c)),
      span('relay', c.relay === true ? '프록시 중계' : ''),
    ];
    const kids = [];
    parts.forEach((p, i) => {
      if (i) kids.push(document.createTextNode(' '));
      kids.push(p);
    });
    li.replaceChildren(...kids);
  }

  // 프로그램 합계 한 개(D-V7). 같은 열쇠는 rev가 더 큰 것만 반영
  function drawSum(g) {
    const key = g.listed === true ? `l:${g.prog}` : g.path ? `p:${g.path}` : `n:${g.prog}`;
    let s = sums.get(key);
    if (s && !(g.rev > s.rev)) return;
    if (!s) {
      const li = document.createElement('li');
      li.dataset.progSum = '';
      s = { li, rev: 0 };
      sums.set(key, s);
      progList.append(li);
    }
    s.rev = g.rev;
    const prog = visible(String(g.prog));
    const path = g.path ? visible(String(g.path)) : '';
    const li = s.li;
    li.dataset.prog = prog;
    li.dataset.path = path;
    li.dataset.conns = String(g.conns);
    li.dataset.sent = String(g.sent);
    li.dataset.recv = String(g.recv);
    if (g.listed === true) li.dataset.listed = '1';
    else delete li.dataset.listed;
    const parts = [span('prog', cut(prog)), span('conns', `연결 ${g.conns}`), span('sent', String(g.sent)), span('recv', String(g.recv)), span('path', path || noPath(g))];
    const kids = [];
    parts.forEach((p, i) => {
      if (i) kids.push(document.createTextNode(' '));
      kids.push(p);
    });
    li.replaceChildren(...kids);
    if (sums.size > MAX_SUMS) {
      const old = [...sums.entries()].sort((a, b) => a[1].rev - b[1].rev).slice(0, sums.size - MAX_SUMS);
      for (const [k, v] of old) {
        v.li.remove();
        sums.delete(k);
      }
    }
  }

  const yieldTask = () => new Promise((r) => setTimeout(r, 0));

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
      // 줄과 합계를 한 작업에 CHUNK개까지(V5)
      const work = [...p.rows.map((c) => [0, c]), ...(Array.isArray(p.progs) ? p.progs : []).map((g) => [1, g])];
      for (let i = 0; i < work.length; i++) {
        if (i && i % CHUNK === 0) await yieldTask();
        const [k, v] = work[i];
        if (k === 1) {
          drawSum(v);
          continue;
        }
        if (v.id > evictedUpTo) draw(v);
        if (v.rev > after) after = v.rev;
      }
      dropEvicted(Number(p.evicted) || 0);
      trim();
      // 바뀌었을 때만 쓴다 — 0.3초마다 같은 글자를 다시 쓰면 main 창의 다른 명령이 느려진다(O26 결함, net6-perf P1)
      const live = list.childElementCount;
      const hc = String(rows.size - live);
      if (histCount.textContent !== hc) histCount.textContent = hc;
      const st = `${p.head} · 연결 ${live} · 지운 줄 ${num(p.evicted)} · 놓친 ${num(p.lost)} · 버린 ${num(p.dropped)} · 계정 모름 ${num(p.unowned)}`;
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
