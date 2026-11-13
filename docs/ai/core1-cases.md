# CORE-1 사례: 첫 Tauri 앱·두 주소 바인딩 (O10·O59: 새 공격면이라 새로 받음)

## 0. 작업자 재확인 (2026-11-13)
- 에이전트의 [확인됨] 실험을 작업자가 같은 스크립트로 다시 실행해 같은 결과를 봤다.
  - `node scripts/probe/core1-review/run-bind.mjs all` → H1~H7·Z1·B1~B3·P1이 아래 표와 같다(H5 남의 REUSE bind 성공, Z1 `:0`이면 두 주소가 다른 포트, B1 한쪽만 열린 사이 연결 성립 뒤 10054).
  - `node scripts/probe/core1-review/run-tauri.mjs V1 V2 V3 V4 V5` → V1 onerror·인라인·eval 실행, `plugin:path|resolve_directory` → `C:\Users\wooni\OneDrive\문서`, 외부 서버에 `/fetch-from-app` 도착 / V2 eval 차단·외부 요청 없음·외부 이동은 성공·외부 페이지 invoke 거부 / V3 capability 없이 core 명령 거부, 앱 명령(report)은 호출됨 / V4 devUrl의 [::1] 가짜 페이지가 `invoke=ok` / V5 msedgewebview2가 127.0.0.1:31986 LISTEN, `/json/list`가 인증 없이 페이지 목록.
- 해결안은 에이전트에게 알려 주지 않았다. 준 것: 목표 문서, CLAUDE.md 보안 규칙, core-cases.md, CORE-T 테스트, CORE-1이 만들 것의 기능 설명.

## 1. 머리 (에이전트)
- 출처: 2026-11-13, 별도 컨텍스트. 읽은 것: purpose-tree.md, CLAUDE.md 보안 규칙, core-cases.md, test/core/CORE-T.test.ts, tauri 2.12.5 core 권한 문서, mio 1.2.0 listener.rs, tauri-driver 소스(GitHub dev의 server.rs·cli.rs·webdriver.rs). 읽지 않음: progress.md, docs/for-me/, method-feedback.md, 커밋 메시지.
- 실험: `%TEMP%\sumun-core1-review\` 아래 별도 크레이트(std + ws2_32 FFI, tauri 2.12.5 + tauri-build 2.7.4 작은 앱)에서 cargo build/run만. 127.0.0.1·::1만. WebView2 데이터는 `%TEMP%\sumun-core1-review\wv-*`. 띄운 프로세스는 모두 종료. 설정 변경·관리자 권한·도구 설치 없음.
- 환경: tauri-driver·msedgedriver 없음(그래서 W6은 소스 읽기 판단).

## 2. 실험 표
| 스크립트 | 명령 | 결과 [확인됨] |
|---|---|---|
| `scripts/probe/core1-review/run-bind.mjs` + `bind/src/main.rs` | `node scripts/probe/core1-review/run-bind.mjs all` | H1·H2: 우리가 옵션 없이 bind → 남의 SO_REUSEADDR bind는 10013 실패. H3: 남이 옵션 없이 → 10048. H4: 우리 SO_EXCLUSIVEADDRUSE → 남 10013. **H5: 우리가 SO_REUSEADDR를 켜면 남의 SO_REUSEADDR bind 성공.** H6: 우리 REUSE·남 옵션 없음 → 10048. H7: 남이 REUSE로 먼저 → 우리 std bind 10048. **Z1: `127.0.0.1:0`과 `[::1]:0`은 서로 다른 포트.** **B1: 남이 [::1]:P를 잡은 채 우리가 127.0.0.1:P를 먼저 열면 ::1 실패, 그 사이 127.0.0.1:P 연결이 성립했다가 닫을 때 10054.** B2: ::1 먼저 시도해 실패하면 127.0.0.1 연결 불가. P1: `"+8080"`·`"08080"` → 8080, `"0"` → 0, `"65536"`·`"-1"`·공백·`0x1f90`·전각·아랍 숫자·`""`·`1e3` → Err. mio 주석: Windows에서는 SO_REUSEADDR를 일부러 켜지 않는다. |
| `scripts/probe/core1-review/run-tauri.mjs` + `tapp/` | `node scripts/probe/core1-review/run-tauri.mjs V1 V2 V3 V4 V5` | V1(`csp: null`, `core:default`): 출처 `http://tauri.localhost`, `__TAURI__` 없음. **innerHTML onerror·인라인 스크립트·eval 실행되어 앱 명령 호출.** event emit·window title·app version·**path resolve_directory(사용자 경로)** 허용, set_title·close·create_webview_window 거부. **fetch·img가 외부 서버에 도착.** window.open null. **외부 이동 성공**, 외부 페이지의 invoke·set_title 거부. 앱 프로세스 LISTEN 0. V2(CSP `default-src 'self'; script-src 'self'; connect-src ipc: http://ipc.localhost; img-src 'self'`): onerror·인라인 안 됨, eval EvalError, **외부 요청 0**, CSP는 응답 헤더로, IPC 정상, 외부 이동은 여전히 성공·외부 invoke 거부. V3(CSP, capability 없음): core 명령 모두 거부, **앱 명령은 capability 없이 호출됨.** V4(`build.devUrl = http://localhost:31987`, 일반 cargo build): **창이 devUrl을 띄움, [::1]에 연 남의 페이지가 invoke 성공, 앱 CSP 미적용.** V5(V2 + `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=31986`): msedgewebview2가 127.0.0.1:31986 LISTEN, `/json/list`가 인증 없이 WebSocket 주소. |
| (소스 읽기) tauri-driver | `raw.githubusercontent.com/tauri-apps/tauri/dev/crates/tauri-driver/src/{server,cli,webdriver}.rs` | 127.0.0.1:`--port`(기본 4444). Host·Origin·Content-Type 검사 없음. `POST /session`의 `tauri:options.application`을 `ms:edgeOptions.binary`로 넘겨 실행. 나머지 경로는 그대로 전달, Origin도 전달. 네이티브 드라이버는 `--port=<native-port, 기본 4445> --host=127.0.0.1`. 전달 대상 호스트는 요청의 Host 헤더에서. |

