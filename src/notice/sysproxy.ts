// [SEC-7] Windows 시스템 프록시 설정을 읽기만 해서, sumun 포트(또는 sumun이 없는 루프백 포트)를 가리키면 경고 줄을 만든다.
// 사례·결정: docs/ai/sec7-cases.md(W8~W17, F1~F7, Q6~Q10).
//
// 꺼진 동안 시스템 프록시가 루프백 포트를 가리키면 그 포트를 먼저 연 아무 프로그램이 다른 앱의 트래픽(토큰 포함)을 받는다(sec-cases S9·S26).
// 읽는 곳(Q7): HKCU Internet Settings(ProxyEnable·ProxyServer·AutoConfigURL), HKCU Connections 이진 값(VPN 연결 포함, 백업 사본 SavedLegacySettings 제외 — F4),
//   HKLM 정책 ProxySettingsPerUser=0이면 HKLM 설정(W14), WinHTTP(HKLM Connections\WinHttpSettings — W13). PAC는 주소의 호스트:포트만 보고 내용은 받지 않는다(W11).
// reg.exe query만, 절대 경로로(W20). 출력은 키·형식 줄이 ASCII라 언어와 무관하다 [추측: sec7-cases 범위 밖]. netsh 출력은 번역돼 쓰지 않는다.
// 출력 줄에는 값 원문을 넣지 않는다(Q9, W16): URL 파서가 정규화한 루프백 주소·포트와 고정된 출처 이름만.
import net from 'node:net';
import { TOOLS, type Run } from '../ca/winstore.ts';
import { isSelfAddress } from '../tls/tunnel.ts';

export type Phase = 'start' | 'stop' | 'fail';
export type ProxySource = 'user' | 'connection' | 'pac' | 'machine' | 'winhttp';
export type ProxyTarget = { host: string; port: number; source: ProxySource };
type HostPort = { host: string; port: number };

// 브라우저 HTTP(S)에 쓰이는 항목만(F3): 이름 없는 항목, http=, https=, socks·socks4·socks5=
const USED = new Set(['', 'http', 'https', 'socks', 'socks4', 'socks5']);
const PREFIX = /^(?:https?|socks[45]?):\/\//i;

