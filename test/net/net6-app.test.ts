// [NET-6] 새 동작(실제 디버그 앱 + 기록 재생 수집기, CDP): 연결 칸 화면(docs/ai/net6-cases.md V1·V3·V4·V7·V8·V9·V11·V14~V20·V23·V24·V25)
// 앱 하나를 띄워 차례로 본다(마지막 시험이 기록 멈춤). 시험 주소는 TEST-NET(192.0.2.x)만.
// 화면 계약(progress.md NET-6 계획): [data-net-state]·[data-net-paused]·ol[data-net-list] > li[data-conn](data-prog·data-peer·data-sent·data-recv·data-pid·data-path)
//   안 [data-kind]·[data-col=prog|pid|peer|sent|recv|path]. 경로 없으면 path 칸 "시작 기록 없음".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor, sleep, curl } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, dest, pipeName, invoke, proc, IMG } from './_net4d.mjs';

// ETW 칸 꼴(NET-T와 같음): IPv4는 첫 바이트가 낮은 자리, 포트는 바이트 뒤집힘
const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000 + (pid % 1000)) } });
const conn = (pid, addr, port, sent, recv) => [tcp(12, pid, addr, port, 0), tcp(10, pid, addr, port, sent), tcp(11, pid, addr, port, recv)];
const dns = (pid, name, results) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: results } });
// 숨은 문자는 소스에 실제 글자로 두지 않는다(APP-8 결정 11)
const ch = (...cps) => String.fromCharCode(...cps);
const RLO = ch(0x202e);
const ZWSP = ch(0x200b);
const HEBREW = ch(0x5e9, 0x5dc, 0x5d5, 0x5dd);
const LONG_PROG = `${'L'.repeat(1000)}.exe`;
const x = (port) => `http://127.0.0.1:${port}`;

const EVENTS = [
  proc(5000, IMG('curl.exe')), dns(5000, 'example.com', '192.0.2.10;'), ...conn(5000, '192.0.2.10', 80, 86, 935),
  proc(5100, IMG(`gpj.${RLO}exe.txt`)), dns(5100, '<img src=x onerror=alert(1)>.example', '192.0.2.11;'), ...conn(5100, '192.0.2.11', 80, 1, 2),
  proc(5101, IMG("a&amp;b';x.exe")), dns(5101, '</li><script>alert(1)</script>', '192.0.2.12;'), ...conn(5101, '192.0.2.12', 80, 1, 2),
  proc(5102, IMG('svg.exe')), dns(5102, '"><svg onload=alert(1)>', '192.0.2.13;'), ...conn(5102, '192.0.2.13', 80, 1, 2),
  proc(5103, IMG('zw.exe')), dns(5103, `a${ZWSP}b.example`, '192.0.2.14;'), ...conn(5103, '192.0.2.14', 80, 1, 2),
  proc(5104, IMG('rtl.exe')), dns(5104, `${HEBREW}.example`, '192.0.2.15;'), ...conn(5104, '192.0.2.15', 443, 123, 456),
  proc(5105, IMG('puny.exe')), dns(5105, 'xn--80ak6aa92e.com', '192.0.2.16;'), ...conn(5105, '192.0.2.16', 443, 1, 2),
  proc(5106, IMG(LONG_PROG)), dns(5106, `${'a'.repeat(300)}.example`, '192.0.2.17;'), ...conn(5106, '192.0.2.17', 443, 1, 2),
  proc(5107, '\\Device\\HarddiskVolume3\\Program Files\\Google\\Chrome\\Application\\chrome.exe'), ...conn(5107, '192.0.2.18', 443, 1, 2),
  proc(5108, '\\Device\\HarddiskVolume3\\Users\\me\\AppData\\Local\\Temp\\x\\chrome.exe'), ...conn(5108, '192.0.2.19', 443, 1, 2),
  proc(5109, IMG('System')), ...conn(5109, '192.0.2.20', 80, 1, 2),
  ...conn(4, '192.0.2.21', 80, 1, 2),
  tcp(12, 5110, '192.0.2.22', 80, 0), tcp(10, 5110, '192.0.2.22', 80, '18446744073709551615'), tcp(10, 5110, '192.0.2.22', 80, '18446744073709551615'),
  tcp(12, 5111, '192.0.2.23', 80, 0), tcp(11, 5111, '192.0.2.23', 80, '9007199254740993'),
  proc(5112, IMG('h.exe')), dns(5112, 'GET http://bank.example/ 200', '192.0.2.24;'), ...conn(5112, '192.0.2.24', 80, 1, 2),
  proc(5113, IMG('plain.exe')), ...conn(5113, '192.0.2.25', 80, 3, 4),
];
const EXPECT = 16; // 위 연결 수(pid 5000·5100~5113·4)

