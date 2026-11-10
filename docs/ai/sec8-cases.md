# SEC-8 사례: 목적지 인증서를 기록·대시보드 상세에 (O10·O59: 검토 에이전트가 제안)

출처: 2026-11-10, 별도 컨텍스트의 검토 에이전트. 준 것은 사용자 결정 Q6의 규칙 문구뿐이고 구현 방법은 알려 주지 않았다. 목적지가 정한 글자를 기록·대시보드에 새로 내보내는 것은 새 외부 출력이라 큰 단위 사례(S17·S18)를 그대로 쓰지 않고 새로 받았다(O59). 읽은 것: purpose-tree, sec·ui·ui6·tls4-cases, `src/`(proxy·tls·flow·store·dashboard·cli). 실험은 127.0.0.1과 `%TEMP%\sumun-sec8-review\`만, 저장소·레지스트리·`%LOCALAPPDATA%\sumun`은 건드리지 않음. Node v24.21.0.

작업자 재확인(2026-11-10) [확인됨]: `node scripts/probe/sec8-review/e3d-repeat.mjs` → `X X X: X:ok → X:undefined → X:undefined`, `L X L: L:ok → X:ok → L:{}`, `L L L` 모두 ok. `node scripts/probe/sec8-review/e3-when.mjs` → garbage(HPE)·hang(TIMEOUT)의 error 시점 null, ECONNRESET 때는 지문, 세션 재개는 `{}`, getPeerCertificate() 115µs.

## 실험 (`scripts/probe/sec8-review/`) [확인됨: 에이전트]
| 스크립트 | 결과 |
|---|---|
| `e1-names.mjs` | 주체에 HTML·줄바꿈·쉼표·NUL: legacy(getPeerCertificate) 객체는 원문, `X509Certificate.subject`는 `\0A`·`\,`·`\00`로 이스케이프. bidi(U+202E)·키릴 동형 문자는 둘 다 그대로. CN 2개는 legacy가 배열(`String()` 하면 쉼표 든 CN과 구별 안 됨). BMPString은 둘 다 깨짐, T61은 정상. 주체 없음 = legacy `{}`·X509 undefined. CN 60,000자도 성공 |
| `e3-when.mjs` | secureConnect·response·end에서 지문, socket close 뒤 null. TLS 성공 뒤 HPE·timeout은 error 시점 null, ECONNRESET은 지문. 세션 재개는 `{}`. 비용 getPeerCertificate 115µs, X509 해석 165µs, 체인 포함 285µs |
| `e3b-agent.mjs` | `https.Agent({keepAlive:false})` 두 번째 연결은 세션 재개라 빈 값. `agent:false`는 정상 |
| `e3c-ticket.mjs`·`e3d-repeat.mjs` | `getPeerX509Certificate()`는 연결마다 한 번만 값을 주고, 그 뒤 `getPeerCertificate()`까지 빈 값(Node 24.21) |
| `e3e-x509-gc.mjs` | 처음 받은 X509 객체는 GC 뒤에도 정상 |
| `e4-chain.mjs` | 목적지가 이름만 같은 가짜 "중간"을 붙여도 검증 성공, `issuerCertificate`는 그 가짜. 주체 90,000자까지 성공, 120,000자부터 ERR_SSL_EXCESSIVE_MESSAGE_SIZE |
| `e5-misc.mjs`(openssl 필요) | 다중 값 RDN은 legacy에서 묶음이 사라짐(X509는 `CN=a + O=b`). 이름 검사 실패면 secureConnect가 오지 않음. `valid_to` = `"Nov 30 01:13:58 2026 GMT"`. fingerprint256 = 대문자 콜론 95자(raw sha256과 같음) |
| 코드 | `costOf`가 tls를 세지 않음, `copyFlow`는 tls의 sni·upstreamError만 복사, `detailOf`는 tls 통째, 목록·요약 줄·필터는 tls를 안 씀, 목적지 요청은 `agent:false`(server.ts:319), 상세 화면은 textContent |

## 사례
| # | 심각도 | 요약 | 근거 |
|---|---|---|---|
| P1 | 높음 | 읽는 시점이 늦으면(응답·오류·기록 때) TLS는 성공했는데 HTTP가 실패한 요청(timeout·HPE)에서 null — secureConnect에서 한 번 읽어 글자로 | [확인됨: e3] |
| P2 | 높음 | `getPeerX509Certificate()`는 한 번만 값을 주고 그 뒤 모두 빈 값 — getPeerCertificate() 한 번 + `new X509Certificate(raw)` | [확인됨: e3d] |
| P3 | 중간 | 세션 재개·Agent·keep-alive를 나중에 넣으면 `{}` — 빈 값은 "읽지 못함"으로, 같은 목적지 두 번 요청 회귀 | [확인됨: e3·e3b] |
| P4 | 중간 | legacy 객체를 글자로 바꾸면 중복 CN·줄바꿈·다중 값 RDN으로 위장 — X509의 subject·issuer(이스케이프, RDN마다 줄). bidi는 화면 showHidden이 처리 | [확인됨: e1·e5] |
| P5 | 중간 | 체인·발급자 지문은 목적지가 보낸 가짜일 수 있음 — 말단의 issuer 글자 + 말단 SHA-256만 | [확인됨: e4] |
| P6 | 중간 | 주체 약 90K자까지 와서 메모리 상한 우회(costOf가 tls를 안 셈) — 칸마다 길이 상한 + costOf | [확인됨: e4·코드] |
| P7 | 중간 | `copyFlow`가 tls를 골라 복사 — 새 칸을 빠뜨리면 상세에 없음, 구독자 사본 변경이 원본에 번지면 안 됨 | [확인됨: 코드] |
| P8 | 중간 | 목록·SSE·필터·터미널 요약 줄로 새면 안 됨(SSE 버퍼 1MiB, 터미널 위장) — 긍정 전제로 상세에는 있음 | [확인됨: 코드] |
| P9 | 낮음~중간 | 인증서 없음의 이유(평문·불투명 터널·CONNECT 기록·연결 전 거절·검증 실패·읽지 못함)를 구별하지 않으면 오해 | [확인됨: 코드] |
| P10 | 낮음 | BMPString 깨짐, 키릴 동형 문자(사설 CA 경로) | [확인됨: e1] |
| P11 | 낮음 | 유효 기간이 GMT 글자, 화면의 다른 시각은 현지 시간 — epoch로 저장, 현지+UTC | [확인됨: e5] |
| P12 | 낮음 | 지문 표기 비교 혼란, CDN마다 지문 다름, 데이터로 링크 만들지 않음(U22) | [추측] |
| P13 | 낮음 | innerHTML·속성 조립·링크로 넣으면 XSS — textContent만, HTML 주체 사례 테스트 | [확인됨: e1·코드] |
| P14 | 낮음 | TLS 1.2 재협상으로 인증서가 바뀜(새 공격 아님, 실험 안 함) | [추측] |
| P15 | 정보 | 공개 CA로 통과했는지 사용자가 추가한 CA(upstreamCA)로 통과했는지 안 보임 | [확인됨: 코드] |

## 오탐
| # | 요약 |
|---|---|
| F1 | 주체가 빈 인증서(SAN만) — "(비어 있음)" 고정 문구 |
| F2 | BMPString 깨짐을 위장으로 오해 |
| F3 | 같은 사이트의 지문이 요청마다 다른 것은 정상(CDN·교체) — "바뀜" 경고 만들지 않음 |
| F4 | 성능: 요청마다 약 0.1~0.3ms |
| F5 | mkcert·사내 CA 발급자를 위험으로 오해 |
| F6 | 아주 큰 인증서는 기존대로 핸드셰이크 거절(SEC-8이 바꾸지 않음) |

## 결정 질문 (에이전트 추천 / Claude 추천)
| # | 질문 | 선택지 | 에이전트 | Claude |
|---|---|---|---|---|
| Q1 | 검증 실패(bad-certificate) 요청에도 인증서를 보일까 | (가) 성공만 (나) 실패도 경고와 함께 (다) 실패는 지문·만료만 | (가) | (가) |
| Q2 | SAN(인증서가 보증하는 도메인 목록)도 보일까 | (가) 네 칸만 (나) SAN도(길이 상한) | (나) | (나) |
| Q3 | 공개 CA인지 추가한 CA(upstreamCA)인지 표시 | (가) 안 함 (나) "추가한 CA로 통과" 한 줄 | (나) 또는 다음 단위 | (가) — 판정 코드가 새 공격면, SEC 보고서 결정 항목으로 |
| Q4 | 긴 글자 | (가) 칸마다 2,048자에서 자르고 "잘림", 비용 포함 (나) 원문, 비용만 | (가) | (가) |
| Q5 | 유효 기간 표기 | (가) 현지 + UTC (나) 현지만 | (가) | (가) |

## 범위 밖 (에이전트)
OCSP·CRL·CT·브라우저 불신 목록, 체인 표시·복원(P5), 지문 고정·바뀜 경고(F3), 불투명 터널의 인증서(TLS 1.3 암호화), P2의 원인 조사·업스트림 보고(피하기만 하고 회귀 테스트로), TLS 1.2 재협상(P14).

## 사용자 결정 (2026-11-10, "모두 추천대로" — Claude 추천 기준)
| # | 정한 것 |
|---|---|
| Q1 | (가) 검증에 성공한 연결만(secureConnect가 온 연결) |
| Q2 | (나) SAN도 보인다(길이 상한) — Q6의 네 칸에 하나 더 |
| Q3 | (가) 이번에는 표시하지 않음 → SEC 보고서 결정 항목(에이전트 추천과 다름) |
| Q4 | (가) 칸마다 2,048자에서 자르고 "잘림" 표시, 저장소 비용(costOf)에 포함 |
| Q5 | (가) 유효 기간은 epoch ms로 저장, 화면은 현지 시간 + UTC |
