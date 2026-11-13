# [CORE-2] 요청 방어 — 엄격한 해석·헤더 한도·루프·패닉 격리·거절도 기록        커밋: 231be30..(이 문서 커밋)

## 한 줄 요약
CORE-1의 중계가 이상한 요청과 이상한 응답을 만나도 안전하게 거절하도록 했습니다. 거절한 것도 창에 한 줄로 남습니다. chunked 업로드와 `Expect: 100-continue`처럼 정상인데 CORE-1에서 막히던 요청은 이제 됩니다.

## 실제로 해 보기
```
cargo build
target\debug\sumun.exe --port=18080
curl.exe -x http://127.0.0.1:18080 http://127.0.0.1:18080/          → 508 (자기 자신으로 도는 요청)
curl.exe -x http://127.0.0.1:18080 -H "Transfer-Encoding: chunked" -d hello http://example.com/   → 정상 중계
```
창에는 `GET http://127.0.0.1:18080/ loop`처럼 거절 이유가 보입니다.

## 무엇이 달라졌나 (보안 용어 없이)
- **애매한 요청은 거절(400)**: 본문 길이를 두 번 적거나, 길이와 chunked를 함께 쓰거나, 줄바꿈이 표준과 다른 요청. 프록시와 목적지가 "요청이 어디서 끝나는지"를 서로 다르게 읽으면 요청 하나 안에 다른 요청을 몰래 숨길 수 있어서입니다(사례 C6).
- **헤더가 너무 크면 431**: 받는 요청은 헤더 100개·64KiB까지(결정 Q10). 목적지 응답은 헤더 1,000개까지 받고, 넘으면 502입니다.
- **루프는 508**: 프록시 주소를 목적지로 주거나, 이미 sumun을 지난 요청(`Via: 1.1 sumun`)이면 다시 중계하지 않습니다. 요청 하나에 기록 하나입니다(C4).
- **목적지에 가는 Host는 주소창의 호스트**로 바꿉니다. `Connection:`에 적힌 헤더는 목적지에 넘기지 않습니다(C7).
- **응답은 다시 써서 보냅니다**: 클라이언트에 `Connection: close`를 붙이고, 길이(Content-Length)만큼만 보냅니다. 목적지가 길이보다 많이 보내도 남는 바이트는 버립니다. 그래서 나쁜 사이트의 응답이 다른 사이트의 응답으로 섞이지 않습니다(C5).
- **패닉 격리**: 연결 하나에서 프로그램 오류가 나도 그 연결만 닫히고 앱은 계속 돕니다. 기록에는 `internal`이 남습니다. 오류 메시지 대신 고정 문구 한 줄만 출력하므로 쿠키 같은 헤더 값이 로그로 새지 않습니다(Q12·C30).
- **거절도 기록합니다**(Q11): `bad-request`·`headers-too-large`·`loop`·`unreachable`·`bad-response`·`internal`.

## 흐름
```
 curl ──(-x 127.0.0.1:P)──▶ relay.rs handle()
   1. 머리 읽기 (http1::parse_request) ── 100개·64KiB 넘음 → 431 headers-too-large / 해석 불가 → 400 bad-request
   2. 맨 LF·http:// 아님·몸 길이 애매 (request_body) → 400 bad-request
   3. Via에 sumun, 또는 목적지가 자기 포트 → 508 loop
   4. 목적지 연결 (실패 502 unreachable)
   5. 보낼 머리: GET /path + Host: <URL 호스트> + (hop-by-hop·Connection에 적힌 것·Expect 뺌) + Via: 1.1 sumun + Connection: close
   6. Expect: 100-continue면 클라이언트에 "100 Continue" → 몸 (길이만큼 / chunked는 바이트 그대로, 끝 뒤는 버림)
   7. 응답 (parse_response): 1xx는 넘기고 계속, 101·애매한 길이·헤더 1,000개 넘음 → 502 bad-response
      최종 머리 = 원래 상태 줄 + 헤더(hop-by-hop 뺌) + Connection: close, 몸은 길이만큼
   8. FlowLog.push(메서드, URL, 상태 코드)  — 실측 창 줄: "GET http://127.0.0.1:31730/self loop"
```

## 확인한 것
| 예상 | 결과 |
|---|---|
| E470 새 테스트 24개가 구현 전(guard stub)에서 모두 단언 실패 | 일치 — 단언 실패 24·그 밖 패닉 0 [확인됨] |
| E471 회귀 8개는 구현 전에도 통과 | 일치 [확인됨] |
| E472 전체 `npm test` 실패 0, CORE 대기 3 | 일치 — Node 303(통과 300·대기 3), Rust 44 실패 0 [확인됨] |
| E473 실제 curl: chunked·Expect·HTTP/1.0 200, 루프 508, 70KB 헤더 431, 출력에 표식 없음, 창에 거절 줄 | 일치 — Expect 61ms, stdout·stderr 0바이트 [확인됨] |

## 알아 두실 것
- **브라우저가 요청마다 프록시 연결을 새로 엽니다**(연결 하나에 요청 하나). 로컬이라 느려지지는 않을 것으로 봅니다 [추측]. 응답 섞임을 구조적으로 막는 대신 고른 것이라 CORE 보고서 결정 항목에 올립니다.
- **머리를 해석하지 못한 요청은 메서드·주소를 모릅니다**. 그래서 창에 `  headers-too-large`처럼 이유만 보입니다(실측). 화면에서 어떻게 보일지는 APP에서 다룹니다.
- **chunked 몸이 중간에 틀리면** 머리는 이미 목적지에 간 뒤입니다. 목적지 연결을 닫고 클라이언트에는 400을 보냅니다. 목적지에는 끝나지 않은 요청 하나가 도착합니다.
- `Transfer-Encoding: gzip, chunked`처럼 여러 단계 인코딩한 업로드는 거절합니다(실제로는 드뭅니다 [추측]).
- 느린 연결과 응답 없는 목적지의 시간 제한, 연결 수 한도(C16)는 CORE-3에서 다룹니다. 지금은 읽기·쓰기가 30초 동안 멈추면 끊깁니다. 그래서 30초 넘게 아무것도 오지 않는 SSE 같은 연결은 끊길 수 있습니다.

## 먼저 볼 코드
- `src/core/relay.rs:183` — handle: 요청 하나를 검사·중계·기록하는 순서(1~6단계)
- `src/core/relay.rs:266` — relay_response: 1xx 넘김, 최종 머리 다시 쓰기, 길이만큼 보내기
- `src/core/relay.rs:172` — passed_sumun: Via로 루프 판정 / `is_self`(178행): 자기 포트 판정
- `src/core/relay.rs:54` — reject: 고정 오류 응답과 남은 입력 버리기
- `src/core/http1.rs:48` — parse_request: 64KiB·헤더 100개, 맨 LF 표시
- `src/core/http1.rs:110` — request_body: Content-Length 하나 또는 정확히 chunked
- `src/core/http1.rs:234` — copy_chunked: chunked 몸을 그대로 넘기며 끝을 찾음
- `src/core/http1.rs:135` — response_body: 응답 몸의 경계
- `src/core/guard.rs:14` — isolate / `install_panic_hook`(19행): 패닉 격리와 고정 문구
- `test/core/defense.rs:450` — every_odd_input_is_recorded_once_and_the_proxy_keeps_serving: 이상한 입력 6가지 뒤에도 정상
