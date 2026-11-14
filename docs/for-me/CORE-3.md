# [CORE-3] CONNECT 터널 — 시작 때 한 줄, 끝날 때 같은 줄에 크기·시간, 연결 수·시간 한도        커밋: e74db80..(이 문서 커밋)

## 한 줄 요약
이제 HTTPS 사이트로 가는 연결(CONNECT 터널)이 됩니다. 내용은 복호화하지 않고 "어디로, 얼마나, 얼마 동안"만 기록합니다. 줄은 연결을 시작할 때 바로 생기고, 끝나면 같은 줄에 `↑보낸 양 ↓받은 양 걸린 시간`이 채워집니다. 연결을 잔뜩 열거나 조금씩 끌어서 앱을 붙잡는 공격에는 한도를 두었습니다.

## 실제로 해 보기
```
cargo build
target\debug\sumun.exe --port=18080
curl.exe -p -x http://127.0.0.1:18080 http://example.com/       (-p: CONNECT로 터널을 연 뒤 그 안에서 요청)
curl.exe -x http://127.0.0.1:18080 https://example.com/         (HTTPS는 원래 CONNECT로 간다)
```
창에 `CONNECT example.com:443 200`이 바로 생기고, 끝나면 `↑…B ↓…B …ms`가 붙습니다.

## 검토 에이전트가 찾은 것 (자세히는 `docs/ai/core3-cases.md`)
- **CONNECT 요청과 HTTPS 첫 인사(ClientHello)가 한 번에 도착합니다** [확인됨]. 그래서 머리 뒤에 남은 바이트를 버리지 않고 먼저 목적지로 보냅니다.
- **한쪽이 "보낼 것 다 보냈다"(half-close)고 할 때 양쪽을 다 닫으면 응답이 사라집니다** [확인됨]. 그래서 상대 쪽 쓰기만 닫습니다.
- **해석기는 `<svg…>:443`, `127.1:443` 같은 이상한 대상도 통과시킵니다** [확인됨]. 그래서 `호스트:포트` 모양만 받습니다(K7).
- **지금까지는 머리를 1바이트씩 끌면 연결을 끝없이 붙잡을 수 있었습니다** [코드 읽음]. 그래서 머리 총 시간 한도를 두었습니다.
- **스레드를 만들지 못하면 받기가 멈추는데 창은 "켜짐"으로 남을 수 있었습니다** [문서]. 그래서 연결 수 한도를 두고, 스레드를 만들지 못해도 멈추지 않게 했습니다.

## 정하신 것 (K1~K8, "모두 추천대로")
| # | 정한 것 | 결과 |
|---|---|---|
| K1 | 동시 연결 1,000개, 넘으면 바로 503 + 기록 `busy` | `relay.rs` `Limits`·`accept_loop`·`busy` |
| K2 | 요청 머리 총 30초(408), 목적지 연결 합계 10초(502), 평문 응답 머리 5분(504) | `read_head`·`connect_within`·`relay_response` |
| K3 | CONNECT는 모든 포트, 자기 자신만 508 | `connect_tunnel` |
| K4 | 크기 = 200 뒤에 오간 바이트, 보낸 것·받은 것 따로 | `tunnel::pipe` |
| K5 | 조용한 터널은 끊지 않고 TCP keepalive(60초 뒤부터 10초 간격 확인) | `relay::tune` |
| K6 | 끝날 때 같은 줄에 크기·시간 | `flow.rs` `changed_since`, `ui/main.js` `draw` |
| K7 | CONNECT 대상은 `호스트:포트`만 | `tunnel::parse_authority` |
| K8 | 역압(한쪽이 안 읽을 때)의 터널 부분을 CORE-3에서 확인 | `test/core/limits.rs` 역압 테스트 |

