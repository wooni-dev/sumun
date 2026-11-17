// [INFRA-23] 조사: 테스트 파일마다 새로 생기는 TIME_WAIT 연결 수와 그 모양을 잰다.
// 방법: 파일 하나를 `npm.cmd test -- <파일>`로 돌리기 전후에 TIME_WAIT 쌍(내 주소:포트 ↔ 상대 주소:포트)을 찍고, 새로 생긴 쌍을 센다.
//       기존 TIME_WAIT가 사라지기를 기다리지 않아도 된다(새 쌍만 셈). 120초 넘게 걸린 파일은 도중에 사라진 몫만큼 적게 셀 수 있다.
// 분류: 내 포트가 동적 범위(49152~65535)면 "내가 연 쪽(동적 포트 씀)", 아니면 "받은 쪽". 상대 포트가 많은 순서로 다섯 개.
// 실행: node scripts/probe/infra23-timewait.mjs [파일...]   (인자가 없으면 실행기의 따로 묶음 전부)
// 주의: npm test를 부르므로 .claude/state/last-run.json이 그 파일 실행으로 바뀐다. 끝나면 전체 npm test로 다시 채운다.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { NODE_GLOBS, planNodeRuns } from '../node-plan.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
function snap() {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    'Get-NetTCPConnection -State TimeWait -ErrorAction SilentlyContinue | ForEach-Object { "$($_.LocalAddress)|$($_.LocalPort)|$($_.RemoteAddress)|$($_.RemotePort)" }'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return new Set(r.stdout.split(/\r?\n/).filter(Boolean));
}

let files = process.argv.slice(2);
if (!files.length) {
  const all = fs.globSync(NODE_GLOBS, { cwd: root }).map((f) => f.replaceAll('\\', '/')).sort();
  files = planNodeRuns({ args: [], all, read: (f) => fs.readFileSync(path.join(root, f), 'utf8'), root }).serial;
}
console.log(`파일 ${files.length}개, 시작 TIME_WAIT ${snap().size}`);
let total = 0;
for (const f of files) {
  const before = snap();
  const t0 = Date.now();
  const r = spawnSync('npm.cmd', ['test', '--', f], { cwd: root, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
  const ms = Date.now() - t0;
  const after = snap();
  const fresh = [...after].filter((k) => !before.has(k)).map((k) => { const [la, lp, ra, rp] = k.split('|'); return { la, lp: Number(lp), ra, rp: Number(rp) }; });
  total += fresh.length;
  const mine = fresh.filter((c) => c.lp >= 49152).length;
  const byRemote = {};
  for (const c of fresh) byRemote[c.rp] = (byRemote[c.rp] ?? 0) + 1;
  const top = Object.entries(byRemote).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([p, n]) => `${p}:${n}`).join(' ');
  const pass = /ℹ fail 0/.test(r.stdout) ? '통과' : '실패 있음';
  console.log(`${f}\t새 TIME_WAIT ${fresh.length}(내가 연 쪽 ${mine})\t${(ms / 1000).toFixed(1)}초\t${pass}\t상대 포트 상위 ${top}`);
}
console.log(`합계 새 TIME_WAIT ${total}, 끝 TIME_WAIT ${snap().size}`);
