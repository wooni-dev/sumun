// [PKG-4] 새 동작(디버그 앱): 시작 때 시스템 프록시가 아무도 듣지 않는 sumun 호스트 포트를 가리키면(지난 sumun이 강제 종료·로그오프로
// 경고 없이 끝난 자리 — docs/ai/pkg-cases.md K28·K29) main 상태에 경고. 같은 포트를 다른 sumun이 들으면(W3) 경고 없음 — [PKG-7] sumun이 아닌 프로그램이면 F4 경고라 고정물은 다른 sumun.
// 시스템 프록시 입력은 디버그 빌드의 SUMUN_TEST_SYSPROXY(JSON 파일)로만 바꾼다 — 실제 레지스트리는 쓰지 않는다(PKG-T 계약).
// "없음" 단언 앞에 같은 판정 글자가 "있으면 잡힌다"를 먼저 본다(O30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, freePort, waitFor, sleep, connectResult } from '../core/_app.mjs';

// CDP로 main 창의 [data-proxy-state] 글자를 읽는다
async function mainState(D) {
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const t = await waitFor(async () => (await pages()).find((p) => p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html')), 20000, 'main 창(page 대상)');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  const read = () => new Promise((r) => {
    const id = ++seq;
    const to = setTimeout(() => { pending.delete(id); r(null); }, 10000);
    pending.set(id, (j) => { clearTimeout(to); r(j.result?.result?.value ?? null); });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: 'document.querySelector("[data-proxy-state]")?.textContent ?? null', returnByValue: true } }));
  });
  return { read, close: () => { try { ws.close(); } catch {} } };
}

// 디버그 앱을 켜고 main 상태가 "켜짐"이 된 뒤 1초 더 기다린 글자를 돌려준다
async function startedState(exe, sysproxy) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg4-'));
  const f = path.join(dir, 'sysproxy.json');
  writeFileSync(f, JSON.stringify(sysproxy), 'utf8');
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), LOCALAPPDATA: dir, SUMUN_TEST_SYSPROXY: f };
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  let cdp;
  try {
    cdp = await mainState(D);
    await waitFor(async () => String((await cdp.read()) ?? '').includes('켜짐'), 20000, 'main 켜짐');
    await sleep(1000);
    return String(await cdp.read());
  } finally {
    cdp?.close();
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (await connectResult('127.0.0.1', port)) !== 'connected', 30000, '포트 닫힘');
    await sleep(1000);
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

test('K28·W3: 시스템 프록시가 아무도 듣지 않는 127.0.0.1 포트를 가리키면 시작 때 main에 경고, 그 포트를 다른 sumun이 들으면 경고 없음', async () => {
  const exe = build();
  const q = await freePort();
  const sysproxy = { ProxyEnable: 1, ProxyServer: `http=127.0.0.1:${q};https=127.0.0.1:${q}`, AutoConfigURL: '', flags: 3 };
  // 긍정 전제: 아무도 듣지 않음 → 경고
  const dead = await startedState(exe, sysproxy);
  assert.ok(dead.includes('시스템 프록시') && dead.includes('아무도 받지 않는'), `죽은 포트를 가리키면 경고(K28): ${dead}`);
  // 같은 포트를 다른 sumun이 들음 → 경고 없음(W3 — sumun 둘, 프록시가 남는 쪽 포트)
  // [PKG-7] 고정물을 원시 서버 → 다른 sumun 실행으로: 승인된 F4(sumun이 아닌 프로그램이면 FOREIGN 경고)와 맞춘다. 기대는 그대로
  const hdir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg4-holder-'));
  const hf = path.join(hdir, 'sysproxy.json');
  writeFileSync(hf, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 1 }), 'utf8');
  const henv = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: path.join(hdir, 'wv'), LOCALAPPDATA: hdir, SUMUN_TEST_SYSPROXY: hf };
  delete henv.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
  const holder = spawn(exe, [`--port=${q}`], { env: henv, stdio: 'ignore' });
  try {
    await waitFor(async () => (await connectResult('127.0.0.1', q)) === 'connected' && (await connectResult('::1', q)) === 'connected', 30000, '다른 sumun이 q를 들음');
    const alive = await startedState(exe, sysproxy);
    assert.equal(alive.includes('시스템 프록시'), false, `다른 sumun이 듣는 포트면 경고 없음(W3): ${alive}`);
  } finally {
    spawnSync('taskkill.exe', ['/PID', String(holder.pid), '/T', '/F'], { stdio: 'ignore' });
    await waitFor(async () => (await connectResult('127.0.0.1', q)) !== 'connected', 30000, '다른 sumun 포트 닫힘');
    await sleep(1000);
    rmSync(hdir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
});
