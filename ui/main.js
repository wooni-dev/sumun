// [CORE-1·CORE-3] 상태와 새·바뀐 기록을 300ms마다 받아 그린다.
// 기록은 textContent로만 넣는다 — innerHTML을 쓰지 않는다(W2). CSP가 인라인·eval·바깥 요청을 막는다(tauri.conf.json).
// [CORE-3] 기록은 나중에 바뀔 수 있다(터널: 시작 → 결과 → 끝날 때 크기·시간). 같은 id의 줄은 새로 붙이지 않고 글자를 바꾼다(K6).
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
const stateEl = document.querySelector('[data-proxy-state]');
const list = document.getElementById('flows');
const rows = new Map();
let after = 0;

// [CORE-4] 실제로 연결한 주소는 " → 주소", 리바인딩으로 막힌 주소는 " (주소)"로 붙인다(C10·L11)
function text(f) {
  const result = f.status != null ? String(f.status) : (f.error ?? '');
  const size = f.up != null ? ` ↑${f.up}B ↓${f.down}B ${f.ms}ms` : '';
  const addr = f.addr != null ? ` → ${f.addr}` : '';
  const blocked = f.blocked != null ? ` (${f.blocked})` : '';
  // [CORE-4b] 허용 목록 덕분에 통과한 줄(M14)
  const allowed = f.allowed ? ' 허용' : '';
  return `${f.method} ${f.url} ${result}${allowed}${blocked}${addr}${size}`;
}

function draw(f) {
  let li = rows.get(f.id);
  if (!li) {
    li = document.createElement('li');
    li.dataset.flow = String(f.id);
    rows.set(f.id, li);
    list.append(li);
  }
  li.textContent = text(f);
}

async function tick() {
  try {
    stateEl.textContent = await invoke('proxy_state');
    const flows = await invoke('flows_since', { after });
    for (const f of flows) {
      draw(f);
      if (f.rev > after) after = f.rev;
    }
  } catch (e) {
    stateEl.textContent = '꺼짐(앱과 연결 안 됨)';
  }
  setTimeout(tick, 300);
}

tick();
