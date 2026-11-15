// [CORE-1·CORE-3] 상태와 새·바뀐 기록을 300ms마다 받아 그린다.
// 기록은 textContent로만 넣는다 — innerHTML을 쓰지 않는다(W2). CSP가 인라인·eval·바깥 요청을 막는다(tauri.conf.json).
// [CORE-3] 기록은 나중에 바뀔 수 있다(터널: 시작 → 결과 → 끝날 때 크기·시간). 같은 id의 줄은 새로 붙이지 않고 글자를 바꾼다(K6).
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
const stateEl = document.querySelector('[data-proxy-state]');
const list = document.getElementById('flows');
const rows = new Map();
let after = 0;
// [CORE-5d] 창도 코어와 같은 10,000줄까지만 둔다 — 넘으면 id가 작은 줄부터 지운다(V11·S3).
// 코어가 크기(256MiB) 때문에 먼저 지운 줄은 여기서 알 수 없어 남을 수 있다(상세 화면을 만들 때 APP에서 맞춘다)
const MAX_ROWS = 10000;

function trimRows() {
  if (rows.size <= MAX_ROWS) return;
  const ids = [...rows.keys()].sort((a, b) => a - b);
  for (const id of ids.slice(0, rows.size - MAX_ROWS)) {
    rows.get(id).remove();
    rows.delete(id);
  }
}
// [CORE-5] 기록 멈춤 버튼(Q4 (나) — 기록만 멈추고 중계는 계속). 원하는 상태를 보낸다(N8 (가)).
// 버튼 글자는 코어가 돌려준 상태로만 바꾼다 — 화면과 실제가 어긋나지 않게(V4)
const pauseBtn = document.querySelector('button[data-action="pause"]');
let paused = false;

function drawPaused(p) {
  paused = p === true;
  pauseBtn.textContent = paused ? '기록 다시 시작' : '기록 멈춤';
}

pauseBtn.addEventListener('click', async () => {
  try {
    drawPaused(await invoke('set_paused', { paused: !paused }));
    stateEl.textContent = await invoke('proxy_state');
  } catch (e) {
    stateEl.textContent = '꺼짐(앱과 연결 안 됨)';
  }
});

// [CORE-4] 실제로 연결한 주소는 " → 주소", 리바인딩으로 막힌 주소는 " (주소)"로 붙인다(C10·L11)
function text(f) {
  const result = f.status != null ? String(f.status) : (f.error ?? '');
  const size = f.up != null ? ` ↑${f.up}B ↓${f.down}B ${f.ms}ms` : '';
  const addr = f.addr != null ? ` → ${f.addr}` : '';
  const blocked = f.blocked != null ? ` (${f.blocked})` : '';
  // [CORE-4b] 허용 목록 덕분에 통과한 줄(M14)
  const allowed = f.allowed ? ' 허용' : '';
  // [CORE-5c] 평문 본문 크기(R1 — 목록에는 크기만, 헤더·본문은 상세에서). chunked는 푼 데이터 기준
  const body = (f.req_size != null ? ` 요청 ${f.req_size}B` : '') + (f.resp_size != null ? ` 응답 ${f.resp_size}B` : '') + (f.req_cut || f.resp_cut ? ' (잘림)' : '');
  return `${f.method} ${f.url} ${result}${allowed}${blocked}${addr}${size}${body}`;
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
    drawPaused(await invoke('paused'));
    const flows = await invoke('flows_since', { after });
    for (const f of flows) {
      draw(f);
      if (f.rev > after) after = f.rev;
    }
    trimRows();
    // [CORE-5b] 한 번에 500줄까지만 온다(N15) — 꽉 차서 왔으면 남은 것을 바로 이어 받는다
    if (flows.length >= 500) return setTimeout(tick, 0);
  } catch (e) {
    stateEl.textContent = '꺼짐(앱과 연결 안 됨)';
  }
  setTimeout(tick, 300);
}

tick();
