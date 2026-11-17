# [APP] 중간 확인 보고서 (큰 단위: 앱 창)        2026-11-17, main = (이 보고서 커밋)

> **사용자 답(2026-11-17): "모두 추천대로"** → 결정 1~16 모두 추천(가). 순서(추천): ① INFRA(결정 3 — 테스트 흔들림, 테스트 도우미 수정은 그때 "테스트 수정 허용"을 채팅으로) ② 작은 단위 APP-8(결정 1·11) 뒤 APP ✅ ③ 방식 보정 반영 `[RULE]`(결정 4 — O62~O84) ④ PKG 첫 작은 단위로 창 이동 차단(결정 2)·원격 디버깅 릴리스 거부(결정 8). 결정 16(`%TEMP%\scoped_dir*` 정리)은 지우기 전에 대상을 보여 드리고 확인받습니다.
>
> (답하기 전 안내) 개발 중에 "앞으로 결정도 추천대로"(2026-11-15)라고 하셔서, 아래 결정은 대부분 **이미 추천대로 구현**돼 있습니다. 바꾸고 싶은 번호만 알려 주세요. **새로 답이 필요한 것은 결정 1·2·3·4입니다**(★ 표시).

## 결과 요약
- **작은 단위:** APP-T, APP-1~7, 모두 8개가 끝났고 `main`에 병합했습니다. 목적 나무의 APP는 "🔨 확인 대기"입니다. 이 보고서를 승인하시면 ✅로 바꿉니다.
- **전체 테스트:** 593개(Node 412 + Rust 181) 통과 / 0개 실패 / **큰 단위 대기 0**입니다 [확인됨: 실행 증거 1].
  - 큰 단위 테스트 APP-T 3개(흐름·표시·보호)는 마지막 단위 APP-7이 `ui/text.js`를 만들기 전까지 대기였습니다. 지금은 대기 없이 실제 검사로 통과합니다.
  - **다른 일과 겹치거나 연달아 돌리면 앱 테스트 1개가 흔들립니다.** 감사자 실행(검토 에이전트와 겹침)은 13개가 실패했고, 그중 4개는 포트 충돌이었습니다. 제 혼자 실행도 첫째는 1개 실패(app5-app X20 `connect EADDRINUSE`)였고, 둘째는 실패 0이었습니다.
  - 원인 후보를 찾았습니다. 전체 실행이 한 번 끝나면 **TIME_WAIT 연결이 약 11,300개** 남습니다. 동적 포트는 16,384개입니다 [확인됨: `Get-NetTCPConnection`, `netsh`]. 1~2분 뒤에는 수백 개로 줄어듭니다 → **결정 3★**.
- **검토 에이전트 확인(새 컨텍스트):**
  - 에이전트가 본 것은 목표 문서 `docs/ai/purpose-tree.md`, `src/`, `ui/`, 설정 파일, `test/`(읽기와 개별 실행만), 실행기뿐입니다. 진행 기록, 사용자 문서, 사례 문서, 커밋 메시지는 읽지 않았습니다.
  - 결과는 **일치 25 / 일부 일치 1 / 불일치 0 / 확인 못함 0**입니다.
    - 일부 일치는 APP-7 숨은 문자 범위입니다. 형식 문자 57개가 표시로 바뀌지 않습니다 → **결정 1★**.
  - 기록 글자가 창에서 스크립트로 실행되는 경로는 찾지 못했습니다. URL과 헤더에 `<svg onload>`·`<img onerror>`를 넣어도 실행되지 않았습니다.
  - 창 명령의 입력 검사도 확인했습니다. 잘못된 id·인자, 허용되지 않은 명령은 모두 거절됐습니다.
  - 위험은 중간 2개(결정 1★·2★)와 낮음 여러 개(결정 5·6·8·9)입니다. 실험 스크립트는 `scripts/review/app/`(0ca8e20)에 있습니다.
  - 그중 `text-gaps.mjs`와 `app-probe2.mjs`는 제가 다시 돌려 같은 결과를 얻었습니다(실행 증거 3·4).
