# [CORE-1] 첫 Tauri 앱 — 평문 HTTP 하나를 중계해 창에 한 줄        커밋: 37667a8..(이 문서 커밋)

## 한 줄 요약
Rust + Tauri로 처음 만든 sumun 앱입니다. 브라우저나 curl의 프록시를 `127.0.0.1:<포트>`로 맞추면 평문 HTTP 요청을 목적지에 전달하고, 창에 `POST http://… 200`처럼 한 줄씩 보여 줍니다. 포트는 `127.0.0.1`과 `::1` 둘 다 잡아야 켜지고, 하나라도 다른 프로그램이 쓰고 있으면 "꺼짐(이유)"를 보입니다.

## 실제로 해 보기
```
cargo build                                   (처음 약 5분, 다음부터 수십 초)
target\debug\sumun.exe --port=18080           (인자 없으면 8080)
curl.exe -x http://127.0.0.1:18080 http://example.com/
```
창 위쪽에 "켜짐 127.0.0.1:18080", 아래에 요청 한 줄이 보입니다. HTTPS(CONNECT)는 아직 안 됩니다(CORE-3).

## 검토 에이전트가 찾은 것 (자세히는 `docs/ai/core1-cases.md`)
- **화면 보안 설정(CSP)이 없으면 기록 속 글자가 스크립트로 실행**되어 앱 명령을 부를 수 있었습니다 → CSP를 넣었고, 기록은 글자(textContent)로만 그립니다.
- **Tauri 기본 권한 묶음이 넓습니다**(화면이 내 사용자 폴더 경로를 읽음) → 기본 묶음을 쓰지 않고 앱 명령 두 개만 허용했습니다.
- **개발 빌드가 설정의 개발 서버 주소(devUrl)를 띄우면** 그 포트를 먼저 연 다른 프로그램이 앱을 조종할 수 있었습니다 → devUrl을 두지 않습니다.
- **`--port 0`이면 두 주소가 서로 다른 포트**를 받습니다 → 1~65535 십진 숫자만 받습니다.

## 정하신 것
| # | 정한 것 | 결과 |
|---|---|---|
| R1 | 포트 값은 십진 1~65535만(`+8080`·`08080`·`0` 거부) | `src/core/port.rs` |
| R2 | 테스트 도구 포트는 매번 무작위, 끝난 뒤 남은 포트·프로세스 0 확인, **테스트 도는 동안 낯선 사이트를 열지 않기** | `test/core/_app.mjs` |
| R3 | 화면은 앱 명령 두 개(`proxy_state`, `flows_since`)만 부를 수 있음 | `build.rs`, `capabilities/default.json` |
| R4 | 앱 창은 외부 페이지로 이동하지 않음 | `src/app.rs` `own_page` |
| W4 (가) | 이동을 시도하면 요청 하나는 밖으로 나가지만(WebView2 동작), 창은 이동하지 않고 기록 내용은 실리지 않음 — 받아들이고 CORE 보고서에 올림 | 테스트 기대를 좁힘 |

## 흐름
```
 curl/브라우저 ──(-x 127.0.0.1:P 또는 localhost:P)──▶ sumun 리스너 [::1]:P · 127.0.0.1:P
     POST http://127.0.0.1:D/submit?x=1                    │ relay.rs handle()
                                                           │  · http:// 전체 주소만 (아니면 400)
                                                           │  · 목적지로: POST /submit?x=1 + Via: 1.1 sumun + Connection: close
                                                           ▼
                                                  목적지 127.0.0.1:D ── 200 dest-ok ──▶ 그대로 돌려줌
                                                           │
                                         FlowLog.push(POST, http://127.0.0.1:D/submit?x=1, 200)
                                                           │ 300ms마다 flows_since(after)
                                                           ▼
                                   창: "POST http://127.0.0.1:61025/submit?x=window-v4 200"  (실측 값)
```

## 확인한 것
| 예상 | 결과 |
|---|---|
| E463 tauri-driver 2.1.0 설치, `--help`에 `--port`·`--native-port` | 일치 [확인됨] |
| E464 [탐색] 네이티브 드라이버 경로 인자, `args` 전달 | `--native-driver PATH` 있음. args는 `--port=P` 한 덩어리로만 그대로 도착 [확인됨] |
| E465 msedgedriver 157.0.4341.46 | 일치 — Microsoft 서명 확인 뒤 배치 [확인됨] |
| E466 새 테스트 18개가 stub에서 모두 단언 실패 | 일치 — Rust 단언 12·그 밖 패닉 0, Node AssertionError 6 [확인됨] |
| E467 전체 `npm test` 실패 0, CORE 대기 3 | 일치 — 303개(통과 300·대기 3) [확인됨] |
| E468 실제 curl 두 경로 200, 창 줄 2개, 앱이 연 포트는 두 주소뿐 | 일치 — LISTEN `127.0.0.1:22497`·`::1:22497` [확인됨] |
| E469 [탐색] 첫 빌드 시간·크기 | 287초, 약 12MB [확인됨] |

## 알아 두실 것
- **테스트 수정 허용 1회(44f9062)**: 도우미가 같은 포트의 앱 두 개를 구별하지 못하던 버그, W4 기대 좁힘(결정 (가)), 앱 켜기가 실패하면 테스트가 끝나지 않던 구조, CORE-T가 공용 도우미를 쓰도록. 고친 테스트는 구현 전 코드에서 모두 실패하는 것을 확인했습니다.
- **WebDriver 테스트 중**에는 앱 창이 원격 디버깅 포트를 잠깐 엽니다(테스트 때만). 테스트가 도는 동안 낯선 사이트를 열지 마세요.
- **Edge가 업데이트되면** `%LOCALAPPDATA%\sumun-dev\msedgedriver.exe`도 같은 버전으로 다시 받아야 할 수 있습니다 [추측]. 맞지 않으면 테스트가 세션 생성 오류로 실패합니다.
- 지금 중계는 최소한입니다: 본문은 Content-Length만(chunked 업로드는 501), 연결마다 한 요청. 엄격한 해석·헤더 한도·패닉 격리는 CORE-2입니다.

## 먼저 볼 코드
- `src/core/listen.rs:20` — bind_both: [::1] 먼저, 다음 127.0.0.1, 하나라도 실패하면 둘 다 닫음
- `src/core/port.rs:11` — parse_port: 십진 1~65535만
- `src/core/relay.rs:125` — handle: 요청 하나를 읽어 목적지로 보내고 응답을 돌려주며 기록
- `src/app.rs:30` — run: 인자 → bind → 상태 문구 → 창, `own_page`(26행)로 외부 이동 차단
- `ui/main.js:8` — row: 기록 한 줄을 textContent로만 만든다
- `tauri.conf.json:12` — csp: 화면 보안 설정
- `test/core/_app.mjs:81` — launchApp: WebDriver로 이번 빌드 앱을 켜고 끝난 뒤 정리 확인
