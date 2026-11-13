// [CORE-1] 상태와 새 기록을 300ms마다 받아 그린다.
// 기록은 textContent로만 넣는다 — innerHTML을 쓰지 않는다(W2). CSP가 인라인·eval·바깥 요청을 막는다(tauri.conf.json).
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
const stateEl = document.querySelector('[data-proxy-state]');
const list = document.getElementById('flows');
let after = 0;

function row(f) {
  const li = document.createElement('li');
  li.dataset.flow = String(f.id);
  const result = f.status != null ? String(f.status) : (f.error ?? '');
  li.textContent = `${f.method} ${f.url} ${result}`;
  return li;
}

async function tick() {
  try {
    stateEl.textContent = await invoke('proxy_state');
    const flows = await invoke('flows_since', { after });
    for (const f of flows) {
      list.append(row(f));
      if (f.id > after) after = f.id;
    }
  } catch (e) {
    stateEl.textContent = '꺼짐(앱과 연결 안 됨)';
  }
  setTimeout(tick, 300);
}

tick();
