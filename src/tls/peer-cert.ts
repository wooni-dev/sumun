// [SEC-8] 목적지 인증서 요약: 복호화할 때 프록시가 목적지와 맺은 TLS 연결에서 받은 말단 인증서. 사례·결정은 docs/ai/sec8-cases.md(P1~P15, Q1~Q5).
//
// 브라우저 자물쇠는 sumun 인증서를 보여 주므로, 사용자가 진짜 목적지 인증서를 볼 곳은 이 기록뿐이다(sec-cases S17·S18).
// - 언제: 목적지 소켓의 'secureConnect'에서 한 번(server.ts). 응답·오류 시점에는 null이 될 수 있다(P1 — timeout·HPE). 검증 실패면 secureConnect가 오지 않는다(Q1)
// - 어떻게: getPeerCertificate()를 한 번만 부른다. getPeerX509Certificate()는 연결마다 한 번만 값을 주고 그 뒤 두 함수 모두 빈 값을 준다(P2, Node 24.21) [확인됨: sec8-review e3d]
//   글자는 raw DER을 X509Certificate로 다시 읽은 subject·issuer(특수 문자 이스케이프, RDN마다 줄 — P4). legacy 객체는 줄바꿈·NUL 원문, 같은 이름이 배열이 된다
// - 무엇: 말단만. 체인·발급자 인증서는 목적지가 끼워 넣은 가짜일 수 있다(P5) [확인됨: e4]
// - 크기: 칸마다 PEER_MAX자(Q4). 주체만 약 90K자까지 올 수 있다(P6) — 저장소 비용(peerCertCost)에도 넣는다
// - 세션 재개면 빈 값({})이다(P3) — undefined를 돌려주고, 부르는 쪽이 "읽지 못함"으로 표시한다
import { X509Certificate } from 'node:crypto';
import type tls from 'node:tls';

export const PEER_MAX = 2048;
// validFrom·validTo = epoch ms(Q5 — 화면이 현지·UTC로 보인다). 해석하지 못하면 0
export type PeerCert = { subject: string; issuer: string; san: string; sha256: string; validFrom: number; validTo: number; truncated?: true };

export function peerCertOf(socket: Pick<tls.TLSSocket, 'getPeerCertificate'>): PeerCert | undefined {
  let p: { raw?: Buffer; fingerprint256?: string } | null | undefined;
  try {
    p = socket.getPeerCertificate() as typeof p;
  } catch {
    return undefined;
  }
  if (!p || !Buffer.isBuffer(p.raw) || !p.raw.length || !p.fingerprint256) return undefined;
  let x: X509Certificate;
  try {
    x = new X509Certificate(p.raw);
  } catch {
    return undefined;
  }
  let truncated = false;
  const cut = (s: unknown) => {
    const t = typeof s === 'string' ? s : '';
    if (t.length <= PEER_MAX) return t;
    truncated = true;
    return t.slice(0, PEER_MAX);
  };
  const ms = (s: string) => {
    const n = Date.parse(s);
    return Number.isFinite(n) ? n : 0;
  };
  const out: PeerCert = {
    subject: cut(x.subject),
    issuer: cut(x.issuer),
    san: cut(x.subjectAltName),
    sha256: x.fingerprint256, // raw에서 계산한 값(목적지가 준 글자가 아니다)
    validFrom: ms(x.validFrom),
    validTo: ms(x.validTo),
  };
  if (truncated) out.truncated = true;
  return out;
}

// 저장소 메모리 계산(STO-2 costOf와 같은 방식: 글자 2바이트 + 고정)
export function peerCertCost(c: PeerCert | undefined): number {
  return c ? 64 + 2 * (c.subject.length + c.issuer.length + c.san.length + c.sha256.length) : 0;
}
export function copyPeerCert(c: PeerCert): PeerCert {
  return { subject: c.subject, issuer: c.issuer, san: c.san, sha256: c.sha256, validFrom: c.validFrom, validTo: c.validTo, ...(c.truncated ? { truncated: true as const } : {}) };
}
