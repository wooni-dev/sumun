# [CORE-5c] 헤더·본문 담기 — 각 앞 1MiB, chunked는 푼 데이터, 압축은 그대로        커밋: 2a4bbb2..(이 문서 커밋)

## 한 줄 요약
이제 평문 HTTP 요청·응답의 **헤더와 본문**을 기록에 담습니다. 본문은 앞 **1MiB까지만** 보관하고 전체 크기는 따로 셉니다. 중계는 지금처럼 끝까지 전부 합니다. 창 목록 줄에는 크기만(` 요청 2097152B 응답 2B (잘림)`) 나오고, 헤더·본문 내용은 상세 화면(APP)에서 보게 됩니다.

## 실제로 해 보기 (실측 값)
```
curl.exe -x http://127.0.0.1:P --data-binary @2MiB.bin http://127.0.0.1:D/upload
  → 창: "POST http://127.0.0.1:57039/upload 200 → 127.0.0.1:57039 요청 2097152B 응답 2B (잘림)"
curl.exe -x http://127.0.0.1:P http://127.0.0.1:D/chunks        (목적지가 abc / defg / hij 세 청크로 보냄)
  → 창: "GET … 요청 0B 응답 10B"      ← 청크 크기 줄을 뺀 실제 데이터 10바이트
curl.exe -x http://127.0.0.1:P http://127.0.0.1:D/gzip           (gzip 응답, --compressed 없이)
  → curl이 받은 72바이트 = 목적지가 보낸 압축 바이트 그대로, 창: "… 응답 72B"
```

## 정한 규칙 (모두 추천대로 — `docs/ai/core5-cases.md`)
| 번호 | 규칙 |
|---|---|
| Q6 | 본문은 각 앞 **1MiB**까지 보관합니다. 정확히 1MiB면 "잘림"이 아니고, 1바이트라도 넘어야 잘림입니다. |
| N5 | 압축된 응답(gzip·br)은 **풀지 않고** 받은 바이트 그대로 저장합니다. 1.7KB가 풀면 1GB가 되는 압축 폭탄이 있어서입니다. 풀어 보기는 APP에서 1MiB까지만 합니다. |
| N6 | chunked 본문은 청크 크기 표시를 떼고 **실제 데이터만** 저장합니다. 모양이 틀린 응답도 중계는 그대로 하고 기록에 "해석 못함"만 표시합니다. |
| N12 | 창 목록에는 **크기만** 보냅니다. 헤더·본문 전체는 상세 화면(APP)에서 한 건씩 받습니다. 지금은 Rust 안에서만 꺼낼 수 있습니다. |
| N17 | 요청 헤더는 **브라우저가 보낸 그대로** 기록합니다(`Proxy-Authorization`·같은 이름 두 번·latin1 글자 포함). 메모리에만 두고 로그로 내보내지 않습니다. |
| R1 | 창 줄 끝에 ` 요청 nB 응답 mB`, 잘리면 ` (잘림)`. |
| R2 | sumun이 목적지로 **보내지 않은** 요청(리바인딩 403, 해석 불가 400 등)은 요청 본문을 담지 않습니다. |
- HEAD·204·304 응답은 "본문 없음"이고 잘림이 아닙니다. Content-Length보다 일찍 끊긴 응답은 받은 만큼과 "미완" 표시가 남습니다.
- SSE처럼 계속 열린 응답도 받은 몫이 바로 상세에 쌓입니다.

## 남은 일 (CORE-5d로 나눴습니다)
지금은 본문이 **한 건당** 1MiB로 막혀 있을 뿐, **전체** 기록 크기에는 아직 상한이 없습니다. CORE-5d에서 전체 256MiB·10,000건 상한, 오래된 것부터 지우기, 지운 건수 표시, 창에서 밀린 줄 지우기를 합니다. CORE 큰 단위 테스트가 기다리는 `src/core/retention.rs`도 5d에서 만듭니다.

## 흐름
```
 curl ─POST /upload (2MiB)─▶ plain_request
   1. log.start → 줄(결과 없음)       2. route → 연결 → set_addr
   3. set_req_headers(받은 그대로) — 여기서 상세가 생김(R2: 그 전에 거절되면 상세 없음)
   4. 몸을 넘기며 조각마다 add_req_body → Body.push(앞 1MiB 보관, 전체 수 셈)
   5. end_req_body → 목록 요약 req_size=2097152, req_cut=true (rev 한 번)
 목적지 ─응답─▶ relay_response
   6. set_resp_headers → 몸을 넘기며 add_resp_body (chunked면 Chunks로 푼 데이터만)
   7. end_resp_body(완료?, 해석 못함?) → resp_size
```

## 확인한 것
| 예상 | 결과 |
|---|---|
| E497 새 테스트 11개가 구현 전(stub)에서 모두 실패 | 일치 — Rust 단언 10·그 밖 패닉 0, Node AssertionError 1 [확인됨] |
| E498 전체 `npm test` 실패 0, CORE 대기 3·그중 실패 0 | 일치 — 450개(Rust 139), 종료 코드 0 [확인됨] |
| E499 실제 curl: 2MiB 업로드·chunked·gzip | 일치(셋 모두) [확인됨] |
| E500 [탐색] 64MiB 내려받기 | 앱을 거침 264ms, 직접 160ms(둘 다 67,108,864바이트) [확인됨] |

## 알아 두실 것
- 보안 사례는 새로 받지 않았습니다. CORE-5 때 받은 V5·V8·V13·V14를 그대로 썼습니다. 창 명령을 새로 만들지 않았기 때문입니다.
- 새 실제 앱 테스트는 정리할 때 서버를 먼저 닫게 썼습니다. CORE-5에서 정리 순서 때문에 테스트가 멈췄던 일을 피하려는 것입니다.
- 이번에는 테스트 수정이 없었습니다.

## 먼저 볼 코드
- `src/core/capture.rs:24` — Body::push: 앞 1MiB만 보관, 전체 수·잘림 / `BODY_KEEP`(6행)
- `src/core/capture.rs:92` — Chunks::feed: chunked 점진 해석(데이터만) / `chunk_size`(52행)
- `src/core/flow.rs:52` — Detail: 헤더·본문 / 75행 `details` 맵
- `src/core/flow.rs:215` — FlowLog::set_req_headers: 연결한 요청만 상세가 생김 / 244행 end_req_body, 256행 end_resp_body: 요약 채우기 / 269행 detail
- `src/core/relay.rs:490` — plain_request: 요청 헤더 담기 / 506행 요청 몸 조각 담기
- `src/core/relay.rs:580` — relay_response: chunked 응답이면 푼 데이터로 / 612행 응답 몸 끝
- `src/core/http1.rs:215` — Feed::copy: 넘긴 청크 데이터를 콜백으로
- `ui/main.js:37` — text: 줄 끝 크기·잘림