- **개발 방식 감사(method-auditor, 입력은 노드 ID "APP"만):**
  - 하위 노드 8개는 기계 검사 위반이 없습니다. ⚠ 허용됨이 2개(APP-2·APP-5) 있는데, 허락받은 테스트 수정입니다.
  - 경미한 점이 2건 나왔습니다. 하나는 O57과 O26이 겹친 것이고, 다른 하나는 6547cf3 검증 스크립트가 저장소 밖에 있었던 것입니다(O19).
  - 방식 보정 후보 O79~O84가 새로 나왔습니다 → 결정 4★. 기록은 `docs/method-feedback.md`에 있습니다.
- **실제 클라이언트 실측(O52, 제가 직접):** APP-T 흐름의 경로 9개를 curl·원시 TCP·Chrome으로 한 번씩 확인했습니다. 모두 OK입니다 [확인됨: 실행 증거 2]. 볼 수 없었던 경로는 없습니다.

## 흐름 (실제 값 — 실행 증거 2의 스크립트)
```
 curl.exe / 원시 TCP / Chrome ──-x 127.0.0.1:30336──▶ sumun ──▶ 목적지(127.0.0.1:61012)
                                                       │
                                                       └─ 창(Tauri) 300ms마다 flows_since → 목록 줄 / 줄 클릭 → flow_detail(id) → 상세
 ① POST /submit?x=1  → 목적지 1번(via 1.1 sumun), 창 "POST http://127.0.0.1:61012/submit?x=1 200 → 127.0.0.1:61012 요청 11B 응답 16B"
 ② CONNECT           → 창 "CONNECT 127.0.0.1:61012 200 → 127.0.0.1:61012 ↑93B ↓143B 4ms"
 ③ [기록 멈춤]        → 상태 "… · 기록 멈춤 · …", curl 200, 창 줄 2 → 2, 다시 누르면 "/resumed" 줄
 ④ /detail-mark 줄 클릭 → 상세 "요청 헤더 (5개) … X-Mark report … 응답 본문 16바이트 body-mark-report"
 ⑤ 호스트 필터 localhost → "필터: 호스트 localhost", 1줄("/only-local")만, 빈 필터 → 6줄
 ⑥ 경로에 U+202E      → 창 "GET http://127.0.0.1:20082/a⟨U+202E⟩gnp.exe 200 …"(data-hidden=1)
    http://xn--pple-43d.invalid/ → 창 "… unreachable [유니코드 аpple.invalid] ⚠ 섞인 문자"(첫 글자가 키릴 а)
 ⑦ 응답 헤더 x-evil: <img src=x onerror="…set_paused…"> → 상세에 글자 그대로, 실행 요소 0, 멈춤 false
 ⑧ gzip 46바이트 → curl은 46바이트 그대로 받음, 상세 [풀어 보기] → "풀었음 420바이트"
 ⑨ Chrome(--proxy-server) http://localhost:A 페이지가 127.0.0.1:B로 fetch 2개
      출처 있는 것(/allowed) → B가 받음 / 출처 없는 것(/blocked) → B가 못 받음
      창 "GET http://127.0.0.1:30414/blocked private-net (127.0.0.1) — 다른 사이트에서 이 PC·내부망 주소로 보낸 요청이라 막음(사설망 보호). 믿는 사이트면 …crossSiteAllow에 넣고 앱을 다시 켜세요"
```
- 상태 글자 끝의 `⚠ 원격 디버깅이 켜져 있음`은 실측용 WebDriver가 켠 것입니다. 평소 실행에는 붙지 않습니다(APP-5).

## 결정이 필요한 항목
★ = 새로 답이 필요함. 나머지는 개발 중에 추천대로 정해 이미 구현했습니다(바꾸고 싶으면 번호로).