## 흐름
```
 curl -p ──CONNECT 127.0.0.1:D (+ 같은 패킷의 첫 바이트)──▶ relay.rs handle()
   1. 머리를 30초 안에 (못 받으면 408 timeout, 아무것도 안 보냈으면 기록 없이 닫음)
   2. connect_tunnel: 대상 모양 확인(K7, 아니면 400)
   3. FlowLog.start  → 창: "CONNECT 127.0.0.1:D "            ← 연결 전에 줄이 생김(T6)
   4. Via·자기 포트 → 508 loop / 연결 10초 안 → 실패면 같은 줄에 unreachable·502
   5. "HTTP/1.1 200 Connection Established" → 같은 줄 "… 200"
   6. tunnel::pipe: 남은 첫 바이트 먼저 → 양방향 복사(half-close·RST 처리), 시간 제한 없음 + keepalive
   7. FlowLog.set_size → 창: "CONNECT 127.0.0.1:50119 200 ↑93B ↓129B 9ms"   (실측 값)
```

## 확인한 것
| 예상 | 결과 |
|---|---|
| E474 새 테스트 23개가 구현 전(stub)에서 모두 실패 | 일치 — Rust 단언 22·그 밖 패닉 0, Node AssertionError 1 [확인됨] |
| E475 회귀 3개는 구현 전에도 통과 | 일치 [확인됨] |
| E476 전체 `npm test` 실패 0, CORE 대기 3·그중 실패 1 | 일치 — Node 304(통과 301·대기 3), Rust 69 실패 0, 종료 코드 0 [확인됨] |
| E477 실제 curl `-p`: 200·창 같은 줄에 크기, 자기 자신 508 | 일치 [확인됨] |
| E478 [탐색] 127.0.0.1에만 열린 서버를 `localhost`로 | 2063ms (CORE-4에서 다룸) [확인됨] |

## 알아 두실 것
- **사례와 다르게 정한 것 하나**: 한 바이트도 보내지 않고 30초가 지난 연결은 **기록 없이** 닫습니다(사례 T13은 기록을 요구). 브라우저가 미리 열어 두고 안 쓰는 프록시 연결이 창에 "timeout" 줄로 쌓일 것 같아서입니다 [추측]. CORE 보고서 결정 항목에 올립니다.
- **CORE-5 배정을 하나 가져왔습니다**(K8 역압의 터널 부분). CORE 보고서 결정 항목에 올립니다(O28).
- **`localhost`로 부르면 2초 늦을 수 있습니다**: 개발 서버가 127.0.0.1에만 열려 있으면 Windows가 ::1을 먼저 시도하다 거절당하기까지 약 2초 걸립니다 [확인됨]. CORE-4(실제 연결 주소 기록·연결 순서)에서 다룹니다.
- 평문 응답의 몸(머리 뒤)과 터널은 시간 제한 없이 둡니다. 상대가 사라진 연결은 keepalive가 1~2분 안에 정리합니다 [추측: 60초 + 10초 간격 × 재시도 횟수(Windows 기본)].
- 창은 기록이 "바뀐 것"도 받아 같은 줄을 고칩니다. 앱 명령 이름(`flows_since`)과 권한 목록은 그대로입니다.

## 먼저 볼 코드
- `src/core/relay.rs:339` — connect_tunnel: CONNECT 한 건의 순서(모양 확인 → 줄 시작 → 루프 → 연결 → 200 → 터널 → 크기)
- `src/core/relay.rs:83` — accept_loop: 연결 수 한도, 스레드를 못 만들 때도 멈추지 않음 / `busy`(115행): 503
- `src/core/relay.rs:186` — read_head: 머리 총 시간(408, 아무것도 안 보낸 연결은 기록 없이)
- `src/core/relay.rs:296` — connect_within: 주소 여러 개 합계 시간 안에서만 연결
- `src/core/relay.rs:448` — relay_response: 응답 머리 대기 한도(504), 머리 뒤는 시간 제한 없음
- `src/core/relay.rs:34` — Limits: 결정 값(1,000 / 30초 / 10초 / 5분) / `tune`(52행): keepalive
- `src/core/tunnel.rs:34` — parse_authority: CONNECT 대상 모양
- `src/core/tunnel.rs:77` — pipe: 첫 바이트 먼저, 양방향 복사 / `copy_dir`(57행): half-close와 RST 처리
- `src/core/flow.rs:90` — changed_since: 새 줄과 바뀐 줄 / `set_size`(81행)
- `ui/main.js:16` — draw: 같은 id의 줄은 글자만 바꿈
- `test/core/tunnel.rs:335` — row_appears_before_the_connection_completes_and_the_same_row_gets_the_failure: 연결 전에 줄, 같은 줄에 실패
