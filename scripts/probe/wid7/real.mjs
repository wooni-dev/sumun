// [WID-7 실측] 실제 트레이 아이콘을 실제 마우스로 왼쪽 클릭 한 번 → main이 다시 보이는지(E644 — O31), 그 직후 앞 창(E645 [탐색]).
// 실행: node scripts/probe/wid7/real.mjs   (다른 sumun이 켜져 있지 않을 때). 실행 중 마우스 커서가 알림 영역으로 움직인다 — 건드리지 않는다.
// 클릭·창 닫기·보임 판정은 scripts/probe/wid2/tray.ps1(-Do close·click·visible), 앞 창은 scripts/probe/wid7/fg.ps1(읽기만).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, freePort, waitFor, sleep } from '../../../test/core/_app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ps = (file, ...args) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { encoding: 'utf8' });
  try { return JSON.parse(r.stdout.trim()); } catch { return { raw: r.stdout.trim(), err: r.stderr.trim().slice(0, 300) }; }
};
const TRAY = path.join(HERE, '..', 'wid2', 'tray.ps1');
const FG = path.join(HERE, 'fg.ps1');
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'OK ' : 'NG '} ${name}\t${JSON.stringify(detail)}`); };

const exe = build();
const port = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid7-real-'));
const child = spawn(exe, [`--port=${port}`], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: 'ignore' });
const pid = String(child.pid);
const vis = () => ps(TRAY, '-Do', 'visible', '-ProcId', pid).visible;
try {
  await waitFor(async () => vis() === true, 30000, 'main 보임');
  await sleep(1500);
  ps(TRAY, '-Do', 'close', '-ProcId', pid);
  let hid = false;
  try { await waitFor(async () => vis() === false, 5000, 'main 숨김'); hid = true; } catch {}
  check('main 닫기 = 숨김(전제)', hid, '');
  const c = ps(TRAY, '-Do', 'click', '-Button', 'left');
  check('실제 왼쪽 클릭', c.found === true, c);
  let shown = false;
  const t0 = Date.now();
  try { await waitFor(async () => vis() === true, 3000, 'main 다시 보임'); shown = true; } catch {}
  check('클릭 뒤 3초 안에 main 보임(E644)', shown, { ms: Date.now() - t0 });
  await sleep(500);
  const fg = ps(FG);
  console.log(`E645 [탐색] 클릭 직후 앞 창\t${JSON.stringify(fg)} (sumun PID ${pid}, 앞 창이 sumun main이면 title "sumun")`);
} finally {
  spawnSync('taskkill.exe', ['/PID', pid, '/T', '/F'], { stdio: 'ignore' });
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
const ng = results.filter((x) => !x).length;
console.log(ng ? `결과: NG ${ng}` : '결과: 모두 OK');
process.exit(ng ? 1 : 0);
