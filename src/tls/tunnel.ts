// [TLS-1] CONNECT 불투명 터널: 목적지에 TCP로 연결하고 양쪽 바이트를 해석 없이 이어 준다(복호화는 TLS-4).
// 사례·결정은 docs/ai/tls1-cases.md.
//
//   클라이언트 ── CONNECT host:port ──▶ [검사: 대상 해석 → 이름 해석(한 번) → 루프] ──TCP──▶ 목적지
//                ◀── 200 Connection Established ──   이후 바이트는 그대로(head 포함), 양방향 바이트 수만 센다
import net from 'node:net';
import dns from 'node:dns';
import os from 'node:os';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import type { Flow } from '../flow/flow.ts';

export type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;
export const defaultLookup: Lookup = (host) => dns.promises.lookup(host, { all: true });
// [TLS-1b] 목적지 TCP 연결 함수. 테스트에서 "연결이 끝나지 않는 목적지"를 흉내 내려고 바꿔 끼운다(사례 R8)
export type ConnectUpstream = (o: { host: string; port: number; allowHalfOpen: boolean }) => Socket;
export const defaultConnect: ConnectUpstream = (o) => net.connect(o);

type Rejection = { error: string };
const bad = (why: string): Rejection => ({ error: `CONNECT 대상이 올바르지 않습니다(${why}).` });
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

// authority-form(RFC 9112 3.2.3) = host ":" port 만 받는다. 기본 포트·userinfo·경로가 없다.
// 느슨하게 해석하면 검사와 연결이 서로 다른 대상을 보게 된다(사례 P1~P9) — 그래서 URL 파서를 쓰지 않고 글자부터 본다.
export function parseConnectTarget(t: string): { host: string; port: number } | Rejection {
  const m = t.match(/^(?:\[([0-9a-fA-F:.]+)\]|([A-Za-z0-9.-]+)):([1-9][0-9]{0,4})$/);
  if (!m) return bad('host:port 형식이 아님');
  const port = Number(m[3]);
  if (port > 65535) return bad('포트 범위');
  if (m[1] !== undefined) return net.isIPv6(m[1]) ? { host: `[${m[1].toLowerCase()}]`, port } : bad('IPv6 주소');
  const host = m[2].toLowerCase();
  const name = host.endsWith('.') ? host.slice(0, -1) : host;
  if (!name || name.length > 253) return bad('이름 길이');
  const labels = name.split('.');
  if (labels.some((l) => !LABEL.test(l))) return bad('이름 형식');
  // 결정 10: 숫자처럼 보이는 이름은 점 4개 10진수만. 2130706433, 0x7f000001, 0177.0.0.1, 127.1은 OS가 127.0.0.1로 받을 수 있다(SSRF 우회 기법)
  if (labels.every((l) => /^(?:0x[0-9a-f]*|[0-9]+)$/.test(l)) && !(labels.length === 4 && labels.every((l) => /^(?:0|[1-9][0-9]{0,2})$/.test(l) && Number(l) <= 255))) {
    return bad('숫자 주소 표기');
  }
  return { host, port };
}

// 이 PC 자신을 뜻하는 주소인가: 127/8, ::1, 0.0.0.0, ::, IPv4-mapped(::ffff:127.0.0.1, ::ffff:7f00:1)
// [UI-2] 대시보드 차단(server.ts의 평문 검사)도 같은 판정을 쓴다
// [SEC-4] R11: 범위 ID(fe80::1%12)를 떼고 판정한다. 전에는 URL 정규화가 예외를 던져 프록시 프로세스가 끝났다 [확인됨: sec4-review r2 C]. 어떤 입력에도 예외를 던지지 않는다
export function isSelfAddress(a: string): boolean {
  try {
    const s = String(a).replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
    if (net.isIPv4(s)) return s.startsWith('127.') || s === '0.0.0.0';
    if (!net.isIPv6(s)) return false;
    const full = new URL(`http://[${s}]/`).hostname.slice(1, -1); // 정규화: ::ffff:127.0.0.1 → ::ffff:7f00:1
    if (full === '::1' || full === '::') return true;
    const mapped = full.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    return !!mapped && parseInt(mapped[1], 16) >> 8 === 127;
  } catch {
    return false;
  }
}

