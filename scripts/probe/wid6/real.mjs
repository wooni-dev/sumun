// [WID-6 실측] 실제 sumun 트레이 툴팁에 포트가 보이는지 실제 Windows 알림 영역에서 읽는다(E623 — O31, WID 보고서 결정 15).
// 실행: node scripts/probe/wid6/real.mjs   (다른 sumun이 켜져 있지 않을 때 — 알림 영역에서 'sumun' 이름으로 찾는다)
// UIA로 읽는다(scripts/probe/wid6/overflow-read.ps1 — 숨긴 아이콘이면 ^를 UIA 패턴으로 펼쳤다 닫음). 마우스·키보드를 쓰지 않는다. 목적지는 127.0.0.1 node http, 바깥 인터넷 없음.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, freePort, waitFor, sleep, curl } from '../../../test/core/_app.mjs';

// 1f05d0e 판본은 wid2/tray.ps1 -Do read를 썼는데, 아이콘이 숨긴 아이콘 영역(^ 안)에 있으면 펼친 창이 없어 found:false였다(첫 실행).
// 그래서 마우스 없이 UIA 패턴으로 ^를 펼쳐 읽고 다시 닫는 overflow-read.ps1을 쓴다. 이름은 마지막(가장 새) sumun 아이콘.
const PS1 = path.join(path.dirname(fileURLToPath(import.meta.url)), 'overflow-read.ps1');
const read = () => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1], { encoding: 'utf8' });
  try { const j = JSON.parse(r.stdout.trim()); const h = [].concat(j.hits ?? []); return { ...j, name: h.length ? h[h.length - 1].name : null }; } catch { return { raw: r.stdout.trim(), err: r.stderr.trim().slice(0, 300) }; }
};
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'OK ' : 'NG '} ${name}\t${JSON.stringify(detail)}`); };
const tip = async (want, ms) => { let last = null; try { await waitFor(async () => { last = read(); return want(String(last?.name ?? '')); }, ms, 'tooltip'); return { ok: true, last }; } catch { return { ok: false, last }; } };

const exe = build();
const dest = http.createServer((req, res) => res.end('ok'));
await new Promise((r) => dest.listen(0, '127.0.0.1', r));
const port = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid6-real-'));
const child = spawn(exe, [`--port=${port}`], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: 'ignore' });
try {
  const head = `sumun :${port} · `;
  const r0 = await tip((n) => n.startsWith(head) && n.includes('기록 중 · 0건'), 30000);
  check(`시작 툴팁에 ":${port}"와 "기록 중 · 0건"`, r0.ok, r0.last);
  const code = (await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${dest.address().port}/wid6`])).code;
  const t0 = Date.now();
  const r1 = await tip((n) => n.startsWith(head) && n.includes('· 1건'), 2000);
  check('curl 한 번 뒤 2초 안에 "· 1건"(포트 그대로)', r1.ok && code === '200', { code, ms: Date.now() - t0, last: r1.last });
} finally {
  spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  dest.close();
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
const ng = results.filter((x) => !x).length;
console.log(ng ? `결과: NG ${ng}` : '결과: 모두 OK');
process.exit(ng ? 1 : 0);
