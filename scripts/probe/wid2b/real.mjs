// [WID-2b 실측] 실제 클라이언트(탐색기)로 sumun을 두 번째 실행해, 첫 번째 main이 보이고 두 번째는 끝나는지 본다(E604 — O31, E605 [탐색]).
// 실행: node scripts/probe/wid2b/real.mjs   (다른 sumun이 켜져 있지 않고 기본 포트 8080이 비어 있을 때만 — 아니면 건너뜀, 종료 코드 2)
// 첫 번째는 인자 없이(기본 포트 8080) 직접 켠다(임시 웹뷰 폴더). 두 번째는 `explorer.exe <sumun.exe>` — 사람이 탐색기에서 두 번 누른 것과 같은 길.
// 실제 마우스·키 입력은 보내지 않는다. main 숨김은 WM_CLOSE(닫기 단추와 같음 — WID-2 닫기 = 숨김).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, waitFor, sleep, connectResult } from '../../../test/core/_app.mjs';
import { wins, byTitle, pidOfPort } from '../../../test/wid/_win.mjs';

const PORT = 8080;
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'OK ' : 'NG '} ${name}\t${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };
const sumunPids = () => spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq sumun.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout
  .split(/\r?\n/).map((l) => l.split('","')[1]).filter(Boolean).map(Number);
const mainOf = (pid) => byTitle(wins(pid), 'sumun');

const exe = build();
if (sumunPids().length) { console.log(`건너뜀: 이미 sumun.exe가 떠 있음 (${sumunPids().join(',')})`); process.exit(2); }
for (const h of ['127.0.0.1', '::1']) {
  if ((await connectResult(h, PORT)) === 'connected') { console.log(`건너뜀: ${h}:${PORT}을 누군가 쓰고 있음`); process.exit(2); }
}

const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid2b-real-'));
const first = spawn(exe, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: 'ignore' });
try {
  const pid = first.pid;
  await waitFor(async () => pidOfPort(PORT) === pid && mainOf(pid)?.visible === true, 30000, '첫 번째 켜짐(8080 주인·main 보임)');
  wins(pid, 'sumun');
  await waitFor(async () => mainOf(pid)?.visible === false, 5000, 'main 숨김');
  check('전제: 첫 번째 main 숨김', true, `PID ${pid}`);

  const t0 = Date.now();
  spawnSync('explorer.exe', [exe], { stdio: 'ignore' });
  let shownMs = null;
  try {
    await waitFor(async () => mainOf(pid)?.visible === true, 3000, 'main 보임');
    shownMs = Date.now() - t0;
  } catch {}
  check('E604 ① 3초 안에 첫 번째 main 보임', shownMs !== null, `${shownMs}ms`);
  const info = wins(pid);
  const m = byTitle(info, 'sumun');
  console.log(`E605 [탐색] 두 번째 실행 → main 보임 ${shownMs}ms, 앞 창이 첫 번째 main인지: ${m && info.fg === m.hwnd} (fg ${info.fg}, main ${m?.hwnd})`);

  await sleep(Math.max(0, 3000 - (Date.now() - t0)));
  const now = sumunPids();
  check('E604 ② 두 번째 프로세스 끝남 — sumun.exe는 첫 번째 하나', now.length === 1 && now[0] === pid, now);
  const trays = wins(pid).wins.filter((w) => w.cls === 'tray_icon_app').length;
  check('E604 ③ 트레이 창 1개', trays === 1, `${trays}`);
  check('8080 주인은 그대로 첫 번째', pidOfPort(PORT) === pid, `${pidOfPort(PORT)}`);
} finally {
  spawnSync('taskkill.exe', ['/PID', String(first.pid), '/T', '/F'], { stdio: 'ignore' });
  for (const p of sumunPids()) spawnSync('taskkill.exe', ['/PID', String(p), '/T', '/F'], { stdio: 'ignore' });
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
const bad = results.filter((r) => !r.ok);
console.log(bad.length ? `결과: ${bad.length}개 NG` : '결과: 모두 OK');
process.exit(bad.length ? 1 : 0);
