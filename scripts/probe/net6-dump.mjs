// [NET-6] 진단: net6-app.test.ts와 같은 재생 사건으로 디버그 앱을 띄워, main 창의 연결 칸(줄 수·칸 글자·상태)을 JSON으로 덤프한다.
// 시험을 다시 돌리지 않고(멈춤 장치 — O53) 화면이 실제로 무엇을 그렸는지 본다. 사용: node scripts/probe/net6-dump.mjs
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG } from '../../test/net/_net4d.mjs';
import { waitFor, sleep } from '../../test/core/_app.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000 + (pid % 1000)) } });
const conn = (pid, addr, port, sent, recv) => [tcp(12, pid, addr, port, 0), tcp(10, pid, addr, port, sent), tcp(11, pid, addr, port, recv)];
const dns = (pid, name, results) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: results } });
const ch = (...cps) => String.fromCharCode(...cps);
const RLO = ch(0x202e);
const ZWSP = ch(0x200b);
const HEBREW = ch(0x5e9, 0x5dc, 0x5d5, 0x5dd);

// net6-app.test.ts의 EVENTS와 같은 사건(221c338)
const EVENTS = [
  proc(5000, IMG('curl.exe')), dns(5000, 'example.com', '192.0.2.10;'), ...conn(5000, '192.0.2.10', 80, 86, 935),
  proc(5100, IMG(`gpj.${RLO}exe.txt`)), dns(5100, '<img src=x onerror=alert(1)>.example', '192.0.2.11;'), ...conn(5100, '192.0.2.11', 80, 1, 2),
  proc(5101, IMG("a&amp;b';x.exe")), dns(5101, '</li><script>alert(1)</script>', '192.0.2.12;'), ...conn(5101, '192.0.2.12', 80, 1, 2),
  proc(5102, IMG('svg.exe')), dns(5102, '"><svg onload=alert(1)>', '192.0.2.13;'), ...conn(5102, '192.0.2.13', 80, 1, 2),
  proc(5103, IMG('zw.exe')), dns(5103, `a${ZWSP}b.example`, '192.0.2.14;'), ...conn(5103, '192.0.2.14', 80, 1, 2),
  proc(5104, IMG('rtl.exe')), dns(5104, `${HEBREW}.example`, '192.0.2.15;'), ...conn(5104, '192.0.2.15', 443, 123, 456),
  proc(5105, IMG('puny.exe')), dns(5105, 'xn--80ak6aa92e.com', '192.0.2.16;'), ...conn(5105, '192.0.2.16', 443, 1, 2),
  proc(5106, IMG(`${'L'.repeat(1000)}.exe`)), dns(5106, `${'a'.repeat(300)}.example`, '192.0.2.17;'), ...conn(5106, '192.0.2.17', 443, 1, 2),
  proc(5107, '\\Device\\HarddiskVolume3\\Program Files\\Google\\Chrome\\Application\\chrome.exe'), ...conn(5107, '192.0.2.18', 443, 1, 2),
  proc(5108, '\\Device\\HarddiskVolume3\\Users\\me\\AppData\\Local\\Temp\\x\\chrome.exe'), ...conn(5108, '192.0.2.19', 443, 1, 2),
  proc(5109, IMG('System')), ...conn(5109, '192.0.2.20', 80, 1, 2),
  ...conn(4, '192.0.2.21', 80, 1, 2),
  tcp(12, 5110, '192.0.2.22', 80, 0), tcp(10, 5110, '192.0.2.22', 80, '18446744073709551615'), tcp(10, 5110, '192.0.2.22', 80, '18446744073709551615'),
  tcp(12, 5111, '192.0.2.23', 80, 0), tcp(11, 5111, '192.0.2.23', 80, '9007199254740993'),
  proc(5112, IMG('h.exe')), dns(5112, 'GET http://bank.example/ 200', '192.0.2.24;'), ...conn(5112, '192.0.2.24', 80, 1, 2),
  proc(5113, IMG('plain.exe')), ...conn(5113, '192.0.2.25', 80, 3, 4),
];

const pipe = pipeName('n6dump');
const app = await launch(appExe(), { pipe });
let col;
try {
  const m = await app.page('main');
  col = await replay(collectorExe(), pipe, EVENTS);
  const count = async () => Number(await m.ev('document.querySelectorAll("[data-conn]").length'));
  await waitFor(async () => (await count()) >= 1, 30000, '연결 줄 1개 이상');
  await sleep(3000);
  const out = await m.ev(`({
    count: document.querySelectorAll('[data-conn]').length,
    state: document.querySelector('[data-net-state]')?.textContent,
    paused: document.querySelector('[data-net-paused]')?.textContent,
    scroll: (() => { const l = document.querySelector('[data-net-list]'); return [l.scrollWidth, l.clientWidth]; })(),
    rows: [...document.querySelectorAll('[data-conn]')].map((e) => ({ pid: e.dataset.pid, prog: e.dataset.prog, peer: e.dataset.peer, sent: e.dataset.sent, recv: e.dataset.recv,
      h: e.offsetHeight, kids: e.querySelectorAll('*').length,
      col: Object.fromEntries([...e.querySelectorAll('[data-col]')].map((c) => [c.dataset.col, [c.textContent.slice(-90), c.innerText.slice(-30), getComputedStyle(c).unicodeBidi]])) })),
  })`);
  console.log(JSON.stringify({ events: EVENTS.filter((e) => e.id === 12).length, ...out }, null, 1));
} finally {
  if (col) await col.close();
  await app.close();
}
