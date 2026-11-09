// [SEC-7] 새 동작: 켤 때·끌 때 CA 등록 안내, Windows 시스템 프록시 설정 읽기 경고. 사례·결정은 docs/ai/sec7-cases.md(W1~W20, F1~F8, Q1~Q10).
// 진짜 레지스트리·인증서 저장소는 읽지도 쓰지도 않는다: 명령 실행기(Run)와 저장소는 모두 가짜다. CA는 임시 폴더에만 만든다.
//   src/notice/sysproxy.ts: parseProxyList(s), pacTarget(url), parseConnBlob(hex), readSystemProxy(run), proxyNotices(targets, port, phase)
//   src/notice/ca-state.ts: caRegistration(store, caDir, { machine }), caNotices(state, phase)
//   src/notice/notices.ts:  collectNotices({ run, store, caDir, port, phase, timeoutMs })
//   src/ca/winstore.ts:     makeWinStore(run).userRootThumbprints()
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto, { X509Certificate } from 'node:crypto';
import forge from 'node-forge';
import { loadOrCreateCA } from '../../src/ca/ca.ts';
import { makeWinStore, TOOLS, type StoreCert, type Run } from '../../src/ca/winstore.ts';
import { parseProxyList, pacTarget, parseConnBlob, readSystemProxy, proxyNotices, type ProxyTarget } from '../../src/notice/sysproxy.ts';
import { caRegistration, caNotices } from '../../src/notice/ca-state.ts';
import { collectNotices } from '../../src/notice/notices.ts';

const temps: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-sec7-'));
  temps.push(d);
  return d;
};
after(() => temps.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const sha1 = (der: Buffer) => crypto.createHash('sha1').update(der).digest('hex').toUpperCase();
const derOf = (pem: string) => Buffer.from(new X509Certificate(pem).raw);
const entry = (der: Buffer): StoreCert => ({ sha1: sha1(der), der });

// 출력 줄 공통 조건(W16): "sumun: "으로 시작, 줄바꿈·제어 문자·C1·줄 구분자·bidi 없음
const BAD = /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
function clean(lines: string[]) {
  for (const l of lines) {
    assert.ok(l.startsWith('sumun: '), `머리: ${JSON.stringify(l)}`);
    assert.ok(!BAD.test(l), `제어 문자: ${JSON.stringify(l)}`);
  }
}

// ---------------- 가짜 reg.exe ----------------
const IS = 'Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const KEYS = {
  userIS: `HKCU\\${IS}`,
  userConn: `HKCU\\${IS}\\Connections`,
  policy: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
  machineIS: `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Internet Settings`,
  machineConn: `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\\Connections`,
};
type Val = { type: 'REG_DWORD' | 'REG_SZ' | 'REG_BINARY'; data: string };
type Reg = Partial<Record<keyof typeof KEYS, Record<string, Val>>>;
const long = (k: string) => k.replace(/^HKCU\\/i, 'HKEY_CURRENT_USER\\').replace(/^HKLM\\/i, 'HKEY_LOCAL_MACHINE\\');
const norm = (k: string) => long(k).toLowerCase();
// reg query <키> [/v 이름]: 키가 없으면 종료 1. 값 줄은 "    이름    형식    데이터"(reg.exe 모양 — 데이터 없는 REG_SZ는 형식 뒤가 비어 있음)
function fakeReg(reg: Reg) {
  const calls: { exe: string; args: string[] }[] = [];
  const run: Run = async (exe, args) => {
    calls.push({ exe, args: [...args] });
    const name = Object.keys(KEYS).find((n) => norm(KEYS[n as keyof typeof KEYS]) === norm(args[1] ?? '')) as keyof typeof KEYS | undefined;
    const vals = name && reg[name];
    if (!vals) return { code: 1, stdout: 'ERROR: The system was unable to find the specified registry key or value.\r\n' };
    const vi = args.findIndex((a) => a.toLowerCase() === '/v');
    const pick = vi >= 0 ? Object.entries(vals).filter(([k]) => k.toLowerCase() === args[vi + 1]?.toLowerCase()) : Object.entries(vals);
    if (vi >= 0 && !pick.length) return { code: 1, stdout: 'ERROR: The system was unable to find the specified registry key or value.\r\n' };
    const body = pick.map(([k, v]) => `    ${k}    ${v.type}    ${v.data}`).join('\r\n');
    const sub = vi >= 0 ? '' : `\r\n${long(KEYS[name!])}\\SubKeyLooksLike    REG_SZ    127.0.0.1:1\r\n`; // 하위 키 줄(값 아님)
    return { code: 0, stdout: `\r\n${long(KEYS[name!])}\r\n${body}\r\n${sub}\r\n` };
  };
  return { run, calls };
}
// Connections 이진 값: [버전 u32][카운터 u32][flags u32][길이 u32][프록시][길이 u32][예외][길이 u32][PAC 주소][나머지 0]
function blob(flags: number, proxy = '', bypass = '', pac = '') {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const str = (s: string) => Buffer.concat([u32(Buffer.byteLength(s, 'latin1')), Buffer.from(s, 'latin1')]);
  return Buffer.concat([u32(0x46), u32(7), u32(flags), str(proxy), str(bypass), str(pac), Buffer.alloc(32)]).toString('hex').toUpperCase();
}
const dword = (n: number): Val => ({ type: 'REG_DWORD', data: `0x${n.toString(16)}` });
const sz = (s: string): Val => ({ type: 'REG_SZ', data: s });
const bin = (hex: string): Val => ({ type: 'REG_BINARY', data: hex });
const key = (t: { host: string; port: number; source?: string }) => `${t.source ? `${t.source} ` : ''}${t.host}:${t.port}`;