// [SEC-4] DNS 리바인딩 차단. 사례·결정: docs/ai/sec4-cases.md(R1~R15, F1~F14, 사용자 결정 A·B·나머지).
// 공격 사이트가 자기 이름을 이 PC·내부망 주소로 풀리게 바꾸면, 이름을 대신 푸는 프록시 때문에 브라우저의 DNS 고정이 소용없다(sec-cases S1~S3).
// 그래서 "공개 이름인데 공인 유니캐스트가 아닌 주소로 풀림"을 거절한다. 문구는 고정(이름·주소를 넣지 않음 — 공격자 출처가 읽을 수 있다, Q10)
export const LOCAL_NAME_REFUSAL =
  '공개 이름이 이 PC나 내부망 주소로 풀려서 막았습니다(DNS 리바인딩 방지). hosts 파일의 개발용 이름·사내망·공유기·VPN 이름을 쓰려면 npm start -- --allow-local-names로 실행하세요(이 보호가 꺼집니다).';
export type AddressClass = 'public' | 'loopback' | 'private' | 'link-local' | 'unspecified' | 'special' | 'invalid';

function v4Class(a: number, b: number): AddressClass {
  if (a === 0) return 'unspecified'; // 0/8 — 0.0.0.0은 Windows에서 127.0.0.1 리스너에 닿는다 [확인됨: sec4-review r1]
  if (a === 127) return 'loopback';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return 'private'; // 100.64/10 = 결정 A
  if (a === 169 && b === 254) return 'link-local';
  if (a >= 224) return 'special'; // 멀티캐스트 224/4, 예약 240/4(브로드캐스트 포함) — Q3
  return 'public';
}

// IPv6 글자 → 16비트 8칸. URL 파서가 대소문자·생략·끝의 점 표기 v4를 정규화한다(::ffff:127.0.0.1 → ::ffff:7f00:1)
function v6Groups(s: string): number[] {
  const n = new URL(`http://[${s}]/`).hostname.slice(1, -1);
  const [l, r] = n.split('::');
  const part = (x: string | undefined) => (x ? x.split(':').map((g) => parseInt(g, 16)) : []);
  if (r === undefined) return part(l);
  const left = part(l);
  const right = part(r);
  return [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
}

// 주소 하나의 종류. 대괄호·범위 ID(%12, %eth0)를 떼고 판정하며, 어떤 입력에도 예외를 던지지 않는다(R11, Q14). IP가 아니면 invalid
export function addressClass(input: string): AddressClass {
  try {
    const s = String(input).trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
    if (net.isIPv4(s)) {
      const [a, b] = s.split('.').map(Number);
      return v4Class(a, b);
    }
    if (!net.isIPv6(s)) return 'invalid';
    const g = v6Groups(s);
    if (g.length !== 8) return 'invalid';
    const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
    const inner = () => v4Class(g[6] >> 8, g[6] & 255); // v4를 품은 v6는 안의 v4로(Q4)
    if (g.every((x) => x === 0)) return 'unspecified';
    if (zeros(7) && g[7] === 1) return 'loopback';
    if (zeros(5) && g[5] === 0xffff) return inner(); // 매핑 ::ffff:a.b.c.d
    if (zeros(4) && g[4] === 0xffff && g[5] === 0) return inner(); // ::ffff:0:a.b.c.d
    if (zeros(6)) return inner(); // compatible ::a.b.c.d
    if (g[0] === 0x64 && g[1] === 0xff9b && (g.slice(2, 6).every((x) => x === 0) || g[2] === 1)) return inner(); // NAT64 64:ff9b::/96, 64:ff9b:1::/48(F11 — 접두어 통째로 막지 않는다)
    if ((g[0] & 0xffc0) === 0xfe80) return 'link-local';
    if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfec0) return 'private'; // ULA fc00::/7, 옛 site-local fec0::/10 — 결정 A
    if ((g[0] & 0xff00) === 0xff00) return 'special'; // 멀티캐스트
    return 'public'; // 6to4·Teredo는 겉모양으로(Q4)
  } catch {
    return 'invalid';
  }
}

