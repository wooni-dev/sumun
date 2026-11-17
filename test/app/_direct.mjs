// [APP-5] 앱을 드라이버 없이 직접 켜고 원격 디버깅(CDP)으로 창을 다룬다 — X4(원격 디버깅 경고)·X5(외부 요청)·X6(웹뷰 저장소).
// 웹뷰 폴더는 테스트마다 임시 폴더(WEBVIEW2_USER_DATA_FOLDER — 직접 켠 앱은 따른다 [확인됨: scripts/probe/app5-env.mjs]).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freePort, waitFor, sleep, connectResult } from '../core/_app.mjs';

export async function launchDirect(exe, { extraArgs = '' } = {}) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-direct-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}${extraArgs ? ` ${extraArgs}` : ''}`, WEBVIEW2_USER_DATA_FOLDER: dir };
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  let ws = null;
  const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
  try {
    const list = await waitFor(async () => {
      try { const j = await (await fetch(`http://127.0.0.1:${D}/json/list`)).json(); return j.some((t) => t.type === 'page') ? j : null; } catch { return null; }
    }, 30000, 'CDP page');
    ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  } catch (e) {
    kill(true);
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    throw e;
  }
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  // 식을 페이지에서 계산한 값(예외면 '예외: …')
  const ev = (expression) => new Promise((r) => {
    const id = ++seq;
    pending.set(id, (j) => r(j.result?.exceptionDetails ? `예외: ${j.result.exceptionDetails.exception?.description ?? ''}` : j.result?.result?.value));
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  const app = {
    port, D, dir, ev,
    state: () => ev('document.querySelector("[data-proxy-state]")?.textContent ?? null'),
    // 창 닫기(WM_CLOSE)로 저장소를 흘려 보낸 뒤 강제 종료. keepDir면 웹뷰 폴더를 남겨 돌려준다
    close: async ({ keepDir = false } = {}) => {
      try { ws.close(); } catch {}
      kill(false);
      await sleep(4000);
      kill(true);
      await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (await connectResult('127.0.0.1', port)) !== 'connected', 30000, `디버깅 포트 ${D}·프록시 포트 ${port} 닫힘`);
      await sleep(1000);
      // [APP-5] 테스트 수정(사용자 허용): 병렬 부하에서 웹뷰가 폴더를 잠시 잡고 있어 EPERM — Windows EBUSY·EPERM 재시도
      if (!keepDir) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
      return dir;
    },
  };
  try {
    await waitFor(async () => String((await app.state()) ?? '').startsWith('켜짐'), 20000, '창 상태 켜짐');
  } catch (e) {
    await app.close();
    throw e;
  }
  return app;
}