// ---------------- 시스템 프록시 문자열 (W8, F2, F3) ----------------
test('W8: 프록시 문자열의 여러 표기를 숫자로 정규화한다 — 127.1·2130706433·0x7f.1·127.000.000.001·대소문자·스킴 접두어·공백·앞자리 0 포트·[::1] 긴 표기·::ffff:', () => {
  const cases: [string, string[]][] = [
    ['127.0.0.1:8080', ['127.0.0.1:8080']],
    ['  127.0.0.1:8080  ', ['127.0.0.1:8080']],
    ['LOCALHOST:8080', ['localhost:8080']],
    ['127.1:8080', ['127.0.0.1:8080']],
    ['2130706433:8080', ['127.0.0.1:8080']],
    ['0x7f.1:8080', ['127.0.0.1:8080']],
    ['127.000.000.001:8080', ['127.0.0.1:8080']],
    ['127.0.0.1:08080', ['127.0.0.1:8080']],
    ['http://127.0.0.1:8080', ['127.0.0.1:8080']],
    ['HTTP://127.0.0.1:8080', ['127.0.0.1:8080']],
    ['[::1]:8080', ['[::1]:8080']],
    ['[0:0:0:0:0:0:0:1]:8080', ['[::1]:8080']],
    ['[::ffff:127.0.0.1]:8080', ['[::ffff:7f00:1]:8080']],
    ['127.0.0.2:8080', ['127.0.0.2:8080']],
    ['http=127.0.0.1:8080;https=[::1]:9000', ['127.0.0.1:8080', '[::1]:9000']],
    ['socks=127.0.0.1:1080', ['127.0.0.1:1080']],
  ];
  for (const [s, want] of cases) assert.deepEqual(parseProxyList(s).map(key), want, JSON.stringify(s));
});

test('F3: ftp= 항목과 Chrome이 쓰지 않는 깨진 문자열(:P:x)·빈 문자열은 목록에 없다 — 같은 문자열의 http= 항목은 있다(전제)', () => {
  assert.deepEqual(parseProxyList('http=127.0.0.1:8080;ftp=127.0.0.1:2121').map(key), ['127.0.0.1:8080']);
  assert.deepEqual(parseProxyList('ftp=127.0.0.1:2121'), []);
  assert.deepEqual(parseProxyList('127.0.0.1:8080:x'), []);
  assert.deepEqual(parseProxyList(''), []);
  assert.deepEqual(parseProxyList(';;;'), []);
});

test('W11: PAC 주소는 http·https 주소의 호스트:포트만(기본 포트 80·443) — file:·깨진 주소는 없음', () => {
  assert.deepEqual(pacTarget('http://127.0.0.1:9000/proxy.pac'), { host: '127.0.0.1', port: 9000 });
  assert.deepEqual(pacTarget('http://localhost/proxy.pac'), { host: 'localhost', port: 80 });
  assert.deepEqual(pacTarget('https://[::1]/p.pac'), { host: '[::1]', port: 443 });
  assert.equal(pacTarget('file://C:/proxy.pac'), undefined);
  assert.equal(pacTarget('not a url'), undefined);
});