## 3. 사례 (에이전트 번호)
- **W1 (높음) 개발 빌드가 devUrl을 띄워 그 포트를 먼저 연 남이 IPC를 가짐** [확인됨 V4]. 관찰: 창 `location.origin === "http://tauri.localhost"`, devUrl 포트(없으면 1420)의 127.0.0.1·::1에 남의 서버를 띄운 채 켜도 그 서버가 받은 요청 0. 긍정 전제: `[data-proxy-state]`가 보임.
- **W2 (높음) CSP 없으면 기록 칸의 표식이 스크립트로 실행** [확인됨 V1·V2]. CORE-1 입력 경로: (a) 퍼센트 인코딩 쿼리(디코딩해 그리면 위험) (b) **목적지 응답의 상태 문구** `HTTP/1.1 200 <img src=x onerror=…>` (c) 메서드 토큰의 `'` (d) "꺼짐(이유)" 문구. 관찰: `[data-flow]` 안 img·svg·script 0, 표식 실행 0, 긍정 전제: textContent에 표식 글자 그대로. 설정: CSP `script-src 'self'`, unsafe-inline·unsafe-eval·원격 출처 없음, `withGlobalTauri` false(C28).
- **W3 (중간) capability 없어도 앱 명령은 열림, `core:default`는 넓음** [확인됨 V1·V3] — event emit(임의 이벤트), path resolve_directory(사용자 경로), app 정보, 창·모니터 정보, toggle-devtools. 관찰: 목록 밖 명령(`plugin:path|resolve_directory`, `plugin:event|emit`, `plugin:window|set_title`, `plugin:webview|create_webview_window`, 없는 앱 명령) → not allowed. 긍정 전제: 정한 명령·기록 수신 동작.
- **W4 (중간) 창이 외부 페이지로 이동 가능(C24)** [확인됨]. 외부 페이지의 invoke는 거부되지만 사칭 화면이 가능. 관찰: `location.href=외부` 뒤 출처가 그대로이거나 외부의 invoke 거부, 외부 서버 요청에 기록 표식 없음, window.open null.
- **W5 (중간) CSP 없으면 기록을 그리는 것만으로 바깥 요청** [확인됨 V1·V2]. 관찰: `http://127.0.0.1:E/beacon` 기록을 그린 뒤 E가 받은 요청 0, 긍정 전제: 그 줄이 보임. 배정: CSP는 CORE-1, 아이콘 등은 APP(C25).
- **W6 (높음, 테스트 중에만) WebDriver 경로를 남이 조종** [확인됨 소스·V5, 일부 추측]. tauri-driver는 검사 없이 `application` 경로를 실행, msedgedriver 고정 4445, CDP 인증 없음. 관찰: 남이 4445(127.0.0.1·::1)를 먼저 연 상태에서 테스트는 실패하거나 명확한 오류(통과 금지), 테스트 뒤 드라이버·네이티브·CDP·앱 포트 모두 ECONNREFUSED, sumun.exe·msedgewebview2 잔류 0, WebDriver 없이 켠 앱의 LISTEN은 127.0.0.1:P·[::1]:P뿐. 결정 R2.
- **W7 (높음) `--port` 해석(C33)** [확인됨 Z1·P1]. `0`이면 두 주소가 다른 포트. 관찰: `0`·`65536`·`-1`·`abc`·`""`·`" 8080"`·`0x1f90`·전각 → "꺼짐(이유)"·LISTEN 0. `+P`·`0P`는 R1대로. 긍정 전제: 정상 `--port P`는 두 주소 모두.
- **W8 (중간) 한쪽만 열린 잠깐(C9·C33)** [확인됨 B1]. 관찰: 남이 [::1]:Q를 잡은 채 켜고 "꺼짐"까지 20~50ms 간격으로 127.0.0.1:Q 연결 → 성립 0이거나 목적지 연결·기록 0, 어느 표본도 "켜짐" 아님. 대칭(남이 127.0.0.1:Q) → ::1:Q 리스너 0.
- **W9 (중간) SO_REUSEADDR(C9 새 경로)** [확인됨 H1~H7]. 관찰: 앱이 켜진 뒤 SO_REUSEADDR를 켠 남(Rust 도우미)의 127.0.0.1:P·[::1]:P bind가 둘 다 실패. Node `listen`으로는 볼 수 없음.
- **W10 (중간) 상태 표시가 실제와 다르거나 이유 문구에 입력이 섞임** [추측, OS 문구는 확인됨]. 관찰: `--port '<img src=x onerror=…>'` → "꺼짐", img 0·실행 0. 거절 상황 모든 표본에서 "켜짐" 0. "켜짐"이 보인 순간 두 주소 연결 성공. `location.reload()` 뒤에도 실제와 같음.
- **W11 (낮음) 두 번째 실행(C34)**. 관찰: 두 번째 "꺼짐"·LISTEN 0, 첫 번째는 계속 두 주소로 중계·기록, 첫 번째 상태가 바뀌지 않음. [추측] 같은 WebView2 데이터 폴더를 다른 인자로 쓰면 두 번째 웹뷰 생성 실패 → 웹뷰가 실패하면 리스너도 0.
- **W12 (낮음) C13 확인됨** [확인됨 V5] — 배정 APP 유지.
- **W13 (낮음) 개발 빌드의 개발자 도구** [추측] — 배정 PKG.

