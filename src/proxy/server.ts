// [PRX-1] HTTP 포워드 프록시: absolute-form 요청을 받아 목적지로 중계한다.
//
//   curl ── GET http://example.com/hello?q=1 ──▶ [이 프록시 127.0.0.1:8080] ── GET /hello?q=1 ──▶ example.com:80
//                                                     │ 거부: origin-form 400, https 501, CONNECT 501, 루프 508, 연결 실패 502
//
// 보안 규칙 (CLAUDE.md, 사례는 docs/ai/prx1-cases.md):
//  - 항상 127.0.0.1에만 연다. 0.0.0.0에 열면 같은 네트워크의 누구나 내 PC를 경유하는 "열린 프록시"가 된다.
//    그래서 바인딩 주소 옵션을 일부러 두지 않는다 (A1, A3).
//  - 오류 응답은 고정 문구의 text/plain이다. 요청 내용을 되돌려 보내지 않는다 (B12: 브라우저는 프록시의 오류 페이지를
//    목적지 사이트의 출처로 보여 주므로, 입력을 반영하면 그 사이트에 XSS가 생긴다).
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { AddressInfo, Socket } from 'node:net';
import { stripHopByHop, addVia, hasOwnVia, VIA_ID } from './headers.ts';
import { createBodyCapture, headerPairs, rawPath, parseTarget, type Flow, type FlowStart } from '../flow/flow.ts';
import { openTunnel, parseConnectTarget, defaultLookup, defaultConnect, writeRefusal, isDashboardLiteral, isLoopTarget, isSelfAddress, rebindRefused, DASHBOARD_REFUSAL, LOCAL_NAME_REFUSAL, type Lookup, type ConnectUpstream } from '../tls/tunnel.ts';
import { openMitm, createCertCache, routeOf, type MitmRoute } from '../tls/mitm.ts';
import { peerCertOf, type PeerCert } from '../tls/peer-cert.ts';
import type { CA } from '../ca/ca.ts';
import { listenLoopback } from '../net/loopback.ts';

