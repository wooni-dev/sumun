// [WID-3] 위젯 창 틀: 원격 디버깅 경고(wid3-cases WK6, 결정 WJ9·WN6 (가)).
// 1초마다 proxy_state를 묻고, 글자에 main과 같은 고정 경고(src/core/webview_env.rs WARNING)가 있으면 위젯 위쪽에 짧은 고정 경고를 보인다.
// 받은 글자를 그대로 그리지 않는다(포트 번호 등이 들어갈 수 있음). 저장소·창 사이 통신 API는 쓰지 않는다(WK12).
// 줄·건수·멈춤 단추는 WID-4(ui/widget.js).
const WARNING = '⚠ 원격 디버깅이 켜져 있음(다른 프로그램이 기록을 읽고 버튼을 누를 수 있음)';
const SHORT = '⚠ 원격 디버깅 켜짐 — 다른 프로그램이 기록을 읽고 버튼을 누를 수 있음';
const warnEl = document.querySelector('[data-widget-warning]');

function showWarning(on) {
  warnEl.textContent = on ? SHORT : '';
  warnEl.hidden = !on;
}

async function tick() {
  try {
    showWarning(String(await window.__TAURI_INTERNALS__.invoke('proxy_state')).includes(WARNING));
  } catch {
    // 앱과 연결이 안 되면 그대로 둔다(다음 틱에 다시)
  }
}

tick();
setInterval(tick, 1000);
