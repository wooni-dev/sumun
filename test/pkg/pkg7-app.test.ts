// [PKG-7] 새 동작(디버그 앱): 시스템 프록시가 가리키는 이 PC 포트를 sumun이 아닌 프로그램이 들으면 main에 경고(가짜 프록시 — PKG 보고서 F4),
// 같은 포트를 다른 sumun이 들으면 경고 없음(W3). 시스템 프록시 입력은 디버그 빌드의 SUMUN_TEST_SYSPROXY로만(실제 레지스트리는 쓰지 않음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, freePort, waitFor, sleep, connectResult, rawServer, ok } from '../core/_app.mjs';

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

// 디버그 앱을 켠다. sysproxy가 있으면 흉내 파일. 돌려준 stop()으로 끝낸다
async function start(exe, port, sysproxy) {
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg7-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), LOCALAPPDATA: dir };
  delete env.SUMUN_TEST_SYSPROXY;
  if (sysproxy) {
    env.SUMUN_TEST_SYSPROXY = path.join(dir, 'sysproxy.json');
    writeFileSync(env.SUMUN_TEST_SYSPROXY, JSON.stringify(sysproxy), 'utf8');
  }
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const cdp = await mainState(D).catch((e) => { spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); throw e; });
  return {
    async state() {
      await waitFor(async () => String((await cdp.read()) ?? '').includes('켜짐'), 20000, 'main 켜짐');
      await sleep(1000);
      return String(await cdp.read());
    },
    async stop() {
      cdp.close();
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (await connectResult('127.0.0.1', port)) !== 'connected', 30000, '포트 닫힘');
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
}

test('F4·W3: 시스템 프록시가 가리키는 포트를 sumun이 아닌 프로그램이 들으면 main에 경고, 다른 sumun이 들으면 없음', async () => {
  const exe = build();
  const q = await freePort();
  const sysproxy = { ProxyEnable: 1, ProxyServer: `127.0.0.1:${q}`, AutoConfigURL: '', flags: 3 };
  // 긍정 전제: sumun이 아닌 원시 서버가 q를 들음 → 경고
  const holder = await rawServer('127.0.0.1', q, () => ok('not-sumun'));
  try {
    const app = await start(exe, await freePort(), sysproxy);
    try {
      const s = await app.state();
      assert.ok(s.includes('시스템 프록시') && s.includes('sumun이 아닌'), `남의 프로그램이 받는 포트 → 경고(F4): ${s}`);
    } finally {
      await app.stop();
    }
  } finally {
    await holder.close();
  }
  // 다른 sumun이 q를 들음 → 경고 없음
  const other = await start(exe, q, null);
  try {
    await other.state();
    const app = await start(exe, await freePort(), sysproxy);
    try {
      const s = await app.state();
      assert.equal(s.includes('시스템 프록시'), false, `다른 sumun이 받는 포트면 시스템 프록시 경고 없음(W3): ${s}`);
    } finally {
      await app.stop();
    }
  } finally {
    await other.stop();
  }
});