// 같은 주소의 다른 표기를 한 글자로(이 PC 인터페이스 주소와 비교할 때). IP가 아니면 undefined
function canonical(a: string): string | undefined {
  try {
    const s = String(a).trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
    if (net.isIPv4(s)) return s;
    if (net.isIPv6(s)) return new URL(`http://[${s}]/`).hostname.slice(1, -1);
  } catch {}
  return undefined;
}

// 이 PC 네트워크 인터페이스의 주소(Q5 — 전역 IPv6처럼 공인으로 보이는 자기 주소). 실행마다·요청마다 읽기만 한다
function ownAddresses(): string[] {
  try {
    return Object.values(os.networkInterfaces()).flatMap((l) => (l ?? []).map((i) => i.address));
  } catch {
    return [];
  }
}

// 요청 이름의 종류: IP 표기(끝 점 하나는 뗀다 — R9), 예외 이름(localhost·*.localhost — Q7), 그 밖
function nameKind(host: string): 'ip' | 'local' | 'other' {
  const h = String(host).replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (net.isIP(h.replace(/%.*$/, ''))) return 'ip';
  if (h === 'localhost' || h.endsWith('.localhost')) return 'local';
  return 'other';
}

// 거절할까: IP 표기는 아니다. 예외 이름은 모든 주소가 루프백이어야 한다. 그 밖의 이름은 주소 하나라도 공인이 아니거나 이 PC 주소면 거절(R1, Q6).
// 주소가 없거나 IP가 아닌 글자면 거절(R10). own = 이 PC 주소(테스트에서 바꿔 끼움)
export function rebindRefused(host: string, addresses: string[], own: string[] = ownAddresses()): boolean {
  const kind = nameKind(host);
  if (kind === 'ip') return false;
  if (!addresses.length) return true;
  const classes = addresses.map(addressClass);
  if (kind === 'local') return classes.some((c) => c !== 'loopback');
  if (classes.some((c) => c !== 'public')) return true;
  const mine = new Set(own.map(canonical).filter(Boolean));
  return addresses.some((a) => mine.has(canonical(a)));
}

// 해석한 주소 중 하나라도 자기 자신이고 포트가 프록시 포트면 루프다(사례 Q1, Q5). 터널 안은 해석하지 않아서 Via를 붙일 수 없으니 주소로만 막는다
export function isLoopTarget(addresses: string[], port: number, selfPort: number): boolean {
  return port === selfPort && addresses.some(isSelfAddress);
}

// [UI-2] 대시보드 차단. 사례·결정: docs/ai/ui2-cases.md(E-1~E-9).
// 프록시를 거친 대시보드 요청은 늘 127.0.0.1에서 오고(ui-cases E5), 불투명 터널 안에는 Via도 없다(V13) — 대시보드 혼자서는 구별하기 어렵다.
// 그래서 프록시가 "이 PC 자신의 주소 + 대시보드 포트"로 가는 요청을 중계하지 않는다. 문구는 고정(입력을 넣지 않음 — V23)
// [UI-6] G-7(docs/ai/ui6-cases.md K25~K30): Chrome·Edge는 --proxy-server만 주면 loopback을 원래 프록시로 보내지 않는다 [확인됨: UI 보고서 실측].
//   <-loopback>을 준 사람에게는 대시보드 예외를 그 뒤에 둬야 한다(앞에 두면 효과 없음 — K26). 고정 문구라 포트는 글자 그대로(K30). 터미널 안내는 실제 포트(index.ts)
export const DASHBOARD_REFUSAL =
  'sumun 대시보드는 프록시를 거치지 않고 직접 여세요. Chrome·Edge는 --proxy-server만 주면 127.0.0.1·localhost를 원래 프록시로 보내지 않습니다. 로컬 개발 서버까지 기록하려고 --proxy-bypass-list에 <-loopback>을 넣었다면, 대시보드 주소를 그 뒤에 덧붙이세요: <-loopback>;127.0.0.1:<대시보드 포트>;localhost:<대시보드 포트>';
