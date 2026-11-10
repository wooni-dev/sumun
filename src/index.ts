// [PRX-4] 실행 진입점: npm start  /  npm start -- --port 9000  /  node src/index.ts --port 9000
//
// 브라우저(또는 Windows) 프록시를 127.0.0.1:<포트>로 설정하고 쓴다. 바인딩 주소는 startProxy가 127.0.0.1로 고정한다.
// 출력: 시작 줄 1개 + 요청마다 요약 한 줄(src/cli.ts). 기록은 메모리 저장소(src/store/)에만 두고 파일로 저장하지 않는다(PRX-2 사용자 결정: 메모리만).
// 주의: `npm start --port 9000`처럼 `--` 없이 쓰면 npm이 --port를 자기 설정으로 가져가서 이 프로그램에 오지 않는다(prx4-cases L9).
import { startProxy } from './proxy/server.ts';
import { loadOrCreateCA, defaultCADir, type CA } from './ca/ca.ts';
import { parseArgs, formatSummary, safeText } from './cli.ts';
import { createStore } from './store/store.ts';
import { attachStore } from './store/attach.ts';
import { startDashboard } from './dashboard/server.ts';
import { execRun, makeWinStore } from './ca/winstore.ts';
import { collectNotices } from './notice/notices.ts';
import type { Phase } from './notice/sysproxy.ts';

const fatal = (message: string): never => {
  process.stderr.write(`sumun: ${message}\n`);
  process.exit(1);
};
// [SEC-5] Q5: 시작 실패 문구의 막힌 주소. 오류의 address는 프록시·대시보드가 숫자로만 만든다 — 그래도 모양을 확인하고, 아니면 127.0.0.1:P
const blockedAt = (err: unknown, port: number) => {
  const a = (err as { address?: unknown })?.address;
  return typeof a === 'string' && /^(?:127\.0\.0\.1|\[::1\]):\d{1,5}$/.test(a) ? a : `127.0.0.1:${port}`;
};

// M8: 처리되지 않은 예외를 Node 기본 방식으로 찍으면 오류 객체의 속성까지 펼쳐 보여 준다(기록이 붙어 있으면 유출).
// 고정 문구와 오류 코드만 남기고 끝낸다.
process.on('uncaughtException', (err: NodeJS.ErrnoException) => fatal(`예상하지 못한 오류로 종료합니다(${safeText(String(err?.code ?? err?.name ?? '알 수 없음'), 40)}).`));

// [SEC-7] 켤 때·끌 때·시작 실패 안내(시스템 프록시 읽기 경고, CA 등록 안내 — docs/ai/sec7-cases.md). 레지스트리·저장소를 읽기만 한다.
// 실패하거나 시간 안에 끝나지 않으면 줄이 없다(Q10). 콘솔(TTY) 쓰기는 Windows에서 비동기라 줄을 다 쓴 뒤에 끝낸다
let noticeCADir = '';
try {
  noticeCADir = defaultCADir();
} catch {}
const notices = (phase: Phase, timeoutMs: number, p: number) =>
  collectNotices({ run: execRun, store: makeWinStore(execRun), caDir: noticeCADir, port: p, phase, timeoutMs }).catch(() => [] as string[]);
const writeThen = (lines: string[], then: () => void) => (lines.length ? process.stdout.write(lines.map((l) => `${l}\n`).join(''), then) : then());

const args = parseArgs(process.argv.slice(2));
if ('error' in args) fatal(`${args.error}\n사용법: npm start -- --port 8080 [--decrypt] [--dashboard-port 8081 | --no-dashboard] [--allow-local-names]`);
const { port, decrypt, dashboard, dashboardPort, allowLocalNames } = args as { port: number; decrypt?: true; dashboard?: false; dashboardPort?: number; allowLocalNames?: true };

// [TLS-4] --decrypt: 루트 CA를 %LOCALAPPDATA%\sumun\ca에서 불러오거나 처음이면 만든다(Windows 저장소 등록은 하지 않음 — SEC-3).
// 깨졌거나 만료된 CA는 고치지 않고 멈춘다(TLS-2 사용자 결정). 오류에는 경로만 있고 키는 없다
let ca: CA | undefined;
if (decrypt) {
  try {
    ca = await loadOrCreateCA(defaultCADir());
  } catch (err) {
    // 문구는 고정, 코드와 경로만 이스케이프해서 보인다(safeText는 비ASCII를 \u{…}로 바꾸므로 한글 문구에는 쓰지 않는다)
    const e = err as { name?: string; code?: string; path?: string };
    fatal(e?.name === 'CAError' ? `루트 CA를 쓸 수 없습니다(${safeText(String(e.code), 40)}): ${safeText(String(e.path), 300)}` : `루트 CA를 준비하지 못했습니다(${safeText(String(e?.code ?? '알 수 없음'), 40)}).`);
  }
}

