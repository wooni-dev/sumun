# 목적 나무

상태: ⬜ 미착수 / 🔨 진행 중 / ✅ 완료 / ⚠ 결정 필요 / ⏸ 보류
권한: Claude는 상태 변경과 작은 기능 추가만 할 수 있다(보고서에 표시). 최종 목적과 큰 기능을 추가·삭제·이동하거나 근거를 바꾸려면 사용자 승인이 필요하다.

## 최종 목적
내 PC가 인터넷과 주고받는 **모든 연결**(어느 프로그램이, 어느 서버와, 언제, 얼마나)과, 프록시를 거친 HTTP 요청·응답 내용을 **설치해서 쓰는 프로그램**과 **위젯**에서 Wireshark처럼 실시간으로 본다. Windows와 Mac에서 쓴다.

- 2026-11-27 사용자 결정으로 넓힘: "그냥 말그대로 현재 pc가 인터넷과 요청을 주고 받는 모든 건 모니터링 되야해" → 선택 "(가) Windows 내장 기록 (Recommended)". 프록시를 따르지 않는 실행 파일의 연결도 **어느 프로그램이·어디와·언제·얼마나**까지 본다(Windows 내장 이벤트 기록 ETW, 관리자 권한 필요). 내용(헤더·본문)은 지금처럼 프록시를 거친 평문 HTTP만. 큰 단위 [NET].
- 2026-11-13 사용자 결정으로 바꿈: "목표 변경 승인"(HTTPS 내용 복호화는 관심이 생기면 나중에), 웹 대시보드 대신 설치형 프로그램 + 위젯, 화면은 Tauri, 위젯은 트레이 + 떠 있는 작은 창(추천대로), "처음 만든다고 가정"(다시 만듦), "정리 진행".
- 이전 목표(HTTPS 복호화 + 웹 대시보드, Node.js)의 코드와 기록은 git 태그 `node-final`에 있다. 보안 사례 출발점으로 `docs/ai/sec-cases.md`만 남겼다.

### 완료 조건 (목표)
- 설치 파일로 설치하고 시작 메뉴(Mac은 응용 프로그램)에서 실행한다. 제거할 수 있다.
- 브라우저 프록시를 `127.0.0.1:8080`으로 설정하면:
  - HTTP는 메서드, URL, 상태 코드, 헤더, 본문이 앱 창 목록에 실시간으로 나타난다.
  - HTTPS는 사이트와 포트가 **연결 시작 때 바로** 나타나고, 주고받은 크기와 시간은 끝날 때 채워진다.
- 목록에서 하나를 고르면 상세를 본다. 호스트, 메서드, 상태 코드로 필터링한다.
- 트레이(Mac은 메뉴 막대) 아이콘으로 켜고 끄고 건수를 보며, 늘 위에 떠 있는 작은 창으로 최근 요청을 흘끗 본다.
- 프록시는 루프백에만 연다. 시스템 프록시를 sumun 포트로 켜 둔 채 끄면 경고한다.
- (NET, 2026-11-27) 프록시 설정과 상관없이, PC의 프로그램이 인터넷과 맺는 TCP 연결·UDP 주고받기가 **프로그램 이름, 상대 주소·포트(찾은 이름이 있으면 이름), 시작 시각, 보낸·받은 크기**로 앱 창 목록에 나타난다. 수집에 관리자 권한이 필요하면 그 범위를 최소로 한다(화면은 일반 권한).

### 하지 않을 것 (현재 기준)
- HTTPS 내용 복호화(루트 CA) — ⏸ 보류, 관심이 생기면 큰 기능으로 다시 연다
- 웹 대시보드(브라우저 탭)
- OS 정식 위젯(Windows 위젯 판, Mac 알림 센터 위젯) — 실시간 갱신이 안 되고 OS마다 다른 언어가 필요하다 [추측]
- 패킷 스니핑(Npcap), HTTP/2·HTTP/3·WebSocket 내용 해석, 요청 수정·재전송, 다른 PC나 휴대폰의 트래픽

## 나무