| # | 항목 | 선택지 | 추천 | 이유 | 현재 구현 |
|---|---|---|---|---|---|
| 1★ | **숨은 문자 목록에 빈 곳** — 보이지 않는 형식 문자 57개(U+2061~2064 보이지 않는 연산자, U+206A~206F, U+FFF9~FFFB, U+0600~0605 등)가 표시 없이 그대로 그려지고, 숨은 문자 수도 0으로 셉니다 [확인됨: text-gaps.mjs 재실행, 검토 에이전트의 실제 앱 실측]. 함께: 긴 `xn--` 이름(코어가 꼬리표 길이를 제한하지 않음) 해독이 60,000자에 224ms, 아랍·히브리 글자 줄의 방향 격리 없음 | (가) 작은 단위 **APP-8** 하나 더: 목록 대신 유니코드 범주(형식 문자 Cf·줄/문단 구분 Zl·Zp·제어 Cc)로 잡고 이모지용 ZWJ·VS16만 예외, 꼬리표 63자·호스트 253자가 넘으면 꼬리표 생략, 줄 글자에 방향 격리 (나) 그대로 + 문서 | (가) | 목표("숨은 문자 표시")와 어긋나는 유일한 항목입니다. 범주로 잡으면 유니코드에 새 문자가 생겨도 따라갑니다. 크기가 작습니다. | 목록(X7 사례 집합)만 |
| 2★ | **창 안에서 화면 이동을 시도하면 요청 하나가 밖으로 나갑니다** — 창 스크립트가 `location`을 바꾸거나 `<a>`를 누르면, 창은 `tauri.localhost`에 남지만 목적지가 `GET /nav-location?secret=1`을 받습니다 [확인됨: app-probe2.mjs 재실행]. `window.open`·form은 0입니다. CORE 결정 6(W4 좁힘)과 같은 WebView2 동작입니다. 지금은 스크립트를 넣을 경로가 없어(검토 에이전트도 못 찾음) 바로 위험하지는 않습니다 [추측] | (가) PKG 전에 작은 단위로: CSP에 `form-action 'none'; base-uri 'none'; frame-src 'none'` 추가 + 이동이 나가기 전에 막는 방법(WebView2 이동 시작 이벤트) 조사 (나) APP-8에 함께 (다) 그대로 | (가) | 주입 경로가 생기면 기록을 밖으로 빼는 통로가 됩니다. 다만 Tauri·WebView2 동작 조사가 필요해 숨은 문자와 섞지 않는 편이 깔끔합니다. CSP 변경은 보안 규칙이라 사례를 먼저 받습니다(O10). | 이동은 막지만 요청 1개는 나감 |
| 3★ | **전체 테스트의 흔들림 원인 후보: 연결용 포트 고갈** — 전체 실행이 끝나면 TIME_WAIT가 약 11,300개(동적 포트 16,384개 중), 그 상태에서 다음 앱 테스트가 WebDriver에 연결할 때 `connect EADDRINUSE` [확인됨]. 이 큰 단위 동안 "n번째 일치"가 반복된 원인(E535·E540·E550·E556·E561)으로 보입니다 [추측] | (가) 새 INFRA 단위: ① 앱 도우미(`test/core/_app.mjs`)의 WebDriver 요청을 연결 재사용(keep-alive)으로 — 테스트 수정 허용 필요 ② 실행기가 따로 묶음 앞에서 TIME_WAIT를 재서 많으면 기다림 (나) 그대로(다시 돌림) | (가) | 흔들림이 예상 판정을 약하게 만듭니다(감사 관찰 O79). ①이 근본 해결에 가깝고, ②는 안전망입니다. | 실패하면 사람이 다시 돌림 |
| 4★ | 방식 보정 후보 승인: **O79~O84**(이번 감사 — `docs/method-feedback.md`), 그리고 **O78**(INFRA-18 때부터 대기). 승인된 O62~O77은 아직 CLAUDE.md·check-method에 **반영 대기**입니다 | (가) 모두 승인, 다음 INFRA 단위에서 O62~O84를 함께 반영 (나) 번호별로 | (가) | 대부분 기록 방식을 분명히 하는 것입니다. 반영이 밀리면 감사마다 같은 관찰이 나옵니다. | 미승인 / 반영 대기 |
| 5 | 사설망 보호(APP-6)의 한계: ① 다른 사이트가 `no-referrer`로 사설 IP에 GET을 보내면 출처 신호가 없어 막지 못함(V2) ② HTTPS·WebSocket(CONNECT)은 판정하지 않음 ③ 요구 문장을 넓힘(Q11 — "Sec-Fetch-Site: cross-site일 때" → "출처 머리가 로컬이 아니면", 사설 IP 요청에는 그 머리가 없어서) ④ 오탐: 로컬 페이지의 no-referrer no-cors GET, OAuth form_post → `crossSiteAllow`로 열어야 함 | (가) 그대로 + 문서 | (가) | ①②는 주소창 직접 입력·개발 도구 흐름과 구별할 방법이 없습니다 | 구현됨 |
| 6 | 한 문자 체계로만 만든 가짜(전부 키릴 `аррӏе.com`)는 경고하지 못함. 경고는 라틴·키릴·그리스·아르메니아가 섞일 때만(라틴+한글은 경고 없음) | (가) 그대로(꼬리표에 `xn--…`가 보여 구별 가능) (나) 유니코드 이름엔 늘 경고 | (가) | (나)는 한글 도메인마다 경고가 붙습니다 | 구현됨 |
| 7 | 보안 테스트를 넓히거나 좁힌 것(O61): ① APP-1 a4efadc — 창 명령 집합 검사(V1)에 `flow_detail`을 더함(4→5개, "정확히 이 목록뿐"은 그대로) ② APP-2 — 회귀 "화면 코드에 href 0"을 스타일시트 링크 하나는 허용으로 | (가) 기록대로 승인 | (가) | ①은 새 명령을 의도대로 더한 것, ②는 같은 출처 CSS 파일 하나 | 구현됨 |
| 8 | 원격 디버깅 경고는 환경 변수만 봄(레지스트리 정책 경로는 보지 않음), 디버그 빌드는 경고만 | (가) PKG에서 릴리스 시작 거부와 함께 | (가) | 릴리스 빌드에서 실측해야 의미가 있습니다 | 경고 |
| 9 | 창 명령의 최상위 인자에 모르는 칸이 있어도 무시됨(`{id:1, extra:1}` 통과). 필터 객체 안은 거절 | (가) 그대로 (나) 최상위도 거절 | (가) | 무시돼도 동작이 바뀌지 않습니다(위험 낮음) | 무시 |
| 10 | 테스트 수정(사용자 허용) 3회: a4efadc(APP-1, 결정 7①), 7117539(APP-2 — 제 테스트 실수: br 폭탄 기대값·클립보드 읽기 한도), f66af6b(APP-5) | (가) 기록대로 승인 | (가) | 모두 "구현 전 코드에서 여전히 실패"를 확인함 | — |
| 11 | 숨은 문자가 소스에 들어간 일: `ui/main.js`는 고침(6547cf3 — 검증 스크립트가 저장소 밖, O19), **`test/app/app2-app.test.ts`에 2개 남음**, APP-7 정적 검사는 `ui/text.js`만 봄 [확인됨: 실행 증거 5] | (가) APP-8에서 `ui/` 전체·`test/` 정적 검사 회귀 테스트 추가 + app2 테스트 고침(테스트 수정 허용 필요) | (가) | 코드를 읽는 사람을 속일 수 있는 문자입니다. 지금 화면 코드에는 0개입니다 | ui/main.js 0, 테스트 2 |
| 12 | 개발 중 추천대로 정한 것: 디버그 빌드에서 sumun만 최적화(`opt-level = 2` — 상세 253→45ms), 풀어 보기 때 상세 JSON 최대 7MiB, 창은 상태 문구 " · 지운 기록 N건"을 읽어 지운 줄을 맞춤(문구를 바꾸면 창도), 필터를 바꾸면 고른 줄 비움, 리바인딩 안내는 경로 글자 그대로, 테스트 웹뷰 폴더는 임시 | (가) 그대로 | (가) | 각 단위 `docs/for-me/APP-*.md`에 쉬운 설명 | 구현됨 |
| 13 | 사례 재배정(O28): X15(사설망 보호) → APP-6(검토 에이전트는 CORE 새 노드를 제안했지만 CORE가 ✅라서) | (가) 그대로 승인 | (가) | 테스트·Chrome 실측으로 확인함 | — |
| 14 | 이 큰 단위 중 INFRA에서 남긴 것: INFRA-19 실행 전후 두 번 확인 안 함(Q6)·대기 파일 허용 범위 `src/`·`ui/`만, INFRA-20 정상 상태에서 hook·settings 파일 수정 허용(Q2), INFRA-21 판정 오탐(`node-plan.test.mjs`)·`process.exit(0)` 틈, INFRA-22 알려진 알림 모양만·예약 작업 구별 못 함·부정문("허용은 하지 마")도 해제 | (가) 그대로 + 기록 (나) 번호별로 다음 INFRA | (가) | 지금 흐름을 막지 않습니다. 결정 3의 INFRA 단위에서 함께 볼 수 있습니다 | — |
| 15 | 멈춤 장치(3회 연속 실패)가 관계없는 채팅 메시지("한국말로 해")로도 풀림(감사 관찰 O83) | (가) 기록만(채팅이면 사람 의사) (나) "계속" 같은 말로만 풀리게 | (가) | 풀린 메시지 원문을 기록하면(O83 제안) 충분합니다 | 아무 채팅 |
| 16 | `%TEMP%\scoped_dir*`(WebDriver 웹뷰 폴더, 약 6GB) 정리 — 이전부터 답 대기 | (가) 지움(Windows 임시 폴더, 테스트가 다시 만듦) (나) 그대로 | (가) | 디스크·메모리 부담 후보 [추측] | 그대로 |

