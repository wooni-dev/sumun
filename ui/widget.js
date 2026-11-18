// [WID-4] 위젯 표시: 최근 줄(메서드·호스트·결과)·건수·기록 멈춤 단추(wid-cases WD11~WD17·WD21, WE1, 결정 WJ2 (가)·WJ5 (나)·WJ11 (가),
// wid3-cases WK13·WN5 (가), 계획 결정 W4a~W4c — progress.md "[WID-4] 계획"). 일반 스크립트 — text.js(visible·hostOf·punyDecode·hostNote) 다음에 읽힌다.
// - 늘 위 창이라 주소의 경로·쿼리·사용자 정보를 보이지 않는다(WJ2). 받은 URL 원문은 남기지 않고 줄 글자만 최근 ROWS개 둔다(WK13·WD16).
// - 기록 글자는 textContent로만 넣는다(WD11 — HTML 해석 없음). 숨은 문자는 ⟨U+XXXX⟩(WD12), 긴 호스트는 앞을 자르고 끝을 남긴다(WD13 — CSS).
// - 갱신은 TICK_MS마다, 바뀐 때만 그린다(WD21). 멈춤 단추 글자는 코어가 돌려준 상태로만(WD17).
// - 부르는 명령: flows_since·paused·set_paused(위젯 넷 안 — 새 명령 없음).

var WIDGET_ROWS = 8;
var WIDGET_TICK_MS = 500;