// 이름을 해석하지 않고 글자만으로 대시보드 대상인지 안다: IP 표기는 isSelfAddress, 이름은 localhost와 localhost.만(E-3).
// 이 PC에서 a.localhost는 풀리지 않는다 [확인됨: scripts/probe/ui2-names.mjs]. 그 밖의 이름은 해석한 주소로 판정한다(checkConnect, server.ts의 평문 lookup)
// 평문은 WHATWG URL이 정규화한 hostname을 넘긴다(127.1·0x7f000001 → 127.0.0.1, V2). CONNECT는 parseConnectTarget이 숫자 표기를 이미 거절한다
export function isDashboardLiteral(host: string, port: number, dashboardPort: number | undefined): boolean {
  if (dashboardPort === undefined || port !== dashboardPort) return false;
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(bare)) return isSelfAddress(bare);
  return bare.replace(/\.$/, '') === 'localhost';
}

type End = Pick<Flow, 'error' | 'tunnel'>;
const REASON: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 502: 'Bad Gateway', 504: 'Gateway Timeout', 508: 'Loop Detected' };
type Refusal = { status: number; message: string; error: NonNullable<Flow['error']> };

// 고정 문구로 거절하고 연결을 닫는다(입력을 반영하지 않음 — PRX-1 B12). [TLS-4] 복호화(mitm.ts)도 같이 쓴다
export function writeRefusal(socket: Socket, status: number, message: string, viaId: string) {
  const body = `${status} ${REASON[status]}: ${message}\n`;
  // [UI-2] 403(대시보드 차단)에는 nosniff·no-store도 붙인다(평문 거절과 같게 — V23)
  const extra = status === 403 ? 'x-content-type-options: nosniff\r\ncache-control: no-store\r\n' : '';
  if (!socket.destroyed) {
    socket.end(`HTTP/1.1 ${status} ${REASON[status]}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nvia: ${viaId}\r\n${extra}connection: close\r\n\r\n${body}`);
  }
}

