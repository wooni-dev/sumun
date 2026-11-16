# APP 사례: 앱 창 — 상세·필터·숨은 문자·창 환경 (O10: 검토 에이전트가 제안)

## 0. 작업자 재확인 (2026-11-16)
- 에이전트의 [확인됨] 실험 중 가장 무거운 두 가지를 작업자가 같은 스크립트로 다시 실행했고, 결과가 같았다.
  - `node scripts/probe/app-review/run.mjs chrome` → 프록시 없이 공개 페이지 → 127.0.0.1:B는 B 0·fetch 실패, **프록시(sumun)를 거치면 세 경우 모두 B 1·ok**(`via-proxy=1.1 sumun origin=-`).
  - `node scripts/probe/app-review/run.mjs cdp` → 원격 디버깅 포트 page 1개, `invoke set_paused(true)=true`, `paused=true`, `flows_since(0)`으로 표식 URL 읽힘, `plugin:event|emit` not allowed, 웹뷰가 프록시로 보낸 요청 `CONNECT config.edge.skype.com:443` 1개, 종료 뒤 포트 닫힘·sumun.exe 0.
- 해결안은 에이전트에게 알려 주지 않았다. 준 것: APP 기능 설명(상세·필터·숨은 문자·10,000줄, CORE에서 넘어온 C13·C23·C25·C29·내부 IP·지운 줄·리바인딩 안내), 읽을 문서·코드 목록.
- 번호: 사례 X1~X22, 오탐 Y1~Y12, 결정 Z1~Z19.
- 에이전트가 남긴 것: 실제 앱 웹뷰 폴더 `%LOCALAPPDATA%\dev.sumun.app\EBWebView`의 localStorage에 대조 표식 하나(키 `probe`, 값 `CTLMARK…`, 개인 정보 없음). `%TEMP%\scoped_dir*`(WebDriver 테스트가 남긴 웹뷰 폴더) 895개·6,353MiB가 쌓여 있다고 보고 — INFRA 후보.

