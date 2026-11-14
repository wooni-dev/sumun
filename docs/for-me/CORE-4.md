# [CORE-4] 리바인딩 차단 — `localhost`·`*.localhost`는 프록시가 직접, 기록에 실제 연결 주소        커밋: 157f0a4..(이 문서 커밋)

## 한 줄 요약
공개 사이트 이름인데 내 PC나 사설망 주소로 풀리는 이름(예 `lvh.me` → 127.0.0.1)은 이제 **403으로 막습니다**(평문 HTTP·CONNECT 모두). `localhost`와 `app.localhost` 같은 이름은 OS에 묻지 않고 프록시가 직접 내 PC로 보내고, 127.0.0.1에만 열린 개발 서버도 더는 2초씩 기다리지 않습니다. 창의 줄에는 실제로 연결한 주소(`→ 127.0.0.1:3000`)나 막힌 이유 주소(`(127.0.0.1)`)가 붙습니다.

## 실제로 해 보기
```
cargo build
target\debug\sumun.exe --port=18080
curl.exe -x http://127.0.0.1:18080 http://lvh.me:3000/          → 403 (창: "GET http://lvh.me:3000/ rebind (127.0.0.1)")
curl.exe -x http://127.0.0.1:18080 http://app.localhost:3000/   → 개발 서버 응답 (창: "… 200 → 127.0.0.1:3000")
```

## 왜 막아야 했나 (쉬운 설명)
1. 나쁜 웹 페이지가 `http://lvh.me:3000/`을 불러오게 합니다. 이 이름은 인터넷의 DNS가 `127.0.0.1`(내 PC)로 답합니다.
2. 브라우저가 sumun을 거치면, 이름을 푸는 것은 sumun입니다. 그래서 sumun이 내 PC의 개발 서버(3000번)에 연결해 응답을 돌려줍니다.
3. 브라우저는 그 응답을 "lvh.me 사이트의 것"으로 보기 때문에, 나쁜 페이지가 내 개발 서버 내용을 읽을 수 있습니다.
4. 지금까지 sumun은 이것을 그대로 통과시켰습니다 [확인됨: 검토 에이전트 실험]. 이제는 "이름이 내부 주소로 풀리면" 연결하기 전에 막습니다.
- 직접 친 IP(`127.0.0.1`, `192.168.0.1`)와 `localhost`·`*.localhost`는 사용자가 내 PC를 뜻한 것이라 그대로 됩니다.

## 검토 에이전트가 찾은 것 (자세히는 `docs/ai/core4-cases.md`)
- **"localhost" 글자가 들어 있는지로 판정하면 뚫립니다**: `localhost.lvh.me`, `evil-localhost.lvh.me`도 127.0.0.1로 풀립니다 [확인됨]. 그래서 정확히 `localhost`이거나 `.localhost`로 끝나는 이름만 예외입니다.
- **127.0.0.1에만 열린 개발 서버를 `localhost`로 부르면 매번 약 2초 늦었습니다** [확인됨]. Windows가 ::1을 먼저 시도하고, 닫힌 포트 거절에 2초를 쓰기 때문입니다.
- **`0x7f000001` 같은 숫자 이름은 2.7초 기다린 뒤 실패했습니다** [확인됨]. curl·브라우저는 이런 주소를 보내기 전에 `127.0.0.1`로 바꾸므로 정상 사용자는 보내지 않습니다 [확인됨: curl].
- **이 PC는 IPv6 이름이 실제 DNS로 풀리지 않습니다** [확인됨]. 그래서 IPv6 범위는 테스트에서 해석 결과를 넣어(주입) 확인했습니다.

## 정하신 것 (L1~L14, "모두 추천대로")
| # | 정한 것 | 결과 |
|---|---|---|
| L1 | 막을 때 403 + 고정 문구(이름·주소 안 넣음) | `relay.rs` `REBIND`, `route` |
| L2 | 공개·내부가 섞여 풀리면 전부 막음 | `dest::decide` |
| L3 | 내부 주소 범위 = Node 버전 승인 범위, v4를 품은 v6는 품은 v4로 | `dest::is_internal`·`embedded_v4` |
| L4 | 이 PC 자신의 주소로 풀려도 막음 | `dest::interface_ips`(Windows, 30초마다 다시 읽음) |
| L5·L6 | 허용 이름 목록(settings.json)·깨졌을 때 막음 | **CORE-4b로 나눔** |
| L7 | `localhost`·`*.localhost`는 프록시가 직접 ::1·127.0.0.1로 | `dest::parse_host` → `Host::Local` |
| L8 | ::1 먼저, 0.25초 뒤 127.0.0.1도 함께, 먼저 붙은 쪽 | `dest::connect_staggered` |
| L9 | 숫자처럼 생긴 이름은 바로 400 | `dest::parse_host` |
| L10 | 이름 해석도 연결 합계 10초 안 | `dest::resolve_within` |
| L11 | 기록에 실제 연결 주소 + 막힌 주소 | `flow.rs` `addr`·`blocked`, `ui/main.js` `text` |
| L12 | `0.0.0.0`·`::`·멀티캐스트·브로드캐스트 IP는 바로 400 | `dest::parse_host` |
| L13 | 평문 URL 호스트도 CONNECT와 같은 글자 규칙 | `relay.rs` `plain_request` |
| L14 | 루프(508)를 리바인딩(403)보다 먼저 | `relay.rs` `route` |