test('W12·F1: Connections 이진 값 — flags 0x2면 프록시 문자열, 0x4면 PAC 주소. 짧거나 깨진 값은 undefined(예외 없음)', () => {
  assert.deepEqual(parseConnBlob(blob(0x3, '127.0.0.1:8080', '<local>', '')), { flags: 0x3, proxy: '127.0.0.1:8080', pac: '' });
  assert.deepEqual(parseConnBlob(blob(0x5, '', '', 'http://127.0.0.1:9000/p.pac')), { flags: 0x5, proxy: '', pac: 'http://127.0.0.1:9000/p.pac' });
  assert.equal(parseConnBlob('46000000'), undefined);
  assert.equal(parseConnBlob('zz'), undefined);
  assert.equal(parseConnBlob(blob(0x3, '127.0.0.1:8080').slice(0, 40)), undefined); // 길이가 데이터보다 큼
});

// ---------------- 레지스트리 읽기 (Q7, F1, F4, W12~W14, W20) ----------------
test('Q7: 사용자 설정(켜짐)·PAC 주소·연결 설정(VPN 포함, SavedLegacySettings 제외)·WinHTTP를 읽는다. 꺼진 연결 값은 넣지 않는다', async () => {
  const { run } = fakeReg({
    userIS: { ProxyEnable: dword(1), ProxyServer: sz('http=127.0.0.1:8080;https=127.0.0.1:8080'), AutoConfigURL: sz('http://127.0.0.1:9000/p.pac'), ProxyOverride: sz('<local>') },
    userConn: {
      DefaultConnectionSettings: bin(blob(0x1, '127.0.0.1:7000')),
      SavedLegacySettings: bin(blob(0x3, '127.0.0.1:7001')),
      '회사 VPN': bin(blob(0x3, '[::1]:7002')),
    },
    policy: { ProxySettingsPerUser: dword(1) },
    machineIS: { ProxyEnable: dword(1), ProxyServer: sz('127.0.0.1:7006') },
    machineConn: { WinHttpSettings: bin(blob(0x3, '127.0.0.1:7003')) },
  });
  const got = new Set((await readSystemProxy(run)).map(key));
  for (const want of ['user 127.0.0.1:8080', 'pac 127.0.0.1:9000', 'connection [::1]:7002', 'winhttp 127.0.0.1:7003']) assert.ok(got.has(want), `${want} 없음: ${[...got]}`);
  for (const no of ['7000', '7001', '7006']) assert.ok(![...got].some((g) => g.endsWith(`:${no}`)), `${no}가 있으면 안 됨: ${[...got]}`);
});

test('F1·W14: ProxyEnable=0이면 남은 ProxyServer를 넣지 않는다. 정책 ProxySettingsPerUser=0이면 컴퓨터 설정(HKLM)을 읽는다', async () => {
  const { run } = fakeReg({
    userIS: { ProxyEnable: dword(0), ProxyServer: sz('127.0.0.1:8080') },
    policy: { ProxySettingsPerUser: dword(0) },
    machineIS: { ProxyEnable: dword(1), ProxyServer: sz('127.0.0.1:7004') },
    machineConn: { DefaultConnectionSettings: bin(blob(0x3, '127.0.0.1:7005')), WinHttpSettings: bin(blob(0x1)) },
  });
  const got = new Set((await readSystemProxy(run)).map(key));
  assert.ok(got.has('machine 127.0.0.1:7004') && got.has('machine 127.0.0.1:7005'), [...got].join(','));
  assert.ok(![...got].some((g) => g.endsWith(':8080')), [...got].join(','));
});

