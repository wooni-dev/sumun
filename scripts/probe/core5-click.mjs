// [CORE-5] 실측: test/core/_app.mjs의 click이 `element/undefined/click`으로 실패한 원인 — WebDriver "요소 찾기" 응답의 원래 모양을 본다.
// 사용: node scripts/probe/core5-click.mjs   (이번 빌드 sumun.exe를 임의 포트로 켜고, 끝나면 드라이버·앱을 끈다)
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { build, freePort, waitFor, connectResult, sleep } from '../../test/core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const exe = build();
const w = await freePort();
let n = await freePort();
while (n === w) n = await freePort();
const port = await freePort();
const driver = spawn(path.join(CARGO_BIN, 'tauri-driver.exe'), ['--port', String(w), '--native-port', String(n), '--native-driver', path.join(process.env.LOCALAPPDATA ?? '', 'sumun-dev', 'msedgedriver.exe')], { stdio: 'ignore' });
const base = `http://127.0.0.1:${w}`;
const raw = async (method, p, body) => {
  const r = await fetch(`${base}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
};
try {
  await waitFor(async () => (await connectResult('127.0.0.1', w)) === 'connected', 10000, 'tauri-driver');
  const s = await raw('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'wry', 'tauri:options': { application: exe, args: [`--port=${port}`] } } } });
  const sid = JSON.parse(s.text).value.sessionId;
  await sleep(2000);
  for (const css of ['button[data-action="pause"]', '[data-proxy-state]', 'header']) {
    const r = await raw('POST', `/session/${sid}/element`, { using: 'css selector', value: css });
    console.log(`찾기 ${css} → ${r.status} ${r.text.slice(0, 300)}`);
  }
  const ex = await raw('POST', `/session/${sid}/execute/sync`, { script: 'const b = document.querySelector(\'button[data-action="pause"]\'); return [!!b, b && b.outerHTML];', args: [] });
  console.log(`스크립트 → ${ex.status} ${ex.text.slice(0, 300)}`);
  const el = await raw('POST', `/session/${sid}/execute/sync`, { script: 'return document.querySelector(\'button[data-action="pause"]\');', args: [] });
  console.log(`요소 돌려받기 → ${el.status} ${el.text.slice(0, 300)}`);
  await raw('DELETE', `/session/${sid}`);
} finally {
  driver.kill();
  await sleep(1000);
  const left = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='sumun.exe'" | Measure-Object | ForEach-Object { $_.Count }`], { encoding: 'utf8' });
  console.log(`남은 sumun.exe: ${left.stdout.trim()}`);
}