const BIND_HOST = '127.0.0.1';
const SELF_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function reply(res: http.ServerResponse, status: number, message: string, extra: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', via: VIA_ID, ...extra });
  res.end(`${message}\n`);
}
// [UI-2] 대시보드 차단 응답. 브라우저는 이 응답을 대시보드 출처(http://127.0.0.1:<포트>)로 보여 주므로 입력을 넣지 않고 nosniff·no-store를 붙인다(V23)
const replyDashboard = (res: http.ServerResponse) =>
  reply(res, 403, `403 Forbidden: ${DASHBOARD_REFUSAL}`, { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
const DASHBOARD_LOOKUP = 'SUMUN_DASHBOARD_TARGET'; // 평문 lookup이 대시보드 주소를 만났을 때의 오류 코드
// [SEC-4] 평문 lookup이 리바인딩(공개 이름 → 이 PC·내부망 주소)을 만났을 때의 오류 코드. 응답은 고정 문구 + nosniff·no-store(Q10)
const LOCAL_NAME_LOOKUP = 'SUMUN_LOCAL_NAME_TARGET';
const replyLocalName = (res: http.ServerResponse) =>
  reply(res, 403, `403 Forbidden: ${LOCAL_NAME_REFUSAL}`, { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
// 평문 absolute-form의 목적지(정규화한 hostname, 포트 — 없으면 80). http://가 아니거나 해석할 수 없으면 undefined(뒤의 validateTarget이 거절한다)
function plainHostPort(target: string): { host: string; port: number } | undefined {
  if (!/^http:\/\//i.test(target)) return undefined;
  try {
    const u = new URL(target);
    return { host: u.hostname, port: u.port ? Number(u.port) : 80 };
  } catch {
    return undefined;
  }
}

// rawPath(경로 원문, 사례 C9)는 [PRX-3]에서 flow.ts로 옮겼다. 기록의 target.path와 같은 규칙을 쓰기 위해서다

type Rejection = { status: number; message: string };
const bad = (message: string): Rejection => ({ status: 400, message: `400 Bad Request: ${message}` });

// [PRX-1b] 요청 대상(URL) 검사. Node가 막지 않는 것만 여기서 막는다 (이미 막히는 것은 PRX-1b-regression.test.ts)
function validateTarget(target: string): { url: URL } | Rejection {
  // origin-form(GET /x)은 웹페이지의 fetch나 DNS 리바인딩이 보낼 수 있는 형태다. Host를 믿고 중계하지 않는다 (A11, A12)
  const authority = target.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i)?.[1];
  if (authority === undefined) return bad('이 프록시는 absolute-form 요청(GET http://...)만 받습니다.');
  // "http:///path"를 WHATWG URL은 호스트 "path"로 해석한다 [확인됨: 실측]. 원문의 authority에서 호스트가 비었는지 직접 본다 (C2)
  if (!authority.replace(/^.*@/, '').replace(/:[^\]]*$/, '')) return bad('요청 URL에 호스트가 없습니다.');

  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return bad('요청 URL을 해석할 수 없습니다.');
  }
  // https를 평문으로 내려 보내면 다운그레이드다. HTTPS는 CONNECT 터널(TLS 단계)로만 다룬다 (C4)
  if (url.protocol === 'https:') return { status: 501, message: '501 Not Implemented: HTTPS는 아직 지원하지 않습니다.' };
  if (url.protocol !== 'http:' || !url.hostname) return bad('http:// 요청만 지원합니다.');
  if (url.port === '0') return bad('포트 0으로는 연결할 수 없습니다.'); // (C5)
  return { url };
}

// [PRX-1b] Host 헤더 검사 — RFC 9112 3.2: 여러 개이거나 값이 잘못되면 400 (MUST). Node는 막지 않는다 [확인됨] (C16)
// 이 프록시는 Host를 요청 URL로 다시 쓰지만(C14), 해석이 갈리는 요청 자체를 받지 않는 게 안전하다.
function validateHost(req: http.IncomingMessage): Rejection | undefined {
  const values = req.rawHeaders.filter((_, i) => i % 2 === 0 && req.rawHeaders[i].toLowerCase() === 'host').length;
  if (values > 1) return bad('Host 헤더가 여러 개입니다.');
  const host = req.headers.host;
  if (host !== undefined && /[,\s]/.test(host.trim())) return bad('Host 헤더 값이 올바르지 않습니다.');
}

// [PRX-1b] 본문 경계 검사 — RFC 9112 6.1: HTTP/1.0 메시지의 Transfer-Encoding은 잘못된 메시지다.
// Node는 그대로 받아들인다 [확인됨]. 경계 해석이 갈리면 요청 스머글링의 재료가 된다 (D5)
function validateFraming(req: http.IncomingMessage): Rejection | undefined {
  if (req.httpVersion === '1.0' && req.headers['transfer-encoding'] !== undefined) return bad('HTTP/1.0 요청에는 Transfer-Encoding을 쓸 수 없습니다.');
}

const LOOP = { status: 508, message: '508 Loop Detected: 요청이 이 프록시로 되돌아옵니다.' };

// [TLS-4] 터널 안 요청은 CONNECT로 정한 사이트에만 간다(사용자 결정 2). Host나 absolute-form 대상이 다르면 421(RFC 9110 15.5.20).
// 다른 곳으로 보내면 CONNECT에서 한 주소·루프 검사를 비켜 간다(사례 E1·E3)
const MISDIRECTED = { status: 421, message: '421 Misdirected Request: 이 연결은 다른 사이트용입니다.' };
const bareName = (h: string) => h.toLowerCase().replace(/\.$/, '');
function checkRoute(req: http.IncomingMessage, target: string, route: MitmRoute): Rejection | undefined {
  const same = (u: URL) => bareName(u.hostname) === route.host && (u.port ? Number(u.port) : 443) === route.port;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) {
    let u: URL;
    try {
      u = new URL(target);
    } catch {
      return bad('요청 URL을 해석할 수 없습니다.');
    }
    if (u.protocol !== 'https:' || u.username || u.password || !same(u)) return MISDIRECTED;
  } else if (!target.startsWith('/')) return bad('이 요청 대상은 지원하지 않습니다.');
  const h = req.headers.host;
  if (h === undefined || h.trim() === '') return bad('Host 헤더가 없습니다.'); // RFC 9112 3.2: Host가 없으면 400(MUST)
  if (/[@/?#\\]/.test(h)) return MISDIRECTED;
  let u: URL;
  try {
    u = new URL(`https://${h.trim()}/`);
  } catch {
    return MISDIRECTED;
  }
  return same(u) ? undefined : MISDIRECTED;
}
// [TLS-4] 목적지 인증서를 믿을 수 없을 때 Node가 내는 코드(OpenSSL 검증 결과 + 이름 불일치) [확인됨: scripts/probe/tls4-node.mjs E98 — 만료·자체 서명·이름 불일치·모르는 CA]
// 기록에 넣는 오류 코드는 모양을 확인한다(대문자·숫자·밑줄, 64자) — 다른 글자가 섞이면 UNKNOWN
const safeCode = (c: string | undefined) => (c && /^[A-Z0-9_]{3,64}$/.test(c) ? c : 'UNKNOWN');
const CERT_ERRORS = new Set([
  'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_SIGNATURE_FAILURE', 'CERT_REVOKED', 'CERT_UNTRUSTED', 'CERT_REJECTED',
  'INVALID_CA', 'PATH_LENGTH_EXCEEDED', 'INVALID_PURPOSE', 'HOSTNAME_MISMATCH', 'ERR_TLS_CERT_ALTNAME_INVALID',
]);

// [PRX-2] 구독자를 부른다. 중계가 끝난 뒤(setImmediate) 부르고, 구독자의 예외·reject는 삼킨다.
// 오류 내용은 출력하지 않는다: 구독자가 기록을 담은 오류를 던질 수 있고, 기록에는 쿠키·토큰이 원본 그대로 있다 (I1, I2, D12)
// [PRX-3] 시작 알림(onFlowStart)에도 같은 방식을 쓴다
function emitFlow<T>(onFlow: (flow: T) => unknown, flow: T) {
  const failed = () => process.stderr.write('[sumun] 기록 구독자에서 오류가 났습니다(내용은 출력하지 않음).\n');
  setImmediate(() => {
    try {
      const r = onFlow(flow) as PromiseLike<unknown> | undefined;
      if (r && typeof r.then === 'function') r.then(undefined, failed);
    } catch {
      failed();
    }
  });
}
const TIMEOUT = 'SUMUN_UPSTREAM_TIMEOUT';

// [PRX-1c] A9: Windows는 다른 프로세스가 0.0.0.0:P를 쓰는 중에도 127.0.0.1:P 바인딩을 허용한다 [확인됨: scripts/probe/prx1c-a9-b6.mjs].
// 그러면 브라우저 트래픽이 어느 프로그램으로 갈지 예측할 수 없다. 그래서 시작하기 전에 그 포트로 접속해 보고, 누가 응답하면 시작하지 않는다.
// (0.0.0.0에 잠깐 바인딩해 보는 방법은 Windows 방화벽 "액세스 허용" 창을 띄울 수 있어서 쓰지 않는다 — 사례 A3)
// [UI-2b] B-1: 자기 자신에게 연결된 것(TCP self-connect)은 응답이 아니다 — src/dashboard/server.ts portAnswers와 같은 규칙(ui2b-cases Z3).
// 대시보드가 먼저 검사하며 임시 포트를 쓰면, 프록시 검사의 로컬 포트가 마침 P가 될 수 있다 [확인됨: 에이전트 e9 S1 5/5]. 값은 destroy 전에 읽는다(Z4)
// [SEC-5] Q1: ::1도 본다 — IPv6 전용 와일드카드([::]:P)는 127.0.0.1로는 응답하지 않는다 [확인됨: sec5-review v1·v4]
function portAnswers(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect(port, host, () => {
      const self = s.localPort === s.remotePort && s.localAddress === s.remoteAddress;
      s.destroy();
      resolve(!self);
    });
    s.setTimeout(500, () => (s.destroy(), resolve(false)));
    s.on('error', () => resolve(false));
  });
}

export async function startProxy({
  port = 8080,
  upstreamTimeoutMs = 30_000, // 목적지가 이 시간 동안 아무것도 보내지 않으면 504 (B8)
  headersTimeoutMs = 30_000, // 클라이언트가 이 시간 안에 헤더를 다 보내지 않으면 408 (D17)
  onFlow, // [PRX-2] 요청마다 완료(또는 실패) 때 한 번 기록(Flow)을 받는다. 없으면 기록하지 않는다
  onFlowStart, // [PRX-3] 결정 2: 요청을 받자마자 한 번 시작 알림을 받는다(같은 요청의 Flow와 id가 같다). 실시간 목록용
  upstreamBodyTimeoutMs = 300_000, // [PRX-3] 결정 4: 응답 헤더를 받은 뒤에는 이 시간(5분) 동안 아무것도 오지 않을 때만 끊는다(SSE·롱폴)
  tunnel = false, // [TLS-1] CONNECT를 복호화 없이 통과시킬까. 기본은 꺼짐(501) — npm start(src/index.ts)가 켠다
  lookup = defaultLookup, // [TLS-1] 이름 해석. 테스트에서 인터넷에 묻지 않게 바꿔 끼운다
  connectUpstream = defaultConnect, // [TLS-1b] 터널의 목적지 TCP 연결. 테스트에서 연결이 끝나지 않는 목적지를 흉내 낸다(R8)
  ca, // [TLS-4] 있으면 CONNECT를 복호화한다(tunnel보다 우선). 루트 CA { certPem, keyPem } — loadOrCreateCA
  upstreamCA = [], // [TLS-4] 목적지 인증서 검증에 공개 CA와 함께 믿을 CA(PEM). 검증 자체는 끄지 않는다
  tlsHandshakeTimeoutMs = 10_000, // [TLS-4b] 복호화: 200 뒤 이 시간 안에 클라이언트 TLS 핸드셰이크가 끝나지 않으면 닫는다(결정 8)
  dashboardPort, // [UI-2] 대시보드 포트. 있으면 이 PC 자신의 주소 + 이 포트로 가는 평문·CONNECT를 403으로 거절한다(ui2-cases E-1~E-4)
  onDashboardRefused, // [UI-2] 대시보드 차단으로 거절할 때마다 부른다(인자 없음, 예외는 삼킨다). npm start가 안내 줄을 한 번 찍는다(E-8)
  allowLocalNames = false, // [SEC-4] true면 리바인딩 검사를 끈다(--allow-local-names). 루프 508·대시보드 403은 그대로(R12)
  onLocalNameRefused, // [SEC-4] 리바인딩으로 거절할 때마다 부른다(인자 없음, 예외는 삼킨다). npm start가 안내 줄을 한 번 찍는다(Q9)
}: {
  port?: number;
  upstreamTimeoutMs?: number;
  headersTimeoutMs?: number;
  onFlow?: (flow: Flow) => unknown;
  onFlowStart?: (start: FlowStart) => unknown;
  upstreamBodyTimeoutMs?: number;
  tunnel?: boolean;
  lookup?: Lookup;
  connectUpstream?: ConnectUpstream;
  ca?: CA;
  upstreamCA?: string[];
  tlsHandshakeTimeoutMs?: number;
  dashboardPort?: number;
  onDashboardRefused?: () => unknown;
  allowLocalNames?: boolean;
  onLocalNameRefused?: () => unknown;
} = {}) {
  if (onFlow !== undefined && typeof onFlow !== 'function') throw new TypeError('onFlow는 함수여야 합니다.');
  if (onFlowStart !== undefined && typeof onFlowStart !== 'function') throw new TypeError('onFlowStart는 함수여야 합니다.');
  if (onDashboardRefused !== undefined && typeof onDashboardRefused !== 'function') throw new TypeError('onDashboardRefused는 함수여야 합니다.');
  // [UI-2] E-6(V18): 잘못된 포트를 조용히 무시하면 차단이 꺼진 채로 돈다. 프록시 포트와 같으면 막아 둔 origin-form이 다시 열린다(U17)
  if (dashboardPort !== undefined && !(Number.isInteger(dashboardPort) && dashboardPort >= 1 && dashboardPort <= 65535)) throw new TypeError('dashboardPort는 1~65535 정수여야 합니다.');
  if (dashboardPort !== undefined && dashboardPort === port) throw new TypeError('dashboardPort는 프록시 포트와 달라야 합니다.');
  if (onLocalNameRefused !== undefined && typeof onLocalNameRefused !== 'function') throw new TypeError('onLocalNameRefused는 함수여야 합니다.');
  // 구독자의 예외·reject는 삼킨다(거절 응답과 프록시 동작에 번지지 않게 — emitFlow와 같은 이유)
  const safeCall = (f: (() => unknown) | undefined) => () => {
    if (!f) return;
    try {
      const r = f() as PromiseLike<unknown> | undefined;
      if (r && typeof r.then === 'function') r.then(undefined, () => {});
    } catch {
      /* 삼킨다 */
    }
  };
  const dashboardRefused = safeCall(onDashboardRefused);
  const localNameRefused = safeCall(onLocalNameRefused); // [SEC-4]
  if (port !== 0) {
    for (const address of [`${BIND_HOST}:${port}`, `[::1]:${port}`]) {
      if (await portAnswers(port, address.startsWith('[') ? '::1' : BIND_HOST)) {
        throw Object.assign(new Error(`포트 ${port}를 이미 다른 프로그램이 쓰고 있습니다(${address}).`), { code: 'EADDRINUSE', address });
      }
    }
  }
  const server = http.createServer({
    headersTimeout: headersTimeoutMs,
    requestTimeout: 0, // 요청 전체 시간은 제한하지 않는다(큰 업로드). 느린 "헤더"만 끊는다
    connectionsCheckingInterval: Math.max(50, Math.min(1000, Math.floor(headersTimeoutMs / 2))), // 타임아웃을 검사하는 주기
  });
  let selfPort = 0;
  let nextFlowId = 1;
  // 자기 자신으로 보내면 끝없이 자신에게 요청을 보내다 자원이 바닥난다 (B1, B2)
  // [SEC-5] Q7: [::]·[::ffff:127.0.0.1]처럼 이 PC를 뜻하는 IP 표기도 자기 자신이다(::1에도 열면서 [::]:P가 닿게 됨 — V8). CONNECT와 같은 판정(isSelfAddress)
  const isSelf = (url: URL, port: number) => port === selfPort && (SELF_HOSTS.has(url.hostname.toLowerCase()) || isSelfAddress(url.hostname));

  // [TLS-4] 목적지 신뢰 목록 = Node의 공개 CA + upstreamCA. Windows 저장소는 쓰지 않는다 — 사용자가 등록한 우리 루트가 목적지 신뢰에 들어가지 않게(결정 11, 사례 A10)
  const trust = [...tls.rootCertificates, ...upstreamCA];
  // 요청 하나의 검사·기록·중계. 평문 프록시 요청(route 없음)과 복호화한 터널 안 요청(route = CONNECT로 정한 목적지)이 같이 쓴다
  const handle = (req: http.IncomingMessage, res: http.ServerResponse, route?: MitmRoute) => {
    const target = req.url ?? '';
    // [UI-2] E-3: 글자로 알아볼 수 있는 대시보드 대상(정규화한 URL — V1~V7)은 id·시작 알림·기록 전에 거절한다.
    // 사용자의 브라우저가 프록시 예외 없이 대시보드를 열면 그 요청에 대시보드 토큰이 있다 — 기록하면 저장소에 토큰이 쌓인다(V21).
    // 터널 안 요청(route)은 CONNECT 때 이미 검사했다
    if (!route && dashboardPort !== undefined) {
      const hp = plainHostPort(target);
      if (hp && isDashboardLiteral(hp.host, hp.port, dashboardPort)) {
        req.resume();
        dashboardRefused();
        return replyDashboard(res);
      }
    }
    if (route) route.requests++;
    const routeTarget = route && { scheme: 'https' as const, host: route.host, port: route.port, path: rawPath(target) };

    // [PRX-2] 기록. 중계(pipe)는 그대로 두고 'data'를 엿본다. 본문은 앞 1MiB만 별도 메모리에 복사한다 (flow.ts)
    const startedAt = Date.now();
    const t0 = performance.now();
    const id = nextFlowId++; // [PRX-3] 시작 알림과 끝 기록이 같은 id를 갖도록 요청을 받을 때 매긴다
    // 요청 머리. 시작 알림과 끝 기록에 따로 만들어 넘긴다: 한 구독자가 고쳐도 다른 쪽에 번지지 않게 (PRX-2 I4)
    const head = () => ({ method: req.method ?? '', url: target, httpVersion: req.httpVersion, headers: headerPairs(req.rawHeaders), target: routeTarget ?? parseTarget(target) });
    if (onFlowStart) emitFlow(onFlowStart, { id, startedAt, request: head() });
    const reqBody = createBodyCapture();
    const resBody = createBodyCapture();
    let response: Omit<NonNullable<Flow['response']>, 'body' | 'bodySize' | 'bodyTruncated'> | undefined;
    let error: Flow['error'];
    const fail = (e: NonNullable<Flow['error']>) => (error ??= e); // 처음 일어난 실패가 원인이다
    let upstreamError: string | undefined; // [TLS-4b] 목적지 TLS 실패 코드(결정 9 조정)
    let peer: PeerCert | undefined; // [SEC-8] 목적지 인증서(secureConnect 때 한 번 — P1)
    let peerUnread = false;
    if (onFlow) {
      req.on('data', (c: Buffer) => reqBody.push(c));
      // 'close'는 응답을 다 보냈을 때와 중간에 끊겼을 때 모두 한 번 온다 → 요청당 정확히 한 번 기록한다 (I5)
      res.once('close', () => {
        if (!error && !res.writableFinished) fail({ by: 'client', code: 'aborted' }); // 다 보내기 전에 클라이언트가 끊음 (H10)
        const rq = reqBody.result();
        const rs = resBody.result();
        emitFlow(onFlow, {
          id,
          startedAt,
          durationMs: performance.now() - t0,
          request: { ...head(), body: rq.body, bodySize: rq.size, bodyTruncated: rq.truncated },
          response: response && { ...response, body: rs.body, bodySize: rs.size, bodyTruncated: rs.truncated },
          error,
          ...(route ? { tls: { sni: route.sni(), ...(upstreamError ? { upstreamError } : {}), ...(peer ? { peer } : peerUnread ? { peerUnread: true as const } : {}) } } : {}),
        });
      });
    }
    // 프록시가 직접 거절할 때. 기록의 response 칸은 비워 두고 error에 적는다 (H12)
    const refuse = (r: Rejection, code: 'rejected' | 'loop' = 'rejected') => (fail({ by: 'proxy', code, status: r.status }), reply(res, r.status, r.message));

    // [PRX-1c] Via 검사를 맨 앞에 둔다. 0.0.0.0, localhost. 처럼 주소로 못 알아본 루프는 되돌아온 요청에 붙은 Via로 알아본다 (B3, B4).
    // 다른 검사보다 늦으면, 되돌아온 요청이 다른 이유(origin-form 등)로 400이 되어 루프라는 사실이 가려진다 [확인됨: 실측]
    if (hasOwnVia(req.headers.via)) return refuse(LOOP, 'loop');
    const rejected = validateHost(req) ?? validateFraming(req);
    if (rejected) return refuse(rejected);
    const headers = stripHopByHop(req.headers);
    headers.via = addVia(req.headers.via);
    let upstream: http.ClientRequest;
    let upstreamSocket: Socket | undefined;
    if (route) {
      const misdirected = checkRoute(req, target, route);
      if (misdirected) return refuse(misdirected);
      // [TLS-4b] 결정 6: 터널 안의 프로토콜 전환(WebSocket·h2c)은 받지 않는다. 그대로 두면 Upgrade 헤더를 뗀 일반 요청으로 바뀌어 간다 [확인됨: tls4b-node.mjs E105]
      if (req.headers.upgrade !== undefined) return refuse({ status: 501, message: '501 Not Implemented: 터널 안의 프로토콜 전환(WebSocket 등)은 지원하지 않습니다.' });
      headers.host = route.port === 443 ? route.host : `${route.host}:${route.port}`;
      const bare = route.host.replace(/^\[|\]$/g, '');
      // 사례 A8: rejectUnauthorized를 명시한다. 기본값에 맡기면 NODE_TLS_REJECT_UNAUTHORIZED=0이 검증을 끈다 [확인됨: E95].
      // 연결은 CONNECT 때 검사한 주소로(C1), 인증서 이름 검사는 CONNECT 이름으로. SNI에는 IP를 넣지 않는다(RFC 6066, 사례 A11)
      const addrs = route.addresses.map((a) => ({ address: a, family: net.isIP(a) }));
      upstream = https.request({
        // 이름 대신 검사한 주소만 돌려주는 lookup — 다시 해석하지 않고, 여러 주소면 차례로 시도한다(autoSelectFamily)
        host: net.isIP(bare) ? bare : route.host,
        lookup: ((_h: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => (opts?.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family))) as never,
        autoSelectFamily: true,
        port: route.port,
        servername: net.isIP(bare) ? undefined : bare,
        checkServerIdentity: (_h, cert) => tls.checkServerIdentity(bare, cert),
        ca: trust,
        rejectUnauthorized: true,
        ALPNProtocols: ['http/1.1'],
        method: req.method,
        path: rawPath(target),
        headers,
        agent: false,
      });
      // [TLS-4c] 오류가 났을 때 인증서 검증 실패인지 본다(아래 'error')
      // [SEC-8] 검증에 성공한 순간(secureConnect) 목적지 인증서를 한 번 읽어 둔다 — 응답·오류 때 읽으면 비어 있을 수 있다(P1). 검증 실패면 오지 않는다(Q1)
      upstream.once('socket', (s) => {
        upstreamSocket = s;
        s.once('secureConnect', () => {
          peer = peerCertOf(s as tls.TLSSocket);
          peerUnread = !peer;
        });
      });
    } else {
      const checked = validateTarget(target);
      if ('status' in checked) return refuse(checked);
      const url = checked.url;
      const port = url.port ? Number(url.port) : 80;
      if (isSelf(url, port)) return refuse(LOOP, 'loop');
      headers.host = url.host; // 요청 URL의 호스트가 기준이다. 클라이언트가 보낸 Host는 무시한다 (C14, RFC 9112 3.2.2)
      upstream = http.request({
        host: url.hostname.replace(/^\[|\]$/g, ''), // IPv6 리터럴 [::1] → ::1
        // [UI-2] E-3: 이름은 startProxy의 lookup으로 한 번만 해석하고, 그 주소로 대시보드 판정을 한 뒤 같은 주소로 연결한다.
        // 전에는 Node가 연결할 때 따로 풀어서 주입 lookup이 쓰이지 않았고, 검사와 연결이 다른 주소를 볼 수 있었다(V10) [확인됨: scripts/probe/ui2-review/r4-plain-rebind.mjs].
        // IP 표기는 Node가 lookup을 부르지 않는다(글자 판정이 앞에서 끝냈다)
        lookup: ((hostname: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => {
          lookup(hostname).then(
            (list) => {
              if (!list.length) return cb(Object.assign(new Error('주소 없음'), { code: 'ENOTFOUND' }));
              if (dashboardPort !== undefined && isLoopTarget(list.map((a) => a.address), port, dashboardPort)) return cb(Object.assign(new Error('대시보드 주소'), { code: DASHBOARD_LOOKUP }));
              // [SEC-4] 대시보드 다음에 리바인딩(Q11). 주소 전부를 본다 — Node가 둘째 주소로 넘어가므로(R1). 이 콜백이 준 주소로만 연결한다(R13)
              if (!allowLocalNames && rebindRefused(hostname, list.map((a) => a.address))) return cb(Object.assign(new Error('리바인딩'), { code: LOCAL_NAME_LOOKUP }));
              if (opts?.all) cb(null, list);
              else cb(null, list[0].address, list[0].family);
            },
            (err) => cb(err),
          );
        }) as never,
        port,
        method: req.method,
        path: rawPath(target),
        headers,
        agent: false,
      });
    }
    // [PRX-2b] Node 클라이언트는 응답 헤더가 1,000개를 넘으면 나머지를 오류 없이 버린다(뒤에 있던 Content-Length까지)
    // [확인됨: scripts/probe/prx2b-g9.mjs]. 그러면 브라우저와 기록이 목적지가 보낸 것과 달라진다 (G9).
    // 개수 제한을 풀어도 헤더 전체 크기 제한(maxHeaderSize 16KB, 넘으면 502 — PRX-1c D16)이 메모리를 묶는다.
    upstream.maxHeadersCount = 0;

    upstream.on('response', (up) => {
      // [PRX-3] 결정 4: 응답 헤더가 왔으니 본문 도중 무응답 제한으로 바꾼다. 30초 넘게 쉬는 SSE·롱폴이 끊기지 않게 [확인됨: 검토 에이전트 실측]
      upstream.setTimeout(upstreamBodyTimeoutMs);
      response = { status: up.statusCode ?? 0, statusMessage: up.statusMessage ?? '', httpVersion: up.httpVersion, headers: headerPairs(up.rawHeaders) };
      if (onFlow) up.on('data', (c: Buffer) => resBody.push(c));
      const h = stripHopByHop(up.headers);
      h.via = addVia(up.headers.via);
      res.writeHead(up.statusCode ?? 502, up.statusMessage, h);
      up.pipe(res);
      up.on('error', () => (fail({ by: 'upstream', code: 'aborted' }), res.destroy())); // 목적지가 본문 도중에 끊음 (H11)
    });
    // [PRX-1c] 목적지가 연결만 받고 아무것도 보내지 않으면 끝없이 기다리게 된다 (B8)
    upstream.setTimeout(upstreamTimeoutMs, () => upstream.destroy(Object.assign(new Error('timeout'), { code: TIMEOUT })));
    // [PRX-1c] 목적지가 101(프로토콜 전환)을 보내면 Node는 'upgrade'를 낸다. 처리하지 않으면 클라이언트에 아무 응답도 가지 않는다
    // [확인됨: 실측]. 터널로 바꾸면 기록·검사를 벗어난 통로가 생기므로 전환하지 않는다 (E7, h2c 스머글링)
    upstream.on('upgrade', (_up, socket) => {
      socket.destroy();
      fail({ by: 'upstream', code: 'upgrade', status: 502 });
      if (!res.headersSent) reply(res, 502, '502 Bad Gateway: 목적지가 프로토콜 전환(101)을 요청했지만 이 프록시는 지원하지 않습니다.');
    });
    upstream.on('error', (err: NodeJS.ErrnoException) => {
      const timeout = err.code === TIMEOUT;
      if (res.headersSent) return fail({ by: 'upstream', code: timeout ? 'timeout' : 'aborted' }), res.destroy(); // 응답 도중에 끊기면, 잘린 응답을 완전한 것처럼 끝내지 않는다
      if (res.destroyed) return; // 클라이언트가 먼저 끊어서 우리가 목적지 요청을 멈춘 경우(아래 req 'error'). 원인은 클라이언트다
      // [UI-2] 해석해 보니 대시보드 주소였다(이름 — V9). 시작 알림은 이미 나갔으므로 거절 기록이 남는다(E-3)
      if (err.code === DASHBOARD_LOOKUP) {
        fail({ by: 'proxy', code: 'rejected', status: 403 });
        dashboardRefused();
        return replyDashboard(res);
      }
      // [SEC-4] 공개 이름이 이 PC·내부망 주소로 풀렸다. 시작 알림이 나갔으므로 거절 기록이 남는다(Q9)
      if (err.code === LOCAL_NAME_LOOKUP) {
        fail({ by: 'proxy', code: 'rejected', status: 403 });
        localNameRefused();
        return replyLocalName(res);
      }
      // [PRX-3] 결정 10: 응답은 왔지만 HTTP로 해석할 수 없으면(Node의 HPE_* 오류) bad-response, 연결 자체가 안 되면 unreachable
      // [확인됨: scripts/probe/prx3-errcode.mjs — 깨진 상태 줄 HPE_INVALID_CONSTANT, 헤더 초과 HPE_HEADER_OVERFLOW, 닫힌 포트 ECONNREFUSED]
      // [TLS-4] 목적지 인증서를 믿을 수 없으면 중계하지 않고 터널 안에서 502(사용자 결정 4). 가짜 인증서로 실패를 가리지 않는다(Durumeric 외 2017)
      // [TLS-4c] 결정 D-5: 목록(CERT_ERRORS) 밖이어도 Node가 인증서 검증으로 실패시켰으면 bad-certificate. 이름 제약 위반·모르는 critical 확장·SHA-1·약한 키는
      // 모두 UNSPECIFIED로 온다. 검증 실패면 목적지 TLS 소켓의 authorizationError에 코드가 남고, 목적지가 우리에게 보낸 경고·RST에서는 비어 있다
      // [확인됨: scripts/probe/tls4c-classify.mjs E113 — 13사례]
      const verifyFailed = !!(upstreamSocket as tls.TLSSocket | undefined)?.authorizationError;
      if (route && (verifyFailed || CERT_ERRORS.has(err.code ?? ''))) {
        upstreamError = safeCode(err.code);
        fail({ by: 'upstream', code: 'bad-certificate', status: 502 });
        return reply(res, 502, '502 Bad Gateway: 목적지 서버의 인증서를 믿을 수 없습니다.');
      }
      // [TLS-4b] 인증서가 아닌 TLS 실패: 목적지가 h2만·평문 TCP·옛 TLS·클라이언트 인증서 요구 [확인됨: E106 — EPROTO, ERR_SSL_*]
      if (route && (err.code === 'EPROTO' || err.code?.startsWith('ERR_SSL_'))) {
        upstreamError = safeCode(err.code);
        fail({ by: 'upstream', code: 'tls-handshake', status: 502 });
        return reply(res, 502, '502 Bad Gateway: 목적지 서버와 TLS 연결을 맺지 못했습니다.');
      }
      const code = timeout ? 'timeout' : err.code?.startsWith('HPE_') ? 'bad-response' : 'unreachable';
      fail({ by: 'upstream', code, status: timeout ? 504 : 502 });
      if (timeout) reply(res, 504, '504 Gateway Timeout: 목적지 서버가 응답하지 않습니다.');
      else reply(res, 502, '502 Bad Gateway: 목적지 서버에 연결할 수 없습니다.');
    });
    req.on('error', () => (fail({ by: 'client', code: 'aborted' }), upstream.destroy()));
    req.pipe(upstream);
  };
  server.on('request', (req, res) => handle(req, res));

  // [TLS-4] 복호화한 터널 안의 HTTP를 해석하는 안쪽 서버. 연결은 openMitm이 TLS 소켓을 넘겨준다(listen하지 않음)
  const certs = ca && createCertCache(ca);
  const inner = ca && http.createServer({ headersTimeout: headersTimeoutMs, requestTimeout: 0, connectionsCheckingInterval: Math.max(50, Math.min(1000, Math.floor(headersTimeoutMs / 2))) });
  if (inner) {
    // [TLS-4c] 결함 1: Node는 headersTimeout을 재는 주기 검사를 'listening' 때 시작한다. 안쪽 서버는 listen하지 않으므로(포트를 더 열지 않는다)
    // 검사가 돌지 않아 터널 안의 유휴·느린 헤더 연결이 닫히지 않았다 [확인됨: scripts/probe/tls4c-cause.mjs E110 — 'listening'을 emit하면 h에 닫힘].
    // 그래서 직접 emit해 검사만 켠다. Node 내부 동작에 기대므로 TLS-4c 테스트(I1~I9)가 Node를 올릴 때 깨지는지 지켜본다. 검사 타이머는 unref이고 close()의 inner.close()가 정리한다
    inner.emit('listening');
    inner.on('request', (req, res) => {
      const route = routeOf(req.socket);
      if (!route) return res.destroy(); // 이 서버에는 openMitm이 넘긴 소켓만 온다
      handle(req, res, route);
    });
    // 사례 E4: 터널 안의 CONNECT(중첩 터널)는 받지 않는다
    inner.on('connect', (_req, socket: Socket) => writeRefusal(socket, 400, '터널 안에서는 CONNECT를 쓸 수 없습니다.', VIA_ID));
    // [TLS-4c] 결정 D-2: 헤더 제한에 걸리면 평문 프록시(Node 기본 처리)처럼 408을 보내고 닫는다. 그 밖의 해석 오류는 지금처럼 바로 닫는다.
    // 응답을 보내는 중이면(파이프라이닝으로 앞 요청이 진행 중) 408을 끼워 넣지 않고 닫는다 — 결정 D-4(평문과 같게)
    inner.on('clientError', (e: NodeJS.ErrnoException, socket: Socket) => {
      if (e.code !== 'ERR_HTTP_REQUEST_TIMEOUT') return socket.destroy();
      const route = routeOf(socket);
      if (route) route.timedOut = true;
      const busy = (socket as Socket & { _httpMessage?: { headersSent?: boolean } })._httpMessage?.headersSent;
      if (!socket.writable || busy) return socket.destroy();
      socket.end('HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n'); // Node 기본 처리와 같은 응답
      setTimeout(() => socket.destroy(), 1000).unref(); // 클라이언트가 끝을 받지 않아도 붙잡히지 않게
    });
  }

  // CONNECT(HTTPS 터널)는 TLS 단계에서 만든다. 처리기가 없으면 Node는 응답 없이 연결을 끊으므로(실측), 501을 직접 보낸다 (C18)
  // [TLS-1] 열린 터널의 소켓. http 서버의 관리 밖이라 closeAllConnections()가 닫지 않는다 → close()에서 직접 닫는다
  const tunnels = new Set<Socket>();
  server.on('connect', (req, socket: Socket, head: Buffer) => {
    // 이 소켓은 http 서버의 관리에서 벗어난 원시 소켓이다. 클라이언트가 응답을 받자마자 연결을 리셋하면(curl이 실제로 그렇게 함)
    // 'error'가 나는데, 처리기가 없으면 Node가 프로세스를 종료한다 [확인됨: PRX-1 실측]. 여기서는 정리만 하면 된다.
    socket.on('error', () => socket.destroy());
    if (tunnel || ca) {
      const target = req.url ?? '';
      const p = parseConnectTarget(target);
      // [UI-2] E-3·E-4: 글자로 알아볼 수 있는 대시보드 대상은 id·시작 알림 전에, 200·인증서 발급 전에 거절한다(V13, V14, V21).
      // 이름은 checkConnect가 해석한 뒤 거절한다(거절 기록이 남는다)
      if (!('error' in p) && isDashboardLiteral(p.host, p.port, dashboardPort)) {
        dashboardRefused();
        return writeRefusal(socket, 403, DASHBOARD_REFUSAL, VIA_ID);
      }
      const startedAt = Date.now();
      const t0 = performance.now();
      const id = nextFlowId++;
      const head0 = () => ({
        method: 'CONNECT',
        url: target,
        httpVersion: req.httpVersion,
        headers: headerPairs(req.rawHeaders),
        target: 'error' in p ? undefined : { scheme: 'https' as const, host: p.host, port: p.port, path: '' },
      });
      if (onFlowStart) emitFlow(onFlowStart, { id, startedAt, request: head0() });
      // Host 중복(PRX-1b C16)과 이 프록시의 Via(루프 두 번째 방어선)는 HTTP와 같은 규칙
      const rejected = hasOwnVia(req.headers.via) ? { ...LOOP, code: 'loop' as const } : (() => {
        const r = validateHost(req);
        return r && { status: r.status, message: r.message.replace(/^400 Bad Request: /, ''), code: 'rejected' as const };
      })();
      if (ca && certs && inner) {
        void openMitm({
          req,
          socket,
          head,
          selfPort,
          lookup,
          viaId: VIA_ID,
          rejected: rejected ? { ...rejected, message: rejected.message.replace(/^508 Loop Detected: /, '') } : undefined,
          dashboardPort,
          onDashboard: dashboardRefused,
          allowLocalNames,
          onLocalName: localNameRefused,
          certs,
          inner,
          handshakeTimeoutMs: tlsHandshakeTimeoutMs,
          track: (s) => (tunnels.add(s), s.once('close', () => tunnels.delete(s))),
          // 결정 7: 터널 안 요청이 있었으면 그 요청들이 기록이다(end = undefined) — CONNECT 기록은 거절·핸드셰이크 실패·빈 터널일 때만
          finish: (end) => {
            if (!onFlow || !end) return;
            emitFlow(onFlow, { id, startedAt, durationMs: performance.now() - t0, request: { ...head0(), body: Buffer.allocUnsafeSlow(0), bodySize: 0, bodyTruncated: false }, ...end });
          },
        });
        return;
      }
      void openTunnel({
        req,
        socket,
        head,
        selfPort,
        lookup,
        connect: connectUpstream,
        connectTimeoutMs: upstreamTimeoutMs,
        viaId: VIA_ID,
        rejected: rejected ? { ...rejected, message: rejected.message.replace(/^508 Loop Detected: /, '') } : undefined,
        dashboardPort,
        onDashboard: dashboardRefused,
        allowLocalNames,
        onLocalName: localNameRefused,
        track: (s) => (tunnels.add(s), s.once('close', () => tunnels.delete(s))),
        finish: (end) => {
          if (!onFlow) return;
          emitFlow(onFlow, { id, startedAt, durationMs: performance.now() - t0, request: { ...head0(), body: Buffer.allocUnsafeSlow(0), bodySize: 0, bodyTruncated: false }, ...end });
        },
      });
      return;
    }
    const body = '501 Not Implemented: HTTPS(CONNECT)는 아직 지원하지 않습니다.\n';
    socket.end(
      `HTTP/1.1 501 Not Implemented\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nvia: ${VIA_ID}\r\nconnection: close\r\n\r\n${body}`,
    );
  });

  // [SEC-5] 127.0.0.1:P와 [::1]:P를 함께 연다(src/net/loopback.ts). ::1로 온 연결도 이 server가 처리한다
  const lb = await listenLoopback(server, port);
  selfPort = lb.port;

  return {
    port: selfPort,
    ipv6: lb.ipv6, // [SEC-5] false = 이 PC에 IPv6 루프백이 없어 127.0.0.1에만 열었다(결정 A — npm start가 경고)
    address: () => server.address() as AddressInfo,
    // inner.close(): [TLS-4c] 'listening'으로 켠 검사 타이머를 멈춘다(listen하지 않은 서버라 close 콜백에는 오류가 오지만 쓰지 않는다)
    // [SEC-5] 연결을 먼저 끊고 ::1 리스너와 server를 함께 닫는다(V14)
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        inner?.closeAllConnections();
        inner?.close(() => {});
        tunnels.forEach((s) => s.destroy());
        void Promise.all([lb.close(), new Promise<void>((r) => server.close(() => r()))]).then(() => resolve());
      }),
  };
}