// 평문 URL(스킴:/… 또는 스킴://…)은 호스트:포트만 — 사용자 정보(@ 앞)·경로·쿼리·조각을 뺀다. CONNECT 대상(스킴 없음)은 사용자 정보만 빼고 그대로(W4b)
// [WID-5] 코어는 거절한 요청도 받은 대상 글자 그대로 기록한다 — 경로·쿼리가 보일 수 있는 모양은 고정 글자로(WID 보고서 결정 1):
//  - /로 시작(프록시에 바로 보낸 요청 /login?…, //h/p?…) → "(경로만)"
//  - authority 안 ?·# 뒤에 @(사용자 정보 속 ? 또는 쿼리 속 @ — 호스트가 애매) → "(주소 해석 못 함)"
//  - CONNECT 대상에 ?·# → "(잘못된 대상)"
var WIDGET_PATH_ONLY = '(경로만)';
var WIDGET_UNCLEAR = '(주소 해석 못 함)';
var WIDGET_BAD_TARGET = '(잘못된 대상)';
function widgetHost(url) {
  const s = String(url ?? '');
  const m = /^[a-z][a-z0-9+.-]*:\/+/i.exec(s);
  if (m) {
    const authority = s.slice(m[0].length).split('/')[0];
    const cut = authority.search(/[?#]/);
    const head = cut < 0 ? authority : authority.slice(0, cut);
    if (cut >= 0 && authority.slice(cut).includes('@')) return WIDGET_UNCLEAR;
    return head.slice(head.lastIndexOf('@') + 1);
  }
  if (s.startsWith('/')) return WIDGET_PATH_ONLY;
  if (/[?#]/.test(s)) return WIDGET_BAD_TARGET;
  return s.slice(s.lastIndexOf('@') + 1);
}

// xn-- 꼬리표를 유니코드로(해독할 수 없으면 원문). 호스트 부분만 바꾸고 포트는 그대로(W4a)
function widgetUnicode(authority) {
  const host = hostOf(authority);
  if (!host || !host.split('.').some((l) => /^xn--/i.test(l))) return authority;
  const uni = host.split('.').map((l) => (/^xn--/i.test(l) ? punyDecode(l.slice(4)) ?? l : l)).join('.');
  const at = authority.lastIndexOf(host);
  return at < 0 ? authority : authority.slice(0, at) + uni + authority.slice(at + host.length);
}

// 한 기록 → 위젯 줄 글자(모두 숨은 문자 표시를 거친 글자). warn: 섞인 문자·긴 이름 경고, idn: 국제 이름 표시(경고 아님)
function widgetLine(f) {
  const authority = widgetHost(f.url);
  const result = f.status != null ? String(f.status) : f.error != null ? String(f.error) : '…';
  // [WID-5] 고정 글자는 이름이 아니다 — IDN·섞인 문자·긴 이름 표시 없이 그대로(O26 결함: 한글 고정 글자에 IDN이 붙음)
  if (authority === WIDGET_PATH_ONLY || authority === WIDGET_UNCLEAR || authority === WIDGET_BAD_TARGET) {
    return { method: visible(f.method ?? ''), host: authority, result: visible(result), warn: '', idn: false };
  }
  const note = hostNote(authority);
  const warn = note.includes('섞인 문자') ? '⚠ 섞인 문자' : note.includes('DNS 길이') ? '⚠ 긴 이름' : '';
  const shown = warn === '⚠ 긴 이름' ? authority : widgetUnicode(authority);
  // 국제 이름 표시는 ASCII 밖의 보이는 글자가 있을 때만(숨은 문자만 있는 이름은 표시 대상이 아니다 — 숨은 문자는 ⟨U+XXXX⟩로 따로 보임)
  const host = hostOf(shown);
  const idn = Array.from(host).some((c) => c.codePointAt(0) > 127 && !hiddenCp(c.codePointAt(0), false));
  return { method: visible(f.method ?? ''), host: visible(shown), result: visible(result), warn, idn };
}

// 최근 n줄(id가 큰 것)만 줄 글자로 둔다. 같은 id는 갱신, 지금 둔 것보다 작은 옛 id는 들이지 않는다. 바뀌었으면 true
function keepRecent(store, flows, n) {
  let changed = false;
  for (const f of flows) {
    if (!store.has(f.id) && store.size >= n && f.id < Math.min(...store.keys())) continue;
    const line = widgetLine(f);
    const old = store.get(f.id);
    if (!old || JSON.stringify(old) !== JSON.stringify(line)) {
      store.set(f.id, line);
      changed = true;
    }
    while (store.size > n) store.delete(Math.min(...store.keys()));
  }
  return changed;
}

// 세 자리마다 쉼표(줄이지 않음 — 트레이와 같은 모양)
function groupCount(n) {
  const d = String(Math.max(0, Math.floor(Number(n) || 0)));
  return d.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// ---------- 화면(문서가 있을 때만 — 테스트는 순수 함수만 부른다) ----------
if (typeof document !== 'undefined') {
  // 명령 이름은 부르는 곳마다 글자 그대로(감싸는 함수 없이 — 정적 검사가 이름을 읽는다)
  const app = () => window.__TAURI_INTERNALS__;
  const rowsEl = document.querySelector('[data-widget-rows]');
  const countEl = document.querySelector('[data-widget-count]');
  const pauseEl = document.querySelector('button[data-action="pause"]');
  const recent = new Map();
  let after = 0;
  let total = 0;
  let paused = null;

  const span = (part, txt) => {
    const e = document.createElement('span');
    e.dataset.part = part;
    e.textContent = txt;
    return e;
  };

  function row(l) {
    const li = document.createElement('li');
    li.dataset.widgetFlow = '';
    const host = document.createElement('span');
    host.dataset.part = 'host';
    const inner = document.createElement('span');
    inner.textContent = l.host;
    host.append(inner);
    li.append(span('method', l.method), host);
    if (l.idn) {
      const b = document.createElement('span');
      b.dataset.widgetIdn = '';
      b.className = 'badge';
      b.textContent = 'IDN';
      li.append(b);
    }
    if (l.warn) {
      const b = document.createElement('span');
      b.dataset.widgetWarn = '';
      b.className = 'badge warn';
      b.textContent = l.warn;
      li.append(b);
    }
    li.append(span('result', l.result));
    return li;
  }

  // 호스트가 칸보다 길면 앞을 잘랐다는 표시(CSS가 끝을 남기고 앞에 …)
  function markCut() {
    for (const h of rowsEl.querySelectorAll('[data-part="host"]')) {
      const inner = h.firstElementChild;
      h.toggleAttribute('data-cut', !!inner && inner.scrollWidth > h.clientWidth + 0.5);
    }
  }

  function draw() {
    const ids = [...recent.keys()].sort((a, b) => b - a);
    rowsEl.replaceChildren(...ids.map((id) => row(recent.get(id))));
    countEl.textContent = `${groupCount(total)}건`;
    markCut();
  }

  function drawPaused(p) {
    if (p === paused) return;
    paused = p === true;
    pauseEl.textContent = paused ? '기록 다시 시작' : '기록 멈춤';
  }

  pauseEl.addEventListener('click', async () => {
    try {
      drawPaused(await app().invoke('set_paused', { paused: !paused }));
    } catch {
      // 앱과 연결이 안 되면 글자를 바꾸지 않는다(다음 틱에 코어 상태로)
    }
  });

  async function tick() {
    try {
      drawPaused(await app().invoke('paused'));
      let changed = false;
      for (;;) {
        const flows = await app().invoke('flows_since', { after });
        for (const f of flows) {
          if (f.rev > after) after = f.rev;
          // 건수 = 켠 뒤 기록한 총수 = 가장 큰 id(코어 recorded — id는 저장할 때만 1씩 늘어남, WJ5 (나))
          if (f.id > total) {
            total = f.id;
            changed = true;
          }
        }
        if (keepRecent(recent, flows, WIDGET_ROWS)) changed = true;
        // 한 번에 500줄까지만 온다 — 꽉 차서 왔으면 남은 것을 바로 이어 받는다
        if (flows.length < 500) break;
      }
      if (changed) draw();
    } catch {
      // 앱과 연결이 안 되면 그대로 둔다(다음 틱에 다시)
    }
    setTimeout(tick, WIDGET_TICK_MS);
  }

  countEl.textContent = '0건';
  tick();
}