let d, app, m, w, col;
const conns = async () => {
  const r = await m.ev(`[...document.querySelectorAll('[data-conn]')].map((e) => ({ text: e.textContent, prog: e.dataset.prog, peer: e.dataset.peer, pid: e.dataset.pid,
    sent: e.dataset.sent, recv: e.dataset.recv, path: e.dataset.path, kids: e.querySelectorAll('*').length, flow: e.hasAttribute('data-flow'),
    inFlows: !!e.closest('#flows'), kind: e.querySelector('[data-kind]')?.textContent ?? null,
    col: Object.fromEntries([...e.querySelectorAll('[data-col]')].map((c) => [c.dataset.col, { text: c.textContent, inner: c.innerText, bidi: getComputedStyle(c).unicodeBidi }])),
    h: e.offsetHeight }))`);
  return Array.isArray(r) ? r : [];
};
const netState = async () => String((await m.ev('document.querySelector("[data-net-state]")?.textContent ?? null')) ?? '');
const mainRows = async () => { const r = await m.ev('[...document.querySelectorAll("[data-flow]")].map((e) => e.textContent)'); return Array.isArray(r) ? r : []; };
const proxyState = async () => String((await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? null')) ?? '');
const widgetCount = async () => { const t = await w.ev('document.querySelector("[data-widget-count]")?.textContent ?? null'); const n = String(t ?? '').replace(/[^0-9]/g, ''); return n ? Number(n) : null; };

before(async () => {
  d = await dest();
  const pipe = pipeName('n6');
  app = await launch(appExe(), { pipe });
  m = await app.page('main');
  w = await app.page('widget');
  await waitFor(async () => (await proxyState()).includes('켜짐'), 20000, 'main 켜짐');
  // alert·flow_detail 호출을 센다(V7·V14). 감싸기가 되는지는 시험 안에서 긍정 전제로 본다
  await m.ev(`(() => { window.__n6 = { alert: 0, detail: 0 }; window.alert = () => { window.__n6.alert++; };
    // Tauri 2.12.5는 __TAURI_INTERNALS__.invoke를 쓰기 금지로 둔다(scripts/core.js:81) — IPC가 부를 때마다 찾는 전역 fetch(ipc-protocol.js:37)로 센다
    const orig = window.fetch.bind(window);
    window.fetch = (u, o) => { if (/\\/flow_detail(\\?|$)/.test(String(u))) window.__n6.detail++; return orig(u, o); }; return true; })()`);
  const post = await curl(['-x', x(app.port), '-H', 'Cookie: sid=net6mark', '--data-binary', 'hello-net6', `http://127.0.0.1:${d.port}/submit`]);
  assert.equal(post.code, '200', `평문 POST ${post.code}`);
  await waitFor(async () => (await mainRows()).some((t) => t.includes('/submit')), 5000, 'HTTP 줄');
  col = await replay(collectorExe(), pipe, EVENTS);
});

// 연결 줄이 다 보일 때까지(한 번만 기다리고, 실패하면 다음 시험도 같은 단언 실패로)
let readyP;
const ready = () => (readyP ??= waitFor(async () => (await conns()).length >= EXPECT, 30000, `연결 줄 ${EXPECT}개`));

after(async () => {
  try { d?.close(); } finally { try { if (col) await col.close(); } finally { if (app) await app.close(); } }
});

test('V1: 위젯은 conns_since·collector_state를 부를 수 없고 main은 줄을 받음', async () => {
  await ready();
  const got = await invoke(m, 'conns_since', { q: { after: 0 } });
  assert.equal(Array.isArray(got?.rows) && got.rows.length >= EXPECT, true, `긍정 전제: main은 줄을 받음 — ${JSON.stringify(got)?.slice(0, 200)}`);
  for (const [cmd, args] of [['conns_since', { q: { after: 0 } }], ['collector_state', undefined]]) {
    const r = await invoke(w, cmd, args);
    assert.equal(String(r).startsWith('예외'), true, `위젯의 ${cmd} 거절: ${JSON.stringify(r)?.slice(0, 200)}`);
  }
});

test('V3·V4: 모르는 칸·틀린 형은 거절(앱)', async () => {
  await ready();
  for (const q of [{ after: 0, raw: '{"cmd":"stop"}' }, { after: 0, pipe: 'x' }, { after: '5' }, { after: -1 }, { after: 1.5 }, {}, null]) {
    const r = await invoke(m, 'conns_since', { q });
    assert.equal(String(r).startsWith('예외'), true, `거절: ${JSON.stringify(q)} → ${JSON.stringify(r)?.slice(0, 120)}`);
  }
  const ok = await invoke(m, 'conns_since', { q: { after: 0 } });
  assert.equal(Array.isArray(ok?.rows), true, '긍정 전제: 맞는 인자는 받음');
});

test('V7·V8·V9: 연결 줄은 HTTP 목록 밖·종류 표시·상세 없음, HTTP 필터는 연결 줄에 걸리지 않음', async () => {
  await ready();
  const all = await conns();
  assert.equal(all.some((c) => c.flow || c.inFlows), false, '연결 줄에 data-flow 0, #flows 밖');
  assert.equal(all.every((c) => c.kind === '연결'), true, `종류 표시 "연결": ${all.map((c) => c.kind)}`);
  const http = await mainRows();
  assert.equal(http.some((t) => t.includes('bank.example') || t.includes('curl.exe')), false, 'HTTP 목록에 연결 글자 0');
  assert.equal(await widgetCount(), http.length, '위젯 건수 = HTTP 줄 수');
  // 긍정 전제: HTTP 줄을 누르면 상세(쿠키)와 flow_detail 호출
  assert.equal(await m.ev('(() => { const e = document.querySelector("[data-flow]"); e.click(); return true; })()'), true);
  await waitFor(async () => String(await m.ev('document.querySelector("[data-detail]").textContent')).includes('net6mark'), 5000, '긍정 전제: HTTP 상세');
  const n0 = await m.ev('window.__n6.detail');
  assert.equal(n0 >= 1, true, `긍정 전제: flow_detail 호출을 셈(${n0})`);
  await m.ev('(() => { document.querySelector("[data-detail]").replaceChildren(); return true; })()');
  await m.ev(`(() => { for (const e of document.querySelectorAll('[data-conn]')) e.click(); return true; })()`);
  await sleep(1500);
  const n1 = await m.ev('window.__n6.detail');
  assert.equal(String(await m.ev('document.querySelector("[data-detail]").textContent')).includes('net6mark'), false, '연결 줄을 눌러도 HTTP 상세 없음');
  assert.equal(n1 - n0 <= 1, true, `연결 줄 클릭으로 flow_detail 호출 0(1초 갱신 1번 여유): ${n0} → ${n1}`);
  // 호스트 필터를 걸어도 연결 줄 수 그대로(D-V4)
  const before = all.length;
  await m.ev(`(() => { document.querySelector('[data-filter="host"]').value = 'example.com'; document.querySelector('button[data-action="filter"]').click(); return true; })()`);
  await waitFor(async () => String(await m.ev('document.querySelector("[data-filter-state]").textContent')).includes('필터:'), 5000, '필터 걸림');
  await sleep(1000);
  assert.equal((await conns()).length, before, '필터와 상관없이 연결 줄 그대로');
  await m.ev(`(() => { document.querySelector('[data-filter="host"]').value = ''; document.querySelector('button[data-action="filter"]').click(); return true; })()`);
  await waitFor(async () => String(await m.ev('document.querySelector("[data-filter-state]").textContent')).includes('필터 없음'), 5000, '필터 풂');
});

test('V14·V15: 표식 이름은 글자 그대로·요소 0·alert 0, 숨은 문자는 어디에도 원래 글자 없이 ⟨U+…⟩', async () => {
  await ready();
  const all = await conns();
  const text = all.map((c) => c.text).join('\n');
  for (const s of ['<img src=x onerror=alert(1)>', '</li><script>alert(1)</script>', "a&amp;b';x.exe", '"><svg onload=alert(1)>']) {
    assert.equal(text.includes(s), true, `글자 그대로: ${s}`);
  }
  assert.equal(await m.ev('document.querySelectorAll("[data-net-list] img, [data-net-list] script, [data-net-list] svg, [data-net-list] iframe").length'), 0, '연결 칸에 img·script·svg·iframe 0');
  assert.equal(await m.ev('window.__n6.alert'), 0, 'alert 호출 0');
  assert.equal(new Set(all.map((c) => c.kids)).size, 1, `줄마다 요소 수 같음: ${all.map((c) => c.kids)}`);
  const attrs = await m.ev(`[...document.querySelectorAll('[data-net-list] *, [data-net-list]')].flatMap((e) => [...e.attributes].map((a) => a.value)).join('\\n')`);
  assert.equal(String(attrs).includes(RLO) || text.includes(RLO) || String(attrs).includes(ZWSP) || text.includes(ZWSP), false, '원래 숨은 문자 0(글자·속성)');
  const g = all.find((c) => c.text.includes('gpj.'));
  assert.equal(g?.text.includes('⟨U+202E⟩') && String(g?.prog).includes('⟨U+202E⟩'), true, `RLO 표시(글자·data-prog): ${g?.text}`);
  const z = all.find((c) => c.text.includes('zw.exe'));
  assert.equal(z?.text.includes('⟨U+200B⟩'), true, `ZWSP 표시: ${z?.text}`);
  const p = all.find((c) => c.text.includes('plain.exe'));
  assert.equal(p != null && !p.text.includes('⟨U+'), true, `긍정 전제: 숨은 문자 없는 줄은 표시 0: ${p?.text}`);
});

test('V16·V24: 칸마다 방향 격리, 크기 칸은 숫자만·정확한 큰 수', async () => {
  await ready();
  const all = await conns();
  const r = all.find((c) => c.text.includes('rtl.exe'));
  assert.equal(r?.col?.sent?.inner, '123', `보냄 칸 innerText 숫자만: ${JSON.stringify(r?.col?.sent)}`);
  assert.equal(r?.col?.recv?.inner, '456', `받음 칸 innerText 숫자만: ${JSON.stringify(r?.col?.recv)}`);
  for (const k of ['prog', 'pid', 'peer', 'sent', 'recv', 'path']) {
    assert.equal(['isolate', 'isolate-override', 'plaintext'].includes(r?.col?.[k]?.bidi), true, `${k} 칸 방향 격리: ${r?.col?.[k]?.bidi}`);
  }
  const big = all.find((c) => c.col?.pid?.text === '5110');
  assert.equal(big?.sent, '18446744073709551615', `포화 보냄 정확히: ${big?.sent}`);
  assert.equal(big?.col?.sent?.text, '18446744073709551615', `화면 글자도: ${big?.col?.sent?.text}`);
  const big2 = all.find((c) => c.col?.pid?.text === '5111');
  assert.equal(big2?.recv, '9007199254740993', `2^53+1 받음 정확히: ${big2?.recv}`);
  assert.equal(all.some((c) => /NaN|Infinity|-/.test(`${c.sent}${c.recv}`)), false, '크기에 NaN·Infinity·음수 0');
});

test('V17·V18·V19·V20: punycode 안내, 긴 이름은 끝이 보이게 잘림·줄 높이 그대로, 같은 이름 다른 경로·고정 표시 구별', async () => {
  await ready();
  const all = await conns();
  const pu = all.find((c) => c.text.includes('puny.exe'));
  assert.equal(pu?.col?.peer?.text.includes('[유니코드'), true, `punycode 안내: ${pu?.col?.peer?.text}`);
  const lg = all.find((c) => c.col?.pid?.text === '5106');
  const pt = String(lg?.col?.prog?.text ?? '');
  assert.equal(pt.startsWith('…') && pt.endsWith('.exe') && [...pt].length <= 80, true, `긴 프로그램 이름은 앞을 잘라 끝이 보이게(80자 이하): ${pt.length} ${pt.slice(-10)}`);
  assert.equal(String(lg?.col?.peer?.text).includes('…') && !String(lg?.col?.peer?.text).includes('[punycode'), true, `잘린 이름: 잘림 표시만: ${String(lg?.col?.peer?.text).slice(-60)}`);
  const plain = all.find((c) => c.text.includes('plain.exe'));
  assert.equal(lg?.h, plain?.h, `긴 줄 높이 = 보통 줄 높이: ${lg?.h} vs ${plain?.h}`);
  const sw = await m.ev('(() => { const l = document.querySelector("[data-net-list]"); return l.scrollWidth - l.clientWidth; })()');
  assert.equal(sw <= 1, true, `연결 칸 가로 스크롤 없음: ${sw}`);
  const c1 = all.find((c) => c.col?.pid?.text === '5107');
  const c2 = all.find((c) => c.col?.pid?.text === '5108');
  assert.equal(c1?.col?.prog?.text === 'chrome.exe' && c2?.col?.prog?.text === 'chrome.exe', true, '긍정 전제: 두 줄 이름은 같음');
  assert.equal(String(c1?.col?.path?.text).includes('Program Files') && String(c2?.col?.path?.text).includes('Temp'), true, `경로로 구별: ${c1?.col?.path?.text} / ${c2?.col?.path?.text}`);
  const fake = all.find((c) => c.col?.pid?.text === '5109');
  const real = all.find((c) => c.col?.pid?.text === '4');
  assert.equal(fake?.col?.prog?.text === 'System' && real?.col?.prog?.text === 'System', true, '긍정 전제: 둘 다 이름 System');
  assert.equal(String(fake?.col?.path?.text).includes('\\Test\\System'), true, `이름이 System인 파일은 경로: ${fake?.col?.path?.text}`);
  assert.equal(real?.col?.path?.text, '시작 기록 없음', `진짜 System은 "시작 기록 없음": ${real?.col?.path?.text}`);
});

test('V23·V11: 상태 칸은 고정 문구와 숫자만, 지운 줄·놓친·버린·계정 모름이 0으로 보임, 연결 목록 밖', async () => {
  await ready();
  const s = await netState();
  assert.match(s, /^(수집기 확인 중|연결됨|수집기 없음|수집기 확인 실패|수집기 판이 다름|수집기 시작 못함|수집기 바쁨)( · [가-힣 ]+ \d+)*$/, `상태 모양: ${s}`);
  for (const k of ['연결됨', '지운 줄 0', '놓친 0', '버린 0', '계정 모름 0']) assert.equal(s.includes(k), true, `${k}: ${s}`);
  assert.equal(await m.ev('document.querySelector("[data-net-state]").closest("[data-net-list]") === null'), true, '상태 칸은 연결 목록 밖');
});

test('V25·N37: 멈춘 동안 새 줄 0·크기 그대로, 멈춤 표시, 재개 뒤 멈춘 동안 시작한 프로그램이 이름 있게', async () => {
  await ready();
  assert.equal(await m.ev('(() => { document.querySelector("button[data-action=pause]").click(); return true; })()'), true);
  await waitFor(async () => (await proxyState()).includes('기록 멈춤'), 3000, 'main 기록 멈춤');
  await waitFor(async () => String(await m.ev('document.querySelector("[data-net-paused]")?.textContent ?? ""')).includes('기록 멈춤'), 3000, '연결 칸 멈춤 표시');
  const plainBefore = (await conns()).find((c) => c.text.includes('plain.exe'));
  assert.equal(plainBefore?.sent, '3', '긍정 전제: plain 보냄 3');
  col.add([...conn(5200, '192.0.2.30', 80, 1, 1), tcp(10, 5113, '192.0.2.25', 80, 50), proc(5300, IMG('p.exe'))]);
  await sleep(2500);
  const mid = await conns();
  assert.equal(mid.some((c) => c.col?.pid?.text === '5200'), false, '멈춘 동안 새 줄 0');
  assert.equal(mid.find((c) => c.text.includes('plain.exe'))?.sent, '3', '멈춘 동안 크기 그대로');
  assert.equal(await m.ev('(() => { document.querySelector("button[data-action=pause]").click(); return true; })()'), true);
  await waitFor(async () => !(await proxyState()).includes('기록 멈춤'), 3000, '재개');
  col.add([...conn(5300, '192.0.2.31', 80, 7, 8)]);
  await waitFor(async () => (await conns()).some((c) => c.col?.pid?.text === '5300' && c.col?.prog?.text === 'p.exe'), 10000, '재개 뒤 p.exe 줄(이름 있게)');
  assert.equal(String(await m.ev('document.querySelector("[data-net-paused]")?.textContent ?? ""')).includes('기록 멈춤'), false, '재개 뒤 멈춤 표시 없음');
});