// "host:port" 하나 → WHATWG URL로 정규화(127.1·2130706433·0x7f.1·앞자리 0 포트·IPv6 긴 표기 — W8). 포트가 없으면 80(Chrome 기본)
function hostPort(s: string): HostPort | undefined {
  const t = s.trim().replace(PREFIX, '');
  if (!t || /[/?#@\\\s]/.test(t)) return undefined;
  try {
    const u = new URL(`http://${t}`);
    if (u.pathname !== '/' || u.search || u.hash) return undefined;
    return { host: u.hostname, port: u.port ? Number(u.port) : 80 };
  } catch {
    return undefined; // 127.0.0.1:P:x처럼 Chrome도 쓰지 않는 표기(F3)
  }
}

// ProxyServer 문자열: "a:1" 또는 "http=a:1;https=b:2;socks=c:3". 어떤 입력에도 예외를 던지지 않는다
export function parseProxyList(s: string): HostPort[] {
  const out: HostPort[] = [];
  for (const raw of String(s).split(';')) {
    const item = raw.trim();
    if (!item) continue;
    const eq = item.indexOf('=');
    const scheme = eq >= 0 ? item.slice(0, eq).trim().toLowerCase() : '';
    if (!USED.has(scheme)) continue;
    for (const one of (eq >= 0 ? item.slice(eq + 1) : item).split(/[,\s]+/)) {
      const hp = hostPort(one);
      if (hp) out.push(hp);
    }
  }
  return out;
}

// PAC 주소(AutoConfigURL): http·https면 호스트:포트(기본 80·443). 내용은 받지 않는다
export function pacTarget(url: string): HostPort | undefined {
  try {
    const u = new URL(String(url).trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    return { host: u.hostname, port: u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80 };
  } catch {
    return undefined;
  }
}

// Connections 이진 값: [버전 u32][카운터 u32][flags u32][길이 u32][프록시][길이 u32][예외][길이 u32][PAC 주소]…
// flags 0x2 = 프록시 사용, 0x4 = PAC 주소 사용(F1: 꺼진 항목의 문자열은 무시하는 쪽은 부르는 곳). 모양이 맞지 않으면 undefined
export function parseConnBlob(hex: string): { flags: number; proxy: string; pac: string } | undefined {
  if (!/^(?:[0-9A-Fa-f]{2})+$/.test(hex)) return undefined;
  const b = Buffer.from(hex, 'hex');
  if (b.length < 16) return undefined;
  const flags = b.readUInt32LE(8);
  let i = 12;
  const str = () => {
    if (i + 4 > b.length) return undefined;
    const n = b.readUInt32LE(i);
    if (n > 65536 || i + 4 + n > b.length) return undefined;
    const s = b.subarray(i + 4, i + 4 + n).toString('latin1');
    i += 4 + n;
    return s;
  };
  const proxy = str();
  const bypass = str();
  const pac = str();
  if (proxy === undefined || bypass === undefined || pac === undefined) return undefined;
  return { flags, proxy, pac };
}

// `reg query <키>` 출력 → 값 이름(소문자) → { type, data }. 키 줄·하위 키 줄은 들여쓰기가 없어 값으로 읽히지 않는다
function regValues(out: string): Map<string, { type: string; data: string }> {
  const m = new Map<string, { type: string; data: string }>();
  for (const line of out.split(/\r?\n/)) {
    const v = line.match(/^ {4}(.+?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/);
    if (v) m.set(v[1].toLowerCase(), { type: v[2], data: v[3] ?? '' });
  }
  return m;
}
const IS = 'Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const KEYS = {
  userIS: `HKCU\\${IS}`,
  userConn: `HKCU\\${IS}\\Connections`,
  policy: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
  machineIS: `HKLM\\${IS}`,
  machineConn: `HKLM\\${IS}\\Connections`,
};
// 키가 없으면 reg가 종료 1을 낸다 — 값 없음으로 본다. 실행 자체가 실패(도구 없음·시간 초과)하면 예외가 그대로 나간다(Q10: 부르는 곳이 줄을 버림)
async function query(run: Run, key: string) {
  const r = await run(TOOLS.reg, ['query', key], { timeoutMs: 5000 });
  return r.code === 0 ? regValues(r.stdout) : new Map<string, { type: string; data: string }>();
}
const dwordOf = (v?: { type: string; data: string }) => (v?.type === 'REG_DWORD' ? Number.parseInt(v.data, 16) : undefined);

// Internet Settings 키(ProxyEnable·ProxyServer·AutoConfigURL)와 Connections 키(이진 값들)에서 대상 모으기
function fromIS(vals: Map<string, { type: string; data: string }>, source: ProxySource, out: ProxyTarget[]) {
  if (dwordOf(vals.get('proxyenable')) === 1 && vals.get('proxyserver')?.type === 'REG_SZ') for (const t of parseProxyList(vals.get('proxyserver')!.data)) out.push({ ...t, source });
  const pac = vals.get('autoconfigurl');
  if (pac?.type === 'REG_SZ' && pac.data.trim()) {
    const t = pacTarget(pac.data);
    if (t) out.push({ ...t, source: source === 'user' ? 'pac' : source });
  }
}
function fromConn(name: string, data: string, source: ProxySource, out: ProxyTarget[]) {
  const c = parseConnBlob(data);
  if (!c) return;
  if (c.flags & 0x2) for (const t of parseProxyList(c.proxy)) out.push({ ...t, source });
  if (c.flags & 0x4 && c.pac.trim()) {
    const t = pacTarget(c.pac);
    if (t) out.push({ ...t, source: source === 'connection' ? 'pac' : source });
  }
  void name;
}

export async function readSystemProxy(run: Run): Promise<ProxyTarget[]> {
  const [userIS, userConn, policy, machineConn] = await Promise.all([query(run, KEYS.userIS), query(run, KEYS.userConn), query(run, KEYS.policy), query(run, KEYS.machineConn)]);
  const out: ProxyTarget[] = [];
  fromIS(userIS, 'user', out);
  for (const [name, v] of userConn) if (v.type === 'REG_BINARY' && name !== 'savedlegacysettings') fromConn(name, v.data, 'connection', out);
  const perMachine = dwordOf(policy.get('proxysettingsperuser')) === 0;
  if (perMachine) {
    fromIS(await query(run, KEYS.machineIS), 'machine', out);
    for (const [name, v] of machineConn) if (v.type === 'REG_BINARY' && name !== 'savedlegacysettings' && name !== 'winhttpsettings') fromConn(name, v.data, 'machine', out);
  }
  const wh = machineConn.get('winhttpsettings');
  if (wh?.type === 'REG_BINARY') fromConn('winhttpsettings', wh.data, 'winhttp', out);
  return out;
}

// ---------------- 경고 줄 ----------------
const isLocalName = (h: string) => {
  const n = h.toLowerCase().replace(/\.$/, '');
  return n === 'localhost' || n.endsWith('.localhost');
};
// 이 PC 루프백인가(127/8·::1·매핑·0.0.0.0·::·localhost) — 루프백이 아니면(사내 프록시 등) 경고하지 않는다(F6)
const isLoopback = (h: string) => isLocalName(h) || isSelfAddress(h);
// sumun이 실제로 받는 주소인가(127.0.0.1·[::1]에 연다 — SEC-5). 127.0.0.2 같은 다른 루프백은 sumun이 없다(W9)
const SUMUN_HOSTS = new Set(['127.0.0.1', '::1', '::ffff:7f00:1', '0.0.0.0', '::']);
const reachesSumun = (h: string) => isLocalName(h) || SUMUN_HOSTS.has(h.replace(/^\[|\]$/g, '').toLowerCase());
const LABEL: Record<ProxySource, string> = { user: '사용자 설정', connection: '연결 설정', pac: 'PAC 주소', machine: '컴퓨터 설정', winhttp: 'WinHTTP' };
// 주소는 URL 파서가 만든 글자다(IP 표기·localhost류). 그래도 ASCII 인쇄 가능 문자만 남기고 길이를 자른다(W16)
const shown = (t: HostPort) => {
  const h = /^[\x21-\x7e]{1,64}$/.test(t.host) ? t.host : '?';
  return `${net.isIPv6(h) ? `[${h}]` : h}:${t.port}`;
};
const join = (ts: ProxyTarget[], f: (t: ProxyTarget) => string) => [...new Set(ts.map(f))].slice(0, 5).join(', ');
const WHERE = 'Windows 설정 > 네트워크 및 인터넷 > 프록시';

export function proxyNotices(targets: ProxyTarget[], port: number, phase: Phase): string[] {
  const local = targets.filter((t) => isLoopback(t.host));
  const mine = local.filter((t) => t.port === port && reachesSumun(t.host));
  const lines: string[] = [];
  const src = (ts: ProxyTarget[]) => join(ts, (t) => LABEL[t.source]);
  const at = (ts: ProxyTarget[]) => join(ts, shown);
  if (mine.length) {
    if (phase === 'start')
      lines.push(`sumun: ⚠ Windows 시스템 프록시(${src(mine)})가 이 sumun(${at(mine)})을 가리킵니다 — 다른 앱의 트래픽도 모이고, sumun을 끈 동안 다른 프로그램이 이 포트를 열면 그 트래픽을 받습니다. 브라우저만 기록하려면 시스템 프록시를 끄고(설정 > 네트워크 및 인터넷 > 프록시) Chrome을 --proxy-server로 따로 여세요.`);
    else if (phase === 'stop')
      lines.push(`sumun: ⚠ sumun을 껐지만 Windows 시스템 프록시(${src(mine)})가 아직 ${at(mine)}을 가리킵니다 — 지금부터 이 포트를 여는 다른 프로그램이 그 트래픽을 받습니다. 쓰지 않으면 끄세요(${WHERE}).`);
    else lines.push(`sumun: ⚠ Windows 시스템 프록시(${src(mine)})가 이 포트(${at(mine)})를 가리킵니다 — 지금 이 포트를 쓰는 다른 프로그램이 그 트래픽을 받고 있을 수 있습니다. 확인하기 전까지 시스템 프록시를 끄세요(${WHERE}).`);
  }
  if (phase === 'start') {
    const others = local.filter((t) => !mine.includes(t));
    if (others.length)
      lines.push(`sumun: ⚠ Windows 시스템 프록시(${src(others)})가 ${at(others)}를 가리키는데 지금 그 포트에는 sumun이 없습니다 — 다른 프로그램이 그 포트를 열면 트래픽을 받습니다. 쓰지 않으면 끄세요(${WHERE}).`);
  }
  return lines;
}
