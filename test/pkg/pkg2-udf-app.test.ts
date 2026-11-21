// [PKG-2] 재현(O26 결함): 같은 웹뷰 데이터 폴더를 다른 인자의 sumun이 쓰는 중이면, 둘째는 패닉(101·"연결" 문구) 대신
// 고정 안내 + 종료 코드 4로 끝난다(docs/ai/pkg-cases.md K9). 첫째는 그대로 계속.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, freePort, waitFor, sleep, connectResult } from '../core/_app.mjs';

test('K9: 같은 웹뷰 폴더·다른 인자의 둘째 sumun은 20초 안에 종료 코드 4와 고정 안내로 끝나고, 첫째는 계속', async () => {
  const exe = build();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg2-udf-'));
  const base = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), LOCALAPPDATA: dir };
  delete base.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
  const [P1, P2, D] = [await freePort(), await freePort(), await freePort()];
  const a = spawn(exe, [`--port=${P1}`], { env: { ...base, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}` }, stdio: 'ignore' });
  let b;
  try {
    // 첫째의 main 창이 뜰 때까지(웹뷰가 그 폴더를 잡은 뒤)
    await waitFor(async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).some((t) => t.type === 'page' && t.url.startsWith('http://tauri.localhost/')); } catch { return false; } }, 20000, '첫째 main 창');
    b = spawn(exe, [`--port=${P2}`], { env: base, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    let code = null;
    b.stderr.on('data', (x) => { err += x; });
    b.on('exit', (c) => { code = c ?? -1; });
    const end = Date.now() + 20000;
    while (code === null && Date.now() < end) await sleep(200);
    await sleep(300);
    assert.equal(code, 4, `둘째 종료 코드 4(지금 ${code}), stderr: ${err.trim()}`);
    assert.match(err, /창을 열지 못했습니다/, `고정 안내: ${err.trim()}`);
    assert.equal(err.includes('연결 하나를 닫았습니다'), false, `엉뚱한 연결 문구 없음: ${err.trim()}`);
    assert.equal(await connectResult('127.0.0.1', P1), 'connected', '긍정 전제: 첫째 프록시는 계속');
  } finally {
    for (const p of [a, b]) if (p) spawnSync('taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    await sleep(2000);
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
});
