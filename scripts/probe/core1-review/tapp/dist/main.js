// [CORE-1 검토] 웹뷰 안 관찰. 결과는 report 명령으로 stdout에.
const I = window.__TAURI_INTERNALS__;
const rep = (m) => I.invoke('report', { msg: String(m) }).catch(() => {});
window.rep = rep;
(async () => {
  rep('origin=' + location.origin + ' href=' + location.href);
  rep('withGlobalTauri __TAURI__=' + typeof window.__TAURI__);
  rep('cspMeta=' + (document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? 'none'));
  const c = await I.invoke('cfg');
  const ext = c.ext;
  // 1) 기록 칸에 들어간 표식을 innerHTML로 그리면
  const d = document.createElement('div');
  document.body.appendChild(d);
  d.innerHTML = '<img src=x onerror="window.__TAURI_INTERNALS__.invoke(\'report\',{msg:\'XSS-onerror-ran\'})">';
  // 2) 인라인 <script>를 DOM에 꽂으면
  const s = document.createElement('script');
  s.textContent = "window.rep('inline-script-ran')";
  document.body.appendChild(s);
  // 3) eval
  try { eval("window.rep('eval-ran')"); } catch (e) { rep('eval-blocked ' + e.name); }
  // 4) 코어 플러그인 명령
  for (const [cmd, args] of [
    ['plugin:event|emit', { event: 'probe', payload: 1 }],
    ['plugin:window|title', { label: 'main' }],
    ['plugin:window|set_title', { label: 'main', value: 'pwned' }],
    ['plugin:window|close', { label: 'nonexistent' }],
    ['plugin:webview|create_webview_window', { options: { label: 'evil', url: `http://127.0.0.1:${ext}/page-newwin` } }],
    ['plugin:app|version', {}],
    ['plugin:path|resolve_directory', { directory: 6 }],
    ['plugin:opener|open_url', { url: 'file:///C:/' }],
  ]) {
    try { const r = await I.invoke(cmd, args); rep(`cmd-ok ${cmd} → ${JSON.stringify(r)}`); } catch (e) { rep(`cmd-err ${cmd} → ${e}`); }
  }
  // 5) 외부로 fetch, 이미지
  try { const r = await fetch(`http://127.0.0.1:${ext}/fetch-from-app`); rep('fetch-ok ' + r.status); } catch (e) { rep('fetch-blocked ' + e); }
  const im = new Image();
  im.onload = () => rep('img-loaded');
  im.onerror = () => rep('img-error');
  im.src = `http://127.0.0.1:${ext}/img-from-app`;
  // 6) window.open
  try { const w = window.open(`http://127.0.0.1:${ext}/page-open`); rep('window.open → ' + (w ? 'object' : 'null')); } catch (e) { rep('window.open err ' + e); }
  // 7) 잠시 뒤 외부 페이지로 이동
  setTimeout(() => { rep('navigating'); location.href = `http://127.0.0.1:${ext}/page`; }, 2500);
})();