test('W20·Q7: 읽기는 절대 경로 reg.exe의 query뿐이다(쓰기 인자 없음). 키가 모두 없으면 빈 목록', async () => {
  const { run, calls } = fakeReg({});
  assert.deepEqual(await readSystemProxy(run), []);
  const full = fakeReg({ userIS: { ProxyEnable: dword(1), ProxyServer: sz('127.0.0.1:8080') }, policy: { ProxySettingsPerUser: dword(0) }, machineIS: {}, machineConn: {} });
  assert.equal((await readSystemProxy(full.run)).length, 1); // 전제: 읽기가 실제로 일어난다
  const all = [...calls, ...full.calls];
  assert.ok(all.length >= 3, `호출 ${all.length}번`);
  for (const c of all) {
    assert.equal(c.exe, TOOLS.reg);
    assert.equal(c.args[0], 'query');
    assert.ok(!c.args.some((a) => /^\/(f|d|t|s)$/i.test(a) || /^(add|delete|import|copy)$/i.test(a)), JSON.stringify(c.args));
  }
});

// ---------------- 경고 줄 (Q6, Q8, Q9, W9, W10, W16, F2, F6) ----------------
const T = (host: string, port: number, source: ProxyTarget['source'] = 'user'): ProxyTarget => ({ host, port, source });

test('Q7·Q9: 켤 때 시스템 프록시가 이 sumun 포트를 가리키면 한 줄 — 정규화 주소·출처 이름·설정 위치, 값 원문은 없음', () => {
  const lines = proxyNotices([T('127.0.0.1', 8080), T('[::1]', 8080, 'winhttp'), T('localhost', 8080, 'pac')], 8080, 'start');
  assert.equal(lines.length, 1, lines.join('\n'));
  clean(lines);
  for (const s of ['시스템 프록시', '127.0.0.1:8080', 'WinHTTP', 'PAC', '설정 > 네트워크 및 인터넷 > 프록시', '이 sumun']) assert.ok(lines[0].includes(s), `${s}: ${lines[0]}`);
});

test('W9·Q6: 켤 때 루프백의 다른 포트·sumun이 열지 않은 루프백 주소(127.0.0.2)를 가리키면 "그 포트에는 sumun이 없음" 한 줄', () => {
  const lines = proxyNotices([T('127.0.0.1', 8080), T('127.0.0.2', 9000)], 9000, 'start');
  assert.equal(lines.length, 1, lines.join('\n'));
  clean(lines);
  assert.match(lines[0], /sumun이 없/);
  assert.ok(lines[0].includes('127.0.0.1:8080') && lines[0].includes('127.0.0.2:9000'), lines[0]);
  assert.ok(!lines[0].includes('이 sumun'), lines[0]);
});

test('F6 전제: 루프백이 아닌 프록시(사내 10.x·이름)는 경고하지 않는다 — 같은 목록의 루프백 sumun 포트는 경고한다', () => {
  assert.deepEqual(proxyNotices([T('10.0.0.1', 8080), T('proxy.corp', 8080)], 8080, 'start'), []);
  assert.equal(proxyNotices([T('10.0.0.1', 8080), T('127.0.0.1', 8080)], 8080, 'start').length, 1);
  assert.deepEqual(proxyNotices([], 8080, 'start'), []);
});

test('S9: 끌 때는 이 sumun 포트를 가리킬 때만 한 줄(다른 포트는 켤 때 알렸다)', () => {
  const lines = proxyNotices([T('127.0.0.1', 8080), T('127.0.0.1', 7000)], 8080, 'stop');
  assert.equal(lines.length, 1, lines.join('\n'));
  clean(lines);
  assert.ok(lines[0].includes('127.0.0.1:8080') && !lines[0].includes('7000'), lines[0]);
  assert.ok(lines[0].includes('설정 > 네트워크 및 인터넷 > 프록시'), lines[0]);
  assert.deepEqual(proxyNotices([T('127.0.0.1', 7000)], 8080, 'stop'), []);
});

test('W10·Q8·F2: 시작 실패 때 이 포트를 가리키면 "다른 프로그램이 받고 있을 수 있음" 한 줄 — 앞부분만 같은 포트(808 ↔ 8080)는 아님', () => {
  const lines = proxyNotices([T('localhost', 8080)], 8080, 'fail');
  assert.equal(lines.length, 1, lines.join('\n'));
  clean(lines);
  assert.match(lines[0], /다른 프로그램/);
  assert.ok(lines[0].includes('8080'), lines[0]);
  assert.deepEqual(proxyNotices([T('127.0.0.1', 8080)], 808, 'fail'), []);
});

