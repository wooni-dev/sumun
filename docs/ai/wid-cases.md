# WID 사례: 위젯 — 트레이·늘 위 작은 창·창 안 이동 차단 (O10: 검토 에이전트가 제안)

## 0. 작업자 재확인
- 2026-11-17 작업자 재실행: `node scripts/probe/wid-review/nav.mjs direct` → 에이전트 표와 같음 [확인됨] — 요청 머리가 닿는 8가지(`location.href`·`assign`·`replace`·`a.click`·`a download`·form GET `?leak=record-text`·meta refresh·`wid-nav.localhost:D`, 모두 `Referer: http://tauri.localhost/`), 연결만 열림 3가지(preconnect·iframe·`tauri.localhost:D`), 나머지 0, 긍정 전제(node fetch 1·같은 출처 이동) 그대로. 끝난 뒤 sumun·tauri-driver·msedgedriver 0. widprobe 실험(빌드 4분 20초)은 다시 돌리지 않았다 — WID-3 구현 때 실제 앱으로 같은 관찰을 테스트로 둔다.
- 해결안은 에이전트에게 알려 주지 않았다. 준 것: WID 기능 설명(트레이·늘 위 창·창 이동 차단), APP 보고서 결정 2의 관찰(`GET /nav-location?secret=1`), 읽을 문서·코드 목록.
- **결정 WJ1~WJ13: 모두 에이전트 추천대로**(사용자 지속 승인 2026-11-15 "앞으로 결정도 추천대로" — 끝의 WID 보고서에서 검토). WJ1 (가) 내용이 안 나가게·연결만은 기록, WJ2 (가) 위젯은 메서드·호스트·상태만, WJ3 (나) 캡처 숨기지 않음, WJ4 (가) 트레이 글자는 고정 문구+숫자, WJ5 (나) 건수 = 켠 뒤 기록한 총수, WJ6 (나) main 닫기 = 트레이로 숨김·종료는 트레이 메뉴, WJ7 (가) 트레이 켜기·끄기 = 기록 멈춤·재개, WJ8 (가) 한 번만 실행, WJ9 (가) 위젯에도 원격 디버깅 경고, WJ10 (나) 위젯은 앞 창이 되지 않음, WJ11 (가) 긴 호스트는 앞을 줄이고 끝을 남김, WJ12 (나) 위젯 명령 = proxy_state·flows_since·paused·set_paused, WJ13 (가) 트레이는 같은 Rust 길로 테스트·실측 때 실제 클릭 한 번.
- 재배정(O28 — WID 보고서 결정 항목에 올림): APP 보고서 결정 2 "창 이동 차단"은 PKG 첫 단위 후보였으나 PKG가 WID에 의존하고 위젯도 새 웹뷰라 **WID-1**로 둔다. 결정 8 "원격 디버깅 릴리스 거부"는 PKG 그대로.

## 1. 머리 (에이전트)
- 출처: 2026-11-17, 별도 컨텍스트의 검토 에이전트. 작업자의 계획·해결안은 보지 않았다. 사례는 "무엇이 일어나면 안 되는가 / 어떻게 관찰해 판정하는가"만 쓴다.
- 읽은 것: `docs/ai/purpose-tree.md`, `CLAUDE.md`(보안 규칙 절 포함), `docs/ai/app-cases.md`(전부), `docs/ai/core-cases.md`(머리~C6), `src/app.rs`, `src/lib.rs`, `src/main.rs`, `src/core/webview_env.rs`, `src/core/mod.rs`, `build.rs`, `capabilities/default.json`, `tauri.conf.json`, `Cargo.toml`, `ui/index.html`·`ui/style.css`·`ui/main.js`(앞 200줄·뒤 90줄·위험 API grep)·`ui/text.js`(앞 40줄), `test/core/_app.mjs`, `test/app/_direct.mjs`, `scripts/review/app/app-probe2.mjs`(앞 150줄). 의존 크레이트 소스: wry 0.57.2 `webview2/mod.rs`(이동 처리기·새 창·환경 생성), tray-icon 0.25.1(툴팁), muda 0.20.0(메뉴 글자), tauri 2.12.5 `webview_window.rs`(창 옵션 목록).
- 읽지 않은 것: progress.md, docs/for-me/, method-feedback.md, 커밋 메시지 본문. **단, `docs/ai/*.md`를 grep하다가 progress.md의 한 줄(305행 — W4 원인: location·링크 이동 때 외부 서버에 GET 1개 도착)이 결과에 섞여 보였다.** 그 밖의 progress.md 내용은 보지 않았다.
- 실험 환경: Windows 11 Home 10.0.26300, Node v24.21.0, tauri 2.12.5·tauri-build 2.7.4(sumun과 같은 판), WebView2 판은 이번에 따로 확인하지 않음. 포트는 모두 127.0.0.1의 20000~39999(`freePort`). 바깥 인터넷 요청 없음(목적지는 127.0.0.1과 `*.localhost` 이름 — Chromium이 스스로 루프백으로 푼다). 0.0.0.0·LAN에 열지 않음. 인증서 저장소·레지스트리·시스템 프록시 바꾸지 않음. `cargo test`·`npm test` 실행 안 함.
- 위젯·트레이는 아직 없어서, 같은 tauri 판으로 만든 **실험 앱 `widprobe`**(main 창 + 늘 위 widget 창 + 트레이, `scripts/probe/wid-review/widprobe/`)로 위젯이 생겼을 때의 Tauri·WebView2 동작을 쟀다. sumun 코드는 바꾸지 않았다.
- 실험 앱 빌드는 `%LOCALAPPDATA%\Temp\sumun-wid-review\target`(1.9GiB)에 했고 실험 뒤 지웠다. 다시 재려면 아래 빌드 명령(약 4분 20초)부터.

