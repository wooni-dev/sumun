# 설계 지도

새 목표(2026-11-13, Rust + Tauri 설치형 프로그램 + 위젯)로 다시 만든다. 모든 내용은 구현하고 실측하기 전까지 [추측]이다.
멈추는 기준: 기능마다 5개 질문(진입점 / 거치는 모듈 / 입출력 / 공유 부분 / 외부 의존)에 답할 수 있으면 된다.
Node 버전의 지도는 태그 `node-final`의 이 파일에 있다.

## 전체 흐름 (초안 [추측] — CORE 첫 작은 단위에서 확인)

```
 브라우저/curl ──(프록시 설정: 127.0.0.1:8080)──▶ [core: 프록시] ──▶ 실제 서버
                                                     │
                       HTTP: 요청·응답 기록           │  HTTPS(CONNECT): 사이트·포트를 시작 때,
                                                     │  크기·시간을 끝날 때 기록(복호화 없음)
                                                     ▼
                                               [core: 저장소] (상한·필터)
                                                     │ 새 기록 이벤트 (Tauri 이벤트)
                         ┌───────────────────────────┼──────────────────────────┐
                         ▼                           ▼                          ▼
                  [app] 큰 창                 [wid] 작은 창              [wid] 트레이 아이콘
                  목록·상세·필터              최근 요청                  켜기·끄기·건수
```