## 흐름 (평문·CONNECT 공용)
```
 curl ──GET http://lvh.me:53747/rebind──▶ relay.rs plain_request()
   1. 호스트 모양: dest::parse_host("lvh.me") → Name("lvh.me")       (숫자 이름·이상한 글자면 400)
   2. route(): Via에 sumun? → 508
   3. dest::decide: 해석기 한 번(10초 안) → [127.0.0.1] → 내부 주소 → Rebind(127.0.0.1)
   4. 자기 포트면 508, 아니면 403 "내부 주소로 풀리는 이름이라 막았습니다"
   5. 창: "GET http://lvh.me:53747/rebind rebind (127.0.0.1)"                    (실측 값)

 curl ──GET http://app.localhost:53747/dev──▶
   1. parse_host → Local (해석기를 부르지 않음)
   2. decide → [::1]:53747, 127.0.0.1:53747
   3. connect_staggered: ::1 시도 → 0.25초 뒤 127.0.0.1도 → 127.0.0.1이 먼저 붙음
   4. 창: "GET http://app.localhost:53747/dev 200 → 127.0.0.1:53747"            (실측 값)
```

## 확인한 것
| 예상 | 결과 |
|---|---|
| E479 새 테스트 23개가 구현 전(stub)에서 모두 실패 | 일치 — Rust 단언 22·그 밖 패닉 0, Node AssertionError 1 [확인됨] |
| E480 회귀 2개는 구현 전에도 통과 | 일치 [확인됨] |
| E481 전체 `npm test` 실패 0, CORE 대기 3·그중 실패 1, 그 실패가 리바인딩이 아님 | 일치 — 398개(Rust 93) 실패 0, 종료 코드 0, 남은 실패는 기록 멈춤 버튼(CORE-5) [확인됨] |
| E482 실제 curl: lvh.me 403·연결 0, CONNECT 403, app.localhost 200·주소, localhost 1초 안, 숫자 이름 400 | 일치 — 각각 73ms·77ms·360ms·327ms·5ms [확인됨] |
| E483 [탐색] `localhost` 10번 | 127.0.0.1에만 열린 서버 333~387ms, ::1에만 37~79ms [확인됨] |

## 알아 두실 것
- **CORE-4b가 끝날 때까지 hosts 파일 이름·`lvh.me`류를 쓰는 정상 개발 환경도 막힙니다**(예: `myapp.test` → 127.0.0.1). 허용 이름 목록은 CORE-4b에서 만듭니다.
- **127.0.0.1에만 열린 서버는 이제 약 0.33초**입니다(2초에서). 0.25초를 기다린 뒤 127.0.0.1을 시도하기 때문이며, 둘 다 열려 있으면 늘 ::1 쪽이 받습니다.
- **결정 표와 다르게 둔 순서 하나**: L14 표는 "Via 508 → 모양 400" 순서였지만, 모양을 해석하지 못하면 Via를 볼 대상도 없어 지금처럼 모양(400)을 먼저 봅니다. 둘 다 막는 것은 같습니다. CORE 보고서 결정 항목에 올립니다.
- **이 PC 인터페이스 주소 읽기는 Windows만** 했습니다(Mac은 MAC 단계).
- 이름 해석은 중간에 끊을 수 없어 시간이 지나도 해석 스레드가 남을 수 있습니다. 동시에 64개까지만 두고 넘으면 바로 502입니다.
- 허용 설정 사례(B12·B13·B15)를 CORE-4b로 옮겼습니다. CORE 보고서 결정 항목에 올립니다(O28).

## 먼저 볼 코드
- `src/core/relay.rs:323` — route: 평문·CONNECT 공용 순서(Via 508 → 판정 → 자기 포트 508 → 리바인딩 403 → 연결)
- `src/core/dest.rs:101` — parse_host: 호스트 글자 → IP 글자·localhost·보통 이름, 숫자 이름·이상한 글자는 None(400)
- `src/core/dest.rs:157` — is_internal: 내부 주소 범위 / `embedded_v4`(145행): v6 안에 품은 v4
- `src/core/dest.rs:214` — decide: 해석은 한 번, 하나라도 내부·이 PC 주소면 Rebind
- `src/core/dest.rs:235` — connect_staggered: 0.25초 간격으로 겹쳐 연결, 먼저 붙은 쪽
- `src/core/dest.rs:186` — resolve_within: 해석을 별도 스레드에서 마감까지만 기다림(64개 상한)
- `src/core/dest.rs:277` — interface_ips: Windows 인터페이스 주소(GetAdaptersAddresses)
- `src/core/relay.rs:373` — connect_tunnel: CONNECT 줄에 연결 주소·막힌 주소 채우기 / `plain_request`(421행)
- `src/core/flow.rs:60` — push_with: 연결 주소·막힌 주소와 함께 기록 / `set_addr`(104행)·`set_blocked`(109행)
- `ui/main.js:11` — text: 줄 글자에 ` → 주소`, ` (막힌 주소)`