## 1. 머리 (에이전트)
- 읽은 것: purpose-tree.md, CLAUDE.md 보안 규칙, core-cases.md(전부), core1-cases.md(전부), core5-cases.md(머리·실험 표·V·U·N1~N3·N5·N12~N14·N17), `src/app.rs`, `src/core/{flow,filter,capture}.rs`, `relay.rs`(370~470줄), `dest.rs`·`tunnel.rs`(grep), `ui/*`, `build.rs`, `capabilities/default.json`, `tauri.conf.json`, `Cargo.toml`, `test/core/_app.mjs`, `CORE-T.test.ts`(앞 60줄).
- 읽지 않은 것: progress.md, docs/for-me/, method-feedback.md, 커밋 메시지 본문, core1-app.test.ts.
- 실험: `scripts/probe/app-review/{run.mjs,driver-args.mjs}`. 임시 파일은 `%TEMP%\sumun-app-review\`(지움). 앱은 launchApp 또는 C13·C29 실측용으로 드라이버 없이 직접 실행. 포트는 127.0.0.1의 20000~39999만. headless Chrome은 임시 `--user-data-dir`, 로컬 서버만. 끝난 뒤 sumun·tauri-driver·msedgedriver·실험 chrome 0.
- 환경 [확인됨]: Windows 11 Home 10.0.26300, WebView2 157.0.4341.46, Chrome 157.0.8103.52, Node v24.

## 2. 실험 표 (에이전트)
| 스크립트 | 실행 명령 원문 | 결과 [확인됨] |
|---|---|---|
| run.mjs cdp | `node scripts/probe/app-review/run.mjs cdp` | `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=D --proxy-server=127.0.0.1:C`로 직접 켠 앱 → 127.0.0.1:D에 인증 없는 CDP. `Runtime.evaluate`로 origin `http://tauri.localhost`, 창 글자의 표식 기록 읽기, **`invoke('set_paused',{paused:true})` 성공**, `flows_since(0)`으로 URL 읽기. 목록 밖 `plugin:event\|emit` not allowed. 웹뷰가 스스로 프록시로 보낸 요청은 `CONNECT config.edge.skype.com:443`뿐, 화면의 외부 자원 0. 앱을 끄면 D 닫힘 |
| run.mjs store | `node scripts/probe/app-review/run.mjs store` | 드라이버로 켠 앱은 `WEBVIEW2_USER_DATA_FOLDER`를 따르지 않음. 웹뷰 데이터는 `%TEMP%\scoped_dir…\EBWebView`에 생기고 세션 뒤에도 남음. 기록 표식 0, localStorage 대조 표식 1 |
| run.mjs store2 | `node scripts/probe/app-review/run.mjs store2` | 직접 실행·창 닫은 뒤 `%LOCALAPPDATA%\dev.sumun.app\EBWebView`에서 기록 표식(URL·Cookie·본문) 파일 0, 대조 표식 1 |
| run.mjs page | `node scripts/probe/app-review/run.mjs page` | `isSecureContext` true, `Uint8Array.fromBase64`·`toHex` 있음. li 10,000개 만들기+레이아웃 307~322ms, 1,000개 39~43ms, 10,000줄에서 1줄 갱신 4.8~5ms. 1MiB base64 atob 7.3~7.8ms·fromBase64 0.7~1ms. `fromBase64('ab c=')`는 받아들임(atob은 거부). 1MiB 16진 약 0.55초. **임의 바이트 1MiB를 글자로 `<pre>`에 넣으면 4.7~5.3초 멈춤.** 압축 폭탄 256MiB: gzip 260,934B·deflate 260,922B·br 405B, DecompressionStream으로 1MiB에서 끊기 45~242ms, **br은 지원 안 함(TypeError)**, 잘린 gzip은 99,955B 뒤 TypeError. U+202E 뒤 글자 x좌표 뒤집힘, 영폭·태그 문자 폭 0, U+3164 넓은 빈칸. `new URL('http://аpple.com')` → `xn--pple-43d.com`, punycode → Unicode API 없음. 사용자 동작 없는 `writeText`는 끝나지 않음, `execCommand('copy')` false. `detail` 명령 → Command not found, clipboard·opener 플러그인 → Plugin not found, `after: 2^64-1` → invalid type: floating point |
| run.mjs records | `node scripts/probe/app-review/run.mjs records` | 경로의 U+202E·U+200B·U+3164는 200으로 중계되고 줄에 그대로. `GET http://аpple.com/`·`CONNECT аpple.com:443`은 400, 줄에 Unicode 원문 그대로. `xn--pple-43d.com` 502, 줄에 punycode. `<img onerror>` 경로 400, img 0 |
| run.mjs chrome | `node scripts/probe/app-review/run.mjs chrome` | ① 프록시 없음·페이지 A=public → B 0, fetch 실패(Chrome 157 로컬망 보호 동작) ② 프록시 경유 → B 1 ③ 프록시 주소를 public으로 덮어써도 B 1 ④ A=public이어도 B 1. B는 `Via: 1.1 sumun`, Origin 없음. **Chrome은 프록시를 거친 요청의 주소 공간을 프록시 주소로 정하고 URL의 IP 글자를 보지 않는다** |
| driver-args.mjs | `node scripts/probe/app-review/driver-args.mjs` | tauri-driver로 켠 앱의 웹뷰 인자에 `--enable-automation --remote-debugging-port=0` — WebDriver 테스트가 원격 디버깅으로 동작 |
| (대화 안 명령) | `$d=Get-ChildItem $env:TEMP -Directory -Filter 'scoped_dir*'; …` | `%TEMP%\scoped_dir*` 895개, 6,353MiB, 그중 EBWebView가 든 것 818개 |

## 3. 사례 (에이전트 번호, 심각도)
공통: 시간은 같은 실행의 기준선 대비, 메모리는 기준선 대비 증가(웹뷰 `performance.memory.usedJSHeapSize`, 코어 작업 집합). "없음"을 보는 검사에는 긍정 전제.