## 모듈 (CORE-1부터 [확인됨: 테스트·실측])
| 파일 | 역할 | 주의 |
|---|---|---|
| `Cargo.toml` | 패키지 `sumun` = lib(코어, `src/lib.rs`) + bin(앱, `src/main.rs`) + 테스트 묶음 `sumun_tests` | 코어(lib)는 Tauri를 쓰지 않는다 — Rust 테스트 묶음이 Tauri를 링크하지 않게 |
| `build.rs` | tauri-build. 창이 부를 수 있는 앱 명령 목록(`proxy_state`, `flows_since`, [CORE-5] `set_paused`, `paused`) | 명령을 더하면 여기와 `capabilities/default.json` 둘 다 |
| `tauri.conf.json` | 화면 폴더 `ui`, CSP, `withGlobalTauri` false, `devUrl` 없음 | `devUrl`을 넣으면 개발 빌드가 그 주소를 띄운다(core1-cases W1) |
| `capabilities/default.json` | 창 `main`의 권한: 앱 명령 네 개만(CORE-5 V1 — 집합을 core5-app.test.ts가 본다) | `core:default`를 넣지 않는다(사용자 경로·임의 이벤트, R3) |
| `src/core/port.rs` | `parse_port`·`port_from_args`: 십진 1~65535, 기본 8080, `--port=P`·`--port P` | |
| `src/core/listen.rs` | `bind_both`: [::1] 먼저, 다음 127.0.0.1, 하나라도 실패하면 둘 다 닫음 | SO_REUSEADDR를 켜지 않는다(W9) |
| `src/core/flow.rs` | `Flow`(id·rev·메서드·URL·상태 코드·실패 이유·up·down·ms·addr·blocked), `FlowLog`(push·push_with·start·set_result·set_addr·set_blocked·set_size·since·changed_since) | rev는 바뀔 때마다 새 번호 — 창은 `changed_since`로 바뀐 줄도 받는다(K6). 상한 없음 — CORE-5c `retention.rs`. [CORE-4b] `allowed`·`set_allowed`. [CORE-5] `set_paused`·`paused`: 멈춘 동안 새 줄을 만드는 push·push_with·start는 id 0(줄 없음), 기존 줄 갱신은 그대로(N1 시작 시점 기준), 멈춤은 같은 잠금 안 [CORE-5b] `local`(프록시가 보낸 코드 — N10)·`set_local`, `query(필터, after_rev, 줄, 바이트)`: 참조만 모아 rev 순으로 잘라 복사(V12), 창 상한 `WINDOW_ROWS` 500·`WINDOW_BYTES` 4MiB(N15) [CORE-5c] 요약 `req_size`·`resp_size`·`req_cut`·`resp_cut`, 상세 `Detail`(요청·응답 헤더 받은 그대로, 본문 `Body`) — `details` 맵, `set_req_headers`(연결한 요청만 상세가 생김 — R2)·`add/end_*_body`(요약은 끝날 때 rev 한 번)·`detail`. Detail은 Debug 없음(C30). 전체 크기 상한은 CORE-5d [CORE-5d] `flows`는 `VecDeque`, 줄을 더하거나 글자 칸·헤더·본문이 늘 때마다 비용을 고치고 `trim`(id 순, 상세와 함께 — N16·V10), `with_budget`·`bytes`·`evicted`·`len` |
| `src/core/filter.rs` | [CORE-5b] `Filter::new(호스트, 메서드들, 상태들)`·`matches`: 호스트(앞뒤 공백 뗌·소문자·끝 점·`*.x`는 아래만·IP는 값 비교·포트 무시), 메서드 대소문자 무시, 상태는 `status` 또는 `local`, AND, 빈 필터 = 전부 | Rust API만 — 창 명령·입력 화면은 APP(그때 사례를 다시 받음). 입력 상한 P2(호스트 255자, 목록 32개, 상태 100~599) |
| `src/core/relay.rs` | `serve`: 연결마다 스레드(`guard::isolate`로 감쌈), absolute-form `http://`만, Host는 URL 호스트로, hop-by-hop·Connection에 적힌 헤더 제거, Via·Connection: close(양쪽), 루프 508(Via의 sumun·자기 포트), Expect 100, 응답 머리를 다시 써서 보냄(1xx 넘김·CL만큼), 고정 text/plain 오류(400·417·431·502·508) | 연결 하나에 요청 하나(keep-alive 없음 — C5·C6). 오류 뒤 `reject`가 나머지를 최대 0.5초 버린다(RST 방지). [CORE-3] `Limits`(기본 1,000 / 머리 30초 / 연결 10초 / 응답 머리 5분 — K1·K2, 503·408·502·504), `serve_with`, `tune`(keepalive), `connect_within`(평문·CONNECT 공용), `connect_tunnel`(연결 전에 기록 → 508 → 200 → `tunnel::pipe` → 크기). 한 바이트도 안 보낸 연결은 기록 없이 닫는다. [CORE-4] `route`(평문·CONNECT 공용: Via 508 → `dest::decide` → 자기 포트 508 → 리바인딩 403 `rebind` → `dest::connect_staggered`), 평문 호스트도 `dest::parse_host`(400), `serve_net`(해석기 주입 — Rust API로만), 기록에 연결 주소·막힌 주소. [CORE-4b] `serve_full`(허용 목록), `route`가 Allowed도 목록 전체의 자기 포트 508 뒤 연결, `record`로 허용 표시. [CORE-5] 평문도 머리를 받자마자 `start`로 줄을 만들고 거절·연결 주소·허용·응답 머리의 상태를 같은 줄에(N2 — SSE가 열린 동안에도 200 줄), `record` 지움 [CORE-5b] 고정 응답을 실제로 보내는 곳마다 `set_local`(503은 보낼 때만) [CORE-5c] 연결한 평문 요청의 헤더·몸을 담음: `copy_exact`·`copy_to_end`가 넘긴 조각을 `keep`으로, 요청 chunked는 `copy_chunked` 데이터 콜백, 응답 chunked는 `capture::Chunks`로 푼 데이터(중계는 받은 그대로) [APP-6] `route(…, cross)`: 평문은 `origin::foreign` 결과, CONNECT는 false. v4를 품은 v6 리터럴(내부) → 403 `private-net`, cross이고 판정한 실제 주소에 내부가 있으면 연결 전 403 `private-net`(막힌 주소 = 그 IP). 순서: Via 루프 → v6 품은 v4 → 판정(리바인딩 먼저) → 자기 포트 → private-net → 연결 |
| `src/core/origin.rs` | [APP-6] `foreign`(Origin → 없으면 Referer를 http(s) URL로, 로컬 출처 = 루프백·`localhost`·이 PC 주소·목적지와 같은 호스트·`crossSiteAllow`, 출처 없으면 `Sec-Fetch-Site: cross-site`만, 같은 머리 둘 이상·모르는 값은 막는 쪽, GET 최상위 문서 이동은 예외), `embedded_internal`(매핑·호환·NAT64), `origin_key`·`exact_origin_key` | 사설 IP 요청에는 Chrome이 Sec-Fetch를 붙이지 않는다 [확인됨] — 출처 머리가 없는 no-referrer GET은 막을 수 없음(app6-cases V2). 출처 글자는 기록하지 않는다 |
| `src/core/capture.rs` | [CORE-5c] `Body`(앞 `BODY_KEEP` 1MiB 보관·전체 수·잘림·미완·해석 못함), `Chunks`(chunked 점진 해석 — 데이터만, 확장·트레일러 뗌, 틀리면 bad) | 중계와 떨어진 순수 코드. Debug 없음(C30). 압축은 풀지 않는다(N5) [CORE-6] `push`는 2배까지·1MiB 넘지 않게 `reserve_exact`, `finish`는 `shrink_to_fit`(끝날 때 flow.rs가 부름) |
| `src/core/dest.rs` | [CORE-4] `parse_host`(IP 글자·`localhost`/`*.localhost`·보통 이름, 숫자 이름·쓸모없는 IP·이상한 글자는 None — L7·L9·L12·L13), `is_internal`(L3, 품은 v4로), `Net`(해석기·인터페이스 주소, `system()`), `decide`(해석 한 번, 내부·이 PC 주소면 Rebind — L2·L4·B5), `connect_staggered`(0.25초 간격 — L8) | 해석은 별도 스레드에서 마감까지만(L10, 동시 64개). 인터페이스 주소는 Windows GetAdaptersAddresses(30초 캐시) — Mac은 빈 목록(MAC). 허용 이름 목록은 CORE-4b. [CORE-4b] `decide_with`(허용 목록 이름은 Allowed, 쓸모없는 주소면 Rebind — M6·M7), `Decision::Allowed` |
| `src/core/allow.rs` | [CORE-4b] `Allow::parse`(BOM 뗌·UTF-8·JSON `allow` 문자열 배열, 모르는 키 무시·같은 키 두 번 거절, 항목 하나라도 틀리면 전체 거절 — 항목 규칙은 `dest::parse_host`), `Allow::matches`(정확한 이름, `*.x`는 x 아래만), `Settings::load`(LOCALAPPDATA가 드라이브 문자 경로일 때만, 64KiB까지), `status`(고정 문구) | 앱 시작 때 한 번만 읽고 쓰지 않는다. 없음·읽지 못함은 빈 목록(막는 쪽). Mac 경로는 MAC. [APP-6] 선택 키 `crossSiteAllow`(정확한 출처만, 틀리면 파일 전체 읽지 못함) → `allows_origin`·`origin_count`, 상태 ` · 허용 출처 n개`(있을 때만) |
| `src/core/tunnel.rs` | `parse_authority`(CONNECT 대상 `호스트:포트`만, K7), `pipe`(첫 패킷 나머지 먼저, 방향마다 스레드, half-close, RST면 양쪽 닫음, 200 뒤 바이트 수) | 터널은 시간 제한 없음 + keepalive(K5). 16KiB 버퍼라 역압 때 메모리가 늘지 않는다 |
| `src/core/http1.rs` | 크레이트 안에서만: `parse_request`(64KiB·헤더 100, 맨 LF 표시), `request_body`(CL 하나 십진 1~19자리 / TE 정확히 chunked), `copy_chunked`(바이트 그대로, 끝 뒤는 버림), `parse_response`(256KiB·헤더 1,000), `response_body`(서로 다른 CL·CL+TE 거절) | 한도는 결정 Q10. 테스트는 `relay::serve`로 본다 |
| `src/core/guard.rs` | `isolate`(catch_unwind), `install_panic_hook`(고정 문구 `PANIC_REPORT`만), `set_report_sink` | 패닉 hook은 프로세스 전체 — 앱은 `run()` 맨 앞에서 건다 |
| `src/core/retention.rs` | [CORE-5d] `Budget`(기본 10,000건·256MiB — Q6), `row_cost`(줄 512B + 글자), `headers_cost`(헤더마다 이름·값 + 64B), `detail_cost` | 셈·지우기는 FlowLog가 잠금 안에서. CORE-T의 대기 파일 [CORE-6] 본문 비용은 길이가 아니라 용량(`capacity`) |
| `src/core/view.rs` | [APP-1] `DetailView`(헤더 이름 + 값 base64, 본문 base64 + total·cut·incomplete·unparsed), `view`, 표준 `base64` [APP-2] `DecodedView`(b64·total·outcome), `view_decoded` | 새 크레이트 없음. 가장 큰 기록 JSON ≤ 4MiB(X10), 풀어 보낸 것은 ≤ 7MiB |
| `src/core/webview_env.rs` | [APP-5] `remote_debugging(args)` — 공백으로 나눈 조각 중 대소문자 무시로 `--remote-debugging-port[=…]`·`--remote-debugging-pipe[=…]`가 있으면 참 | 판정만, 값은 내보내지 않음. 레지스트리 정책 경로는 보지 않음(미실측) |
| `test/app/_direct.mjs` | [APP-5] 테스트 도우미: 앱을 드라이버 없이 직접 켜고 CDP로 창을 다룸(`launchDirect`), 웹뷰 폴더는 테스트마다 임시(`WEBVIEW2_USER_DATA_FOLDER`) | 실제 사용자 웹뷰 폴더를 건드리지 않음 |
| `src/core/decode.rs` | [APP-2] `decompress(headers, body)` → `Decoded { bytes, outcome }` — gzip(머리 직접·꼬리 CRC·여러 멤버)·deflate(zlib 또는 날 것)·br(저수준 `BrotliDecompressStream`), Content-Encoding 뒤에서부터 최대 4단계 | 단계마다 결과 1MiB 상한(N5). outcome none·done·limit·truncated·error·unsupported. zstd는 넣지 않음(C 빌드). br 읽기 래퍼는 잘림과 형식 오류를 구별하지 못해 쓰지 않는다 |
| `src/app.rs` | `run`: 인자 → bind → 상태 문구 → 창(`on_navigation`은 `http://tauri.localhost`만) | 상태는 창을 만들기 전에 정한다(W10). [CORE-5] `set_paused(paused: bool)`·`paused` 명령, 멈춘 동안 `proxy_state` 뒤에 ` · 기록 멈춤` [CORE-5b] `flows_since` = `query(빈 필터, after, 500, 4MiB)` [CORE-5d] `proxy_state` 뒤 ` · 지운 기록 N건`(N14) [APP-1] `flow_detail(id)` → DetailView 또는 null [APP-2] `flow_detail(id, decode)` — `decode: true`일 때만 풂(명령 목록은 그대로) [APP-3] `flows_since(after, filter?)` — `FilterArgs{host, methods, statuses}`(빠진 칸 빈 값, 모르는 칸 거절)를 `Filter::new`로 다시 검사, 틀리면 고정 문구 `필터가 잘못됨` [APP-5] 시작 때 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`를 `webview_env::remote_debugging`으로 판정 → `proxy_state` 끝에 ` · ⚠ 원격 디버깅이 켜져 있음(…)`(값은 되비추지 않음). WebDriver 테스트 앱에도 붙는다(드라이버가 이 환경 변수로 넘김) — 상태 글자를 `===`로 비교하는 테스트를 만들지 말 것 |
| `ui/index.html`·`text.js`·`main.js`·`style.css` | 300ms마다 `__TAURI_INTERNALS__.invoke`로 상태·새·바뀐 기록(`flows_since(after=rev)`), 같은 id는 글자만 바꿈, 터널은 `↑B ↓B ms`, `textContent`로만 | `[data-proxy-state]`, `[data-flow]`, [CORE-5] `button[data-action="pause"]`(글자는 코어가 돌려준 상태로만)는 CORE-T·테스트가 읽는 계약 [CORE-5b] 500줄이 꽉 차서 오면 바로 이어 받음 [CORE-5c] 평문 줄 끝에 ` 요청 nB 응답 mB`, 잘리면 ` (잘림)`(R1) [CORE-5d] 창도 10,000줄까지(`trimRows` — 코어가 크기로 먼저 지운 줄은 남을 수 있음, S3) [APP-1] 두 칸(목록·`[data-detail]`), 줄 클릭 → 상세, 본문 `[data-detail-body]`(data-mode text·hex·none), 글자 64KiB·16진 4KiB 먼저 + `button[data-action="more"]`, 진행 중이면 1초에 1번 다시 [APP-2] Content-Encoding이 있으면 `button[data-action="decompress"][data-side]` → `[data-decoded-state]`·`pre[data-decoded]`, 복사 `button[data-action="copy"][data-copy=url·req-headers·…·resp-decoded]`(클릭 때만 writeText) → `[data-copy-state]`. base64는 `Uint8Array.fromBase64`(atob보다 약 90배 빠름). 숨은 문자는 소스에 `\uXXXX`로만 쓴다 [APP-3] 머리줄 `input[data-filter=host·method·status]`·`button[data-action="filter"]`·`[data-filter-state]`("필터 없음" / "필터: 호스트 … · 메서드 … · 상태 …" / "필터 적용 안 됨…"). `parseFilter`가 정규화(Unicode·IPv6는 `new URL('//이름/', location.origin)` — 화면 코드에 바깥 주소 글자를 두지 않는다, X14 정적 검사), 적용하면 처음부터 다시 받고 `gen`으로 옛 응답을 버림. 저장 안 함(Z11) [APP-4] `dropEvicted`: 상태 문구 ` · 지운 기록 N건`이 늘면 창에서 id ≤ N 줄을 지움 — 코어 id가 빈틈없이 늘고 오래된 줄부터 지운다는 `flow.rs` push_with·trim의 성질에 기댄다(바꾸면 창도 바꿔야 함). 고르던 줄이 지워지면 "상세 없음(오래돼서 지움)". 10,000줄은 줄마다 DOM 그대로(Z12, X19 회귀) [APP-5] `error == "rebind"` 줄에 `span[data-rebind-hint]` 고정 안내(설정 파일 경로 글자, 링크·버튼 없음 — Z15) [APP-6] `error == "private-net"` 줄에 `span[data-private-net-hint]` 고정 안내(`crossSiteAllow`) [APP-7] `text.js`(main.js보다 먼저 읽는 일반 스크립트, 전역 함수): `visible`·`hiddenCount`(X7 문자 집합 → `⟨U+XXXX⟩`, 본문은 탭·줄바꿈 그대로, 이모지 사이 ZWJ 그대로), `punyDecode`(RFC 3492 직접 + URL API로 되돌려 같을 때만), `hostNote`(` [유니코드 …]`·` [punycode …]`·` ⚠ 섞인 문자` — 라틴·키릴·그리스·아르메니아). 줄·상세 첫 줄·헤더·본문 글자에 적용, 줄에 `data-hidden=n`. 복사는 원래 글자 |

### 테스트 도구 (CORE-1)
- `test/core/_app.mjs`: 이번 빌드 실행 파일(R30), tauri-driver + msedgedriver(`%LOCALAPPDATA%\sumun-dev\msedgedriver.exe`, WebView2 버전과 같아야 함 — 지금 157.0.4341.46), 드라이버·네이티브 포트 무작위, 끝난 뒤 정리 확인. 앱 인자는 `--port=P` 한 덩어리(나눠 주면 msedgedriver가 바꿔 넘김).
- WebDriver 세션 중에는 웹뷰가 127.0.0.1 임의 포트에 원격 디버깅을 연다(테스트 때만 — core1-cases W6, 문서: 테스트 도는 동안 낯선 사이트를 열지 않는다).
- Edge·WebView2가 업데이트되면 msedgedriver도 같은 버전으로 다시 받아야 한다 [추측].

## 개발 방식 도구 (Node — 그대로 씀)
| 파일 | 역할 |
|---|---|
| `.claude/hooks/guard.mjs` | [INFRA-20] 진입 파일(settings.json이 실행, node 내장 모듈만): 본체를 자식으로 8초 제한·판정 표지로 실행, 깨지면 복구 모드(검사 파일 HEAD 복원·진단·멈춤 아니면 그 파일 편집·progress.md만). 이 파일이 깨지면 사용자가 되돌려야 한다 — 작게 유지 |
| `.claude/hooks/guard-core.mjs` | 도구 실행 전 검사 본체: 테스트 파일 수정·상태 폴더 쓰기·멈춤 장치·커밋 형식(규칙 C)·브랜치(규칙 D). `scripts/streak.mjs`·`commit-msg.mjs`만 import(테스트가 고정) |
| `.claude/hooks/verify-tests.mjs`, `commit-check.mjs`, `on-prompt.mjs` | 실행 뒤 테스트 파일 복구, 새 커밋 메시지 확인, "테스트 수정 허용" 입력(INFRA-22: 자동 턴 — 줄 머리 `<task-notification>`·`<agent-message` — 에서는 결정 없이 안내만) |
| `scripts/test.mjs`, `streak.mjs` | 테스트 실행기(junit 기록, 연속 실패 셈, 큰 단위 대기). [INFRA-17] Node와 Rust 결과를 합쳐 셈·last-run(`rust` 칸)에 넣는다. [INFRA-19] 대기 파일은 `src/`·`ui/`, 목적 나무의 그 큰 단위 아래 `대기 파일 P`와 같아야 하고(`waitFilesFromTree`) git 무시 대상이면 안 된다. 판정은 `bigUnitCheck` 하나(요약도 같은 함수), 인정 안 된 -T todo는 last-run `bigTodoRejected`·⛔ 출력, 그 실패가 있으면 종료 코드 1 [INFRA-21] 시작 때 last-run `running: true, full: false`를 먼저 쓴다. Node는 두 묶음: 병렬(`junit.xml`) → 따로(`junit-serial.xml`, `--test-concurrency=1`) → Rust. last-run `serial`(따로 묶음 파일 수)·`phaseMs`(묶음별 ms) |
| `scripts/node-plan.mjs` | [INFRA-21] `NODE_GLOBS`, `isSerial`(앱 도우미 `…/_app.mjs`·`…/_direct.mjs` import가 있으면 따로 묶음 — 글자 검사라 테스트 자료 글자에도 걸림, 피해는 시간뿐), `planNodeRuns`(대상 인자를 실제 파일로 펼침 — 대소문자·역슬래시·`./`·절대 경로는 목록 표기로, glob은 목록 안에서, 없는 파일·폴더·목록 밖·`-` 옵션은 문제), `runnerFailures`(고정 키 `node::targets`·`node::runner::<묶음>`), `redMissing`, `mergeStatus`, `isFull` | 새 앱 테스트는 앱 도우미를 import하면 저절로 따로 묶음. 앱을 띄우는 새 도우미를 만들면 이름을 `_app.mjs`·`_direct.mjs`로 하거나 `APP_HELPER`를 고친다 |
| `scripts/rust-tests.mjs` | [INFRA-17] Rust 테스트: `test/<폴더>/<이름>.rs` → 실행마다 묶음 `target/sumun-tests/harness.rs`, 정적 검사·환경 변수·설정 파일·Cargo 대상 검사, 고정 설정으로 `cargo nextest`, JUnit → 키 `test/…rs::이름` |
| `scripts/check-method.mjs`, `commit-msg.mjs` | PR·큰 단위 방식 검사, 커밋 메시지 형식 |
| `test/infra/` | 위 도구의 테스트 |

주의: Rust 테스트는 [INFRA-17]에서 연결했다 — Cargo 프로젝트는 저장소 루트, 루트 패키지에 `[[test]] name = "sumun_tests", path = "target/sumun-tests/harness.rs"`와 `autotests = false`가 있어야 한다(CORE에서 Cargo.toml을 만들 때).
check-method는 HEAD의 `docs/ai/progress.md`와 `docs/for-me/<ID>.md`를 읽는다 — 옛 노드 기록을 지우면 `test/infra`의 실제 이력 CLI 테스트가 깨진다(INFRA-15에서 확인).