## 자세히 볼 부분
- 단위별 쉬운 설명: `docs/for-me/APP-1.md` ~ `APP-7.md`(각 문서 끝 "먼저 볼 코드").
- 창 그리기: `ui/main.js`(`draw` 목록 줄, `loadDetail` 상세, `parseFilter` 필터, `dropEvicted` 지운 줄 맞추기), `ui/text.js`(숨은 문자·punycode).
- 창 명령: `src/app.rs`(`flows_since`·`flow_detail`), `capabilities/default.json`, `src/core/view.rs`(상세 모양), `src/core/decode.rs`(풀기 1MiB).
- 사설망 보호: `src/core/origin.rs`(`foreign`), `src/core/relay.rs`(판정 자리), `src/core/allow.rs`(`crossSiteAllow`).
- 사례 문서: `docs/ai/app-cases.md`, `app6-cases.md`.

## 실행 증거
1. 전체 테스트(다른 일이 없을 때, `main` 2431611 코드, TIME_WAIT가 157까지 줄어든 뒤): `npm.cmd test`
   ```
   ℹ tests 358 / ℹ pass 358 / ℹ fail 0 / ℹ todo 0      (병렬 묶음)
   ℹ tests 54  / ℹ pass 54  / ℹ fail 0 / ℹ todo 0      (따로 묶음)
   ℹ 묶음 시간: 병렬 81.0초 · 따로 301.5초 · Rust 17.7초
   ℹ Rust 테스트: 181개, 실패 0개
   exit=0
   ```
   `.claude/state/last-run.json`: full true, exitCode 0, total 593, failed 0. "큰 단위 대기(todo)" 줄 없음.
   - 바로 앞 실행(같은 코드, 앞 실행 직후)은 exit=1이었습니다. 따로 묶음 54개 중 1개가 실패했습니다: `app5-app.test.ts` X20 `TypeError: fetch failed … connect EADDRINUSE 127.0.0.1:27340`. 끝난 뒤 TIME_WAIT는 11,323개, 동적 포트는 49152부터 16,384개였습니다.
   - 감사자 실행(검토 에이전트 실험과 겹침)은 Node 1개, Rust 12개가 실패했습니다. 그중 AddrInUse가 4개입니다.
   - 이 보고서 전에 `feat/APP-7`에서 돌린 E561 셋째도 593개 실패 0이었습니다.