### 새 창 명령(상세)
- **X1 (높음) 상세 명령을 누가 부를 수 있나** — 상세에는 Cookie·Authorization·Proxy-Authorization(N17)·본문. 관찰: capability permissions = {proxy_state, flows_since, set_paused, paused, 새 명령들}과 정확히 같음, build.rs도 같음, `plugin:event|emit`·`plugin:opener|open_url`·`plugin:clipboard-manager|write_text`·없는 이름 → 오류, csp·`withGlobalTauri:false` 그대로, 외부 이동 차단(R4), 프록시 포트로 상세를 꺼낼 길 없음(`curl -x http://127.0.0.1:P http://127.0.0.1:P/detail?id=1`·원문 `GET /detail` → 400 또는 508, 응답에 표식 0). 긍정 전제: 창의 정상 호출이 표식 헤더(`X-Mark: x1`)를 돌려줌.
- **X2 (높음) 상세 id 인자 검증** — `{id:-1}`·`{id:"1"}`·`{id:1.5}`·`{id:null}`·`{}`·`{id:[1]}`·`{id:2**53+2}` → invalid args. 상세가 없는 경우는 고정 문구 "상세 없음"으로 구별: `{id:0}`, 없는 id, 밀려서 지운 id, 상세 전에 거절된 줄(R2), CONNECT 줄. 패닉 0, 앱 켜짐, 다음 flows_since 성공. 긍정 전제: 정상 id는 상세.
- **X3 (높음) 상세 칸의 표식이 스크립트로 실행됨(C22 회귀, 새 칸)** — 칸: 헤더 이름·값(latin1), 본문 글자, 16진, 압축 푼 결과, 필터 되비춤, 오류 문구. 값: `<img src=x onerror=…>`, `"><svg onload=…>`, `</pre><script>`, `javascript:alert(1)`, `<a href=file:///C:/>` — 실행되면 `invoke('set_paused',{paused:true})`. 관찰: 상세 영역의 img·svg·script·iframe·`a[href]` 0, 멈춤 false 그대로. 긍정 전제: 표식 글자가 textContent에 그대로.
- **X4 (높음) C13 원격 디버깅** [확인됨] — 환경 변수 하나로 다른 프로그램이 창 명령을 부르고 기록을 읽음. WebDriver 테스트도 `--remote-debugging-port=0`. 관찰(Z1대로): 직접 실행에 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=D` → (릴리스) 꺼짐(이유)·LISTEN 0 / (디버그) 상태 글자에 고정 경고. 변형: `=0`, `--remote-debugging-pipe`, 공백·대문자, 다른 인자와 섞기. 긍정 전제: 환경 변수가 없으면 경고 0. 레지스트리 정책 경로는 미실측 [추측].
- **X5 (중간) C25 외부 자원과 웹뷰 자체 요청** [확인됨] — 화면 외부 요청 0, 런타임이 `CONNECT config.edge.skype.com:443`. 관찰: `ui/`에 `http(s)://` 0(ipc 제외), csp 그대로, 계수 프록시를 켠 채 기록 100건·본문이 `<img src=…/beacon>`·`<link>`·`url(…)`인 상세·16진·글자·압축 풀기·복사 → E 0, 허용 목록 밖 0. 긍정 전제: config.edge.skype.com CONNECT를 받음.
- **X6 (낮음) C29 웹뷰 저장소** [확인됨: 지금 0] — 표식 URL·헤더·본문(평문·gzip)을 상세로 보고 필터에 표식을 넣고 복사한 뒤 창을 닫으면 `%LOCALAPPDATA%\dev.sumun.app\EBWebView`(UTF-8·UTF-16LE 검색)에 표식 0. 긍정 전제: localStorage 대조 표식은 잡힘. 드라이버로 켜면 `%TEMP%\scoped_dir…`로 감.

