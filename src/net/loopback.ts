// [SEC-5] 루프백 두 주소(127.0.0.1·::1)의 같은 포트를 함께 연다. 사례·결정: docs/ai/sec5-cases.md(V1~V14, 사용자 결정 A·B·나머지).
//
//   127.0.0.1:P ── server.listen ───────────────┐
//   [::1]:P     ── 작은 TCP 리스너 → server.emit('connection', socket) ┘  같은 HTTP 서버(설정·처리기·연결 정리를 공유 — V5)
//
// ::1을 비워 두면 다른 프로그램(다른 Windows 계정 포함)이 같은 번호를 열어 localhost 접속을 가로챈다(sec-cases S6·S7).
// ::1을 못 열면: "주소 없음"(IPv6 루프백이 없는 환경)일 때만 127로 계속한다 — 남도 열 수 없으니 가로채기가 없다(결정 A).
// 그 밖(EADDRINUSE, 남의 배타 바인딩이 만드는 EACCES — V2)은 먼저 연 127을 닫고(V1) 실패한다. port 0이면 새 번호로 3번까지(Q3)
import net from 'node:net';

const V4 = '127.0.0.1';
const V6 = '::1';
const TRIES = 3;

// ::1을 못 연 이유가 "이 PC에 IPv6 루프백이 없다"인가. EACCES는 남이 만들 수 있으므로 아니다(V2)
export function ipv6Unavailable(code: unknown): boolean {
  return code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT';
}

function listenOn(s: net.Server, port: number, host: string) {
  return new Promise<void>((resolve, reject) => {
    const onError = (e: Error) => reject(e);
    s.once('error', onError);
    s.listen(port, host, () => (s.off('error', onError), resolve()));
  });
}
const closeQuiet = (s: net.Server) => new Promise<void>((r) => (s.listening ? s.close(() => r()) : r()));
// 오류에 막힌 주소를 붙인다(문구는 고정 + 숫자 주소 — Q5)
const tagged = (e: NodeJS.ErrnoException, address: string) =>
  Object.assign(new Error(`${address}를 열 수 없습니다(${String(e.code ?? '알 수 없음')}).`), { code: e.code, address });

// server = 127.0.0.1에 직접 열 서버(http.Server 등). 반환 close()는 ::1 리스너만 닫는다 — server는 부른 쪽이 닫는다
export async function listenLoopback(server: net.Server, port: number): Promise<{ port: number; ipv6: boolean; close: () => Promise<void> }> {
  for (let attempt = 1; ; attempt++) {
    try {
      await listenOn(server, port, V4);
    } catch (e) {
      throw tagged(e as NodeJS.ErrnoException, `${V4}:${port}`);
    }
    const P = (server.address() as net.AddressInfo).port;
    // ::1로 온 연결을 같은 서버에 넘긴다. 일시 정지 없이 바로 넘겨 HTTP 파서·타임아웃·CONNECT 처리기가 127과 똑같이 붙는다
    const v6 = net.createServer((socket) => server.emit('connection', socket));
    v6.on('error', () => {}); // 연 뒤의 리스너 오류로 프로세스가 끝나지 않게(연결별 오류는 HTTP 서버가 처리)
    try {
      await listenOn(v6, P, V6);
      return { port: P, ipv6: true, close: () => closeQuiet(v6) };
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      if (ipv6Unavailable(err.code)) return { port: P, ipv6: false, close: async () => {} };
      await closeQuiet(server); // V1: 한쪽만 열린 채로 남기지 않는다
      if (port === 0 && attempt < TRIES) continue; // Q3: 임시 번호는 새로 받아 다시
      throw tagged(err, `[${V6}]:${P}`);
    }
  }
}
