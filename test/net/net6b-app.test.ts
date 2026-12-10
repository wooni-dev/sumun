// [NET-6b] 새 동작(실제 디버그 앱 + 기록 재생 수집기, CDP): 프록시 중계 표시와 프로그램 합계(docs/ai/net6-cases.md V12·V21, 결정 D-V2·D-V7)
// 앱 하나를 띄워 차례로 본다. 시험 주소는 TEST-NET(192.0.2.x)만.
// 화면 계약(progress.md NET-6b 계획): li[data-conn] 안 [data-col=relay](중계면 "프록시 중계", 아니면 빈 글자)·중계면 data-relay="1".
//   ol[data-net-progs](연결 목록·#flows 밖) > li[data-prog-sum](data-prog·data-path·data-conns·data-sent·data-recv) 안 [data-col=prog|conns|sent|recv|path].
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG } from './_net4d.mjs';

// ETW 칸 꼴(NET-T와 같음): IPv4는 첫 바이트가 낮은 자리, 포트는 바이트 뒤집힘
const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const kn = (id, pid, addr, port, sport, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(sport) } });
const conn = (pid, addr, port, sent, recv) => [kn(12, pid, addr, port, 50000, 0), kn(10, pid, addr, port, 50000, sent), kn(11, pid, addr, port, 50000, recv)];
// 숨은 문자는 소스에 실제 글자로 두지 않는다(APP-8 결정 11)
const RLO = String.fromCharCode(0x202e);
const FLOOD = 10050;
const TEMP_SUMUN = '\\Device\\HarddiskVolume3\\Users\\me\\AppData\\Local\\Temp\\sumun.exe';

let app, m, col;
const conns = async () => {
  const r = await m.ev(`[...document.querySelectorAll('[data-conn]')].map((e) => ({ pid: e.dataset.pid, prog: e.querySelector('[data-col=prog]')?.textContent ?? null,
    relay: e.dataset.relay ?? null, relayCol: e.querySelector('[data-col=relay]')?.textContent ?? null, kids: e.querySelectorAll('*').length }))`, 30000);
  return Array.isArray(r) ? r : [];
};
const sums = async () => {
  const r = await m.ev(`[...document.querySelectorAll('[data-prog-sum]')].map((e) => ({ prog: e.dataset.prog, path: e.dataset.path, conns: e.dataset.conns, sent: e.dataset.sent,
    recv: e.dataset.recv, text: e.textContent, inList: !!e.closest('[data-net-list]'), inFlows: !!e.closest('#flows'), inProgs: !!e.closest('[data-net-progs]'),
    col: Object.fromEntries([...e.querySelectorAll('[data-col]')].map((c) => [c.dataset.col, c.textContent])) }))`);
  return Array.isArray(r) ? r : [];
};
const netState = async () => String((await m.ev('document.querySelector("[data-net-state]")?.textContent ?? null')) ?? '');