```
최종 목적: 설치형 PC 연결·HTTP(S) 실시간 모니터 + 위젯 (Rust + Tauri, Windows·Mac)
 ├ [CORE] 네트워크 코어 (Rust) — 왜: 요청을 받아 중계하고 기록하는 엔진. 모든 화면이 여기에 기댄다   ✅ (보고서 승인 2026-11-16 "모두 추천대로", CORE-6까지 끝)  (사례·결정 docs/ai/core-cases.md, 2026-11-13)
 │   ├ [CORE-T] 큰 단위 테스트: 이번 실행에서 빌드한 실제 앱을 WebDriver로 켬 → curl 평문 HTTP·CONNECT → 창에 줄 /
 │   │          127.0.0.1·::1 둘 다 차지, 선점되면 시작 거절 / 리바인딩 거절·`*.localhost` 허용 / 이상한 입력 뒤에도 계속 / 기록 멈춤   ✅ 대기 0·3개 통과(CORE-5d에서 retention.rs가 생김)  → test/core/CORE-T.test.ts
 │   ├ [CORE-1] 평문 HTTP 하나 중계 + Tauri 창에 한 줄, 127.0.0.1·::1 둘 다 바인딩(Q3), 창 안전 기본값(CSP·권한 최소·글자로만)   ✅  → Cargo.toml, build.rs, tauri.conf.json, capabilities/, src/core/{port,listen,flow,relay}.rs, src/app.rs, ui/  (C9·C33·C34·C22·C24·C28, 사례 core1-cases.md W1~W11·R1~R4)
 │   ├ [CORE-2] 요청 방어: 엄격한 해석·헤더 한도(Q10)·루프·Via(Q9)·고정 오류 응답·패닉 격리(Q12)·거절도 기록(Q11)   ✅  → src/core/{http1,guard,relay}.rs, src/app.rs  (C3~C8·C14·C15·C30·C31·C36)
 │   ├ [CORE-3] CONNECT 터널(복호화 없음), 시작 때 바로 기록, 끝날 때 크기·시간, 연결 수·시간 한도   ✅  → src/core/{tunnel,relay,flow}.rs, src/app.rs, ui/main.js  (C16·C20·C18 터널 부분, 사례 core3-cases.md T1~T20·K1~K8)
 │   ├ [CORE-4] 리바인딩 차단(Q1)·`*.localhost`(Q2)·실제 연결 주소 기록   ✅  → src/core/{dest,relay,flow}.rs, ui/main.js, Cargo.toml  (C1·C2·C10·C21, 사례 core4-cases.md B1~B22·L1~L14)
│   ├ [CORE-4b] 리바인딩 허용 이름 목록(settings.json, L5·L6)   ✅  → src/core/{allow,dest,relay,flow}.rs, src/app.rs, ui/main.js  (사례 core4b-cases.md A1~A31·M1~M17)  (B12·B13·B15 — 2026-11-14 CORE-4에서 나눔, 사용자 "모두 추천대로")
 │   ├ [CORE-5] "끄기" = 기록 멈춤(Q4 — 창 버튼·명령, 중계·포트는 그대로), 평문 줄을 요청 받자마자(N2)   ✅  → src/core/{flow,relay}.rs, src/app.rs, build.rs, capabilities/, ui/  (C12·C35, 사례 core5-cases.md V1~V4)
 │   ├ [CORE-5b] 코어 필터(호스트·메서드·상태)·창 응답 크기 상한·창이 밀린 줄 지우기(→ 5c)   ✅  → src/core/{filter,flow,relay}.rs, src/app.rs, ui/main.js  (C27 건수 부분, V12·V16·V17 — V11은 5c로)
 │   ├ [CORE-5c] 헤더·본문 담기(본문 각 1MiB·잘림·chunked는 푼 데이터·압축은 그대로, 목록에는 크기만)   ✅  → src/core/{capture,flow,http1,relay}.rs, ui/main.js  (C19, V5·V8·V13·V14)
 │   ├ [CORE-5d] 보관 상한(Q6 — 256MiB·10,000건, 진행 중·헤더도 셈)·밀어내기·지워진 건수·창이 밀린 줄 지우기·역압   ✅  → src/core/{retention,flow}.rs, src/app.rs, ui/main.js  (C17·C18·C27 크기 부분, V6·V7·V9~V12·V15)  대기 파일 src/core/retention.rs
 │   └ [CORE-6] 실제 메모리가 보관 상한의 약 2배인 원인 측정·개선(CORE 보고서 결정 1 (가) — 2026-11-16 사용자 "모두 추천대로")   ✅  → src/core/{capture,flow,retention}.rs
 │         (CORE-5를 셋으로: 2026-11-15 Claude가 나눔, 사용자 "모두 추천대로". 5c를 담기·상한 둘로: 2026-11-15 Claude — 사용자 지속 승인 "추천대로")
 │         (CORE-T·CORE-1~5: 2026-11-13 Claude가 나눔, 사용자 "모두 추천대로" — 화면 사례 C13·C23·C25·C26·C29는 APP, C11·C32는 문서)
 ├ [APP] 앱 창 (Tauri) — 왜: 기록을 목록·상세·필터로 실시간 보기                                  ✅  의존: CORE  (사례·결정 docs/ai/app-cases.md, 2026-11-16)
 │   ├ [APP-T] 큰 단위 테스트: CORE-T 행동(평문·CONNECT·기록 멈춤)을 다시 한 뒤 → 줄 고르기 → 상세에 헤더·본문 / 호스트 필터 / 숨은 문자 표시 / gzip 풀어 보기 /
 │   │          표식 헤더가 스크립트로 실행되지 않음 / 프록시를 거친 출처 없는 교차 사이트 요청은 127.0.0.1로 못 감   ✅ 대기 0(APP-7 뒤 3개 통과)  → test/app/APP-T.test.ts
 │   ├ [APP-1] 상세: 새 창 명령 flow_detail(id), 헤더 표·본문 글자/16진(앞 64KiB 먼저), 진행 중 1초에 1번   ✅  → src/core/view.rs, src/app.rs, build.rs, capabilities/, ui/  (X1·X2·X3·X9·X10·X11·X21)
 │   ├ [APP-2] 압축 풀어 보기(Rust — br·gzip·deflate 1MiB까지)·복사(클릭 때만, 열기 없음) — flow_detail의 decode 인자   ✅  → src/core/decode.rs, view.rs, app.rs, ui/  (X12·X13·X14·X22)
 │   ├ [APP-3] 필터 입력(flows_since 인자 — 호스트·메서드·상태, Unicode는 punycode로·포트 뗌)   ✅  → src/app.rs, ui/  (X17·X18)
 │   ├ [APP-4] 10,000줄 그리기·코어가 지운 줄 맞추기   ✅  → ui/main.js  (X16·X19)
 │   ├ [APP-5] 창 환경: 원격 디버깅 경고(릴리스 거부는 PKG)·외부 자원 0·웹뷰 저장소·리바인딩 안내   ✅  → src/core/webview_env.rs, src/app.rs, ui/main.js  (X4·X5·X6·X20)
 │   ├ [APP-6] 프록시를 거친 교차 사이트 요청의 사설망 보호(코어 판정, 설정으로 허용)   ✅  → src/core/origin.rs, allow.rs, relay.rs, ui/main.js  (X15)
 │   ├ [APP-7] 숨은 문자·punycode 표시   ✅  → ui/text.js, ui/main.js, ui/index.html  (X7·X8)  대기 파일 ui/text.js
 │   └ [APP-8] 숨은 문자를 유니코드 범주(Cf·Zl·Zp·Cc)로 넓힘, 긴 xn-- 꼬리표 생략, 줄 방향 격리, 화면 코드·테스트 소스 숨은 문자 정적 검사(APP 보고서 결정 1·11)   ✅  → ui/text.js, ui/main.js, ui/style.css
 │         (APP-T·APP-1~7: 2026-11-16 Claude가 나눔 — 사용자 지속 승인 "추천대로". 검토 에이전트는 X15를 CORE 새 노드로 제안, CORE가 ✅라 APP-6으로)
 │         (APP-8: APP 보고서 결정 1 (가) — 2026-11-17 사용자 "모두 추천대로". APP는 APP-8 뒤 ✅ — APP-8 끝(2026-11-17)으로 ✅)
 ├ [WID] 위젯 — 왜: 늘 켜 두고 흘끗 보기. 트레이 아이콘(켜기·끄기·건수) + 늘 위에 떠 있는 작은 창     ✅ (보고서 승인 2026-11-18 "모두 추천대로" — WID-5·WID-6 뒤)  의존: APP  (사례·결정 docs/ai/wid-cases.md, 2026-11-17)
 │   ├ [WID-T] 큰 단위 테스트: APP-T 흐름 행동(평문·CONNECT·기록 멈춤·상세·필터)을 다시 한 뒤 → 위젯에 줄·건수(쿼리 숨김) / 위젯에서 멈춤 → main·위젯 그대로 /
 │   │          main·위젯의 바깥 이동은 목적지에 요청 0 / 위젯은 상세 명령 거부 / 표식·숨은 문자 위젯 줄 / main 닫기 → 숨김(프록시·위젯 그대로)   ✅ 대기 0(WID-4 뒤 3개 실제 검사 통과 — "WID 표시·닫기" 실행 요소 검사 범위는 테스트 수정(사용자 허용) bf57511)  → test/wid/WID-T.test.ts
 │   ├ [WID-1] main 창 안 이동 차단(요청 내용이 웹뷰 밖으로 안 나감), 창 만들기마다 이동 처리기·요청 차단 정적 검사(APP 보고서 결정 2)   ✅  (WD1·WD2·WD4·WD5·WD7) → test/wid/wid1-*.test.ts, wid1_own_request.rs
 │   ├ [WID-2] 트레이: 기록 멈춤·재개, 건수, main 닫기 = 숨김·트레이 종료   ✅  (WD17·WD18·WD19·WD21·WD22·WD23) → test/wid/wid2-*.test.ts, wid2_tray.rs
│   ├ [WID-2b] 한 번만 실행(같은 포트 두 번째 실행 → 첫 번째 창을 앞으로, WJ8 (가)) — 포트 주인이 같은 sumun일 때만 내용 없는 Local 이벤트로 알리고 창 없이 끝남(W11 기대 변경 — 테스트 수정(사용자 허용) c832852)   ✅  (WD20 — WID-2에서 재배정, 새 사례 docs/ai/wid2b-cases.md WP1~WP16·WQ1~WQ10·WR1~WR7) → test/wid/wid2b*.test.ts, wid2b_single.rs
 │   ├ [WID-3] 위젯 창 틀: 늘 위·앞 창 안 됨, 위젯 권한(proxy_state·flows_since·paused·set_paused), 이동 처리기, 원격 디버깅 경고, 저장소, 닫기 = 숨김·트레이 "위젯 보이기/숨기기"   ✅  (WD3·WD6·WD8·WD9·WD10·WD24·WD25, 새 사례 docs/ai/wid3-cases.md WK1~WK12) → test/wid/wid3-*.test.ts, wid3_widget.rs
 │   ├ [WID-4] 위젯 표시: 최근 줄(메서드·호스트·상태)·건수·멈춤 버튼, 표식·숨은 문자·긴 호스트·동형 도메인, 줄 상한   ✅  (WD11~WD16·WD17·WD21 위젯 쪽, WE1, WK13 — 결정 W4a~W4c) → test/wid/wid4-*.test.*  대기 파일 ui/widget.js
 │   ├ [WID-5] 위젯 호스트 칸은 호스트:포트만(스킴 없는·이상한 주소·경로 붙은 CONNECT 대상·사용자 정보 속 ?)(WID 보고서 결정 1)   ✅  → test/wid/wid5-*.test.mjs
 │   ├ [WID-6] 테스트 흔들림 고치기(테스트만 — wid2b-app 줄 그대로·wid4-app 건수 기준·app6-app X15 원인, WID-T 실행 요소 검사 넓히기, 도우미 창을 주소로 고르기) + 트레이 툴팁에 포트(결정 15 — 기존 툴팁 테스트 수정이 필요해 WID-5에서 옮김, O28)(WID 보고서 결정 2·6·13·15)   ✅  → test/wid/wid6_tray.rs, wid6-widget-dom-regression.test.ts (기존 테스트 수정 사용자 허용 d8c7513·5dfcb7f·83be7a7. app6-app X15는 다음 보고서)
 │   └ [WID-7] 트레이 "창 열기"·왼쪽 클릭도 가짜 Alt 없이 — 보이기 + 보통 앞 창 요청(WID-2b 방식, WID 보고서 결정 5 (가), wid2b-cases §7·WP1)   ✅  → test/wid/wid7-static.test.ts (wid3-static set_focus 0 — 테스트 수정 사용자 허용 452f8cf) (WID ✅ 뒤 후속 작은 단위)
 │         (WID-5·WID-6: WID 보고서 결정 1·2 (가) — 2026-11-18 사용자 "모두 추천대로". WID는 WID-5·WID-6 뒤 ✅)
 │         (WID-T·WID-1~4: 2026-11-17 Claude가 나눔 — 검토 에이전트 배정 제안대로, 사용자 지속 승인 "추천대로". 창 이동 차단은 APP 보고서 결정 2의 PKG 후보에서 WID-1로 재배정 — WID 보고서 결정 항목)
 ├ [PKG] 설치 — 왜: 설치형으로 쓰기. Windows 설치 파일·시작 메뉴·제거, 시스템 프록시를 켜 둔 채    ✅  의존: APP, WID
 │        끌 때 경고
 │   ├ [PKG-T] 큰 단위 테스트: WID-T 흐름 행동을 다시 한 뒤 / 원격 디버깅(`-`·`/`·따옴표 모양 포함)을 켠 릴리스 exe는 포트·창을 열지 않고 끝남(평범한 인자는 정상) /
 │   │          시스템 프록시가 sumun 포트를 가리키는데 그 포트를 다른 프로그램이 쥐면 main에 경고, 자동 감지만이면 경고 없음   ✅ 대기 0(PKG-4 뒤 3개 실제 검사 통과)  → test/pkg/PKG-T.test.ts
 │   │          대기 파일 src/core/sysproxy.rs
 │   ├ [PKG-1] 웹뷰 위험 설정 판정 넓힘(`-`·`/`·따옴표, 정책 레지스트리, 스크립트 디버거, 런타임 폴더) + 릴리스 시작 거부(bind·웹뷰 전, 보이는 안내)   ✅  → src/core/webview_env.rs, src/app.rs  (K1~K7·K34·K35, W1·W2·W8, D4·D12)
 │   ├ [PKG-2] 데이터 경로 하나로: 웹뷰 폴더를 `%LOCALAPPDATA%\sumun\webview`로, 같은 폴더 둘째 실행 패닉 → 고정 안내   ✅  → src/core/allow.rs, src/core/webview_env.rs, src/app.rs  (F5·F6·K8·K9·K36, D5 바꿈)
 │   ├ [PKG-3] 설치 파일: NSIS 모든 사용자(Program Files)·되돌리기 거부·WebView2 설치 도구 포함(PKG 결정 7 — 문구 고침)·릴리스 exe 검사·시작 메뉴·제거(데이터 지움 기본 꺼짐)   ✅  → tauri.conf.json, installer/hooks.nsh  (K10~K16·K38, W9·W10, D1~D3·D6·D10)
 │   ├ [PKG-4] 시스템 프록시 판정(WinINet 값·이진 값·정책 하이브·WinHTTP·PAC 주소) → 종료 때 경고·다음 시작 감지·포트를 남이 쥘 때 경고, 제거기 경고   ✅  → src/core/sysproxy.rs  (K17~K32·K30, W3~W7, D7~D9·D11)
 │   ├ [PKG-5] 읽을 수 없는 웹뷰 설정 값(깨진 유니코드 환경 변수·너무 큰 정책 값)은 위험으로 보고 릴리스 거부, 정책은 HKLM·HKCU 모두   ✅  → src/core/webview_env.rs, src/app.rs  (PKG 보고서 F1·F8, 결정 1)
 │   ├ [PKG-6] 제거기 데이터 삭제가 연결점을 따라가지 않음 + 설치·제거 실측(데이터 삭제를 고른 제거·제거기 경고 표시)   ✅  → installer/hooks.nsh  (F2, 결정 2·9)
 │   └ [PKG-7] 시스템 프록시 판정 보강: 남의 프로그램이 받는 다른 포트 경고(주인 확인)·::1 확인·공백 구분 목록·socks 기본 1080   ✅  → src/core/sysproxy.rs, src/app.rs, src/app_single.rs  (F4·F5·F6, 결정 3)
 │         (PKG-T·PKG-1~4: 2026-11-21 Claude가 나눔 — 사례 docs/ai/pkg-cases.md, 결정 D1~D12 추천대로(지속 승인, D5만 바꿈 — PKG 보고서 결정 항목). 창 이동 차단(결정 2)은 WID-1로 옮김)
 │         (PKG-5~7: 2026-11-22 PKG 보고서 결정 1~3 — 사용자 "추천대로")
 ├ [NET] PC 전체 연결 보기 — 왜: 프록시를 따르지 않는 실행 파일의 연결도 본다. Windows 내장 기록(ETW)으로 프로그램별 연결·크기,     🔨 확인 대기  의존: PKG
 │        DNS 기록으로 이름. 관리자 권한은 수집에만(2026-11-27 사용자 결정 "(가) Windows 내장 기록")
 │   ├ [NET-0] 실측: 일반 권한 연결 표(프로그램·상대 주소)와 관리자 권한 ETW(프로그램별 송수신 크기·DNS 이름)로 이 PC에서 무엇이 보이는지 — 설계(NET-T·하위 노드)는 이 결과 뒤   ✅ (0.14초 연결도 PID·상대·크기, DNS 답에 PID — docs/for-me/NET-0.md)  → scripts/probe/net0-*.ps1
 │   ├ [NET-1] 실측(관리자 — 사용자가 실행): 일반 권한 프로그램이 DNS-Client·Kernel-Network 이름으로 쓴 가짜 이벤트가 수집에 들어오는지(N25①·D15), Kernel-Process로 짧은 프로그램 이름(N30), LOCAL SERVICE 계정으로 ETW 세션(D4), 만든 프로세스가 끝난 뒤 세션이 남는지(F20)   ✅ (DNS 가짜는 들어오되 머리 PID = 쓴 프로그램, Kernel-Network 가짜는 등록 거부, 프로세스 시작 이름 얻음, 세션 남음, LOCAL SERVICE는 판정 못함 — docs/for-me/NET-1.md)  → scripts/probe/net1-*.ps1
 │   ├ [NET-1b] 실측(관리자 — 사용자가 실행): LOCAL SERVICE 계정으로 ETW 세션을 열고 세 공급자 이벤트를 받는지(D4 — NET-1 E732 판정 못함의 재측정)   ✅ (그룹 변경 없이 세션 열림, 세 공급자 받음 — docs/for-me/NET-1b.md)  → scripts/probe/net1b-localservice.ps1
 │   ├ [NET-T] 큰 단위 테스트: PKG-T 흐름 행동(웹뷰 폴더·평문 POST·CONNECT·위젯 멈춤·재개)을 다시 한 뒤 → 디버그 수집기(기록 재생)의 curl 연결이 전체 연결 줄로(프로그램·상대 이름·크기, 남의 DNS 이름 안 붙음, 루프백 숨김) /
 │   │          기록 멈춤이 전체 연결에도 / 가짜 수집기 이름 선점 → 가짜 줄 0·"수집기 확인 실패" → 진짜로 다시 붙음 / 수집기 없음 → UAC 0·"수집기 없음" → 붙음 / 숨은 문자·표식 이름   ✅ 대기 0(NET-6 뒤 3개 실제 검사 통과 — NET 보고서 실행 증거 1)  → test/net/NET-T.test.ts
 │   │          대기 파일 ui/net.js
 │   ├ [NET-2] 해석·합치기(순수 Rust): N24·N25②·N26·N27·N28·N29·N30   ✅  → src/core/netconn.rs, test/net/net2_table.rs
 │   ├ [NET-3] 수집기 실행 파일과 통로(재생 원천): 이름 있는 파이프 서버(서버→앱 한 방향 D-M2, 첫 인스턴스·선점 때 다시 시도 D-M3, 원격·낮은 무결성 거부, 연결 상한·느린 앱 끊기), 앱이 붙을 때만 원천(D5), 디버그 재생·인자(릴리스 거부) — N2·N4~N6·N8~N10·N39, net3-cases M1~M5·M8~M20   ✅ (실제 클라이언트·SMB 거부·릴리스 인자 거부 실측 — docs/for-me/NET-3.md)  → src/core/collector.rs, src/core/pipe_server.rs, src/collector_main.rs
│   ├ [NET-3b] 실제 수집(ETW 원천·계정 거르기 자리): 실시간 세션(실행마다 새 이름, 이 실행이 만든 이름만 멈춤 — N23·D-B5, 디버그 이름 앞머리 따로 — B22)·TDH 칸 해석(바이트는 믿지 않음 — B11)·보내는 공급자·Id·칸 목록(B12·B15)·놓친 수와 계정 모름 수(B14·D-B2)·앱 신원 확인(SQOS 식별 — B1·D-B9, 대화형 사용자만 — D-B11)·계정 줄은 그 계정 앱과 시스템 줄만(D2·D-B3, 모르면 보내지 않음 — D-B1 실측 전 규칙 (라))·계정마다 상한·신원 모르는 연결 따로(D-M5·B23)·디버그 `--etw` — N23·N25·N26, net3-cases M6·M7·M11·M12, net3b-cases B1·B3·B5~B8(단위)·B10~B19·B21~B24·B32(인자)   ✅ (일반 권한 --etw 실제 클라이언트·릴리스 인자 0 실측 — 계정 출처는 NET-3d, docs/for-me/NET-3b.md)  → src/core/etw.rs, src/core/etw_decode.rs, src/core/route.rs
│   │         (NET-3b: 2026-11-28 Claude가 NET-3에서 나눔. 2026-11-30 Claude가 다시 나눔 — 계정 출처는 관리자 실측(NET-1c) 뒤 NET-3d로, 서비스로 실행은 NET-3c로. 사례 재배정은 NET 보고서 결정 항목(O28))
│   ├ [NET-1c] 실측(관리자 — 사용자가 실행): 계정 출처(D-B1) — LOCAL SERVICE가 사용자 프로세스의 계정을 읽을 수 있는지, Kernel-Process 시작 이벤트의 SID 확장 데이터가 실제 주인과 같은지, 디버그 수집기 `--etw`로 실제 줄·세션 0(B18)·놓친 수   ✅ (실측 — LOCAL SERVICE는 사용자 계정을 읽지 못하고 커널 로거도 거부, 디버그 수집기 세션 수명 일치. Kernel-Process SID 확장 데이터는 못 잼 → NET-3d, docs/for-me/NET-1c.md)  → scripts/probe/net1c-owner.ps1, scripts/probe/net1c-diag.ps1
│   ├ [NET-3d] 계정 출처 실측(세션 길 — NET-1c 결과대로): 프로세스를 열지 않는 목록의 세션 번호·세션 사용자 이름 → SID·SCM 서비스 시작 계정·시작 이벤트 SessionID 칸을 일반 권한과 LOCAL SERVICE(관리자 — 사용자가 실행)로, 보안 사례 net3d-cases U1~U24·D-U1~D-U13 받음   ✅ (LOCAL SERVICE도 사용자 세션 주인 SID·프로세스 세션·서비스 시작 계정을 얻음 — 다른 사용자 세션은 못 잼, docs/for-me/NET-3d.md)  → scripts/probe/net3d-owner.ps1, scripts/probe/net3d-review/net3d-probe.ps1
│   ├ [NET-3g] 계정 출처 판정 층(OS 안 부름 — NET-3d 결과대로): 프로세스 → 세션 → 세션 사용자 SID(로그온 시각·조회 시각으로 낡음 가림 — D-U4), 세션 0 → 서비스 시작 계정(정확 일치·사용자 서비스 제외 — D-U7), 처음 목록은 이벤트가 배운 것을 덮지 않음(D-U2), 놓치면 기억 버림(D-U3), 판정 전 이벤트는 잠깐 묶어 둠(상한·2초), 표 새로 고침 요청(서비스 초당 1번 — D-U8) — net3d-cases U1·U2·U4~U7·U9~U12·U14~U18·U20·U22~U24, net3b-cases B2·B4·B5, net-cases N3   ✅ (판정 입력 시험 14개 — 수집기에 붙이기·실제 실측은 NET-3h, docs/for-me/NET-3g.md)  → src/core/owner.rs
│   ├ [NET-3h] 계정 출처 Windows 연결: 프로세스 목록·세션 조회·이름 → SID·SCM을 콜백 밖 스레드에서(D-U13), ETW 원천에 판정 층 붙이기(SessionID는 칸 거르기 전에, 놓침 → 기억 버림), C24 기대 바꿈(D-U6 — "테스트 수정 허용"), 실제 관리자 실측(실제 연결 줄이 앱에 — NET-6 E797 B) — net3d-cases U3·U8·U13·U19·U21, net3b-cases B9   ✅ (관리자 실측 E821 — curl 줄이 그 계정 앱에·SessionID 칸 0. E820 전체는 net4d d2 환경 실패로 불일치 — main 판도 같음, 범위 밖, docs/for-me/NET-3h.md)  → src/core/owner_win.rs, src/core/etw.rs
│   │         (NET-3h: 2026-12-10 Claude가 NET-3g에서 나눔 — 판정 상태 기계는 OS 없이 사례 대부분을 시험할 수 있고, OS 연결·C24 허용·관리자 실측이 따로 묶여서. 재배정은 NET 보고서 결정 항목(O28))
│   │         (NET-3g: 2026-12-10 Claude가 NET-3d에서 나눔 — 사례 D-U5가 "LOCAL SERVICE가 남의 세션 이름을 읽는지" 관리자 실측을 구현 앞에 두라고 해서. 사례 재배정은 NET 보고서 결정 항목(O28))
│   ├ [NET-3c] 서비스로 실행(LOCAL SERVICE·SCM): SCM 밖 실행 거부(정한 종료 코드 — C1·B28)·ServiceMain 인자 거부(C5·B32)·토큰으로 계정·서비스 SID·특권 스스로 확인(C2~C4·B26·B27·D-B10·D-C1·D-C10)·확인 뒤에만 파이프(C25)·제어는 멈춤·끄기만(C6·C7·D-C3)·확인 실패는 STOPPED+1066+정한 번호(C26·D-C9)·파이프 SD는 서비스 SID와 주인 권한 막기(C9·C10·B25·D-B7)·프로세스·기본 DACL(C11)·패닉이면 프로세스 끝(C21·C22·D-C8)·디버그 시험 경로 릴리스 0(C20)·자식·바깥 연결 글자 0(C24·B30) — net3c-cases C1~C11·C20~C26   ✅ (SCM 밖 종료 4·릴리스 바이트·디버그 길 실측 — 실제 서비스 등록은 관리자 실측 대기, docs/for-me/NET-3c.md)  → src/core/service.rs, src/core/svc_win.rs
│   ├ [NET-3e] 지난 세션 이름 기록과 시작 때 정리(D-B5 (다)·D-B6 (가)·D-C4~D-C7·D-R1~D-R3·D-R6): 서비스 Parameters 값 하나(REG_MULTI_SZ, 키를 만들지 않음·다른 장소로 물러나지 않음 — R3·R5)·값 해석(형·모양·크기·이름 — R6~R8·R10)·읽지 못함과 망가짐 구별(R9·D-R1)·쓰는 차례(이름 먼저 적고 세션 시작 — R11·R13·R14)·Flush 없음(R12)·정리는 확인 뒤·파이프 앞·기록된 이름만(R15)·디버그는 메모리만(D-R3)·시험 저장소 글자 릴리스 0(R17·R19) — net3e-cases R3·R5~R19, net3c-cases C12~C19, net3b-cases B20   ✅ (HKCU 시험 키·실제 클라이언트 실측 — 실제 서비스·HKLM은 관리자 실측 대기, docs/for-me/NET-3e.md)  → src/core/trace_record.rs, src/core/reg_store.rs
│   ├ [NET-3f] 기록 키 권한 스스로 확인(D-R5·D-F1~D-F5·D-F7~D-F9): Parameters 주인·쓰기 주체(R1)·서비스 키와 Security 하위 키에 서비스 쓰기 없음(R2)·읽기 열림은 허용(R21)·보안 설명자 해석과 자기 시험 둘 다(F13)·표기 정규화(F2·F3)·ACE 종류·거부 ACE·주인·NULL DACL·상속 전용(F4~F8)·못 읽음 구별(F12)·모든 길에서·세션 시작마다(F15·F16)·판정한 키에 씀(F17) — 틀리면 기록 못 씀과 같이 세션 시작 안 함(이유 번호 따로 — F20) — net3e-cases R1·R2·R21, net3f-cases F1~F20·F22   ✅ (판정 함수·HKCU 시험 키·HKLM 읽기·실제 클라이언트 실측 — 실제 서비스는 관리자 실측 대기, docs/for-me/NET-3f.md)  → src/core/key_acl.rs, src/core/reg_store.rs
│   │         (NET-3f: 2026-11-30 Claude가 NET-3e에서 나눔 — 키 권한 판정은 SDDL 해석·실효 권한 시험이 따로 묶여서. NET-5 설치는 NET-3f 뒤. 재배정은 NET 보고서 결정 항목(O28))
│   │         (NET-3e: 2026-11-30 Claude가 NET-3c에서 나눔 — 사례 26개 중 기록 몫이 따로 묶여서. NET-5 설치는 NET-3e 뒤(그 전 서비스 원천은 기록 없이 시작함 — 설치하지 않음). 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-4] 앱 쪽 수집기 클라이언트(D7·D8·D-A1~D-A9): SQOS 식별·읽기만 열기(A7)·진짜 서비스 판정 = 서비스 PID·파이프 주인·같은 실행 파일(A1~A6)·판정한 핸들로만 읽기(A4·A9)·줄 상한과 이상한 줄 버림(A10·A11)·판 줄(A12)·멈춤 5초(A13)·상태 표(A14)·바쁨(A15)·다시 붙기(A16)·디버그 시험 파이프 대상 고르기(A19·A20) — net4-cases A1 ⓑ·A2~A13·A16·A19~A22, net-cases N1·N7·N11·N12   ✅ (라이브러리·시험 파이프·가짜 OS 사실·실제 OS 읽기 — 실제 서비스·앱 실측은 NET-4b, docs/for-me/NET-4.md)  → src/core/net_client.rs, src/core/net_client_win.rs
 │   ├ [NET-4b] 앱에 붙이기(D-B1~D-B9): 앱 보관 층(상태·연결 표·놓친 수 누적 D-B5·경로 1024자 D-B4·멈춤 D-B3)·새 명령 collector_state(main만, 고정 글자·숫자)·앱 시작 때 클라이언트(디버그만 시험 환경 변수)·판 줄 전 닫힘 = 바쁨(D-B6)·패닉 격리(D-B7) — net4b-cases B9~B11·B15·B16·B18·B20~B22·B24(문구)·B29·B30(정적)   ✅ (보관 층·명령·Rust·정적 시험 — 실제 앱 실측은 NET-4c, docs/for-me/NET-4b.md)  → src/core/net_link.rs, src/app.rs
 │   ├ [NET-4c] 앱 흐름 시험과 실측: 실제 디버그 앱 + 디버그 수집기·가짜 서버로 수집기 없음·시작 문구(B15·B8)·릴리스 이름 선점(B1·A1 ⓐ·A14)·붙기·끊김·다시 붙기(B2·B4·A16)·기록 멈춤(B21)·디버그 거부 값(B7·A19)·위젯 거절(B9), 릴리스·디버그 바이너리 글자(B5·B6·B29·B30·A17·A18 글자), 실제 클라이언트 실측 — net4b-cases B1·B2·B4·B5(글자)·B6·B7·B8·B9·B15·B21·B29·B30, net-cases N13·N36   ✅ (회귀 7개·실제 앱 실측 — docs/for-me/NET-4c.md)  → test/net/net4c-app-regression.test.ts, scripts/probe/net4c-real.mjs
 │   │         (NET-4c: 2026-12-01 Claude가 NET-4b에서 나눔 — 사례 31개 중 앱 프로세스 흐름 시험이 따로 묶여서. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-4d] 앱 부하·시간·경로 시험: 창 명령 1초(B3·A15)·자식 프로세스·consent 60초(B5)·명령 비용(B12)·시작 늦춤과 두 번째 실행(B14)·느린 OS 질문(B17)·이벤트 폭주(B19)·종료 시간(B23)·자리 채우기(B24)·작업 폴더·짧은 이름·폴더 이름 바꾸기·복사본(B25~B28)·릴리스 복사본에 시험 길 모두 줌(B6 ①②·A18)·시험 격리 반복(B31) — net4b-cases B3·B5(프로세스)·B6(복사본)·B12·B14·B17·B19·B23~B28·B31   ✅ (회귀 15개·E787 불일치 — 메모리 중단 2·무관 흔들림 1, docs/for-me/NET-4d.md)  → test/net/net4d-load-regression.test.ts, test/net/net4d-proc-regression.test.ts, test/net/net4d-path-regression.test.ts, test/net/net4d_judge.rs, scripts/probe/net4d-rename.mjs
 │   │         (NET-4d: 2026-12-01 Claude가 NET-4c에서 나눔 — 앱을 여러 번 오래 띄우는 시험이 따로 묶여서(메모리 — E776 1회차). 재배정은 NET 보고서 결정 항목(O28))
 │   │         (NET-4b: 2026-12-01 Claude가 NET-4에서 나눔 — 앱 흐름 시험이 따로 묶여서. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-5] 등록 계획(순수 함수 — OS 안 부름): ImagePath 따옴표·인자 0(I6)·등록 값 표(계정 LocalService·SID 종류 UNRESTRICTED·특권 SeChangeNotify 하나·자동 시작·NORMAL — I7)·서비스 SD 글자(I8·I33 — D-I2)·실패 동작(I10 — D-I3)·WER 제외 경로(I11 — D-I8)·Parameters SD 글자와 key_acl 교차(I12 — D-I11)·제거 때 멈출 세션 이름(I26 — D-I10)·등록 도우미 동사(I19 — D-I1) — net5-cases   ✅ (Rust 10, 실제 등록은 NET-5c·NET-5d — docs/for-me/NET-5.md)  → src/core/svc_plan.rs
 │   ├ [NET-5c] 등록 도우미 `sumun-svc.exe`: 동사(install·uninstall·stop — D-I14)·자기 위치 = 기본 폴더 최종 경로만(I1·I2·I5 도우미 몫 — 환경 변수 안 봄 I16)·등록·업데이트·제거 차례와 실패 되돌리기(I9·I21·I25 — D-I6·D-I7·D-I12)·다시 읽어 맞춰 보기(I7·I9)·Parameters 이미 있을 때(I13 — D-I11)·멈출 세션 이름(I26)·일반 권한 실행은 바꾼 것 0(I19)·임시 폴더 복사 없음(I17 도우미 몫)·수집기 릴리스에 등록 API 글자 0(I19) — net5-cases   ✅ (Rust 15·node 5·회귀 1, 실제 등록은 NET-5d — docs/for-me/NET-5c.md)  → src/svc_main.rs, src/core/svc_install.rs, src/core/svc_setup_win.rs
 │   ├ [NET-5e] 설치기 연결: hooks.nsh·설치 폴더 고정과 정규화 판정(I1~I5 — D-I5)·도구 절대 경로(I15·I16)·설치기 차례(I18·I20 — D-I13)·사용자별 설치 없음(D-I9)·묶음에 수집기·도우미(I29·I30)·빌드 글자(I14·I17·I34), net-cases N14~N18·N21·N22의 일반 권한 몫 — 실패 처리 D-I17·도구 D-I18, 폴더 ACL 확인은 안 함(O93 — NET-5d I31)   ✅ (node 14, 실제 설치는 NET-5d — docs/for-me/NET-5e.md)  → installer/hooks.nsh
 │   │         (NET-5e: 2026-12-12 Claude가 NET-5c에서 나눔 — Rust 등록 도우미와 NSIS 설치기 연결이 시험 방식(가짜 OS·HKCU 키 대 시험 설치기)이 달라 따로 묶여서. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-5d] 관리자 실측(사용자가 실행 — PC 변경): 실제 설치·업데이트·제거 한 벌과 설치 뒤 일반 권한 확인 — net5-cases "실제" 칸, net3c·net3e·net3f의 관리자 실측 대기 몫   ✅ (실측 끝 — 결함 둘을 찾아 NET-5f·NET-5g로, 다시 실측은 NET-5h — docs/for-me/NET-5d.md)
 │   ├ [NET-5f] Security 키 판정 고침(K-D1): SCM이 만든 `Services\sumun-collector\Security`는 SY·BA만이라 서비스 토큰이 못 읽어 수집기가 실제 설치에서 늘 "키 확인 못 함"(0x2000_0005) — SCM SD 판정이 먼저 통과한 길에서만 못 읽음(5)을 서비스 자기 시험(쓰기 계열 비트 × 따라감·OPEN_LINK 모두 실패)으로 갈음(D-T1 (다)), 링크·쓰기 열림은 0x2000_0004(D-T5·D-T7), 키 판정만 부르는 길은 그대로 — net5f-cases T1~T19   ✅ (Rust 14(회귀 4 포함)·node 2, 실제 서비스는 NET-5h — docs/for-me/NET-5f.md)  → src/core/key_acl.rs, src/core/reg_store.rs, src/core/svc_acl.rs
 │   ├ [NET-5g] 업데이트 실패 고침(K-D2): 같은 설치 파일 `/S` 업데이트가 종료 1·서비스 멈춤 — 원인(업데이트 길 SD 쓰기가 `D:PAI`를 남겨 다시 읽기 글자 비교 실패) 수정: 두 길이 같은 `D:P`를 남기게(D-G1 (가)), 비교 규칙 그대로 — net5g-cases G1~G10·G23~G25   ✅ (Rust 5(회귀 2 포함)·node 2, 실제 업데이트는 NET-5h — docs/for-me/NET-5g.md)  → src/core/svc_setup_win.rs
│   ├ [NET-5j] 도우미 실패 이유(D-G4 (가)·D-G5 (가)): 실패 종료 코드를 단계별로(동사·단계·Win32 번호만, 0·2·3·3010과 안 겹침) — net5g-cases G11~G22, 기존 테스트의 실패 = 1(D-I16) 고정 때문에 "테스트 수정 허용" 필요   ✅ (2026-12-12 — 사용자 허용 4047bbf·8f51424, 구현 f55e6c5)
│   │         (NET-5j: 2026-12-12 Claude가 NET-5g에서 나눔 — 테스트 허용(사용자) 때문에 따로. NET-5h 앞. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-5i] 설치 도우미가 Security 키 확인(D-T2 (가)): 다시 읽기에서 `Security` 주인·DACL을 `judge_sddl(Kind::Security)`로 — 틀리면 설치 실패·되돌림, 없음은 통과(D-T4) — net5f-cases T2(남는 위험 메움), net5i-cases J1~J19(링크·5도 실패 D-J2·D-J4, 기본 구현 메서드 D-J6 (다))   ✅ (Rust 14(회귀 2 포함)·node 3, 실제 설치는 NET-5h — docs/for-me/NET-5i.md)  → src/core/svc_install.rs, src/core/svc_setup_win.rs
 │   │         (NET-5i: 2026-12-12 Claude가 NET-5f에서 나눔 — 도우미(NET-5c 파일) 변경이라 따로. NET-5h 앞. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-5h] 관리자 다시 실측(사용자가 실행 — PC 변경): NET-5f·NET-5g·NET-5i·NET-5j 뒤 설치·앱 연결·SD 틀림·업데이트·제거 한 벌(NET-5d 불일치 E841·E842·E844·E845 다시)   ✅ (K-D1·K-D2 실제로 풀림 — 앱 연결 기록 시작·업데이트 종료 0·제거 2.6초, 업데이트 뒤 빈 Group 값은 NET 보고서 결정 항목 — docs/for-me/NET-5h.md)
 │   │         (NET-5c·NET-5d: 2026-12-11 Claude가 NET-5에서 나눔 — 검토 에이전트 배정 제안(net5-cases §3)대로 등록 계획·설치기 연결·관리자 실측. NET-5d는 NET-5e 뒤. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-5b] SCM 서비스 보안 설명자 스스로 확인(D-F6 (다)): SY·BA 밖 주체(서비스 자신 포함)에 읽기 계열(CC·LC·SW·LO·RC) 밖 권한 없음(D-S1 (나))·주인 SY·BA(D-S2)·해석과 비트별 자기 시험(D-S3)·시작 때와 세션마다(D-S4)·못 읽음 구별(D-S8)·새 번호 둘(D-S7) — net3f-cases F21, net5b-cases S1~S24   ✅ (Rust 23·node 2, 실제 서비스는 NET-5d — docs/for-me/NET-5b.md)  → src/core/svc_acl.rs, src/core/svc_query_win.rs
 │   │         (NET-5b: 2026-12-01 Claude가 NET-3f 사례에서 나눔 — NET-5가 서비스 SD를 정한 뒤 그것을 기대값으로. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-6] 화면: 연결 칸(conns_since main만·rev 이어 받기·500줄·4MiB)·숫자 칸(지운 줄·놓친·버린·계정 모름)·숨은 문자·표식·방향 격리·경로·고정 표시 구별·큰 수·기록 멈춤 — net6-cases V1~V5·V7~V9·V11·V14~V20·V22~V25·V27, net-cases N31~N35·N37·N28 표시   ✅ (실제 앱 8개·NET-T 대기 풀림·실제 curl 실측, 화면 성능 결함 고침 — 실제 ETW 표시는 관리자 실측 대기, docs/for-me/NET-6.md)  → ui/net.js, src/core/net_link.rs, src/app.rs
 │   ├ [NET-7] 시작 시각 칸(NET 보고서 결정 1 — 검토 F1, 목표 문서 "시작 시각"): 줄이 처음 생긴 시각을 붙여 연결 칸에 표시. 칸 목록을 고정한 기존 테스트를 넓혀야 해서 시작할 때 사용자 "테스트 수정 허용"   ✅ (2026-12-13 — 사용자 허용 bf38c66, 구현 bef8b76)
 │   ├ [NET-8] 먼저 돌던 프로그램 이름 — 수집기 쪽(결정 2 — 검토 F2): 세션 시작 때 프로세스를 열지 않는 목록에서 실행 파일 이름을 읽어(바이트 조각만 — 포인터 역참조 0), 계정을 판정한 PID만 그 주인에게 이름 줄로 보냄 — 새 입력 경로라 보안 사례 받음(O10, `docs/ai/net8-cases.md` P1~P37)   ✅ (2026-12-13 — 구현 b23ebb9·7992f00·ec6b213·fd1587b)
 │   ├ [NET-12] 먼저 돌던 프로그램 이름 — 앱·화면 쪽(결정 2): 이름 줄 엄격 분류, 표에 이름 기록(같은 이름이면 세대 그대로), 경로 없는 이름 줄의 화면 문구·합계 열쇠 공간, 실제 앱 실측 — net8-cases P5·P6ⓑ·P8~P11 화면·P13 앱·P17~P19·P22·P36·P37   ✅ (2026-12-14 — 구현 689c716·f18cabb·f24b351·1f0586e·dfc6ae9·c8a0d18, 테스트 수정 허용 f443407·73a668c)
 │   ├ [NET-13] DNS 이름 나중에 채우기(결정 6 — 검토 F6): 줄이 생긴 뒤 같은 PID·같은 세대의 답으로 빈 이름만 채움 — net8-cases P23~P35   ✅ (2026-12-14 — 구현 cf61a8b·dbacdc5)
 │   │         (NET-8을 셋으로 나눔: 2026-12-13 NET-8 계획 — 사례 37개를 한 PR에 담으면 O57 두 번 한도 안에 끝내기 어려움. 자율 승인(사용자 사후 검토), NET 보고서 결정 항목. 경로(D-P2 (나) — 정보 번호 88)는 LOCAL SERVICE 실측(NET-5k) 뒤 새 노드)
 │   ├ [NET-9] 익명 연결 반복에 수집기 연결 지연(결정 3 — 검토 F3): 받아들이기 고리에서 신원 모름 연결이 정상 클라이언트를 늦추지 않게 — 파이프 규칙 변경이라 보안 사례 받음(O10, `docs/ai/net9-cases.md`) — 신원 모름은 상한이면 기다림 없이 끊음(D-AF2 (나)), 신원 있음 기다림은 고리 밖 스레드로 계정마다 1·모두 4(D-W1), nudge는 그 계정만(D-AF4 (나)) — net9-cases AF1~AF4·AF8~AF13·AF19   ✅ (2026-12-14 — 구현 72092e5·0c720b3, 신원 모름도 고리 밖 기다림 1개로 바꿈(D-AF2), 실측 첫 바이트 최대 266ms — docs/for-me/NET-9.md)  → src/core/pipe_server.rs, src/core/collector.rs
 │   ├ [NET-9b] 신원 모름 연결과 원천·앱 바쁨(D-AF7·D-AF8 — 검토 net9-cases): 신원 모름만으로 원천(ETW 세션) 시작·`life` 잠금 아래 시작 시간(AF15), 앱 열기 함수의 231 굶김(AF16), 폭주 중 CPU(AF18) — SQOS 없이 여는 기존 시험 클라이언트 영향부터 셈   ✅ (2026-12-15 — 제품 코드 변경 없음, 회귀 2·실측: 폭주 중 앱 연결 최대 5.1초, 수집기 CPU 43%·89%는 NET 보고서 결정 항목, 원천 시작 규칙은 NET-9c — docs/for-me/NET-9b.md)
 │   │         (NET-9b: 2026-12-14 NET-9 계획에서 Claude가 나눔 — 원천 시작 규칙은 기존 node 시험 영향을 먼저 세야 해서. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-9c] 신원 모름 연결은 원천을 켜지 않음(D-AF7 (가) — net9-cases AF15): 원천마다 "신원 모름에게 줄을 주는가"(재생·시험 = 줌, ETW = 안 줌) — 기존 시험 `test/net/net3b-collector.test.ts` E1(신원 모름 node 연결이 ETW "시작 못함"을 받음)을 식별 연결로 바꿔야 해서 시작할 때 사용자 "테스트 수정 허용"   ⬜
 │   │         (NET-9c: 2026-12-15 NET-9b 계획에서 Claude가 나눔 — 영향 셈 결과 깨지는 기존 시험이 E1 하나. 재배정은 NET 보고서 결정 항목(O28))
 │   ├ [NET-14] 실제 설치에서 연결 줄에 이름이 안 붙음(결함 — 2026-12-15 사용자 다른 PC 실측: 크롬·curl 모두 네이버가 IP로만): 원인 후보 (A) LOCAL SERVICE 서비스가 DNS-Client 이벤트를 못 받음 (B) 앱 쪽 (PID, 주소) 짝 맞추기 실패 — 진단 `scripts/probe/diag/dns-diag.ps1`(그 PC 일반 권한)부터   ⬜
 │   ├ [NET-15] 지금 연결 / 기록 패널(2026-12-15 사용자 결정 "history 패널 같은데 별도로 기록을 쌓아 두는게 더 낫다"): 메인 칸은 살아 있는 연결만, 끝난 연결은 기록 패널로(시작·끝 시각·크기). 기준(추천, 사용자 "일단 이렇게 진행하자"): TCP는 끊김 이벤트 또는 프로그램 끝, UDP는 프로그램 끝 또는 60초 조용 — 수집기가 TCP 끊김 이벤트를 새로 받으므로 보안 사례(O10) 받음. NET-14 뒤 → **앱·화면 몫**: 표의 끝남(프로그램 끝·새 시작·KN 13/29 끊김·UDP 60초 조용 — 멈춤 중엔 안 셈), 끝난 줄은 열쇠에서 빠져 같은 연결이 다시 오면 새 줄, 화면 기록 패널(끝·시작 시각), 칸 목록 넓힘(`ended` — "테스트 수정 허용")   ✅ (2026-12-15 — 구현 c23032f·89fdc7d·f35449a, 허용 수정 b0a3934·055d598)
 │   ├ [NET-16] 수집기가 TCP 끊김 이벤트(Kernel-Network 13·29)를 앱에 보냄: 보내는 Id 목록 넓힘 — 새 입력 경로라 보안 사례 받음(O10), 기존 시험 `test/net/net3b_route.rs`(13을 "목록 밖"으로 고정)을 넓혀야 해서 "테스트 수정 허용" → 그 주인에게 이미 보낸 TCP 연결(같은 PID·배운 차례·주소·포트)의 끊김만 보냄(D-K1 (다))   ✅ (2026-12-16 — 구현 e8f654d·8177d2b, 허용 수정 8811491)
 │   │         (NET-16: 2026-12-15 NET-15 계획에서 Claude가 나눔 — 앱 쪽 끝남(프로그램 끝·UDP 조용)은 수집기 변경 없이 사용자가 본 문제(Notion을 꺼도 줄이 남음)를 풀고, 수집기 Id 목록은 새 공격면이라 사례·허용이 따로. 재배정은 NET 보고서 결정 항목(O28))
 │   │         (NET-14·NET-15: 2026-12-15 사용자가 설치판을 다른 PC에서 써 보고 찾음 — Notion을 꺼도 줄이 남음, 이름 없음. 목적의 빈칸이라 다듬기(NET-9c)보다 먼저)
 │   ├ [NET-10] Entra 계정 SID(결정 5 — 검토 F5): `S-1-12-1-…` 꼴도 사람 계정으로 — 보안 사례 받음(net10-cases)   ✅ (2026-12-14 — 구현 a1bd0b5·f321ac7, Entra PC 실측은 세션 밖)
 │   ├ [NET-11] 업데이트 뒤 빈 Group 값(결정 7 — NET-5h E869): 다시 설정에도 그룹 null → 검토 뒤 D-G1 (다) 지금 그룹이 비었으면 안 바꿈·아니면 되돌림(net11-cases)   ✅ (2026-12-14 — 구현 7a1da37·27ee661, 실제 업데이트 확인은 NET-5k)
 │   ├ [NET-5k] 관리자 다시 실측(결정 12 — 사용자가 실행, PC 변경): NET-7~11 뒤 설치·재부팅·옛 판 위 업데이트·강제 종료·창 있는 설치·실제 앱 창 화면의 ETW 줄(E797 B)·AppContainer(D-M6)·빈 키 c13 정리·NET-11 업데이트 뒤 서비스 키 값 집합 비교(net11 D-G3 — Group 없음, 긍정 전제 vwifibus·Spooler)   ⬜
 │   │         (NET-7~11·NET-5k: 2026-12-13 NET 보고서 결정 1·2·3·5·7·12 추천 — 자율 승인(사용자 사후 검토). NET은 NET-7·8·9 뒤 ✅)
 │   └ [NET-6b] 화면 부하·합계·중계: 앱 1만 줄 폭주(V5·V11 앱 부분·V10·V13)·프로그램 합계(V12·D-V7)·프록시 중계 표시(V21·D-V2)·호출 폭주(V6)·갱신 비용(V26) — net6-cases   ✅ (Rust 5·실제 앱 3·회귀 4·실제 curl 실측, v22 넓힘 허용 44f8388 — docs/for-me/NET-6b.md)  → src/core/netconn.rs, src/core/net_link.rs, ui/net.js, ui/index.html, ui/style.css
 │         (NET-6b: 2026-12-03 Claude가 NET-6 사례에서 나눔 — 앱에 1만 줄 넘게 넣는 시험과 앱 PID 판정이 따로 묶여서. 재배정은 NET 보고서 결정 항목(O28))
 │         (NET-0: 2026-11-27 Claude가 둠 — 새 설계는 작게 먼저 시험(decisions 14행 4))
 │         (NET-1~6: 2026-11-27 Claude가 나눔 — 검토 에이전트 배정 제안(net-cases §3)대로, 실측을 NET-T 앞에(D15). 결정 D1~D15는 추천대로(자율 승인 — NET 보고서 결정 항목). 방식 규칙 N38·N40은 매 실측)
 ├ [MAC] Mac 지원 ⚠ — 왜: Mac에서도 같은 프로그램. 메뉴 막대, Mac 프록시 설정 경고, .dmg            ⬜  의존: PKG
 │        ⚠ 시험할 Mac이 있는지 미정(2026-11-13 "없음"으로 가정 — 만들기는 하되 실제 시험은 Mac이 생기면)
 └ [HTTPS] 내용 복호화 — 왜: 관심이 생기면 HTTPS 내용까지 보기. 참고: 태그 node-final의 TLS·SEC     ⏸ 보류

 안전장치: 따로 큰 단위로 두지 않는다. 큰 단위마다 보안 사례(O10)를 받아 그 안에서 검증한다.
 개발 방식 도구(hook, check-method, 멈춤 장치)는 INFRA 노드로 다루고 이 나무에 넣지 않는다.
```

## 개발 순서 (Claude 제안, 2026-11-13 사용자 승인 — 초안대로)
INFRA-15(정리) → INFRA-16(Rust 설치, `cargo test`를 방식 도구에 연결) → CORE → APP → WID → PKG → MAC.
- 근거: 모든 화면이 CORE의 기록 형태에 기댄다. 그래서 CORE부터 확정한다.
- Rust + Tauri는 이 프로젝트에서 처음 쓰는 설계라 [추측]이다(decisions 14행 4: 새 설계는 작게 먼저 시험). CORE의 첫 작은 단위는 **평문 HTTP 요청 하나를 중계해 Tauri 창에 한 줄 보이기**를 끝까지 만들어 이 조합이 되는지 먼저 확인한다.