test('W16: 레지스트리 값에 제어 문자·bidi·긴 글자가 있어도 출력에 원문이 없다 — 루프백 항목은 찾는다', async () => {
  const evil = 'http=127.0.0.1:8080;https=\x1b]52;c;ZXZpbA==\x07\u202eevil' + 'A'.repeat(5000);
  const { run } = fakeReg({ userIS: { ProxyEnable: dword(1), ProxyServer: sz(evil) } });
  const targets = await readSystemProxy(run);
  const lines = proxyNotices(targets, 8080, 'start');
  assert.equal(lines.length, 1, JSON.stringify(targets));
  clean(lines);
  assert.ok(!lines[0].includes('ZXZpbA') && !lines[0].includes('AAAA') && lines[0].length < 600, lines[0]);
});

// ---------------- CA 등록 판정 (Q2~Q5, W2, W4, W6) ----------------
function fakeStore(o: { thumbs?: string[]; user?: StoreCert[]; machine?: string[]; hang?: boolean; throws?: boolean } = {}) {
  const s = {
    calls: { thumbs: 0, user: 0, machine: 0 },
    async userRootThumbprints() {
      s.calls.thumbs++;
      if (o.throws) throw Object.assign(new Error('x'), { code: 'ENOENT' });
      if (o.hang) await new Promise(() => {});
      return [...(o.thumbs ?? (o.user ?? []).map((c) => c.sha1))];
    },
    async userRoot() {
      s.calls.user++;
      if (o.throws) throw Object.assign(new Error('x'), { code: 'ENOENT' });
      if (o.hang) await new Promise(() => {});
      return [...(o.user ?? [])];
    },
    async machineRootThumbprints() {
      s.calls.machine++;
      if (o.throws) throw Object.assign(new Error('x'), { code: 'ENOENT' });
      if (o.hang) await new Promise(() => {});
      return [...(o.machine ?? [])];
    },
  };
  return s;
}
const newCA = async () => {
  const dir = path.join(tmp(), 'ca');
  const ca = await loadOrCreateCA(dir);
  return { dir, der: derOf(ca.certPem) };
};
// 이름만 비슷한 남의 인증서(우리 모양 아님: EKU 없음)
function lookalike(cn: string) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const c = forge.pki.createCertificate();
  c.publicKey = forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }) as string);
  c.serialNumber = '01' + crypto.randomBytes(8).toString('hex');
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 30 * 86_400_000);
  const name = [{ name: 'commonName', value: cn }];
  c.setSubject(name);
  c.setIssuer(name);
  c.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }]);
  c.sign(forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string), forge.md.sha256.create());
  return Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes(), 'binary');
}

test('Q4: 현재 CA 지문이 키 목록에 있으면 "current" — 느린 Blob 읽기(userRoot)는 하지 않는다', async () => {
  const { dir, der } = await newCA();
  const store = fakeStore({ thumbs: ['A'.repeat(40), sha1(der)] });
  assert.deepEqual(await caRegistration(store, dir, { machine: false }), { user: 'current', machine: false });
  assert.equal(store.calls.user, 0);
  assert.equal(store.calls.thumbs, 1);
});

test('Q4: 키 목록이 비면 등록 없음 — Blob 읽기 없음', async () => {
  const { dir } = await newCA();
  const store = fakeStore({ thumbs: [] });
  assert.deepEqual(await caRegistration(store, dir, { machine: false }), { user: null, machine: false });
  assert.equal(store.calls.thumbs, 1);
  assert.equal(store.calls.user, 0);
});

test('W2·Q3·W6: 현재 CA가 없고 다른 인증서가 있으면 Blob을 읽어 옛 sumun CA 모양이면 "old" — 이름만 비슷한 것은 아님', async () => {
  const { dir } = await newCA();
  const old = derOf((await loadOrCreateCA(path.join(tmp(), 'old'))).certPem);
  const look = lookalike(`sumun local CA 2026-01-01`);
  const withOld = fakeStore({ user: [entry(look), entry(old)] });
  assert.deepEqual(await caRegistration(withOld, dir, { machine: false }), { user: 'old', machine: false });
  assert.equal(withOld.calls.user, 1);
  assert.deepEqual(await caRegistration(fakeStore({ user: [entry(look)] }), dir, { machine: false }), { user: null, machine: false });
});