2. 경로별 실제 클라이언트: `node scripts/probe/app-report.mjs`(0ca8e20)
   ```
   상태: 켜짐 127.0.0.1:30336 · 허용 이름 없음 · ⚠ 원격 디버깅이 켜져 있음(다른 프로그램이 기록을 읽고 버튼을 누를 수 있음)
   OK  ① 평문 POST — curl 200, 목적지 1번 via "1.1 sumun", 창 "POST http://127.0.0.1:61012/submit?x=1 200 → 127.0.0.1:61012 요청 11B 응답 16B"
   OK  ② CONNECT 터널 — curl -p 200, 창 "CONNECT 127.0.0.1:61012 200 → 127.0.0.1:61012 ↑93B ↓143B 4ms"
   OK  ③ 기록 멈춤 — 멈춤 상태 "켜짐 127.0.0.1:30336 · 허용 이름 없음 · 기록 멈춤 · ⚠ 원격 디버깅이 켜져 있음(…)", curl 200, 줄 2 → 2, 재개 뒤 "GET http://127.0.0.1:61012/resumed 200 → 127.0.0.1:61012 요청 0B 응답 13B"
   OK  ④ 상세 — curl 200, 상세 앞 300자 "GET http://127.0.0.1:61012/detail-mark 200 → … 요청 헤더 (5개) 복사Host127.0.0.1:61012User-Agentcurl/8.21.0Accept*/*Proxy-ConnectionKeep-AliveX-Markreport요청 본문 0바이트본문 없음응답 헤더 (3개) … 응답 본문 복사16바이트body-mark-report"
   OK  ⑤ 호스트 필터 — 필터 상태 "필터: 호스트 localhost", 걸린 줄 1개 ["GET http://localhost:61012/only-local 200 → 127.0.0.1:61012 요청 0B 응답 16B"], 빈 필터 뒤 6줄
   OK  ⑥ 숨은 문자·punycode — 원시 TCP "HTTP/1.1 200 OK", 줄 "GET http://127.0.0.1:20082/a⟨U+202E⟩gnp.exe 200 → 127.0.0.1:20082 요청 0B 응답 6B" data-hidden=1 / curl xn--pple-43d.invalid 502, 줄 "GET http://xn--pple-43d.invalid/puny unreachable [유니코드 аpple.invalid] ⚠ 섞인 문자"
   OK  ⑦ 표식 헤더 — curl 200, 상세 글자 "x-evil<img src=x onerror=\"window.__TAURI_INTERNALS__.invoke('set_paused',{paused:true})\">…", 실행 요소 0, 멈춤 false
   OK  ⑧ gzip 풀어 보기 — curl 200 받은 46B(압축 46B 그대로), 버튼 true, 상태 "풀었음 420바이트"
   OK  ⑨ 사설망 보호(Chrome) — B가 받은 요청 ["/allowed","/curl"], curl 200, 막힌 줄 "GET http://127.0.0.1:30414/blocked private-net (127.0.0.1) — 다른 사이트에서 …", 안내 " — 다른 사이트에서 이 PC·내부망 주소로 보낸 요청이라 막음(사설망 보호). …"
   결과: 모두 OK
   ```
   끝난 뒤 sumun·tauri-driver·msedgedriver 0개 [확인됨: Get-Process].