### 본문 표시·디코딩
- **X7 (높음) C26 숨은 문자가 줄 전체를 뒤집음** [확인됨] — 대상 칸: URL·CONNECT 대상·헤더·필터 되비춤·본문 첫 줄. 대상 문자: U+202A~202E, U+2066~2069, U+200E·200F·061C, U+200B~200D, U+2060, U+FEFF, U+00AD, U+3164·115F·1160·FFA0, U+E0001·E0020~E007F, C0(\x00~\x1F)·\x7F, C1(U+0080~009F). 관찰: 숨은 문자 하나마다 보이는 표시 하나, Range로 잰 x좌표가 계속 늘어남(뒤집힘 0), 상태 글자 x가 URL 끝보다 오른쪽. 긍정 전제: 숨은 문자 없는 줄은 표시 0.
- **X8 (중간) 동형 도메인·punycode** [확인됨] — 관찰: `xn--pple-43d.com` 줄에 Unicode형·punycode 함께, 섞인 문자 경고 1, Unicode 원문 줄에도 punycode, 잘못된 `xn--zz`는 원문. 긍정 전제: `apple.com` 경고 0.
- **X9 (중간) 본문 글자 보기가 창을 멈춤** [확인됨: 임의 바이트 1MiB 4.7~5.3초] — 관찰: 1MiB 임의 바이트 상세를 열 때 가장 긴 작업 ≤ 기준선 +200ms, 그동안 멈춤 버튼 300ms 안 반영. 긍정 전제: 1MiB ASCII의 마지막 표식까지 볼 수 있음.
- **X10 (중간) 상세 응답 크기·base64·헤더 바이트** — 관찰: 최대 기록 한 건 상세 JSON ≤ 4MiB, 0B·1B·1,048,575B·1,048,576B·0x00~0xFF의 디코딩 sha256 = 저장 바이트, cut·incomplete·unparsed 표시, `caf\xE9`(latin1)와 `café`(UTF-8) 구별, Set-Cookie 2개 순서·개수, 디코딩 실패면 고정 오류 문구.
- **X11 (중간) 상세를 연달아 부름** — 초당 30번 5초 → curl 20개 중앙값 기준선 +50ms·최대 +300ms, 10초 뒤 웹뷰 힙 기준선 +50MiB 이하, 마지막 상세 id = 마지막에 고른 줄.
- **X12 (중간) 압축 풀기·폭탄(N5 — 1MiB까지)** [확인됨: 웹뷰는 br 못 풂] — 대상: gzip·deflate 256MiB·1GiB, br 1GiB, `gzip, gzip`, `x-gzip`, 거짓 Content-Encoding, 모르는 값. 관찰: 결과 ≤ 1,048,576B·"1MiB에서 멈춤" 표시·1초 이하·힙 +20MiB 이하(Rust에서 풀면 작업 집합 +20MiB 이하·curl 기준선 +50ms), 잘린 본문은 일부 + "잘려서 끝까지 못 품". 긍정 전제: 작은 gzip이 정확히 풀리고 원래 압축 바이트도 16진·복사로 볼 수 있음.
- **X13 (중간) 복사** — 클릭할 때만 복사, 복사 글자 = Z5 형태, 1MiB 복사 끝남, `clipboard-read` 0, "열기" 0(`a[href]`·`area[href]`·`form[action]` 0, `window.open` 0, opener not allowed).
- **X14 (높음) C23 링크·열기** — URL 글자 클릭·더블·가운데 클릭 뒤 origin 그대로·새 창 0, `location.href='file:///…'` 뒤 출처 그대로, 끌어다 놓기로 이동 없음. 외부 스킴 처리기는 미실측(레지스트리 필요) — 정적 검사로.
- **X15 (높음) 프록시를 쓰면 Chrome 로컬망 보호가 꺼짐** [확인됨 ①~④, 작업자 재확인] — 공개 사이트가 `127.0.0.1:임의 포트`·`192.168.x.x`에 응답을 안 보는 요청(CSRF)을 보낼 수 있음 [추측: 192.168은 미실측]. 관찰(Z2): ③과 같은 환경에서 B 0·줄 "막힘(이유)". 긍정 전제: 주소창 직접 입력(`Sec-Fetch-Site: none`)·curl `-x`의 127.0.0.1:B는 각 1건. 오탐 Y4.
- **X16 (중간) 코어가 크기 때문에 지운 줄이 창에 남음** — 요청 1MiB + 응답 1MiB 300건 → 지운 건수 > 0, 1초 안에 창 id 집합 = 코어 flows_since(0) id 집합, 지운 줄을 고르면 고정 문구 "상세 없음(오래돼서 지움)". 긍정 전제: 남은 줄 상세는 열림.
- **X17 (중간) 필터 입력 정규화** — 호스트 `␠Example.COM.␠`·`*.example.com`·`*.`·`*`·`**.x`·`*.*.x`·`[::1]`·`0:0:0:0:0:0:0:1`·`::1`·`127.0.0.1`·`example.com:8080`·`bücher.de`·`аpple.com`·U+202E 값·256자, 메서드 `get, POST`·빈 칸·`GET,GET`·33개·`G E T`, 상태 `200`·`404,500`·`2xx`·`099`·`600`·`-1`·`1e2`·`200.0`·`200.5`·`0x1F4`·`２００`·33개 → Z8·Z9대로 정규화 또는 고정 오류(되비춤은 textContent로), 앱 켜짐, `200.5`가 조용히 200이 되지 않음. 긍정 전제: 바른 필터는 줄을 줄이고 풀면 원래대로.
- **X18 (중간) 필터와 커서(V17 회귀)** — 창 줄 집합 = 코어 query 결과, 필터를 바꾸면 이전 줄 0·중복 0, 상태 200 필터에서 CONNECT None → 200이 1초 안에, 밀어내기 중 지운 id 줄 0·빠진 줄 0.
- **X19 (중간) 10,000줄 그리기** [확인됨: 한 번에 307~322ms] — 500줄 묶음이 이어져 10,000줄·20,000줄 입력까지 tick 하나의 주 스레드 작업 ≤ 기준선 +50ms, `[data-flow]` ≤ 10,000, 고른 줄은 갱신 뒤에도 선택된 채, 위쪽을 읽는 중이면 새 줄 500개가 와도 화면 위치 ±1줄.
- **X20 (낮음) 리바인딩 안내** — 안내 수 = `error=="rebind"` 줄 수, 고정 문구 + 설정 파일 경로 글자, 링크·실행 요소 0, 막힌 IP·호스트는 X7 처리.
- **X21 (중간) 진행 중 기록의 상세(SSE)** — "진행 중" 표시, 1초 뒤 표식 2가 2초 안에 보임(Z17), 닫힌 뒤 incomplete 표시.
- **X22 (낮음) "curl 명령으로 복사"의 셸 주입** — Z18 (가)라 해당 없음.