before(async () => {
  const pipe = pipeName('n6b');
  app = await launch(appExe(), { pipe });
  m = await app.page('main');
  await waitFor(async () => String(await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')).includes('켜짐'), 20000, 'main 켜짐');
  col = await replay(collectorExe(), pipe, (write) => {
    // y.exe 연결 1개 → x.exe UDP 10,050곳(y.exe 줄은 밀려남) → 앱 자신의 PID·이름만 같은 다른 PID·숨은 문자 이름
    write(proc(6000, IMG('y.exe')));
    for (const e of conn(6000, '192.0.2.250', 80, 10, 20)) write(e);
    write(proc(6001, IMG('x.exe')));
    for (let i = 0; i < FLOOD; i++) write(kn(42, 6001, `192.0.2.${1 + (i % 200)}`, 53, 20000 + Math.floor(i / 200), 3));
    write(proc(app.pid, '\\Device\\HarddiskVolume3\\Program Files\\sumun\\sumun.exe'));
    for (const e of conn(app.pid, '192.0.2.240', 443, 5, 6)) write(e);
    write(proc(6002, TEMP_SUMUN));
    for (const e of conn(6002, '192.0.2.241', 443, 1, 2)) write(e);
    write(proc(6003, IMG(`gpj.${RLO}exe.txt`)));
    for (const e of conn(6003, '192.0.2.242', 443, 1, 2)) write(e);
  });
});

// 끝 줄(숨은 문자 이름)이 보일 때까지 한 번만 기다린다
let readyP;
const ready = () => (readyP ??= waitFor(async () => (await conns()).some((c) => c.pid === '6003'), 120000, '마지막 연결 줄(pid 6003)'));

after(async () => {
  try { if (col) await col.close(); } finally { if (app) await app.close(); }
});

test('V21·D-V2: 프록시 중계 표시는 앱 자신의 PID 줄에만, 이름만 같은 다른 PID에는 없음', async () => {
  await ready();
  const all = await conns();
  const mine = all.find((c) => c.pid === String(app.pid));
  const fake = all.find((c) => c.pid === '6002');
  assert.equal(mine?.prog === 'sumun.exe' && fake?.prog === 'sumun.exe', true, `긍정 전제: 두 줄 모두 sumun.exe: ${JSON.stringify([mine, fake])}`);
  assert.equal(mine?.relay, '1', `앱 자신의 줄 data-relay="1": ${JSON.stringify(mine)}`);
  assert.equal(mine?.relayCol, '프록시 중계', `앱 자신의 줄 중계 칸: ${JSON.stringify(mine)}`);
  assert.equal(fake?.relay, null, `다른 PID 줄 data-relay 없음: ${JSON.stringify(fake)}`);
  assert.equal(fake?.relayCol, '', `다른 PID 줄 중계 칸 빈 글자: ${JSON.stringify(fake)}`);
  assert.equal(all.filter((c) => c.relay === '1').length, 1, '중계 표시 줄은 하나');
  assert.equal(new Set(all.map((c) => c.kids)).size, 1, `줄마다 요소 수 같음: ${[...new Set(all.map((c) => c.kids))]}`);
});

test('V12·D-V7: 폭주로 밀려난 y.exe는 프로그램 합계(연결 1)로 보이고, x.exe 합계는 연결 10,050', async () => {
  await ready();
  const s = await netState();
  assert.equal(/지운 줄 [1-9]\d*/.test(s), true, `긍정 전제: 줄이 밀려남: ${s}`);
  assert.equal((await conns()).some((c) => c.pid === '6000'), false, '긍정 전제: y.exe 줄은 화면에 없음');
  await waitFor(async () => (await sums()).some((g) => g.prog === 'x.exe' && g.conns === String(FLOOD)), 30000, `x.exe 합계 연결 ${FLOOD}`);
  const all = await sums();
  const y = all.find((g) => g.prog === 'y.exe');
  assert.equal(y?.conns, '1', `y.exe 합계 연결 1: ${JSON.stringify(y)}`);
  assert.equal(`${y?.sent}/${y?.recv}`, '10/20', `y.exe 합계 보냄·받음: ${JSON.stringify(y)}`);
  assert.equal(y?.col?.conns?.includes('1') && y?.col?.prog === 'y.exe', true, `y.exe 합계 칸 글자: ${JSON.stringify(y?.col)}`);
  const x = all.find((g) => g.prog === 'x.exe');
  assert.equal(x?.sent, String(FLOOD * 3), `x.exe 합계 보냄: ${JSON.stringify(x)}`);
  assert.equal(all.every((g) => g.inProgs && !g.inList && !g.inFlows), true, '합계는 합계 목록 안(연결 목록·HTTP 목록 밖)');
  // 합계 글자도 숨은 문자 표시(V15와 같은 규칙)
  const g = all.find((v) => String(v.prog).startsWith('gpj.'));
  assert.equal(String(g?.prog).includes('⟨U+202E⟩') && String(g?.text).includes('⟨U+202E⟩'), true, `합계의 RLO 표시: ${g?.prog}`);
  const raw = await m.ev(`[...document.querySelectorAll('[data-net-progs] *, [data-net-progs]')].some((e) => e.textContent.includes(${JSON.stringify(RLO)}) || [...e.attributes].some((a) => a.value.includes(${JSON.stringify(RLO)})))`);
  assert.equal(raw, false, '합계 목록에 원래 RLO 0');
  // 이름만 같은 두 sumun.exe는 경로로 나뉜 두 합계
  assert.equal(all.filter((v) => v.prog === 'sumun.exe').length, 2, `sumun.exe 합계 둘(경로로 구별): ${all.filter((v) => v.prog === 'sumun.exe').map((v) => v.path)}`);
});