// [TLS-4] CONNECT 하나를 검사한다: 먼저 거절됨 → 본문 헤더 → 대상 형식 → 이름 한 번 해석 → 루프. 불투명 터널과 복호화가 같은 규칙을 쓴다.
// 결과: ok(검사한 주소) / refuse(보낼 거절) / aborted(검사하는 동안 클라이언트가 끊음)
export async function checkConnect(o: {
  req: IncomingMessage;
  socket: Socket;
  selfPort: number;
  lookup: Lookup;
  rejected?: { status: number; message: string; code: 'rejected' | 'loop' };
  dashboardPort?: number; // [UI-2] 있으면: 해석한 주소 중 하나라도 자기 주소이고 포트가 이것이면 403
  onDashboard?: () => void; // [UI-2] 대시보드 차단으로 거절할 때 부른다(server.ts가 onDashboardRefused로 이어 준다)
  allowLocalNames?: boolean; // [SEC-4] true면 리바인딩 검사를 하지 않는다(루프·대시보드 검사는 그대로 — R12)
  onLocalName?: () => void; // [SEC-4] 리바인딩으로 거절할 때 부른다(server.ts가 onLocalNameRefused로 이어 준다)
}): Promise<{ ok: { host: string; port: number; address: string; addresses: string[] } } | { refuse: Refusal } | { aborted: true }> {
  const no = (status: number, message: string, error: NonNullable<Flow['error']>) => ({ refuse: { status, message, error } });
  if (o.rejected) return no(o.rejected.status, o.rejected.message, { by: 'proxy', code: o.rejected.code, status: o.rejected.status });
  // 결정 5: CONNECT에는 본문이 없다(RFC 9110 9.3.6). 본문 헤더가 있으면 경계 해석이 갈려 스머글링의 재료가 된다 (R2)
  if (o.req.headers['content-length'] !== undefined || o.req.headers['transfer-encoding'] !== undefined) {
    return no(400, 'CONNECT 요청에는 본문을 쓸 수 없습니다.', { by: 'proxy', code: 'rejected', status: 400 });
  }
  const parsed = parseConnectTarget(o.req.url ?? '');
  if ('error' in parsed) return no(400, parsed.error, { by: 'proxy', code: 'rejected', status: 400 });
  const { host, port } = parsed;

  // 결정 12: 이름은 한 번만 해석하고, 검사한 그 주소로 연결한다(검사 뒤 다시 해석하면 DNS 리바인딩으로 루프 검사를 비켜 간다 — Q5)
  const bare = host.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = net.isIP(bare) ? [bare] : (await o.lookup(host)).map((a) => a.address);
    if (!addresses.length) throw new Error('주소 없음');
  } catch {
    return no(502, '목적지 서버에 연결할 수 없습니다.', { by: 'upstream', code: 'unreachable', status: 502 });
  }
  if (o.socket.destroyed) return { aborted: true };
  if (isLoopTarget(addresses, port, o.selfPort)) return no(508, '요청이 이 프록시로 되돌아옵니다.', { by: 'proxy', code: 'loop', status: 508 });
  // [UI-2] 이름은 해석한 주소로 판정한다(V9). 주소 하나라도 — 터널은 다음 주소로 넘어가기 때문이다(V11, V12). 복호화에서는 200·인증서 발급 전이다(V14, V15)
  if (o.dashboardPort !== undefined && isLoopTarget(addresses, port, o.dashboardPort)) {
    o.onDashboard?.();
    return no(403, DASHBOARD_REFUSAL, { by: 'proxy', code: 'rejected', status: 403 });
  }
  // [SEC-4] 순서 = 루프 508 → 대시보드 403 → 리바인딩 403(Q11). 검사한 그 주소들로만 연결한다(이름을 다시 풀지 않음 — R13). 200·인증서 발급 전
  if (!o.allowLocalNames && rebindRefused(host, addresses)) {
    o.onLocalName?.();
    return no(403, LOCAL_NAME_REFUSAL, { by: 'proxy', code: 'rejected', status: 403 });
  }
  return { ok: { host, port, address: addresses[0], addresses } }; // addresses = 검사한 주소 전부(루프 검사를 모두 통과)
}