test('W4: CA 파일이 없거나 깨져도 CA를 만들지 않고, 옛 sumun CA는 찾는다', async () => {
  const old = derOf((await loadOrCreateCA(path.join(tmp(), 'old'))).certPem);
  const missing = path.join(tmp(), 'none');
  assert.deepEqual(await caRegistration(fakeStore({ user: [entry(old)] }), missing, { machine: false }), { user: 'old', machine: false });
  assert.equal(fs.existsSync(missing), false, 'CA 폴더를 만들면 안 됨');
  const broken = path.join(tmp(), 'broken');
  fs.mkdirSync(broken);
  fs.writeFileSync(path.join(broken, 'ca-cert.pem'), '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n');
  assert.deepEqual(await caRegistration(fakeStore({ user: [entry(old)] }), broken, { machine: false }), { user: 'old', machine: false });
  assert.deepEqual(fs.readdirSync(broken), ['ca-cert.pem'], '키를 만들면 안 됨');
});

test('Q5: machine: true일 때만 컴퓨터 Root를 보고, 현재 CA가 있으면 machine: true', async () => {
  const { dir, der } = await newCA();
  const s1 = fakeStore({ thumbs: [], machine: [sha1(der)] });
  assert.deepEqual(await caRegistration(s1, dir, { machine: true }), { user: null, machine: true });
  const s2 = fakeStore({ thumbs: [], machine: [sha1(der)] });
  assert.deepEqual(await caRegistration(s2, dir, { machine: false }), { user: null, machine: false });
  assert.equal(s2.calls.machine, 0);
});

test('Q1·Q4·Q5: CA 안내 줄 — 켤 때·끌 때 등록돼 있으면 uninstall 안내, 옛 CA는 "옛", 컴퓨터 저장소는 관리자 안내, 없으면 줄 없음', () => {
  for (const phase of ['start', 'stop'] as const) {
    const cur = caNotices({ user: 'current', machine: false }, phase);
    assert.equal(cur.length, 1, `${phase}: ${cur}`);
    clean(cur);
    assert.ok(cur[0].includes('npm run ca -- uninstall'), cur[0]);
    const old = caNotices({ user: 'old', machine: false }, phase);
    assert.equal(old.length, 1);
    assert.ok(old[0].includes('옛') && old[0].includes('npm run ca -- uninstall'), old[0]);
    assert.deepEqual(caNotices({ user: null, machine: false }, phase), []);
  }
  const m = caNotices({ user: null, machine: true }, 'start');
  assert.equal(m.length, 1);
  clean(m);
  assert.ok(m[0].includes('관리자') && m[0].includes('certlm.msc'), m[0]);
  assert.deepEqual(caNotices({ user: 'current', machine: false }, 'fail'), []);
});

// ---------------- 묶음 (Q2, Q8, Q10, W1, W17, W18) ----------------
test('Q2: collectNotices(start) — 시스템 프록시 줄 다음 CA 줄. decrypt 인자 없이 확인한다', async () => {
  const { dir, der } = await newCA();
  const { run } = fakeReg({ userIS: { ProxyEnable: dword(1), ProxyServer: sz('127.0.0.1:8080') } });
  const store = fakeStore({ thumbs: [sha1(der)], machine: [] });
  const lines = await collectNotices({ run, store, caDir: dir, port: 8080, phase: 'start', timeoutMs: 5000 });
  assert.equal(lines.length, 2, lines.join('\n'));
  assert.match(lines[0], /시스템 프록시/);
  assert.match(lines[1], /npm run ca -- uninstall/);
  assert.equal(store.calls.machine, 1);
});

test('Q8: collectNotices(fail)는 시스템 프록시만 본다(저장소를 읽지 않음). stop은 컴퓨터 저장소를 읽지 않는다', async () => {
  const { dir, der } = await newCA();
  const { run } = fakeReg({ userIS: { ProxyEnable: dword(1), ProxyServer: sz('127.0.0.1:8080') } });
  const s1 = fakeStore({ thumbs: [sha1(der)] });
  const fail = await collectNotices({ run, store: s1, caDir: dir, port: 8080, phase: 'fail', timeoutMs: 5000 });
  assert.equal(fail.length, 1, fail.join('\n'));
  assert.match(fail[0], /다른 프로그램/);
  assert.deepEqual(s1.calls, { thumbs: 0, user: 0, machine: 0 });
  const s2 = fakeStore({ thumbs: [sha1(der)] });
  const stop = await collectNotices({ run, store: s2, caDir: dir, port: 8080, phase: 'stop', timeoutMs: 5000 });
  assert.equal(stop.length, 2, stop.join('\n'));
  assert.equal(s2.calls.machine, 0);
});