## 4. 오탐 (에이전트)
- **Y1** 한글·이모지·아랍어·히브리어는 그대로(표시는 제어 문자에만), 결합 이모지(U+200D)도 읽을 수 있게. **Y2** 한글 IDN은 Unicode로, 경고 없음. **Y3** 바이너리는 16진, 1MiB JSON 글자는 끝까지. **Y4** 로컬 페이지(`localhost:5173`) → `127.0.0.1:8000` API, 주소창 직접 입력, curl·npm `-x`는 X15 차단에 걸리면 안 됨. **Y5** 대부분 사이트는 br(일부 zstd) — gzip만 풀면 쓸모가 적음 [추측]. **Y6** 필터에 `localhost`·`*.localhost`·IP, 평문·CONNECT가 한 필터에, `:포트`를 붙여도 정한 대로. **Y7** WebDriver 테스트는 `--remote-debugging-port=0`으로 동작하고 `[data-flow]`로 줄을 읽음 — C13 처리·가상화가 테스트를 깨면 안 됨. **Y8** latin1 헤더·Set-Cookie 여러 개·응답 헤더 1,000개에도 상세. **Y9** HEAD·204·304·본문 없음은 "본문 없음". **Y10** 거절 줄(상세 없음)을 골라도 이유가 보임. **Y11** 멈춤 버튼·상태 글자·허용·막힌 IP 표시 그대로. **Y12** 한글 URL을 복사해 붙여 넣으면 같은 글자.