// 터널 하나의 수명. 결과는 finish로 정확히 한 번 알린다(사례 S2)
export async function openTunnel(o: {
  req: IncomingMessage;
  socket: Socket;
  head: Buffer;
  selfPort: number;
  lookup: Lookup;
  connect: ConnectUpstream;
  connectTimeoutMs: number;
  viaId: string;
  rejected?: { status: number; message: string; code: 'rejected' | 'loop' }; // 호출한 쪽이 먼저 거절한 경우(Host 중복 등)
  dashboardPort?: number; // [UI-2] checkConnect에 그대로 넘어간다
  onDashboard?: () => void;
  allowLocalNames?: boolean; // [SEC-4] checkConnect에 그대로 넘어간다
  onLocalName?: () => void;
  track: (s: Socket) => void; // 프록시를 닫을 때 남은 터널 소켓을 정리하기 위해
  finish: (end: End) => void;
}) {
  const { socket } = o;
  let done = false;
  const finish = (end: End) => (done ? undefined : ((done = true), o.finish(end)));
  const refuse = (status: number, message: string, error: NonNullable<Flow['error']>) => (writeRefusal(socket, status, message, o.viaId), finish({ error }));
  o.track(socket);

  let upstream: Socket | undefined;
  let established = false;
  let failure: Flow['error'];
  const fail = (e: NonNullable<Flow['error']>) => (failure ??= e);
  socket.on('error', () => (fail({ by: 'client', code: 'aborted' }), upstream?.destroy())); // 클라이언트 RST (사례 R5c)
  socket.on('close', () => {
    if (!established) (upstream?.destroy(), finish({ error: failure ?? { by: 'client', code: 'aborted' } })); // 연결 전에 끊음 (R5d)
  });

  const checked = await checkConnect(o);
  if ('refuse' in checked) return refuse(checked.refuse.status, checked.refuse.message, checked.refuse.error);
  if ('aborted' in checked) return finish({ error: failure ?? { by: 'client', code: 'aborted' } });
  const { port, addresses } = checked.ok;

  // [TLS-4b] 검사한 주소들을 차례로 시도한다. 이 PC에서 localhost는 ::1, 127.0.0.1 순서로 풀려서 첫 주소만 쓰면
  // 127.0.0.1에만 열린 목적지에 닿지 못했다(TLS-4에서 발견). 연결 거부·도달 불가일 때만 다음 주소로 — 타임아웃은 다시 시도하지 않는다(R8)
  const RETRY = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL', 'EAFNOSUPPORT']);
  let bytesUp = 0;
  let bytesDown = 0;
  let closed = 0;
  let address = addresses[0];
  const onClose = () => ++closed === 2 && finish({ error: failure, tunnel: { bytesUp, bytesDown, address } });

  const attempt = (i: number) => {
    address = addresses[i];
    // 결정 6(사례 R6): 반쪽 닫기를 허용한다. 기본값(false)이면 목적지의 FIN을 받는 순간 목적지 쪽 쓰기도 닫혀서
    // 클라이언트가 그 뒤 보낸 바이트가 목적지에 닿지 않고, pipe가 풀려 클라이언트 쪽 소켓과 기록이 남는다 [확인됨: scripts/probe/tls1b-leak.mjs]
    const up = o.connect({ host: address, port, allowHalfOpen: true });
    upstream = up;
    o.track(up);
    up.setTimeout(o.connectTimeoutMs, () => up.destroy(Object.assign(new Error('timeout'), { code: 'SUMUN_CONNECT_TIMEOUT' })));
    up.on('error', (err: NodeJS.ErrnoException) => {
      if (!established) {
        if (RETRY.has(err.code ?? '') && i + 1 < addresses.length && !socket.destroyed) return attempt(i + 1);
        const timeout = err.code === 'SUMUN_CONNECT_TIMEOUT';
        return refuse(timeout ? 504 : 502, timeout ? '목적지 서버가 응답하지 않습니다.' : '목적지 서버에 연결할 수 없습니다.', { by: 'upstream', code: timeout ? 'timeout' : 'unreachable', status: timeout ? 504 : 502 });
      }
      // 사례 R11: 200을 보낸 뒤 목적지가 끊으면 클라이언트도 RST로 끊는다. 정상 종료(FIN)로 닫으면 잘린 데이터를 완전한 것으로 오인한다
      fail({ by: 'upstream', code: 'aborted' });
      if (!socket.destroyed) socket.resetAndDestroy();
    });
    up.once('connect', () => {
      if (socket.destroyed) return up.destroy();
      established = true;
      up.setTimeout(0); // 결정 7: 연결된 뒤에는 유휴로 끊지 않는다 (R9)
      // 사례 R4: 연결이 성공한 뒤에만, 상태 줄만(Content-Length·Transfer-Encoding 없음 — RFC 9110 9.3.6 MUST NOT)
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      // 사례 R1: CONNECT와 같은 write로 온 바이트는 head로만 온다. 버리면 잃는다 [확인됨: scripts/probe/tls1-head.mjs]
      if (o.head.length) (up.write(o.head), (bytesUp += o.head.length));
      socket.on('data', (d: Buffer) => (bytesUp += d.length));
      up.on('data', (d: Buffer) => (bytesDown += d.length));
      socket.pipe(up);
      up.pipe(socket);
      socket.on('close', onClose);
      up.on('close', onClose);
    });
  };
  attempt(0);
}