test('Q10·W17: 읽기가 실패하면 그 부분은 줄이 없다 — "등록 안 됨"·"가리키지 않음"이라고 말하지 않는다. 한쪽 실패가 다른 쪽을 막지 않는다', async () => {
  const { dir, der } = await newCA();
  const bad: Run = async () => {
    throw Object.assign(new Error('x'), { code: 'ENOENT' });
  };
  const lines = await collectNotices({ run: bad, store: fakeStore({ thumbs: [sha1(der)], machine: [] }), caDir: dir, port: 8080, phase: 'start', timeoutMs: 5000 });
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /uninstall/);
  const { run } = fakeReg({ userIS: { ProxyEnable: dword(1), ProxyServer: sz('127.0.0.1:8080') } });
  const l2 = await collectNotices({ run, store: fakeStore({ throws: true }), caDir: dir, port: 8080, phase: 'start', timeoutMs: 5000 });
  assert.equal(l2.length, 1, l2.join('\n'));
  assert.match(l2[0], /시스템 프록시/);
  for (const l of [...lines, ...l2]) assert.doesNotMatch(l, /등록 안 됨|등록되지 않|가리키지 않/);
});

test('W1·W18: 읽기가 끝나지 않으면 timeoutMs 뒤 끝난 것만 돌려준다 — 프록시 줄은 나오고 멈춘 CA 확인은 버림', async () => {
  const { dir } = await newCA();
  const { run } = fakeReg({ userIS: { ProxyEnable: dword(1), ProxyServer: sz('127.0.0.1:8080') } });
  const t0 = Date.now();
  const lines = await collectNotices({ run, store: fakeStore({ hang: true }), caDir: dir, port: 8080, phase: 'stop', timeoutMs: 200 });
  const ms = Date.now() - t0;
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /시스템 프록시/);
  assert.ok(ms < 1500, `${ms}ms`); // 제한 200ms — 넉넉한 상한(병렬 실행 흔들림, O43)
  const hangRun: Run = () => new Promise(() => {});
  const t1 = Date.now();
  assert.deepEqual(await collectNotices({ run: hangRun, store: fakeStore({ hang: true }), caDir: dir, port: 8080, phase: 'stop', timeoutMs: 200 }), []);
  assert.ok(Date.now() - t1 < 1500, `${Date.now() - t1}ms`);
});

// ---------------- winstore 키 목록 (Q4) ----------------
test('Q4: userRootThumbprints — reg query <사용자 Root 키>(/s·/v 없음)의 하위 키 이름(SHA-1 40자리)만 대문자로. 항목 없음(종료 1)은 빈 목록', async () => {
  const calls: string[][] = [];
  const out = [
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\SystemCertificates\\Root\\Certificates\\0563b8630d62d75abbc8ab1e4bdfb5a899b24d43',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\SystemCertificates\\Root\\Certificates\\D4DE20D05E66FC53FE1A50882C78DB2852CAE474',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\SystemCertificates\\Root\\Certificates\\NOTAHASH',
    '    Blob    REG_BINARY    00',
    '',
  ].join('\r\n');
  const run: Run = async (exe, args) => {
    calls.push([exe, ...args]);
    return { code: 0, stdout: out };
  };
  assert.deepEqual(await makeWinStore(run).userRootThumbprints(), ['0563B8630D62D75ABBC8AB1E4BDFB5A899B24D43', 'D4DE20D05E66FC53FE1A50882C78DB2852CAE474']);
  assert.deepEqual(calls, [[TOOLS.reg, 'query', 'HKCU\\Software\\Microsoft\\SystemCertificates\\Root\\Certificates']]);
  const none: Run = async () => ({ code: 1, stdout: 'ERROR: The system was unable to find the specified registry key or value.\r\n' });
  assert.deepEqual(await makeWinStore(none).userRootThumbprints(), []);
});