## 5. 결정 질문 (에이전트 추천)
| 번호 | 질문 | 선택지 | 추천 | 이유 |
|---|---|---|---|---|
| Z1 | 원격 디버깅이 켜진 채 시작(X4) | (가) 문서만 (나) 상태 글자에 고정 경고 (다) 릴리스는 시작 거부, 디버그는 경고 | (다) | 켜져 있으면 다른 프로그램이 기록 전체를 읽고 버튼까지 누름 [확인됨]. 테스트는 디버그 빌드에서 같은 기능을 써서 디버그는 경고만. 릴리스 거부 실측은 PKG |
| Z2 | 프록시를 거친 공개 사이트 → 내부 IP 숫자 주소(X15) | (가) 그대로 + 문서·안내 (나) 브라우저의 교차 사이트 요청(`Sec-Fetch-Site: cross-site`)인데 출처(Origin·Referer)가 없거나 공개 주소이면 루프백·사설 IP 숫자 주소로 가는 요청을 거절(설정으로 허용) (다) 사설 IP 숫자는 모두 거절 | (나) | sumun을 켜면 Chrome의 보호가 사라짐 [확인됨]. (다)는 직접 친 주소까지 막음. (나)는 정상 개발(Y4)을 대부분 살림. `referrerpolicy=no-referrer` 로컬 페이지는 오탐 |
| Z3 | br·zstd 풀기(Y5) | (가) Rust에서 풀기(1MiB 상한, 새 크레이트) (나) 화면에 JS 해제기 (다) gzip·deflate만 | (가) | 웹뷰는 br을 못 품 [확인됨]. 상한 검사를 Rust 테스트 한 곳에 |
| Z4 | 숨은 문자 표시(X7) | (가) 보이는 표시(`⟨U+202E⟩`)로 바꿔 그리고 경고 (나) 그대로 + 아이콘 (다) 지움 | (가) | (나)는 여전히 뒤집힘 [확인됨], (다)는 무엇이 있었는지 모름 |
| Z5 | 복사하는 글자 | (가) 원래 글자 + "숨은 문자 n개 포함" 알림 (나) 화면 표시 그대로 (다) 둘 다 | (가) | 복사는 재현용이라 원본 |
| Z6 | 복사 방법 | (가) 클릭 때만 `navigator.clipboard.writeText`(새 권한 없음) (나) Tauri 클립보드 플러그인 | (가), 구현 때 실측 | 권한 목록을 늘리지 않음 |
| Z7 | 호스트 표시 | (가) punycode와 Unicode 함께 + 섞인 문자 경고 (나) punycode만 (다) Unicode만 | (가) | 한글 도메인도 읽고 가짜 도메인은 드러남. 해독기 직접 |
| Z8 | 필터의 Unicode·포트 | (가) 창이 Unicode를 punycode로(URL API), `:포트`는 떼고 안내 (나) 둘 다 오류 | (가) | 기록은 punycode, 코어는 포트 무시(N9) |
| Z9 | 상태 범위 `2xx` | (가) 개별 코드만 (나) 범위 추가 | (가) | 코어 상한 32개 |
| Z10 | 필터 적용 위치 | (가) `flows_since`의 인자로 매 조회마다 (나) `set_filter`로 코어에 저장 (다) 창에서만 | (가) | 코어 Filter를 그대로, 상태가 어긋나지 않음 |
| Z11 | 필터 저장 | (가) 저장 안 함 (나) localStorage | (가) | 웹뷰 저장소에 남는 것 없음(C29) |
| Z12 | 10,000줄 그리기 | (가) 줄마다 DOM + X19 기준, 넘으면 그때 가상화 (나) 처음부터 가상화 | (가) | 500줄 묶음 약 20ms [확인됨]. 가상화하면 테스트가 줄을 못 찾음(Y7) |
| Z13 | 큰 본문 글자 보기(X9) | (가) 앞 64KiB 먼저 + "더 보기", 바이너리면 16진이 기본 (나) 한 번에 | (가) | 임의 바이트 1MiB 글자는 5초 멈춤 [확인됨] |
| Z14 | 크기 상한으로 지운 줄(X16) | (가) 창에서도 지움 (나) 남기고 "지워짐" | (가) | 코어와 같아야 헷갈리지 않음 |
| Z15 | 리바인딩 안내(X20) | (가) 고정 안내 + 설정 파일 경로(복사만) (나) "허용" 버튼 | (가) | 버튼은 악성 사이트가 만든 줄로 영구 허용을 유도할 길 |
| Z16 | 웹뷰 자신의 요청(X5) | (가) 앱 웹뷰는 프록시를 쓰지 않게(PKG에서) (나) 그대로 기록 | (가), PKG에서 | 시스템 프록시를 켜면 앱이 자기 요청을 기록 [확인됨] |
| Z17 | 진행 중 상세 갱신(X21) | (가) rev가 바뀌면 최대 1초에 1번 다시 받음 (나) 수동 | (가) | 실시간, IPC 폭주 없음 |
| Z18 | "curl 명령으로 복사"(X22) | (가) 만들지 않음 (나) 만듦 | (가) | 헤더 값 하나로 붙여 넣는 순간 명령 실행 가능 |
| Z19 | 헤더 값을 창에 보내는 형식(X10) | (가) 값마다 base64, 화면에서 UTF-8이면 글자·아니면 `\xE9` (나) UTF-8로 바꿈 | (가) | latin1·UTF-8 구별(V8), 숫자 배열은 4배 [확인됨] |

