// [CORE-1] E464 실측: tauri-driver + msedgedriver로 이번 빌드 sumun.exe를 켜서
//  ① tauri:options.args가 앱 명령줄에 도착하는지(Win32_Process.CommandLine)
//  ② tauri-driver에 준 환경 변수 WEBVIEW2_USER_DATA_FOLDER가 앱 웹뷰까지 가는지(폴더가 생기는지)
//  ③ 세션 동안 앱 프로세스 트리가 LISTEN하는 포트(원격 디버깅 포트 포함, W6)
//  ④ 세션을 끝낸 뒤 드라이버·네이티브 포트와 sumun.exe 잔류(R2 정리)
// 실행: node scripts/probe/core1-webdriver.mjs [split|joined]   (먼저 cargo build. 127.0.0.1·::1과 %TEMP%만 쓴다)
//  split = args ['--port', P](기본), joined = args ['--port=P']
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = path.join(ROOT, 'target', 'debug', 'sumun.exe');
const TAURI_DRIVER = path.join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const EDGE_DRIVER = path.join(process.env.LOCALAPPDATA, 'sumun-dev', 'msedgedriver.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = () => 20000 + Math.floor(Math.random() * 20000);
const refused = (host, port) => new Promise((res) => { const k = net.connect({ host, port }); k.on('connect', () => { k.destroy(); res(false); }); k.on('error', () => res(true)); });
const ps = (cmd) => spawnSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).stdout.trim();

const W = rnd(), N = rnd(), P = rnd();
const data = mkdtempSync(path.join(os.tmpdir(), 'sumun-wd-'));
console.log(`exe ${existsSync(exe)} driver ${existsSync(TAURI_DRIVER)} edge ${existsSync(EDGE_DRIVER)} W=${W} N=${N} P=${P}`);
const driver = spawn(TAURI_DRIVER, ['--port', String(W), '--native-port', String(N), '--native-driver', EDGE_DRIVER],
  { stdio: 'ignore', env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: data } });
for (let i = 0; i < 100 && (await refused('127.0.0.1', W)); i++) await sleep(100);
const wd = async (method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${W}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { ok: r.ok, value: (await r.json()).value };
};
const t0 = Date.now();
const s = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'wry', 'tauri:options': { application: exe, args: process.argv[2] === 'joined' ? [`--port=${P}`] : ['--port', String(P)] } } } });
console.log(`session ok=${s.ok} ${Date.now() - t0}ms ${s.ok ? '' : JSON.stringify(s.value).slice(0, 300)}`);
if (s.ok) {
  const sid = s.value.sessionId;
  await sleep(1500);
  const st = await wd('POST', `/session/${sid}/execute/sync`, { script: 'return [location.origin, document.querySelector("[data-proxy-state]")?.textContent];', args: [] });
  console.log(`page ${JSON.stringify(st.value)}`);
  console.log(ps(`Get-CimInstance Win32_Process -Filter "Name='sumun.exe'" | ForEach-Object { "PROC pid=$($_.ProcessId) cmd=$($_.CommandLine)" }`));
  console.log(ps(`$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name; $ids = @($all | Where-Object Name -eq 'sumun.exe' | ForEach-Object ProcessId); do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId)) | Select-Object -Unique } while ($ids.Count -ne $n); Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { "LISTEN $($_.LocalAddress):$($_.LocalPort) pid=$($_.OwningProcess)" }`));
  console.log(`userDataFolder ${data} → ${readdirSync(data).join(',') || '(비어 있음)'}`);
  await wd('DELETE', `/session/${sid}`);
}
driver.kill();
await sleep(1500);
console.log(`after: driver W refused=${await refused('127.0.0.1', W)} native N refused=${await refused('127.0.0.1', N)} P v4=${await refused('127.0.0.1', P)} v6=${await refused('::1', P)}`);
console.log(ps(`@(Get-Process sumun -ErrorAction SilentlyContinue).Count`) + ' sumun.exe 남음, ' + ps(`@(Get-Process msedgedriver -ErrorAction SilentlyContinue).Count`) + ' msedgedriver 남음');