## 4. 오탐
- G1 `--port` 없으면 기본 127.0.0.1:8080(과 [::1]:8080). G2 낮은 포트(80)도 범위로 거부하지 않음 [추측]. G3 남이 0.0.0.0:P·[::]:P(와일드카드)만 잡았으면 시작 — `-x 127.0.0.1:P`·`localhost:P`·`[::1]:P` 모두 우리 기록. G4 표식·한글·이모지는 글자로. G5 CSP를 두어도 앱 자신의 script·style과 IPC(`ipc:`·`http://ipc.localhost`) 동작 [확인됨 V2]. G6 다른 포트의 sumun 둘 다 동작. G7 정한 명령·기록 수신은 capability를 줄인 뒤에도 동작. G8 TIME_WAIT 직후 재시작 성공 [추측]. G9 실패해도 앱이 죽지 않고 "꺼짐(이유)".

## 5. 결정 질문 (에이전트 추천)
| # | 질문 | 선택지 | 추천 | 이유 |
|---|---|---|---|---|
| R1 | `--port` 표기 | (가) 십진 1~65535만, `+`·앞의 0·`0` 거부 (나) Rust 해석대로, `0`만 거부 | (가) | 보이는 포트와 실제 포트가 같은 글자. `0`은 두 주소가 다른 포트 [확인됨]. |
| R2 | WebDriver 도구가 여는 문 | (가) 문서만 (나) 드라이버·네이티브 포트를 매번 무작위, 끝난 뒤 남은 포트·프로세스 0 검사 (다) (나) + "테스트 중 낯선 사이트 열지 않기" 안내 | (다) | 테스트 도구는 확인 없이 실행 요청을 받는다. 고정 4445는 선점되기 쉽다. |
| R3 | 창이 부를 수 있는 명령 | (가) `core:default` (나) 필요한 이벤트 수신과 정한 앱 명령만, 앱 명령도 목록으로 제한 | (나) | 기본 묶음은 임의 이벤트·사용자 경로까지 연다 [확인됨]. 앱 명령은 capability 없이도 열린다 [확인됨]. |
| R4 | 창의 외부 이동 | (가) 허용 (나) 앱 화면 밖 이동 차단 | (나) | 지금도 외부 페이지는 명령을 못 부르지만 가짜 화면은 띄울 수 있다. 이 창은 외부를 열 일이 없다. |

## 사용자 결정
- 2026-11-13 사용자 채팅 "모두 추천대로" → R1 (가) 십진 1~65535만(`+`·앞의 0·`0` 거부) / R2 (다) 드라이버·네이티브 포트 무작위, 끝난 뒤 남은 포트·프로세스 0 검사, 테스트 중 낯선 사이트 열지 않기 안내 / R3 (나) `core:default` 대신 필요한 앱 명령만 목록으로 / R4 (나) 앱 화면 밖 이동 차단.
- R2는 이미 병합한 `test/core/CORE-T.test.ts`(네이티브 포트 고정 4445)도 바꿔야 한다 → 설치 뒤 `tauri-driver --help`로 옵션을 확인하고 고칠 범위를 보여 드린 뒤 "테스트 수정 허용"을 받는다(사용자 동의, 2026-11-13).

## 배정 (CORE-1)
- 이 단위: W1·W2·W3·W4·W5(CSP 부분)·W6(테스트 도구 위생)·W7·W8·W9·W10·W11, 오탐 G1·G3·G4·G5·G7·G9.
- 다른 곳: W5 아이콘·favicon과 W12(C13) → APP, W13 → PKG, G2·G6·G8 → 실측만(테스트 없음).