## 6. 작은 단위 제안 (에이전트 — 작업자가 7절에서 순서를 정함)
APP-T(CORE-T 행동을 다시 한 뒤 상세·필터·숨은 문자·gzip을 이어 붙임), APP-1 상세(X1·X2·X3·X9·X10·X11·X21, X16 "상세 없음" 부분), APP-2 압축·복사(X12·X13·X14·X22), APP-3 필터(X17·X18), APP-4 숨은 문자·punycode(X7·X8), APP-5 10,000줄·지운 줄(X19·X16), APP-6 창 환경(X4·X5·X6·X20), 코어 새 노드(X15 — Z2). X3은 가장 이른 단위에, 뒤 단위는 회귀로.

## 7. 범위 밖 (에이전트)
- WID: 작은 창의 capability `windows`를 따로, 상세 명령은 빼는 것을 검토, X3·X7·X8 규칙 같이, 늘 위 창의 클릭재킹 [추측].
- PKG: Z1 릴리스 거부 실측·레지스트리 정책, Z16, 릴리스 개발자 도구(W13), 제거 때 EBWebView 지우기, 시스템 프록시를 켠 채 끌 때 경고, X14 외부 스킴 처리기.
- INFRA: WebDriver 테스트가 `%TEMP%\scoped_dir*`를 지우지 않음(895개, 6,353MiB [확인됨]).

## 사용자 결정
- 2026-11-15 사용자 지속 승인("앞으로 결정도 추천대로 하고 다 개발 끝나면 내가 확인해보고 어떤걸 수정하면 될지 말해줄게")에 따라 **Z1~Z19는 모두 위 표의 추천**으로 정한다. APP 보고서 결정 항목에 모은다.
- 작은 단위 순서·배정(작업자 — 대기 파일 P는 마지막 단위가 만드는 `ui/text.js`):
  - APP-1 상세(새 창 명령 `flow_detail`, 헤더 표·본문 글자/16진·64KiB 먼저): X1·X2·X3·X9·X10·X11·X21, X16의 "상세 없음", Y3·Y8·Y9·Y10, Z13·Z17·Z19
  - APP-2 압축 풀기(Rust — br·gzip·deflate 1MiB)·복사: X12·X13·X14·X22, Y5·Y12, Z3·Z5·Z6·Z18
  - APP-3 필터 입력(flows_since 인자): X17·X18, Y6, Z8·Z9·Z10·Z11
  - APP-4 10,000줄·지운 줄 맞추기: X19·X16, Y7·Y11, Z12·Z14
  - APP-5 창 환경(원격 디버깅 경고·외부 자원·웹뷰 저장소·리바인딩 안내): X4·X5·X6·X20, Z1·Z15
  - APP-6 프록시 경유 사설망 보호(코어 판정 — 에이전트는 CORE 새 노드를 제안했지만 CORE는 ✅라 APP 아래에 둔다): X15, Y4, Z2
  - APP-7 숨은 문자·punycode 표시(`ui/text.js`): X7·X8, Y1·Y2, Z4·Z7