// [STO-4] 기록을 메모리 저장소에 모은다(기본 상한 256MiB·10,000건 — STO-2). 디스크에 쓰지 않고, 종료할 때도 출력·저장하지 않는다(F3).
// 저장소는 다음 단계(UI)의 대시보드가 쓴다. 지금은 바깥에서 볼 수 없다
const store = createStore();
const hooks = attachStore(store);

// [UI-1] 대시보드(D-12 기본 켬). 기본 포트 = 프록시 포트 + 1(기본 실행이면 8081 — D-1).
// 직접 준 --dashboard-port를 못 쓰면 시작하지 않는다(U41). 기본으로 정한 포트가 차 있으면 다른 빈 포트(OS가 고름)에서 연다 —
// 차 있는 포트는 쓰지 않으므로 가짜 대시보드 위험은 없다. 주소는 시작 줄에 나온다(7e0c9e1 결함: listen(0) 포트가 연속 번호라 +1이 자주 차 있다)
// [UI-2] E-5: 프록시보다 먼저 연다 — 프록시는 시작할 때부터 실제 대시보드 포트(대체 포트여도)를 막는다(V16, V17).
// 나중에 알려 주면 그 사이에 받은 CONNECT가 남는다(복호화는 터널 안 요청 때 연결한다 — V15)
// [UI-5] decrypt: 화면이 "복호화 꺼짐" 안내를 보일지(STO 결정 4)
let dash: Awaited<ReturnType<typeof startDashboard>> | undefined;
if (dashboard !== false) {
  const dport = dashboardPort ?? (port < 65535 ? port + 1 : port - 1);
  try {
    try {
      dash = await startDashboard({ store, port: dport, decrypt: !!ca });
    } catch (err) {
      // [SEC-5] Q4: 기본 포트(직접 주지 않음)는 EACCES(남의 배타 바인딩·예약 포트)여도 다른 빈 포트로 — 대체 포트도 두 주소를 함께 잡는다
      const c = (err as NodeJS.ErrnoException)?.code;
      if (dashboardPort !== undefined || (c !== 'EADDRINUSE' && c !== 'EACCES')) throw err;
      // [UI-2] E-5: 대시보드를 프록시보다 먼저 연다. OS가 고른 포트가 프록시 포트와 같으면(프록시는 아직 열리지 않았다) 다시 고른다
      dash = await startDashboard({ store, port: 0, decrypt: !!ca });
      for (let i = 0; i < 3 && dash.port === port; i++) (await dash.close(), (dash = await startDashboard({ store, port: 0, decrypt: !!ca })));
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    const at = blockedAt(err, dport);
    if (code === 'EADDRINUSE') fatal(`대시보드 포트 ${dport}를 이미 다른 프로그램이 쓰고 있습니다(${at}). 다른 포트로 시작하세요: npm start -- --dashboard-port 9001`);
    if (code === 'EACCES') fatal(`대시보드 포트 ${dport}를 열 수 없습니다(${at} 권한 없음 — Windows가 예약한 포트이거나 다른 프로그램이 독점하고 있을 수 있습니다).`);
    fatal(`대시보드를 시작하지 못했습니다(${safeText(String(code ?? '알 수 없는 오류'), 40)}).`);
  }
}

let proxy: Awaited<ReturnType<typeof startProxy>>;
let guided = false;
let localGuided = false;
try {
  // [TLS-1] tunnel: true — HTTPS(CONNECT)를 복호화 없이 통과시킨다. 요약 줄에는 대상과 바이트 수만 나온다
  // 요약 줄을 먼저 찍고 저장한다(저장에서 오류가 나도 요약 줄은 남는다)
  proxy = await startProxy({
    port,
    tunnel: true,
    ca,
    // [UI-2] 프록시를 거친 대시보드 요청은 403(기록 없음). 안내 줄은 실행마다 한 번만(E-8 — 기록이 없으니 요약 줄도 없다)
    dashboardPort: dash?.port,
    onDashboardRefused: () => {
      if (guided) return;
      guided = true;
      // [UI-6] G-7(K28): 예시에는 실제 대시보드 포트(기본 포트가 차서 다른 포트일 수 있다). 한 줄로(UI-2 E-8)
      const D = dash?.port;
      process.stdout.write(
        `sumun: 대시보드로 가는 요청이 프록시로 들어와 거절했습니다. 대시보드는 프록시를 거치지 않고 직접 여세요 — Chrome·Edge는 --proxy-server만 주면 127.0.0.1·localhost를 원래 프록시로 보내지 않습니다. 로컬 개발 서버까지 기록하려고 <-loopback>을 넣었다면 대시보드 주소를 그 뒤에 덧붙이세요: --proxy-bypass-list="<-loopback>;127.0.0.1:${D};localhost:${D}" (Windows 시스템 프록시·Firefox에서는 확인하지 않았습니다. 이 안내는 한 번만 나옵니다).\n`,
      );
    },
    // [SEC-4] DNS 리바인딩 차단(--allow-local-names로 끔). 거절은 기록·요약 줄이 남고, 이유 안내 줄은 실행마다 한 번만(Q9). 이름·주소는 찍지 않는다(요약 줄에 대상만)
    allowLocalNames: !!allowLocalNames,
    onLocalNameRefused: () => {
      if (localGuided) return;
      localGuided = true;
      process.stdout.write(
        'sumun: 공개 이름이 이 PC나 내부망 주소로 풀린 요청을 거절했습니다(DNS 리바인딩 방지 — 요약 줄의 rejected 403). hosts 파일의 개발용 이름·사내망·공유기·VPN을 기록하려면 npm start -- --allow-local-names로 다시 시작하세요(이 보호가 꺼집니다). 이 안내는 한 번만 나옵니다.\n',
      );
    },
    onFlowStart: hooks.onFlowStart,
    onFlow: (flow) => {
      process.stdout.write(`${formatSummary(flow)}\n`);
      hooks.onFlow(flow);
    },
  });
} catch (err) {
  // M1, M4: 시작 실패는 코드별 고정 문구. 스택 트레이스를 찍지 않는다
  const code = (err as NodeJS.ErrnoException)?.code;
  const at = blockedAt(err, port);
  // [SEC-7] Q8: 남이 이 포트를 쓰고 있을 때 시스템 프록시가 이 포트를 가리키면 그 프로그램이 지금 트래픽을 받고 있을 수 있다
  if (code === 'EADDRINUSE' || code === 'EACCES') {
    const lines = await notices('fail', 800, port);
    if (lines.length) await new Promise<void>((r) => writeThen(lines, r));
  }
  if (code === 'EADDRINUSE') fatal(`포트 ${port}를 이미 다른 프로그램이 쓰고 있습니다(${at}). 다른 포트로 시작하세요: npm start -- --port 9000`);
  if (code === 'EACCES') fatal(`포트 ${port}를 열 수 없습니다(${at} 권한 없음 — Windows가 예약한 포트이거나 다른 프로그램이 독점하고 있을 수 있습니다).`);
  fatal(`시작하지 못했습니다(${safeText(String(code ?? '알 수 없는 오류'), 40)}).`);
}

// M2: listen이 성공한 뒤에만, 실제 주소로. [UI-1] 대시보드 주소(#t=토큰, D-3)는 같은 줄 끝에 붙인다(시작 출력은 한 줄)
process.stdout.write(
  `sumun: 127.0.0.1:${proxy!.port} 에서 프록시를 시작했습니다. 브라우저 프록시를 이 주소로 설정하세요. 끝내려면 Ctrl+C${dash ? ` / 대시보드: ${dash.url} (이 주소는 실행마다 바뀌고, 남에게 보여 주면 기록을 볼 수 있습니다)` : ''}\n`,
);
// [SEC-5] 결정 A: 이 PC에 IPv6 루프백(::1)이 없어 127.0.0.1에만 열었으면 한 줄 알린다(::1이 없으면 남도 열 수 없어 가로채기는 없다)
if (!(proxy! as { ipv6?: boolean }).ipv6 || (dash && !dash.ipv6)) process.stdout.write('sumun: 이 PC에 IPv6 루프백(::1)이 없어 127.0.0.1에만 열었습니다.\n');
if (ca) process.stdout.write(`sumun: HTTPS 복호화를 켰습니다. 루트 CA: ${safeText(defaultCADir(), 300)}\\ca-cert.pem (Windows에 등록하기 전에는 브라우저가 경고합니다)\n`);
// [SEC-7] Q1·Q2·Q6: 켤 때 안내 — 시작을 늦추지 않도록 기다리지 않는다(W18). 끌 때 안내가 사라질 수 있어(Ctrl+C 두 번·창 닫기 — W7) 켤 때도 보인다
void notices('start', 3000, proxy!.port).then((lines) => writeThen(lines, () => {}));

// D7: Ctrl+C → 연결을 모두 닫고 종료(코드 0). 2초 안에 안 끝나거나 Ctrl+C를 한 번 더 누르면 바로 끝낸다
// [SEC-7] Q1: 닫는 동안 끌 때 안내를 함께 읽는다(800ms 제한 — 2초 강제 종료 안에, W1). 줄을 다 쓴 뒤 끝낸다
let stopping = false;
process.on('SIGINT', () => {
  if (stopping) process.exit(0);
  stopping = true;
  setTimeout(() => process.exit(0), 2000).unref();
  Promise.all([proxy.close(), dash?.close(), notices('stop', 800, proxy.port)]).then(([, , lines]) => writeThen(lines, () => process.exit(0)));
});
