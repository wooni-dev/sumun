// [CORE-5d] E503(O31)·E504 실제 클라이언트 실측. 이번 빌드 앱을 WebDriver로 켜고
//  ① 실제 curl 1MiB POST 300개 → 상태에 "지운 기록 N건"(N ≥ 40), 마지막 요청 줄은 창에 있음
//  ② 원시 소켓 해석 불가 요청 10,050개 더 → 창 줄 ≤ 10,000
//  ③ [탐색] 1MiB POST 300개 뒤 sumun.exe 작업 집합(시작 직후 대비 증가)
// 실행: node scripts/probe/core5d-real.mjs   (127.0.0.1·::1만 연다. 시스템 프록시는 바꾸지 않는다)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const exe = build();
const srv = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-core5d-real-'));
const file = path.join(dir, 'up.bin');
fs.writeFileSync(file, Buffer.alloc(1024 * 1024, 5));

function curl(args) {
  return new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '30', '-o', '-', '-w', '\n%{http_code}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => res(out.slice(out.lastIndexOf('\n') + 1).trim()));
  });
}
function garbage(port) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    k.on('error', () => res());
    k.on('close', () => res());
    k.on('connect', () => k.write('NOT-HTTP\r\n\r\n'));
    k.resume();
  });
}
// 이번 포트로 켠 sumun.exe의 작업 집합(바이트)
function workingSet(port) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='sumun.exe'" | Where-Object { $_.CommandLine -like '*--port=${port}*' } | ForEach-Object { $_.WorkingSetSize }`], { encoding: 'utf8' });
  return Number(r.stdout.trim().split(/\s+/)[0] ?? 0);
}

const results = [];
const check = (name, okv, detail) => { results.push(okv); console.log(`${okv ? 'OK ' : 'NG '} ${name} — ${detail}`); };
const P = await freePort();
const app = await launchApp(exe, String(P));
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  const ws0 = workingSet(P);
  const codes = [];
  for (let i = 0; i < 300; i += 10) {
    codes.push(...(await Promise.all(Array.from({ length: 10 }, (_, j) => curl(['-x', `http://127.0.0.1:${P}`, '--data-binary', `@${file}`, `http://127.0.0.1:${D}/up${i + j}`])))));
  }
  // 창의 상태 글자는 300ms마다 갱신된다 — 1초 동안 바뀌지 않을 때 읽는다(첫 실행은 마지막 묶음 전 글자를 읽어 35건으로 보였다)
  let st = '';
  await waitFor(async () => {
    const a = await app.state();
    await new Promise((r) => setTimeout(r, 1000));
    st = await app.state();
    return a === st && /지운 기록 \d+건/.test(st);
  }, 15000, '지운 기록(바뀌지 않음)').catch(() => {});
  const n = Number(st.match(/지운 기록 (\d+)건/)?.[1] ?? 0);
  let last = false;
  await waitFor(async () => { last = (await app.rows()).some((t) => t.includes('/up299 ')); return last; }, 5000, '최근 줄').catch(() => {});
  const ws1 = workingSet(P);
  check('① 1MiB 업로드 300개', codes.every((c) => c === '200') && n >= 40 && last, `curl 200 ${codes.filter((c) => c === '200').length}개, 상태 "${st}", 최근 줄 있음 ${last}`);
  console.log(`③ [탐색] 작업 집합: 시작 직후 ${(ws0 / 1048576).toFixed(1)}MiB → 업로드 300개 뒤 ${(ws1 / 1048576).toFixed(1)}MiB(+${((ws1 - ws0) / 1048576).toFixed(1)}MiB)`);

  for (let i = 0; i < 10050; i += 50) await Promise.all(Array.from({ length: 50 }, () => garbage(P)));
  let count = 0;
  await waitFor(async () => { count = await app.script('return document.querySelectorAll("[data-flow]").length;'); return count >= 9990; }, 20000, '창 줄').catch(() => {});
  await new Promise((r) => setTimeout(r, 1000));
  count = await app.script('return document.querySelectorAll("[data-flow]").length;');
  check('② 창 10,000줄까지', count <= 10000 && count > 0, `창 줄 ${count}개, 상태 "${await app.state()}"`);
} finally {
  srv.closeAllConnections?.();
  srv.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  await app.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