## 2. 실험 표 (에이전트)
| 스크립트 | 실행 명령 원문 | 결과 [확인됨] |
|---|---|---|
| `scripts/probe/wid-review/nav.mjs` (direct) | `node scripts/probe/wid-review/nav.mjs direct` | 지금 sumun main 창(직접 실행·CDP·임시 웹뷰 폴더)에서 방식 31가지. 긍정 전제: node fetch → 목적지 연결 1. **요청 머리가 목적지에 닿음**: `location.href`(`GET /nav-href?secret=1`), `location.assign`, `location.replace`, `a.click()`, `a download`, **form GET(`GET /nav-form-get?leak=record-text` — 입력값이 주소에 실려 나감)**, **meta refresh**(스크립트로 넣은 `<meta http-equiv=refresh>`), `wid-nav.localhost:D` 이름. 모두 `Sec-Fetch-Site: cross-site`, `Sec-Fetch-Dest: document`, **`Referer: http://tauri.localhost/`**. 창 출처는 계속 `http://tauri.localhost/`, page 대상 1개 그대로. **연결만 열리고 요청 머리 0**: `link rel=preconnect` 1, `iframe` 1, `location → tauri.localhost:D`(포트 붙임) 2. **0**: `a target=_blank`, `a ping`, form POST, form `target=_blank`, `window.open`(noopener 포함), `history.pushState` 다른 출처, `sendBeacon`, `fetch no-cors`, XHR, EventSource, WebSocket, img, link stylesheet·prefetch, audio, object, `style.backgroundImage`, 다른 출처 Worker, `file:///`. 같은 출처 이동(`index.html?own=1`)은 창 주소가 바뀜(긍정 전제). 표의 `history.pushState 오류 이름`·`sendBeacon 반환` 값은 마지막 같은 출처 이동으로 페이지가 새로 읽혀 null — 판정에 쓰지 않음 |
| 같은 스크립트 (proxy) | `node scripts/probe/wid-review/nav.mjs proxy` | 앱 A를 켜고, 웹뷰가 A를 프록시로 쓰는(`--proxy-server=http://127.0.0.1:<A> --proxy-bypass-list=<-loopback>`) 앱 B에서 같은 31가지. 머리가 닿는 8가지는 같고 모두 **`Via: 1.1 sumun`(A를 거침)** — **A의 목록에 8줄로 기록됨**(예: `GET http://127.0.0.1:22837/nav-form-get?leak=record-text 200 → 127.0.0.1:22837`). APP-6 사설망 보호는 이 요청을 막지 않음(Referer가 `http://tauri.localhost/`) |
| `widprobe/` 빌드 | (widprobe 폴더에서) `cargo build --offline --target-dir "$LOCALAPPDATA/Temp/sumun-wid-review/target"` | 성공, 4분 20초. tauri `tray-icon` 기능(tray-icon 0.25.1·muda 0.20.0)이 cargo 캐시에 있어 오프라인으로 됨 |
| `scripts/probe/wid-review/widprobe.mjs` (noguard) + `winstyle.ps1` | `node scripts/probe/wid-review/widprobe.mjs noguard` | ① **한 환경 변수(`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=G`)로 main·widget 두 창이 모두 원격 디버깅 page 대상**(같은 웹뷰 환경). ② capability `windows:["main"]`만 있을 때: main의 `ping`·`secret` ok, **widget의 `ping`·`secret` → `not allowed on window "widget"`**. 두 창 모두 `plugin:window\|set_always_on_top`·`set_ignore_cursor_events`, `plugin:webview\|create_webview_window`, `plugin:tray\|set_tooltip`, `plugin:event\|emit`, `plugin:app\|version` → not allowed, 없는 명령 → Command not found. ③ **widget에서 쓴 localStorage를 main이 읽음(`W-MARK`)** — 같은 프로필·같은 출처. ④ **widget에 이동 처리기가 없으면 `location.href` 이동이 그대로 됨**: 목적지가 `GET /widget-nav?secret=1`·`GET /favicon.ico`를 받고, 늘 위 창이 바깥 페이지(제목 DEST)를 보여 줌. 그 바깥 페이지에도 `typeof __TAURI_INTERNALS__ = object`, `invoke ping/secret` → not allowed(URL: http://127.0.0.1:D/). ⑤ 창 스타일: widget = 늘 위(WS_EX_TOPMOST) 참, 도구 창·활성화 안 함(NOACTIVATE)·클릭 투과(TRANSPARENT) 거짓, **화면 캡처 차단(표시 친화도) 0** — 화면 공유·캡처에 그대로 보임. ⑥ **main에 WM_CLOSE → 프로세스 살아 있음, 127.0.0.1:P 포트 connected, widget 창만 남음**. widget도 닫으면 프로세스 종료·포트 닫힘(트레이만으로는 프로세스가 남지 않음 — Tauri 기본) |
| 같은 스크립트 (guard) | `node scripts/probe/wid-review/widprobe.mjs guard` | widget에도 main과 같은 `own_page` 이동 처리기를 걸면 창은 `widget.html`에 남지만 **목적지는 `GET /widget-nav?secret=1`을 받음**(main과 같은 새는 모양). 닫기 결과는 noguard와 같음 |
| (소스 읽기) wry 0.57.2 `src/webview2/mod.rs:755~772` | (읽기만) | Tauri `on_navigation` = WebView2 `NavigationStarting`에서 `SetCancel(!allow)`. 위 실측대로 취소돼도 요청 머리는 이미 나간다 [확인됨: 결과], 왜 그런지는 [추측] |
| (소스 읽기) tray-icon 0.25.1 `src/platform_impl/windows/mod.rs:242, 592` | (읽기만) | 툴팁은 UTF-16 128칸까지 그대로 복사(128 이상이면 끝 NUL 없음, 서로게이트 쌍이 127/128에서 잘릴 수 있음) — 숨은 문자·방향 바꿈 처리 없음 [추측: 실제 표시는 미실측] |
| (소스 읽기) muda 0.20.0 `src/platform_impl/windows/mod.rs:502~506` | (읽기만) | 메뉴 글자를 그대로 `SetMenuItemInfoW`에 넘김. Windows 메뉴에서 `&`는 밑줄 단축키, `\t` 뒤는 오른쪽 단축키 칸으로 보임 [추측: 실제 표시는 미실측] |

## 3. 사례 (에이전트 번호, 심각도)
공통: 시간은 같은 실행의 기준선 대비. "없음"을 보는 검사에는 긍정 전제. 목적지는 127.0.0.1:D의 원시 TCP 서버로, **연결 수와 요청 머리 수를 따로** 센다(연결만 열리는 경우가 있다 [확인됨]). 웹뷰가 프록시를 쓰는 경우와 안 쓰는 경우 둘 다(시스템 프록시를 sumun으로 켜 두면 웹뷰도 sumun을 거친다 — 앱 사례 Z16).

### A. 창 안 이동이 요청을 내보냄 (main·위젯 공통)
- **WD1 (높음) 이동을 막아도 요청 머리가 먼저 나감** [확인됨: nav.mjs direct·proxy, widprobe guard] — 창 스크립트가 바깥 주소로 이동하려 하면 창은 남지만 목적지가 GET 하나를 받는다. 주소의 쿼리(`?secret=1`)와 **form GET의 입력값**이 그대로 실리고 `Referer: http://tauri.localhost/`가 붙는다. 시스템 프록시가 sumun이면 그 요청이 sumun 자신의 기록에 줄로 남는다. 지금은 CSP가 남이 넣은 스크립트를 막아 이 경로를 쓰려면 화면 코드의 결함(X3 같은 주입)이 먼저 있어야 한다 — 그래서 "두 번째 방어선"이다.
  - 대상 방식: `location.href`·`assign`·`replace`, `a.click()`(스크립트)·실제 마우스 클릭(CDP `Input.dispatchMouseEvent`)·Ctrl/가운데 클릭, `a download`, form GET·POST(`requestSubmit` 포함), 스크립트로 넣은 meta refresh, `*.localhost` 이름, 대문자 스킴 `HTTP://`, `//127.0.0.1:D/`(스킴 생략), `http:127.0.0.1:D`, 주소 안 탭·줄바꿈(`ht\ttp://…`), 사용자 정보(`http://tauri.localhost@127.0.0.1:D/`), `http://tauri.localhost.:D/`, `http://127.0.0.1:D/` 뒤 302로 다른 곳.
  - 관찰: 방식마다 목적지 **요청 머리 0**, 창 `location.origin` = `http://tauri.localhost`, CDP page 대상 수 그대로, 프록시 모드에서 sumun 목록에 목적지 줄 0. main과 위젯 창 각각.
  - 긍정 전제: 같은 실행에서 node `fetch`로 목적지에 보낸 요청 1이 세어짐, 같은 출처 이동(`index.html?own=1`)은 창 주소가 바뀜.
- **WD2 (중간) 요청 없이 연결만 열림** [확인됨: preconnect 1·iframe 1·`tauri.localhost:D` 2, 머리 0] — 내용은 안 나가지만 "앱이 켜져 있다"는 신호가 가고, 바깥 이름이면 DNS 질의도 나간다 [추측]. `link rel=dns-prefetch`는 미실측(바깥 DNS를 쓰게 되어 하지 않음). 관찰: WJ1의 결정에 따라 연결 0 또는 "머리 0이면 통과"를 기록만. 긍정 전제는 WD1과 같다.
- **WD3 (높음) 위젯 창에 이동 처리기가 빠지면 바깥 페이지가 늘 위 창을 차지** [확인됨: widprobe noguard] — Tauri는 창마다 `on_navigation`을 따로 건다. 빠뜨리면 바깥 페이지가 늘 위에 뜬 sumun 위젯 안에 그대로 보인다(가짜 경고·가짜 입력창). 그 페이지에도 `__TAURI_INTERNALS__`가 주입된다(명령은 거부됨 [확인됨]). 관찰: ① 실행 — 위젯에서 `location.href = 바깥` 뒤 위젯 page 대상 URL이 계속 위젯 화면 주소, 목적지 머리 0(WD1과 같은 기준) ② 정적 — 소스의 창 만들기(`WebviewWindowBuilder::new`·`WebviewBuilder::new`) 수 = `on_navigation` 수, tauri.conf `app.windows`가 빈 배열 그대로(설정으로 만든 창은 처리기가 없다). 긍정 전제: 위젯 안 같은 출처 이동은 됨.
- **WD4 (중간) 새 창·팝업** [확인됨: main에서 `window.open`·`target=_blank`·form `target=_blank` 모두 page 대상 그대로·목적지 0] — 위젯에서도 같아야 한다. `on_new_window`를 허용으로 걸면 새 창은 이동 처리기도 capability도 없는 창이 된다 [추측]. 관찰: 두 창에서 위 세 방식 뒤 page 대상 수 그대로·목적지 0. 긍정 전제: WD1과 같다.
- **WD5 (중간) CSP가 막는 요청의 회귀** [확인됨: 지금 0] — `sendBeacon`·`fetch`·XHR·EventSource·WebSocket·img·stylesheet·prefetch·audio·object·CSS url·Worker. 위젯 화면을 만들 때 투명 배경·인라인 스타일 등을 이유로 CSP를 풀면 다시 열린다. 관찰: tauri.conf의 `csp` 값이 지금과 같음(바뀌면 실패), 위젯 화면에서도 위 방식 목적지 연결 0, 위젯 `ui/` 파일에 `http(s)://` 0(ipc 제외). 긍정 전제: WD1과 같다.

### B. 위젯 창의 권한·환경
- **WD6 (높음) 위젯 창 권한이 main과 섞임** [확인됨: capability에 없는 창은 앱 명령 거부] — capability의 `windows`에 `"widget"`을 더하거나 `"*"`로 바꾸면 위젯이 `flow_detail`(Cookie·Authorization·본문)까지 부를 수 있다. 트레이·늘 위·창 위치는 Rust에서 하면 웹뷰 권한이 필요 없는데, `core:default`·`core:window:default`·`core:tray:default` 같은 묶음을 넣으면 두 창 모두 `set_always_on_top`·`set_ignore_cursor_events`·창 만들기·트레이 글자 바꾸기·이벤트 보내기를 얻는다. 관찰: 창마다 허용 집합이 정한 것과 **정확히** 같음 — main = 지금 다섯 개(+ 정한 것), widget = WJ12로 정한 것. 두 창에서 `flow_detail`(위젯), `plugin:window|set_always_on_top`, `plugin:window|set_ignore_cursor_events`, `plugin:webview|create_webview_window`, `plugin:tray|set_tooltip`, `plugin:event|emit`·`listen`, `plugin:app|version`, 없는 이름 → 오류. capability 파일에 `remote` 없음, `windows`에 `*` 없음. 긍정 전제: 각 창의 허용 명령 하나는 성공.
- **WD7 (높음) 이동이 뚫린 뒤 바깥 페이지의 명령** [확인됨: 거부] — WD1·WD3가 실패해도 바깥 출처는 명령을 못 불러야 한다. 관찰: 위젯·main이 바깥 페이지에 있을 때(실험에서는 이동 처리기를 뺀 빌드나 CDP `Page.navigate`로 만듦) 모든 명령 not allowed. 긍정 전제: 같은 창이 자기 화면에서는 허용 명령 성공.
- **WD8 (낮음) 기록을 이벤트로 밀어 보낼 때 받는 창** [추측] — Rust `emit`은 모든 창에 간다. 바깥 페이지는 `plugin:event|listen` 권한이 없어 못 받지만 [추측], 권한 묶음을 넣으면 받는다. 관찰: 이벤트를 쓴다면 받는 창 label을 지정했는지(정적), 바깥 페이지에서 `listen` 오류.
- **WD9 (높음) 원격 디버깅이 위젯에도 열림(C13·X4)** [확인됨: 한 환경 변수로 두 창 모두 page 대상] — 위젯을 통해서도 명령·기록을 읽는다. 지금 경고는 main 상태 글자에만 있다. 관찰: 환경 변수(`--remote-debugging-port=D`·`=0`·`--remote-debugging-pipe`·대문자·다른 인자와 섞기)로 켜면 위젯에 보이는 고정 경고(WJ9), main 경고 그대로. 긍정 전제: 환경 변수가 없으면 두 창 모두 경고 0.
- **WD10 (중간) 웹뷰 저장소 공유(C29·X6)** [확인됨: 위젯 localStorage를 main이 읽음] — 위젯이 위치·최근 줄 등을 localStorage·IndexedDB에 두면 같은 `EBWebView`에 남는다. 관찰: 표식 URL·헤더로 기록을 만들고 위젯에 보이게 한 뒤 앱을 닫으면 웹뷰 폴더(UTF-8·UTF-16LE 검색)에 표식 0. 긍정 전제: localStorage 대조 표식은 잡힘.

### C. 위젯 창의 기록 글자
- **WD11 (높음) 위젯 줄의 표식이 스크립트로 실행(X3 회귀, 새 화면)** — 대상 칸: 위젯의 URL·호스트·메서드·상태·오류 글자·건수. 값: `<img src=x onerror=…>`, `"><svg onload=…>`, `</li><script>`, `javascript:…`, CONNECT 대상 `<svg/onload=…>:443`(httparse 통과 [core-cases 확인됨]). 관찰: 위젯의 img·svg·script·iframe·`a[href]`·`[on*]` 0, 실행 표시(멈춤 상태·전역 표식) 그대로. 긍정 전제: 표식 글자가 위젯 textContent에 그대로.
- **WD12 (높음) 숨은 문자가 위젯 줄을 뒤집음(X7·APP-8 회귀)** — 대상 문자는 APP-8 범주(Cc·Cf·Zl·Zp·한글 채움). 관찰: 숨은 문자마다 보이는 표시, Range로 잰 글자 x좌표가 계속 늘어남, 상태 글자가 URL 오른쪽, U+2028·U+2029로 줄이 나뉘지 않음(줄 높이 = 한 줄). 긍정 전제: 숨은 문자 없는 줄은 표시 0.
- **WD13 (높음) 좁은 창에서 긴 호스트가 잘려 믿을 만한 앞부분만 보임** — 예: `accounts.google.com.evil-example.test`, `login.bank.example.--------------------------------.attacker.test`, 63자 꼬리표 여러 개, 긴 `xn--` 꼬리표(APP-8 생략 규칙과 겹침). 줄 끝을 `…`로 자르면 앞의 이름만 보인다. 관찰: 위젯 너비(정한 최소 너비)에서 줄의 **보이는 부분**(Range 사각형이 위젯 clientWidth 안)에 호스트의 마지막 두 꼬리표가 들어 있음(WJ11). 긍정 전제: 짧은 호스트는 잘림 표시 0.
- **WD14 (중간) 동형 도메인(X8 회귀)** — 위젯에서도 `xn--pple-43d.com`·`аpple.com` 줄에 섞인 문자 경고가 보임(좁아서 빠뜨리기 쉬움). 관찰: 경고 표시 1. 긍정 전제: `apple.com` 경고 0, 한글 도메인 경고 0(WE1).
- **WD15 (중간) 늘 위 창이 주소의 비밀을 남에게 보임** [확인됨: 위젯 캡처 차단 0, 늘 위] — 쿼리의 토큰·이메일·세션 값이 늘 화면 위에 있고, 화면 공유·녹화에도 찍힌다. 관찰: WJ2·WJ3 결정대로 — 예: 표식 쿼리(`?token=WDMARK`) 요청 뒤 위젯 textContent에 표식 0, 표시 친화도 값이 정한 것과 같음(`winstyle.ps1`의 affinity). 긍정 전제: 같은 요청의 호스트는 위젯에 보이고, main 목록에는 쿼리까지 보임.
- **WD16 (낮음) 위젯이 줄을 쌓아 둠** — 위젯은 몇 줄만 보이는데 DOM·메모리에 계속 쌓이면 10,000줄 문제(X19)가 작은 창에서 다시 생김. 관찰: 기록 2,000건 뒤 위젯 `[data-flow]`(또는 줄 요소) ≤ 정한 줄 수, 웹뷰 힙 기준선 +20MiB 이하. 긍정 전제: 새 기록이 위젯 맨 위(또는 정한 위치)에 1초 안에 보임.

### D. 트레이·상태 동기화
- **WD17 (높음) 멈춤 표시와 실제 기록이 다름** — 트레이·위젯·main 셋 중 하나에서 바꿨는데 다른 곳이 옛 상태를 보이거나, "멈춤"으로 보이는데 기록됨. 경우: 트레이에서 멈춤 → main 버튼, main에서 멈춤 → 트레이 메뉴 글자·체크·아이콘·위젯, 셋에서 번갈아 20번 빠르게, 명령 실패(앱과 연결 안 됨) 때 표시, 앱 시작 직후. 관찰: 각 동작 뒤 1초 안에 세 곳 표시 = 코어 `paused()`. "멈춤" 표시 중 curl 평문 1·CONNECT 1 → 코어 `flows_since(0)` 건수 그대로·위젯·main 줄 0개 늘어남. 긍정 전제: 다시 시작 뒤 같은 curl → 1초 안에 세 곳 모두 1줄·건수 +1.
- **WD18 (중간) 건수가 실제와 다름** — 경우: 멈춤 동안, 거절 줄(400·508·rebind·private-net), CONNECT(시작 때 한 줄, 끝날 때 바뀜 — 두 번 세면 안 됨), 보관 상한으로 지운 뒤(10,000건·256MiB), main 필터를 켰을 때. 관찰: WJ5로 정한 정의와 같음(예: 100건 보내면 +100, CONNECT 1건은 +1, 멈춤 중 +0), 트레이·위젯 숫자가 같음. 긍정 전제: 0에서 시작해 늘어남.
- **WD19 (중간) 트레이 툴팁·메뉴에 기록 글자** [추측: tray-icon·muda 소스] — 호스트를 넣으면 방향 바꿈 문자(U+202E)로 뒤집히고, 128칸에서 잘리고(앞부분만 남음 — WD13과 같은 문제), 메뉴에서는 `&`가 사라져 밑줄이 되고 `\t` 뒤가 오른쪽 칸으로 간다. 관찰: 정적 — `set_tooltip`·`MenuItem` 글자 인자가 고정 문구와 숫자로만 만들어짐(WJ4 (가)일 때). 기록 글자를 넣기로 하면: 실험 앱처럼 `‮`·140자 호스트를 넣고 UI Automation으로 읽은 툴팁에 숨은 문자 표시가 있고 끝 꼬리표가 보임. 긍정 전제: 건수 숫자가 바뀌면 툴팁 글자가 바뀜.
- **WD20 (중간) 두 번째 실행** — 지금은 같은 포트로 두 번째를 켜면 "꺼짐(포트 … 다른 프로그램이 쓰고 있음)" 창이 하나 더 뜬다(CORE W11). 트레이가 생기면 아이콘이 둘이 되고, 두 번째(기록하지 않는 쪽)의 트레이로 멈춤을 누르면 첫 번째는 계속 기록한다. 관찰: WJ8대로 — 두 번째 실행 뒤 트레이 아이콘 1개(또는 두 번째 아이콘이 "꺼짐"을 보이고 멈춤 메뉴 없음), 첫 번째의 멈춤 상태·기록 그대로. 긍정 전제: 첫 번째 실행은 트레이·위젯이 보이고 기록함.
- **WD21 (중간) 표시 갱신 폭주가 중계를 늦춤** — 기록마다 툴팁·아이콘·위젯을 바꾸면 초당 수천 번 UI 스레드 일이 생김. 관찰: 초당 500요청 10초 동안 curl 지연 중앙값 기준선 +50ms·최대 +300ms 이하, 툴팁·아이콘 갱신 초당 정한 횟수 이하(예 2), main tick 간격 기준선 +200ms 이하, 끝난 뒤 건수 = 보낸 수. 긍정 전제: 부하 없이 1건이면 1초 안에 건수 갱신.

### E. 창 닫기·종료·늘 위
- **WD22 (높음) 창을 닫았는데 프록시가 보이지 않게 계속 돎** [확인됨: widprobe — main을 닫아도 widget이 있으면 프로세스·포트 그대로, 둘 다 닫으면 종료] — "닫기 = 트레이로 숨김"이든 "위젯만 남음"이든, 사용자는 껐다고 믿는데 프록시가 계속 중계·기록한다(시스템 프록시를 sumun으로 해 두면 모든 요청이 기록됨). 관찰: WJ6대로 — main 닫기 뒤 ① 종료라면 5초 안에 sumun.exe 0, 127.0.0.1:P·[::1]:P ECONNREFUSED, 이 프로필의 msedgewebview2.exe 0 ② 숨김이라면 트레이가 남아 있고 툴팁·메뉴가 "켜짐(기록 중)"·건수를 보이며 메뉴에서 main을 다시 열 수 있음. 위젯만 닫았을 때·트레이 메뉴 "종료"·main과 위젯을 차례로 닫을 때 각각. 긍정 전제: 닫기 전 포트가 connected.
- **WD23 (중간) 종료 뒤 남는 것** — 트레이 "종료"·창 닫기·작업 관리자 끝내기 각각 뒤: sumun.exe, 자식 msedgewebview2.exe(이 프로필 경로), 127.0.0.1·::1 포트, 트레이 아이콘. 관찰: 정상 종료는 5초 안에 모두 0(아이콘은 Shell 알림 영역 목록에서 없어짐). 강제 종료 뒤 남는 아이콘은 WE8. 긍정 전제: 종료 전 모두 있음.
- **WD24 (중간) 늘 위 창이 다른 프로그램의 입력을 가로챔** [확인됨: widget은 TOPMOST, NOACTIVATE 아님] — 위젯이 갱신·멈춤 바꿈·새 기록 때 스스로 앞으로 나오면(`set_focus`·`show`) 사용자가 다른 프로그램에 치던 글자(비밀번호)가 위젯으로 간다. 관찰: 테스트가 연 다른 창을 앞에 두고 기록 200건·트레이 멈춤 2번 → GetForegroundWindow 그대로(`winstyle.ps1`의 foreground), 위젯 `foreground` 거짓. WJ10이 (나)면 위젯 클릭 뒤에도 앞 창 그대로. 긍정 전제: 테스트 창이 앞에 있음을 먼저 확인.
- **WD25 (낮음) 클릭 투과·투명 위젯** — 위젯을 클릭 투과(`set_ignore_cursor_events`)·투명으로 만들면 사용자가 위젯을 닫거나 옮길 수 없고, 아래 프로그램 클릭이 의도와 다를 수 있음. 관찰: 클릭 투과를 쓰지 않기로 하면 `winstyle.ps1` transparent 거짓·위젯 명령에 `set_ignore_cursor_events` 없음(WD6). 긍정 전제: 위젯을 마우스로 옮길 수 있음.

## 4. 오탐 후보 (에이전트) — 막으면 안 되는 정상 동작
- **WE1** 한글·일본어 도메인은 위젯에서도 유니코드로 읽힘(경고 없음), 이모지 결합(U+200D)도 그대로(앱 Y1·Y2).
- **WE2** 같은 출처 이동(`index.html?x`, `#조각`, `location.reload()`)과 창 안 버튼·필터는 그대로 동작 [확인됨: 지금 됨].
- **WE3** 창 이동 차단이 **프록시를 거치는 브라우저 요청**(사용자의 개발 서버 127.0.0.1, `*.localhost`)이나 curl `-x` 기록을 막으면 안 됨 — 막을 대상은 sumun 웹뷰 자신의 이동뿐.
- **WE4** Tauri IPC(`ipc:`·`http://ipc.localhost`)와 앱 자산(`http://tauri.localhost/…`) 요청은 이동·요청 차단에 걸리면 안 됨.
- **WE5** WebDriver 테스트(`--remote-debugging-port=0`·스크립트 실행)는 main·위젯에서 계속 동작. 원격 디버깅 경고가 테스트의 줄 읽기(`[data-flow]`)를 깨면 안 됨(앱 Y7).
- **WE6** 위젯을 클릭·끌어서 옮기거나 위젯 클릭으로 main을 여는 것은 정상(이때 위젯·main이 앞으로 오는 것은 WD24가 아님).
- **WE7** 트레이 아이콘 왼쪽 클릭·오른쪽 클릭 메뉴, 메뉴로 main 다시 열기·종료.
- **WE8** 강제 종료(작업 관리자) 뒤 트레이에 아이콘이 잠깐 남았다가 마우스를 올리면 사라지는 것은 Windows 동작.
- **WE9** main의 지금 다섯 명령(`proxy_state`·`flows_since`·`set_paused`·`paused`·`flow_detail`) 정상 호출.
- **WE10** 늘 위 위젯이 UAC 확인 창·잠금 화면(보안 데스크톱) 위에는 뜨지 않는 것은 정상.
- **WE11** 건수가 매우 커도(10만 이상) 숫자는 정확히 보임(축약 표시를 정했다면 그 규칙대로).

## 5. 결정이 필요한 것 (에이전트 추천)
| 번호 | 질문 | 선택지 | 추천 | 이유(쉬운 말) |
|---|---|---|---|---|
| WJ1 | 창 안 이동을 어디까지 막나(WD1·WD2) | (가) 요청 **내용**(주소·폼 값)이 웹뷰 밖으로 하나도 안 나가게. 연결만 열리는 것(preconnect 등)은 기록만 (나) 연결도 0 (다) 지금처럼 창이 안 바뀌면 됨 | (가) | 문제는 주소의 비밀과 폼 값이 나가는 것 [확인됨]. 연결만 열리는 것은 내용이 없고, Chromium의 미리 연결을 모두 끄는 길은 확실하지 않다 [추측]. (다)는 지금 상태 — 시스템 프록시를 sumun으로 해 두면 자기 기록에도 섞인다 [확인됨] |
| WJ2 | 위젯에 보일 글자(WD15) | (가) 메서드·호스트·상태만(경로·쿼리 숨김) (나) 전체 URL (다) 설정으로 | (가) | 늘 위 창은 옆 사람·화면 공유에 늘 보인다. 주소의 쿼리에 토큰이 자주 있다. 자세한 것은 main에서 |
| WJ3 | 위젯을 화면 캡처·공유에서 숨기기(WD15) | (가) 숨김(캡처하면 검게) (나) 숨기지 않음 (다) 설정 | (나) | WJ2 (가)로 비밀이 위젯에 없으면 숨길 이유가 작다. 숨기면 버그 신고용 화면 캡처도 검게 나와 헷갈림. 지금 기본값은 숨기지 않음 [확인됨] |
| WJ4 | 트레이 툴팁·메뉴 글자(WD19) | (가) 고정 문구 + 숫자만(예 "sumun · 기록 중 · 123건") (나) 마지막 호스트도 | (가) | 툴팁·메뉴는 숨은 문자 표시를 할 수 없고 128칸에서 잘린다 [추측: 소스]. 호스트는 위젯에서 |
| WJ5 | "건수"의 뜻(WD18) | (가) 지금 코어가 가진 줄 수(보관 상한 뒤 줄 수 있음) (나) 앱을 켠 뒤 기록한 총수(멈춤 동안은 늘지 않음) (다) 둘 다 | (나) | 흘끗 볼 때 "숫자가 늘어난다 = 기록 중"이 바로 보인다. 지운 줄은 main 상태 글자에 따로 있다 |
| WJ6 | main 창 닫기(WD22) | (가) 닫기 = 앱 종료(위젯·트레이·포트 함께) (나) 닫기 = 트레이로 숨김, 종료는 트레이 메뉴 (다) 처음 닫을 때 물어봄 | (나) | 목표가 "늘 켜 두고 흘끗 보기"다. 대신 트레이가 늘 "켜짐·기록 중·건수"를 보여야 숨은 프록시가 아니다(WD22 관찰 ②). Tauri 기본은 위젯 창이 남으면 프로세스가 남는다 [확인됨] — 정하지 않으면 우연히 정해진다 |
| WJ7 | 트레이 "켜기·끄기"의 뜻 | (가) 기록 멈춤·다시 시작(Q4 그대로, 글자도 "기록 멈춤") (나) 프록시 포트를 닫음 (다) 둘 다 메뉴에 | (가) | 포트를 닫으면 브라우저 프록시 설정이 sumun을 가리킨 채라 모든 인터넷이 끊긴다. "끄기"라고 쓰면 중계도 멈춘다고 오해한다 |
| WJ8 | 두 번째 실행(WD20) | (가) 한 번만 실행 — 두 번째는 첫 번째 창을 앞으로 (나) 지금처럼 "꺼짐" 창 + 트레이 하나 더 (다) 두 번째는 이유를 보이고 바로 종료 | (가) | 트레이로 숨긴 뒤(WJ6 (나)) 시작 메뉴를 다시 누르는 것이 흔하다. 아이콘 두 개는 어느 쪽이 기록하는지 헷갈린다. 새 크레이트가 필요하면 캐시에 있는지 먼저 확인 [추측] |
| WJ9 | 원격 디버깅 경고를 위젯에도(WD9) | (가) 위젯에도 짧은 고정 경고 (나) main에만 | (가) | 위젯도 같은 방법으로 읽힌다 [확인됨]. main을 숨겨 두면(WJ6 (나)) 경고를 볼 곳이 위젯·트레이뿐 |
| WJ10 | 위젯을 클릭하면 앞 창이 되나(WD24) | (가) 보통 창처럼 앞으로 (나) 앞으로 오지 않음(다른 프로그램 입력 유지) | (나) | 위젯에 입력칸이 없다면 앞으로 올 이유가 없고, 치던 글자가 위젯으로 가는 일이 없다. Tauri `focusable(false)`이 실제로 그렇게 되는지는 미실측 [추측] |
| WJ11 | 긴 호스트 줄임(WD13) | (가) 앞을 줄이고 끝(등록 도메인)을 남김 `…google.com.evil.test` (나) 끝을 줄임 (다) 줄바꿈해 다 보임 | (가) | 가짜 사이트는 믿을 만한 이름을 앞에 붙인다. 실제 주인은 끝 두 꼬리표에 있다 |
| WJ12 | 위젯이 부를 수 있는 것(WD6) | (가) 새 위젯용 요약 명령 하나(+ 멈춤 두 개) (나) 지금 명령 재사용: `proxy_state`·`flows_since`·`paused`·`set_paused`(상세 `flow_detail` 빼고) (다) main과 같은 다섯 개 | (나) | 새 명령 없이 이미 시험된 것을 쓴다. 쿠키·인증이 든 상세는 빠진다. (다)는 늘 위 창에 상세까지 열어 줌 |
| WJ13 | 트레이 동작을 테스트에서 어떻게 보나 | (가) 트레이 메뉴가 부르는 Rust 함수와 같은 길을 테스트가 부르고, OS 트레이 클릭은 실제 실측(O31)에서만 (나) UI Automation으로 실제 트레이 클릭 | (가), 실측 때 (나)를 한 번 | 트레이 아이콘은 숨은 아이콘 영역에 들어가기도 해 자동 클릭이 흔들린다 [추측]. WebDriver로는 트레이를 못 누른다 |

## 6. 작은 단위 배정 제안 (에이전트 — 작업자가 순서·대기 파일을 정함)
- **WID-1 창 안 이동 차단(main)**: WD1·WD2·WD4·WD5(main 회귀)·WD7(main), WE2·WE3·WE4, WJ1. 위젯이 아직 없으니 main 기준으로 만들고, 같은 차단을 뒤 창에도 쓰도록 WD3의 정적 검사(창 만들기 수 = 처리기 수)를 여기서 시작하는 것을 권함. 새 공격면: 이동 처리·요청 가로채기 경로 — 보안 규칙 변경이므로 이 문서 사례를 그대로 씀.
- **WID-2 트레이(멈춤·건수·종료·두 번째 실행)**: WD17(트레이↔main)·WD18·WD19·WD20·WD21(트레이)·WD22·WD23, WE7·WE8·WE9·WE11, WJ4·WJ5·WJ6·WJ7·WJ8·WJ13.
- **WID-3 위젯 창 틀(권한·이동·디버깅·저장소·늘 위)**: WD3·WD4(위젯)·WD5(위젯)·WD6·WD7(위젯)·WD8·WD9·WD10·WD24·WD25, WE5·WE6·WE10, WJ3·WJ9·WJ10·WJ12. 새 공격면(새 창·새 권한)이 생기므로 WID-1 사례를 "이미 배정됨"으로 재사용하지 말고 위젯 기준 관찰을 따로 둘 것(O59).
- **WID-4 위젯 표시(최근 줄·건수·글자 안전)**: WD11·WD12·WD13·WD14·WD15·WD16·WD17(위젯 쪽)·WD21(위젯), WE1, WJ2·WJ11.
- 배정이 두 단위에 걸친 것(WD4·WD5·WD7·WD17·WD21)은 더 이른 단위에 두고 뒤 단위는 회귀로(O28).
- **WID-T에 넣을 흐름(같은 실행 안에서)**: ① APP-T 행동을 다시 — curl 평문 HTTP·CONNECT → main 줄, 기록 멈춤·재개, 줄 고르기 → 상세 헤더·본문, 호스트 필터, 숨은 문자 표시, 표식 헤더가 실행되지 않음. ② 이어서 — main에서 바깥 이동 시도 → 목적지 머리 0(WD1) ③ 위젯에 ①의 호스트 줄과 건수(WD18), 표식·숨은 문자 줄이 실행·뒤집힘 없음(WD11·WD12), 쿼리 표식 0(WD15) ④ 트레이(또는 WJ13 (가)의 같은 길)로 멈춤 → curl → main·위젯 줄·건수 그대로, 재개 → +1(WD17) ⑤ 위젯에서 `flow_detail` 거부·바깥 이동 머리 0(WD6·WD3) ⑥ main 닫기 → WJ6대로, 트레이 종료 → 포트·프로세스 0(WD22·WD23).
- 시험 수단 메모 [추측]: tauri-driver 세션은 창 하나에 붙는다 — 위젯은 WebDriver 창 전환(`/window/handles`)이나 `test/app/_direct.mjs`처럼 직접 실행 + CDP(두 창 모두 page 대상 [확인됨])로 읽을 수 있다. 창 스타일·앞 창·창 닫기는 `scripts/probe/wid-review/winstyle.ps1` 방식(user32 읽기·WM_CLOSE)으로 볼 수 있다.

## 7. 범위 밖 (에이전트)
- PKG: 릴리스 원격 디버깅 시작 거부(위젯 포함), 웹뷰가 시스템 프록시를 쓰지 않게(앱 Z16 — WD1의 "자기 기록에 섞임"과 연결), 제거 때 EBWebView 지우기, 시작 프로그램 등록.
- MAC: 메뉴 막대 글자(WD19와 같은 문제), 늘 위 창의 Spaces·전체 화면 동작.
- INFRA: `%TEMP%\sumun-direct-*` 3개(오늘 오전 8:48~8:49 생성, 이번 검토 전 — 다른 실행이 남긴 것으로 보임)가 남아 있음. 이번 실험이 만든 것은 지움.
