# [NET-6] 화면 — 보안 검토 사례(구현 전)

- 출처: 검토 에이전트(새 컨텍스트, 2026-12-03). 작업자는 해결안을 알려 주지 않음(O10). 읽은 것: purpose-tree NET-6 줄, net-cases.md, NET-T.test.ts, src/app.rs, build.rs, capabilities, tauri.conf.json, net_link.rs, netconn.rs, net_client.rs, ui/*. progress.md·for-me·method-feedback·커밋 메시지는 읽지 않음.
- 새로 받은 이유(O59·O92): NET-6은 새 창 명령(창 → 앱 입력 경로)과 새 화면 출력(수집기·DNS 글자 → 웹뷰)을 만든다 = 새 공격면.
- 아래 0~3절은 검토 에이전트 보고 그대로, 4절(배정)과 5절(결정)은 작업자가 더함.

## 0. 확인한 사실 [확인됨: 소스 읽기 — 검토 에이전트]

| # | 사실 | 근거 |
|---|---|---|
| F1 | 창 명령은 여섯 개(proxy_state·flows_since·set_paused·paused·flow_detail·collector_state)이고, 위젯은 넷(collector_state·flow_detail 없음). 명령 목록은 `build.rs`에 따로 있음 | `build.rs:7`, `capabilities/*.json`, `src/app.rs` `invoke_handler` |
| F2 | `ConnRow.id`도 HTTP `Flow.id`도 1부터 — **두 id 공간이 겹침**. `flow_detail(id)`는 id만 받음 | `netconn.rs` `next_id: 1`, `app.rs` `flow_detail` |
| F3 | `NetLink::status()`는 `연결 n · 놓친 n · 버린 n`만. **지운 줄 수(`Table::evicted`)와 프로그램 합계(`Table::programs`, D13)는 창으로 가는 길이 없음**. 계정 모름 수(`unowned`)는 `Sink::status`에서 버림 | `net_link.rs` |
| F4 | 표 상한은 줄 수(10,000)뿐, 바이트 상한 없음. 경로 1024자, 프로그램 이름 최대 1023자, DNS 이름 253자에서 자르고 `…` | `netconn.rs` `Limits`, `net_link.rs` `cap_path` |
| F5 | `prog`는 경로 마지막 조각. 시작 기록이 없으면 PID 0·4는 `System`, 그 밖은 `(pid N)` → **파일 이름이 `System`·`(pid 4)`인 실행 파일은 고정 표시와 같은 글자** | `netconn.rs` `open` |
| F6 | D10 (나)의 "sumun 바깥 연결 = 프록시 중계 표시"가 표에 없음(루프백만 숨김) | `netconn.rs` `is_loopback` |
| F7 | `sent`·`recv`는 u64 포화 덧셈. JSON 숫자가 2^53을 넘으면 JS Number 정밀도 잃음 | `netconn.rs` |
| F8 | main.js `dropEvicted`는 상태 글자에서 ` · 지운 기록 (\d+)건`을 찾아 HTTP id 1..N을 지움. `trimRows`는 `rows` Map 하나로 10,000줄 | `ui/main.js` |
| F9 | CSP `script-src 'self'`, 인라인 스크립트 없음. 화면은 `textContent`·`visible()`로만. NET-T 대기 파일은 `ui/net.js` | `tauri.conf.json`, `NET-T.test.ts` |
| F10 | 기록 멈춤 중에는 Kernel-Network 이벤트만 버리고 프로세스·DNS 기억은 갱신 | `net_link.rs` `event` |

## 1. 사례 표(검토 에이전트)

| 번호 | 심각도 | 공격·우회 시나리오(구체 입력값) | 지금 막는 것 | 기대(시험으로 확인할 관찰) | 시험 층 |
|---|---|---|---|---|---|
| V1 | 높음 | **위젯에서 새 명령 호출**: widget 창 CDP에서 `invoke('<새 연결 명령>', …)`와 `invoke('collector_state')` | widget.json에 없음 | 위젯에서 둘 다 거부, 연결 줄 글자 0. 긍정 전제: main에서는 줄을 돌려줌 | CDP + 정적(widget.json 넷 그대로, `core:` 없음) |
| V2 | 높음 | **명령 등록 어긋남**: 새 명령이 `generate_handler!`에만 있고 `build.rs`·default.json에 없음, 또는 반대 | 없음 | `build.rs` = `generate_handler!` = default.json `allow-*`(main), widget.json에 새 명령 0 | 정적 |
| V3 | 높음 | **통과 명령**: 창 인자가 수집기 메시지에 섞임 — `{after:0, raw:"{\"cmd\":\"stop\"}"}`, `{provider:…}`, `{pipe:"\\\\.\\pipe\\x"}` | 없음(N35) | 모르는 칸 거부(FilterArgs `deny_unknown_fields`와 같은 모양). 새 명령이 파이프에 쓰는 바이트 0. 창이 고를 칸은 정해진 숫자·필터뿐 | Rust 단위 + 정적 |
| V4 | 중간 | **인자 모양**: `after`에 `"5"`·`-1`·`1.5`·`1e20`·`null`·`[]`·`{}`·빠짐·`2^64`, 줄 수 인자(있다면) `1e9`·`0`·`-5` | Tauri 형 검사 | 형이 틀리면 거부. 응답은 코어 상한 이하. 오류 글자에 입력 되비춤 없음 | Rust 단위 + CDP |
| V5 | 높음 | **응답 크기 폭발**: 10,000줄이 모두 1023자 이름(`\u0000`·RLO로 채움) + 253자 DNS 이름 | 줄 수 10,000만 | 한 번 응답이 정한 상한(500줄·4MiB) 이하, 남은 줄은 이어 받기로 모두 받음(긍정 전제). 메인 스레드 긴 작업 1회 ≤ 200ms | Rust 단위 + CDP |
| V6 | 중간 | **호출 폭주와 잠금 경쟁**: 새 명령을 1초 200번 부르는 동안 연결 이벤트 1만 개 | 없음 | 그동안 `proxy_state`·`collector_state` 응답 1초 안. 버린·놓친 증가 0(기준선 대비 O43), 최종 줄 수 기준선과 같음 | CDP |
| V7 | 높음 | **같은 id 공간(F2)**: HTTP 줄 id 1(쿠키·본문)과 연결 줄 id 1이 함께 있을 때 연결 줄 클릭 | 없음 | HTTP 상세가 보이지 않음. 연결 줄에 `data-flow` 0. 연결 줄 클릭 때 `flow_detail` 호출 0 | CDP |
| V8 | 중간 | **HTTP 줄 흉내(N34)**: DNS 이름 `GET http://bank.example/ 200`, 경로 끝 `POST http%3A…`. 연결 줄이 `#flows` 안에 섞임 | 없음 | 연결 줄은 `#flows` 밖, `[data-flow]`에 안 잡힘, 종류 표시("연결"), 메서드·상태 칸 없음. 위젯 줄·건수에 연결 줄 0 | CDP |
| V9 | 중간 | **필터 섞임**: 호스트 `example.com`·메서드 `GET`·상태 `200` 필터 + `example.com` 이름 붙은 연결 줄 | 없음 | `[data-filter-state]`·HTTP 줄 수가 연결 줄로 바뀌지 않음. 연결 줄 표시는 D-V4대로. `flows_since` 응답에 연결 줄 0 | CDP + Rust 단위 |
| V10 | 높음 | **지운 수 해석 충돌(F8)**: 이름이 ` · 지운 기록 9999건`. HTTP 줄 3개 + 연결 줄 10,001개(지운 줄 1) | 없음 | HTTP 줄 3개 그대로(HTTP `dropEvicted`가 연결 쪽 숫자로 움직이지 않음). 반대로 HTTP 지운 기록이 연결 줄을 지우지 않음 | CDP |
| V11 | 높음 | **지운 줄·놓친·버린이 0으로 보임(N28·F3)**: 서로 다른 TEST-NET 10,050곳, 상태 줄 `{"lost":7,"unowned":3}`, 형이 틀린 이벤트 5개 | 놓친·버린만 상태 글자에 | "지운 줄 50", "놓친 7", "버린 5"가 보임. id 1~50이 화면에서 사라지고 51이 남음. 긍정 전제: 폭주 없는 실행에서는 0으로 표시. 계정 모름은 D-V6대로 | Rust 단위 + CDP |
| V12 | 중간 | **폭주로 숨기기(N29·D13)**: `y.exe` 연결 1개 뒤 `x.exe`가 UDP 10,050곳 | 합계가 창으로 가는 길 없음 | 폭주 뒤 `y.exe`가 줄 또는 프로그램 합계(연결 1)로 보임, `x.exe` 합계 연결 10,050 | CDP |
| V13 | 중간 | **창 쪽 상한이 HTTP를 밀어냄**: 연결 줄 10,000 + HTTP 줄 5 | `trimRows`가 Map 하나로 셈 | HTTP 줄 5개 그대로, 상세 열림. 연결 줄 쪽 창 개수 상한 이하 | CDP |
| V14 | 높음 | **표식 글자(N32)**: DNS `<img src=x onerror=alert(1)>.example`, `</li><script>alert(1)</script>`, 경로 끝 `a&amp;b';x.exe`, `"><svg onload=alert(1)>` | textContent | 글자 그대로(`&amp;`도), `[data-conn]` 안 img·script·svg·iframe 0, `alert` 호출 0, 줄마다 자식 요소 수 같음 | CDP + 정적(net.js에 `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval`·`new Function`·`setAttribute('on…` 0) |
| V15 | 높음 | **숨은 문자가 다른 자리로 샘**: 프로그램 `gpj.‮exe.txt`, DNS `a​b.example`, NUL, U+2066, U+115F. 줄 글자는 고쳐도 `title`·`aria-label`·상세 칸에 원문 | HTTP 줄에만 `visible()` | 줄 글자·title·aria·상세 칸 모두 `⟨U+202E⟩`처럼. 원래 RLO 0. 긍정 전제: 숨은 문자 없는 줄은 ⟨U+ 0 | CDP |
| V16 | 중간 | **양방향 칸 넘침**: 강한 RTL 글자(`שלום.example`, 아랍 문자) 때문에 뒤 숫자가 앞 칸으로 넘어가 보임 | 없음 | 칸(프로그램·상대·보냄·받음)이 방향 격리된 별도 요소. 보냄·받음 칸 innerText가 숫자만 | CDP |
| V17 | 중간 | **동형 punycode·긴 이름**: `xn--80ak6aa92e.com`, `аpple.com`(키릴 а), 253자에서 잘려 `…` | 없음 | 유니코드형·punycode 안내·섞인 문자 경고가 HTTP 줄과 같은 규칙. 잘린 이름에 엉뚱한 `[punycode …]` 없이 잘림 표시만 | CDP(+ text.js 단위) |
| V18 | 중간 | **초장문 칸 넘침**: 1023자 공백 없는 프로그램 이름, 253자 이름 | 없음 | 줄 높이가 보통 줄과 같고 가로 스크롤 없음. 잘림 표시. 프로그램 이름은 끝(확장자)이 보이게 잘림 | CDP |
| V19 | 높음 | **같은 이름 다른 경로(N31)**: `…\Program Files\Google\Chrome\Application\chrome.exe`와 `…\Users\<나>\AppData\Local\Temp\x\chrome.exe` | 경로는 표에만 | 두 줄이 화면에서 구별됨(경로 또는 "같은 이름 다른 경로"). 경로 글자도 숨은 문자 표시 | CDP |
| V20 | 높음 | **고정 표시 흉내(F5)**: 실행 파일 이름 `System`(확장자 없음), `(pid 4)`, `System.exe`, `svchost.exe`(Temp) | 없음 | 경로가 있는 `System`·`(pid 4)` 줄이 진짜 `System`·"시작 기록 없음" 줄과 화면에서 구별됨 | Rust 단위 + CDP |
| V21 | 높음 | **"프록시 중계" 표시 흉내(D10·F6)**: `%TEMP%\sumun.exe`(다른 PID)가 바깥 연결 | 표시 없음 | 중계 표시는 앱 자신의 PID 줄에만, 이름만 같은 다른 PID 줄에는 0. 긍정 전제: 앱 자신의 바깥 연결에는 표시 또는 D-V2대로 숨김 | Rust 단위 + CDP |
| V22 | 중간 | **응답에 넣는 것(D3·PID)**: 경로 `\Device\HarddiskVolume3\Users\<다른계정>\…` | 수집기 계정 거르기(D2) | 응답 JSON 칸 목록이 정해져 있음(정적: 직렬화 구조체 칸 = 결정 목록). 위젯·트레이 글자에 경로·PID 0 | Rust 단위 + 정적 |
| V23 | 중간 | **수집기 상태 문구 위조**: 이름이 `연결됨`·`수집기 확인 실패`인 줄, 가짜 수집기가 상태를 꾸밈(N1) | 상태는 고정 문구 | `[data-net-state]`가 `^(수집기 확인 중|연결됨|수집기 없음|수집기 확인 실패|수집기 판이 다름|수집기 시작 못함|수집기 바쁨)( · [가-힣 ]+ \d+)*$`에 맞고, 연결 줄 목록 밖 | CDP + 정적 |
| V24 | 중간 | **큰 수(F7)**: `size=18446744073709551615` 두 번(포화), 보냄 9007199254740993(2^53+1) | u64 포화 | `data-sent`·화면 글자가 코어 값과 정확히 같음(반올림 없음), 음수·NaN·Infinity 0 | Rust 단위 + CDP |
| V25 | 낮음 | **기록 멈춤(N37·D14)**: 멈춘 동안 (a) 새 연결 (b) 이미 있는 줄의 크기 증가 (c) 멈춘 동안 시작한 `p.exe`가 재개 뒤 연결 | KN만 버림(F10) | (a) 새 줄 0 (b) 기존 줄 크기 그대로 (c) 재개 뒤 `p.exe` 줄이 이름 있게(긍정 전제). 멈춤 표시가 연결 칸에도 | CDP |
| V26 | 낮음 | **갱신 비용**: 연결 줄 10,000개에서 300ms마다 전체를 다시 받거나 그림 | 없음 | 바뀐 줄 없을 때 한 틱 응답 ≤ 1KiB, 한 틱 DOM 변경 0, 1분 동안 긴 작업(>50ms) 0. 긍정 전제: 기존 줄 크기 변화가 1초 안에 반영 | CDP |
| V27 | 낮음 | **정적 경계 유지**: CSP·capabilities를 넓힘(`'unsafe-inline'`, `connect-src`, `core:default`), 인라인 `<script>`·`on*=` | CSP | CSP 문자열 지금과 같음. default.json 추가는 새 명령 `allow-*` 하나. html 인라인 스크립트·이벤트 속성 0 | 정적 |

## 2. 결정이 필요한 항목(검토 에이전트 추천)

| D-V | 질문 | 선택지 | 추천 | 이유 |
|---|---|---|---|---|
| D-V1 | 새 명령 꼴 | (가) `conns_since(after)` + 상한(500줄·4MiB) / (나) 매번 전체 / (다) 상태와 줄을 한 명령 | (가) | V5·V6·V26. flows_since와 같은 모양. 크기 변화를 받으려면 줄마다 rev 필요 |
| D-V2 | D10 (나) "프록시 중계" 표시를 NET-6에서 | (가) PID로 판정해 표시 / (나) sumun 자신의 연결 숨김 / (다) 미룸 | (가) | 표시 없으면 같은 요청이 두 줄(N34). 이름 판정은 흉내 가능(V21) |
| D-V3 | 응답에 넣는 칸 | (가) prog·path·peer·proto·sent·recv·id / (나) (가)+PID / (다) 이름만 | (나) | PID로 같은 이름 둘 구별. 경로는 D3 (나). 위젯·트레이에는 내보내지 않음 |
| D-V4 | HTTP 필터가 연결 줄에도 걸리나 | (가) 걸지 않음 / (나) 호스트만 | (가) | 메서드·상태 없는 줄을 HTTP 필터로 셀 때의 혼동(N34) 없앰 |
| D-V5 | 지운 줄 수를 창에 어떻게 | (가) 상태 글자에 더함 / (나) 따로 숫자 칸 | (나) | 글자 해석 충돌(V10) 없음 |
| D-V6 | 계정 모름 수를 보이나 | (가) "계정 모름 n" / (나) 안 보임 | (가) | 줄이 빠진 이유를 앎(N28 "0으로 보이지 않음") |
| D-V7 | 프로그램 합계(D13)를 NET-6에서 | (가) 보임 / (나) 다음 단위 | (가) | 없으면 N29를 화면에서 확인할 방법 없음(V12) |
| D-V8 | 연결 줄을 클릭하면 | (가) 상세 없음(줄 안에 경로까지) / (나) 연결용 상세 칸 | (가) | 새 명령 안 늘리고 id 충돌(V7) 피함 |
| D-V9 | 바이트 상한(D11 64MiB 예) | (가) NET-6에서 / (나) NET 보고서에서 실측 뒤 | (나) + 결정 항목 | 최악 약 90MB [추측]. 폭주 실측(관리자)과 함께 |

## 3. 이 단위에서 시험하기 어려운 것(검토 에이전트)

| 항목 | 이유 | 보낼 곳 |
|---|---|---|
| 실제 ETW 폭주의 놓친 이벤트(N28) | 관리자·실제 서비스 필요. NET-6은 상태 줄로 표시만 | NET 보고서 실측(사용자 관리자 실행) |
| 다른 계정 줄이 실제로 오지 않는지(D2·D3) | 두 번째 계정과 실제 수집기 | NET-3d 실측 또는 NET 보고서 |
| 실제 `\Device\HarddiskVolumeN` 경로·사용자 이름 화면(N31 실물) | 실제 프로세스 시작 이벤트 | NET 보고서 실행 증거(`curl.exe --noproxy *`, O52) |
| 가짜 DNS-Client 이벤트(N25 ①)가 화면에 닿는지 | NET-1에서 확인, 화면은 V14·V15 입력으로 덮음 | 추가 없음 |
| 장시간 메모리(10,000줄 × 최장 칸) | 기준값 미정(D-V9) | NET 보고서 결정 |
| 화면 공유·늘 위 위젯 노출 | 위젯에 새 명령을 주지 않으면 해당 없음(V1) | 위젯에 연결 요약을 넣는 단위가 생기면 사례 새로 |

## 4. 배정(작업자 — NET 보고서 결정 항목, O28)

- **NET-6(이 단위)**: V1·V2·V3·V4·V5(Rust 단위 — 응답 상한·이어 받기)·V7·V8·V9·V11(Rust 단위 — 숫자 칸·화면 0 표시 긍정 전제)·V14·V15·V16·V17·V18·V19·V20·V22·V23·V24·V25·V27.
- **새 NET-6b(나눔)**: V6·V10·V12·V13·V21·V26, V5·V11의 앱 1만 줄 폭주 부분. 이유: 앱에 1만 줄 넘게 넣는 시험(메모리·시간 — INFRA-38·NET-4d와 같은 사정)과 앱 자신의 PID 판정(V21 — 표에 앱 PID를 넘기는 새 길)이 따로 묶임. D-V2·D-V7도 NET-6b에서 구현.
- 3절 항목은 검토 에이전트 제안대로.

## 5. 결정(자율 승인 — NET 보고서 결정 항목)

- D-V1 (가) `conns_since` — 인자는 struct 하나(`{q:{after}}`, `deny_unknown_fields`, V3), 한 번에 500줄·약 4MiB, 줄마다 rev(바뀔 때마다 새 번호).
- D-V2 (가) — **NET-6b**에서.
- D-V3 (나) 칸 = id·rev·pid·prog·path·proto·peer·name 표시용 글자·sent·recv(sent·recv는 **글자**로 — V24 정밀도).
- D-V4 (가) HTTP 필터는 연결 줄에 걸지 않음.
- D-V5 (나) 지운 줄·놓친·버린·계정 모름은 응답의 숫자 칸. 화면은 그 숫자로 고정 문구를 만든다.
- D-V6 (가) "계정 모름 n" 보임.
- D-V7 (가) — **NET-6b**에서.
- D-V8 (가) 상세 없음(줄 안에 경로).
- D-V9 (나) NET 보고서 결정 항목.
