// [CORE-4b] E486(O31)·E487 실제 클라이언트 실측.
//  임시 LOCALAPPDATA(사용자의 실제 %LOCALAPPDATA%\sumun\은 건드리지 않음)로 이번 빌드 앱을 WebDriver로 켜고 실제 curl.exe로
//  ① {"allow":["lvh.me"]} → 상태 "허용 이름 1개", http://lvh.me:D/ 200·창 줄에 허용과 → 127.0.0.1:D
//  ② 같은 앱에서 http://localhost.lvh.me:D/ 403(목록 밖)
//  ③ 같은 앱에서 http://lvh.me:P/(자기 포트) 508
//  ④ UTF-8 BOM을 붙인 같은 파일로 다시 켜면 "허용 이름 1개"·lvh.me 200
//  ⑤ 깨진 파일 {"allow":"lvh.me"}로 다시 켜면 "설정을 읽지 못함"·lvh.me 403·상태에 lvh.me와 임시 경로 글자 없음
//  ⑥ [탐색] 64KiB에 가까운 파일(허용 이름 약 3,000개)로 켤 때 "켜짐"까지 걸린 시간
// 실행: node scripts/probe/core4b-real.mjs   (127.0.0.1·::1만 연다. 시스템 프록시·hosts는 바꾸지 않는다)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const exe = build();
const dest = { conns: 0 };
const srv = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('dest-ok')); });
srv.on('connection', () => { dest.conns++; });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;

function curl(args) {
  return new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '15', '-o', '-', '-w', '\n%{http_code}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => { const i = out.lastIndexOf('\n'); res({ code: out.slice(i + 1).trim(), body: out.slice(0, i) }); });
  });
}
function lad(bytes) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-core4b-real-'));
  fs.mkdirSync(path.join(d, 'sumun'));
  fs.writeFileSync(path.join(d, 'sumun', 'settings.json'), bytes);
  return d;
}
async function withApp(dir, fn) {
  const P = await freePort();
  const saved = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = dir;
  let app;
  try { app = await launchApp(exe, String(P)); } finally { process.env.LOCALAPPDATA = saved; }
  const t = Date.now();
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 15000, '켜짐');
    return await fn(app, P, Date.now() - t);
  } finally {
    await app.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'OK' : 'NG'} ${name}: ${detail}`); };
const x = (P) => ['-x', `http://127.0.0.1:${P}`];

try {
  await withApp(lad('{"allow":["lvh.me"]}'), async (app, P) => {
    const st = await app.state();
    const c0 = dest.conns;
    const a = await curl([...x(P), `http://lvh.me:${D}/allowed`]);
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/allowed')), 5000, '/allowed 줄');
    const row = (await app.rows()).find((t) => t.includes('/allowed'));
    check('① 허용한 lvh.me', st.includes('허용 이름 1개') && a.code === '200' && dest.conns === c0 + 1 && row.includes('허용') && row.includes(`→ 127.0.0.1:${D}`), `상태 ${JSON.stringify(st)}, HTTP ${a.code}, 목적지 연결 +${dest.conns - c0}, 창 줄 ${JSON.stringify(row)}`);
    const c1 = dest.conns;
    const b = await curl([...x(P), `http://localhost.lvh.me:${D}/unlisted`]);
    check('② 목록 밖 localhost.lvh.me', b.code === '403' && dest.conns === c1, `HTTP ${b.code}, 목적지 연결 +${dest.conns - c1}`);
    const c = await curl([...x(P), `http://lvh.me:${P}/self`]);
    check('③ 허용 이름 + 자기 포트', c.code === '508', `HTTP ${c.code}`);
  });
  await withApp(lad(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"allow":["lvh.me"]}')])), async (app, P) => {
    const st = await app.state();
    const a = await curl([...x(P), `http://lvh.me:${D}/bom`]);
    check('④ BOM 붙은 파일', st.includes('허용 이름 1개') && a.code === '200', `상태 ${JSON.stringify(st)}, HTTP ${a.code}`);
  });
  const brokenDir = lad('{"allow":"lvh.me"}');
  await withApp(brokenDir, async (app, P) => {
    const st = await app.state();
    const c0 = dest.conns;
    const a = await curl([...x(P), `http://lvh.me:${D}/broken`]);
    const clean = !st.includes('lvh.me') && !st.includes(brokenDir) && !st.includes('sumun-core4b-real');
    check('⑤ 깨진 파일', st.includes('설정을 읽지 못함') && a.code === '403' && dest.conns === c0 && clean, `상태 ${JSON.stringify(st)}, HTTP ${a.code}, 목적지 연결 +${dest.conns - c0}`);
  });
  const names = [];
  let body = '';
  for (let i = 0; ; i++) {
    const next = JSON.stringify({ allow: [...names, `name-${i}.example.test`] });
    if (Buffer.byteLength(next) > 64 * 1024) break;
    names.push(`name-${i}.example.test`);
    body = next;
  }
  await withApp(lad(body), async (app, P, ms) => {
    console.log(`⑥ [탐색] ${Buffer.byteLength(body)}바이트·이름 ${names.length}개 파일로 켜짐까지 ${ms}ms(창 연결 뒤부터), 상태 ${JSON.stringify(await app.state())}`);
  });
} finally {
  srv.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
process.exitCode = results.every(Boolean) ? 0 : 1;