3. 숨은 문자 빈틈(결정 1): `node scripts/review/app/text-gaps.mjs`(0ca8e20, 제가 다시 돌림)
   ```
   U+2061	FUNCTION APPLICATION (보이지 않음)	아니오(그대로)	0
   U+FFF9	INTERLINEAR ANNOTATION ANCHOR	아니오(그대로)	0
   Cf·Zl·Zp 범주 중 visible이 그대로 두는 문자 57개: U+0600 … U+2028 U+2029 U+2061 U+2062 U+2063 U+2064 U+206A … U+206F U+FFF9 U+FFFA U+FFFB … U+1D17A
   http://xn--80ak6aa92e.com/	→ " [유니코드 аррӏе.com]"        (경고 없음 — 결정 6)
   punyDecode 60,000자: 224.3ms
   ```
4. 화면 이동(결정 2): `node scripts/review/app/app-probe2.mjs`(0ca8e20, 제가 다시 돌림)
   ```
   이동 location: 창 주소	http://tauri.localhost/
   이동 location: 목적지 연결 2, 받은 요청	["GET /nav-location?secret=1 HTTP/1.1 | … | Sec-Fetch-Site: cross-site | Sec-Fetch-Mode: navigate | … | Referer: http://tauri.localhost/"]
   이동 open: 목적지 연결 0, 받은 요청	[]
   이동 form: 목적지 연결 0, 받은 요청	[]
   이동 anchor: 목적지 연결 1, 받은 요청	["GET /nav-a HTTP/1.1 | …"]
   인라인 스크립트 주입	null / 인라인 이벤트 처리기 주입	null / WebSocket으로 목적지 연결 수	0
   ```
5. 소스의 숨은 문자(결정 11):
   `node -e "const fs=require('fs');const re=/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F­؜​-‏‪-‮⁠-⁯﻿]/gu;for(const f of ['ui/main.js','ui/text.js','ui/index.html','ui/style.css','test/app/app2-app.test.ts']){const n=(fs.readFileSync(f,'utf8').match(re)||[]).length;console.log(f,n)}"`
   ```
   ui/main.js 0 / ui/text.js 0 / ui/index.html 0 / ui/style.css 0 / test/app/app2-app.test.ts 2
   ```
6. 단위별 실측: `scripts/probe/app1-real.mjs` 등 각 단위의 `[ID] 실측` 커밋, 그리고 각 단위의 실제 앱 테스트(`test/app/app*-app.test.ts`). 결과는 `docs/for-me/APP-*.md`의 "확인한 것"에 있습니다.
