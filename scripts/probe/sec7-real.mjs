// [SEC-7] 실측(E219·E220): 실제 레지스트리·인증서 저장소(읽기만)와 실제 진입점으로 켤 때·끌 때·시작 실패 안내를 본다.
// 실행: node scripts/probe/sec7-real.mjs   (저장소 루트에서)
// 레지스트리·저장소·시스템 프록시를 바꾸지 않는다. 이 PC 상태(시스템 프록시 꺼짐, CA 미등록)에서는 안내 줄이 0개여야 한다.
// Ctrl+C 경로는 볼 수 없다(Windows에서 자식 프로세스에 SIGINT를 보낼 수 없음) — 끌 때 줄은 ①의 stop 묶음으로만 본다.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { execRun, makeWinStore } from '../../src/ca/winstore.ts';
import { defaultCADir } from '../../src/ca/ca.ts';
import { collectNotices } from '../../src/notice/notices.ts';
import { readSystemProxy } from '../../src/notice/sysproxy.ts';
import { caRegistration } from '../../src/notice/ca-state.ts';

const store = makeWinStore(execRun);
const caDir = defaultCADir();
const ms = (t) => Math.round(performance.now() - t);
const freePort = () =>
  new Promise((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => r(p));
    });
  });
let ok = true;
const check = (cond, label) => {
  console.log(`${cond ? 'OK ' : 'NG '} ${label}`);
  if (!cond) ok = false;
};

// ① 실제 묶음
const LIMIT = { start: 3000, stop: 800, fail: 800 };
for (const phase of ['start', 'stop', 'fail']) {
  const t = performance.now();
  const lines = await collectNotices({ run: execRun, store, caDir, port: 8080, phase, timeoutMs: LIMIT[phase] });
  const took = ms(t);
  console.log(`① ${phase}: ${lines.length}줄, ${took}ms`, lines);
  check(lines.length === 0, `① ${phase} 줄 0개`);
  check(took <= LIMIT[phase], `① ${phase} ${took}ms ≤ ${LIMIT[phase]}ms`);
}

// E220 [탐색]: 부분별 시간
{
  let t = performance.now();
  const targets = await readSystemProxy(execRun);
  console.log(`E220 readSystemProxy: ${ms(t)}ms, 대상 ${targets.length}개`);
  t = performance.now();
  const s1 = await caRegistration(store, caDir, { machine: false });
  console.log(`E220 caRegistration(machine:false): ${ms(t)}ms`, s1);
  t = performance.now();
  const s2 = await caRegistration(store, caDir, { machine: true });
  console.log(`E220 caRegistration(machine:true): ${ms(t)}ms`, s2);
}

// 자식 실행: stdout·stderr·종료 코드를 모은다. waitMs 뒤에도 살아 있으면 끝낸다
function runIndex(args, waitMs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/index.ts', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => child.kill(), waitMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}
const NOTICE = /시스템 프록시|루트 CA가|옛 sumun|컴퓨터 저장소/;

// ② 실제 진입점: 시작 줄은 있고 안내 줄은 없다(켤 때 확인은 최대 3초 — 4.5초 기다림)
{
  const p = await freePort();
  const r = await runIndex(['--port', String(p)], 4500);
  console.log(`② stdout:\n${r.out}② stderr: ${JSON.stringify(r.err)}`);
  check(r.out.includes(`127.0.0.1:${p} 에서 프록시를 시작했습니다`), '② 시작 줄 있음');
  check(!r.out.split('\n').some((l) => NOTICE.test(l)), '② 안내 줄 없음');
}

// ③ 포트를 남이 먼저 잡은 채 시작 → 종료 코드 1, 포트 문구, 시스템 프록시 줄 없음
{
  const p = await freePort();
  const squat = net.createServer().listen(p, '127.0.0.1');
  await new Promise((r) => squat.once('listening', r));
  const r = await runIndex(['--port', String(p), '--no-dashboard'], 5000);
  squat.close();
  console.log(`③ code=${r.code} stdout=${JSON.stringify(r.out)} stderr=${JSON.stringify(r.err)}`);
  check(r.code === 1, '③ 종료 코드 1');
  check(r.err.includes(`포트 ${p}를 이미 다른 프로그램이 쓰고 있습니다`), '③ 포트 문구');
  check(!NOTICE.test(r.out + r.err), '③ 시스템 프록시 줄 없음');
}
console.log(ok ? '결과: 모두 OK' : '결과: NG 있음');
process.exit(ok ? 0 : 1);
