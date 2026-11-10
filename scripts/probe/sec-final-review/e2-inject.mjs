// SEC 최종 검토(독립 검토자) 실측 2: 주입으로만 볼 수 있는 경로
//  F. startProxy에 lookup을 주입해 공개 이름이 사설·링크로컬·CGNAT·매핑 루프백·공인+사설 섞임으로 풀릴 때 평문·CONNECT 403,
//     allowLocalNames: true면 403이 아님, 공인 주소만이면 403이 아님
//  G. collectNotices에 가짜 reg 출력을 주입: 시스템 프록시가 이 포트를 가리킬 때 경고 줄이 생기고, 원문 값(표식 글자)이 줄에 없는지
//  H. 시작 출력과 같은 경로(caNotices)에서 등록 상태별 줄
// 사용: node scripts/probe/sec-final-review/e2-inject.mjs   (127.0.0.1에만 열고, 레지스트리·저장소는 건드리지 않는다)
import http from 'node:http';
import net from 'node:net';
import { startProxy } from '../../../src/proxy/server.ts';
import { collectNotices } from '../../../src/notice/notices.ts';
import { caNotices } from '../../../src/notice/ca-state.ts';

const say = (s) => console.log(s);
const plain = (port, url) =>
  new Promise((resolve) => {
    const u = new URL(url);
    const r = http.request({ host: '127.0.0.1', port, method: 'GET', path: url, headers: { host: u.host } }, (res) => (res.resume(), resolve(res.statusCode)));
    r.setTimeout(5000, () => r.destroy());
    r.on('error', (e) => resolve(`오류 ${e.code}`));
    r.end();
  });
const connect = (port, target) =>
  new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let b = '';
    s.on('data', (d) => {
      b += d;
      const m = b.match(/^HTTP\/1\.1 (\d{3})/);
      if (m) (resolve(Number(m[1])), s.destroy());
    });
    s.setTimeout(5000, () => (resolve('시간 초과'), s.destroy()));
    s.on('error', (e) => resolve(`오류 ${e.code}`));
  });

const CASES = {
  'priv.example': ['192.168.1.5'],
  'ten.example': ['10.0.0.8'],
  'cgnat.example': ['100.64.0.1'],
  'll.example': ['169.254.10.1'],
  'mapped.example': ['::ffff:127.0.0.1'],
  'ula.example': ['fd00::5'],
  'zero.example': ['0.0.0.0'],
  'mixed.example': ['93.184.215.14', '192.168.0.1'],
  'pub.example': ['192.0.2.1'], // 문서용 TEST-NET-1 — 공인으로 분류되는지(연결은 안 될 것)
};
const lookup = async (h) => {
  const a = CASES[h.replace(/\.$/, '')];
  if (!a) throw Object.assign(new Error('없음'), { code: 'ENOTFOUND' });
  return a.map((address) => ({ address, family: net.isIP(address) }));
};
for (const allow of [false, true]) {
  const p = await startProxy({ port: 0, tunnel: true, lookup, allowLocalNames: allow, upstreamTimeoutMs: 1500 });
  say(`[F] allowLocalNames=${allow} 프록시 127.0.0.1:${p.port}`);
  for (const name of Object.keys(CASES)) {
    const a = await plain(p.port, `http://${name}:47998/`);
    const c = await connect(p.port, `${name}:47998`);
    say(`[F]   ${name} → ${CASES[name].join(',')} : 평문 ${a}, CONNECT ${c}`);
  }
  await p.close();
}

// G. 시스템 프록시 경고
const MARK = 'MARKzz9';
const PORT = 47180;
const fakeReg = (key) => {
  if (/Internet Settings$/.test(key) && key.startsWith('HKCU'))
    return `\r\nHKEY_CURRENT_USER\\${key.slice(5)}\r\n    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    http=127.0.0.1:${PORT};https=0x7f.1:${PORT};socks=evil${MARK}\u001b[2J:1;ftp=${MARK}:2\r\n    AutoConfigURL    REG_SZ    http://127.0.0.1:47555/pac?${MARK}\r\n`;
  return '';
};
const run = async (exe, args) => (/reg\.exe$/i.test(exe) ? { code: args[1] && fakeReg(args[1]) ? 0 : 1, stdout: fakeReg(args[1] ?? '') } : { code: 1, stdout: '' });
const store = { userRootThumbprints: async () => [], userRoot: async () => [], machineRootThumbprints: async () => [] };
for (const phase of ['start', 'stop', 'fail']) {
  const lines = await collectNotices({ run, store, caDir: 'C:\\nonexistent-sumun-ca', port: PORT, phase, timeoutMs: 2000 });
  say(`[G] ${phase}: ${lines.length}줄, 표식 원문 포함 ${lines.some((l) => l.includes(MARK))}, ESC 포함 ${lines.some((l) => l.includes('\u001b'))}`);
  for (const l of lines) say(`[G]   ${l}`);
}
// 읽기가 시간 안에 안 끝나면 줄이 없음(Q10)
const slow = async () => new Promise(() => {});
say(`[G] reg가 끝나지 않을 때 start: ${(await collectNotices({ run: slow, store: { ...store, userRootThumbprints: slow }, caDir: '', port: PORT, phase: 'start', timeoutMs: 300 })).length}줄`);

// H. CA 등록 안내
for (const s of [{ user: 'current', machine: false }, { user: 'old', machine: true }, { user: null, machine: false }])
  for (const phase of ['start', 'stop']) say(`[H] ${JSON.stringify(s)} ${phase}: ${JSON.stringify(caNotices(s, phase))}`);
