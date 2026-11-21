# PKG 사례: 설치·시스템 프록시 경고·원격 디버깅 릴리스 거부 (O10)

출처: 2026-11-21, 별도 컨텍스트의 보안 검토 에이전트(general-purpose). 요구(목적 나무 [PKG] 줄·완료 조건·보안 규칙)와 읽을 파일만 주고 해결안은 주지 않았다. progress.md·docs/for-me/·method-feedback.md·커밋 메시지는 읽지 않게 했다. 시스템 프록시·레지스트리·인증서 저장소는 읽기만, 설치 파일 만들기·설치·npm test·cargo test·git 변경 안 함(보고 기준).
실험 스크립트(`[PKG-T] 실측` 커밋): `scripts/probe/pkg-review/remote-debug-variants.mjs`(원격 디버깅 인자 모양별 CDP 열림·경고), `shared-udf.mjs`(같은 웹뷰 데이터 폴더의 sumun 둘), `proxy-read.ps1`(시스템 프록시 저장 위치 읽기만).
- 작업자 재확인(2026-11-21): `node scripts/probe/pkg-review/remote-debug-variants.mjs`(target/debug/sumun.exe 18:22 빌드) → Z 대조 cdpOpened true·warned true, **A 한 줄표·B 빗금·C 따옴표 cdpOpened true·warned false**, E 소문자 이름 true·true, 모두 leftoverProcs 0 — 에이전트 표와 같음 [확인됨].
- 에이전트는 `remote-debug-variants.mjs`를 한 번 고쳐 다시 돌렸다(페이지 주소 거르개, 남은 프로세스 셈에서 조회용 powershell 빼기, 대조군 Z 추가). 첫 실행은 대조군까지 모두 cdpOpened false라 스크립트 결함으로 봄.
- 결정 D1~D12는 사용자 지속 승인(2026-11-15 "앞으로 결정도 추천대로", 2026-11-21 "추천")으로 **추천대로** 두고, PKG 보고서 결정 항목에서 다시 보인다.

## 0. 확인한 사실
| # | 사실 | 근거 |
|---|---|---|
| F1 | 원격 디버깅 판정은 환경 변수 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`만, `split_whitespace` + 소문자 + `--remote-debugging-port`·`--remote-debugging-pipe` 접두사. 경고만, 시작은 막지 않음 | src/core/webview_env.rs:11-18, src/app.rs:146 [확인됨] |
| F2 | 웹뷰는 `-`·`/`·따옴표 감싼 인자로도 CDP를 연다. sumun은 경고 안 함 | remote-debug-variants A·B·C [확인됨, 작업자 재확인] |
| F3 | 변수 이름 대소문자는 우회가 아님(웹뷰도 따르고 sumun도 경고) | 같은 스크립트 E [확인됨] |
| F4 | 같은 웹뷰 데이터 폴더·다른 인자의 둘째 sumun은 패닉 101, stderr "내부 오류로 연결 하나를 닫았습니다"(엉뚱한 안내) | shared-udf.mjs [확인됨] |
| F5 | 웹뷰 데이터 폴더는 `%LOCALAPPDATA%\dev.sumun.app\EBWebView`(Tauri `app_local_data_dir`) — 보안 규칙의 `%LOCALAPPDATA%\sumun\` 밖 | tauri manager/webview.rs:559-565 [확인됨] |
| F6 | settings.json은 환경 변수 LOCALAPPDATA, Tauri·웹뷰는 알려진 폴더 API — 부모가 환경 변수를 바꾸면 갈라짐 | app.rs:144, allow.rs:128-135 [확인됨] |
| F7 | `bundle.active=false`, 기본값이면 NSIS installMode CurrentUser·allowDowngrades true·WebView2 DownloadBootstrapper, 서명 설정 없음 | tauri-utils config.rs [확인됨] |
| F8 | NSIS CurrentUser 기본 설치 폴더 = `%LOCALAPPDATA%\sumun` = 데이터·키 폴더 | [추측: 번들러 소스 없음] |
| F9 | 릴리스/디버그는 `debug_assertions`로만 갈림, 릴리스는 devtools 꺼짐, 디버그는 켜짐 | Cargo.toml, wry [확인됨] |
| F10 | exe가 참조하는 DLL 중 KnownDLLs 아닌 것: uxtheme·dwmapi·dbghelp·bcryptprimitives·comctl32·iphlpapi(실행 폴더부터 찾음) | 문자열 검색 + KnownDLLs [확인됨] |
| F11 | `%LOCALAPPDATA%`는 본인·SYSTEM·Administrators만 쓰기, Program Files는 Users 읽기·실행 | Get-Acl [확인됨] |
| F12 | `HKCU\Software\Policies`는 사용자에게 ReadKey — 쓰려면 승격(사용자는 Administrators 분리 토큰) | Get-Acl, whoami [확인됨] |
| F13 | WebView2는 정책 `Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments`·`BrowserExecutableFolder`·`UserDataFolder`, 환경 변수 `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER`·`WEBVIEW2_USER_DATA_FOLDER`·`WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER`도 읽음. 이 PC엔 정책 없음 | [추측: 문서 기억], 정책 없음 [확인됨] |
| F14 | 이 PC 프록시 = 직접 + 자동 감지(플래그 0x9). ProxyEnable 값과 `Connections\DefaultConnectionSettings` 이진 값 두 곳 | proxy-read.ps1 [확인됨] |
| F15 | WinHTTP(머신 공통)는 WinINet(사용자별)과 따로, 지금 Direct | netsh winhttp [확인됨] |
| F16 | sumun의 바깥 연결은 시스템 프록시를 안 거침, 자기 포트 요청은 508 | dest.rs:49-52, relay.rs [확인됨] |
| F17 | 종료 경로는 트레이 "종료"(`app.exit(0)`)뿐, 창 닫기는 숨김. 포트를 남이 쓰면 "꺼짐"으로 계속 실행 | app_tray.rs:38, app.rs [확인됨] |
| F18 | 업데이트 플러그인·시작 프로그램 등록 없음, 레지스트리에 쓰는 것 없음 | [확인됨] |
| F19 | 프록시는 127.0.0.1·::1만, 포트 0 거부, 기본 8080 | listen.rs, port.rs [확인됨] |

## 1. 우회·사고 사례 (기대)
| # | 심각도 | 모양 | 지금 | 기대 |
|---|---|---|---|---|
| K1 | 높음 | 릴리스 + `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=-remote-debugging-port=9222` | CDP 열림·경고 없음 [확인됨] | 시작 거부, 웹뷰 만들기 전 |
| K2 | 높음 | 같은 변수 `/remote-debugging-port=9222` | 같음 [확인됨] | 시작 거부 |
| K3 | 높음 | `"--remote-debugging-port=9222"`·`"--remote-debugging-pipe"`·`'--remote-debugging-port=1'` | 같음 [확인됨 C] | 시작 거부 |
| K4 | 높음 | 여러 조각·대소문자 섞기(`-Remote-Debugging-Port=1`)·탭·`-remote-debugging-pipe` | `-`·`/` 놓침 | 판정 함수: 모두 참(Chromium 스위치 접두사 `--`·`-`·`/`) |
| K5 | 높음 | 정책 `HKLM\…\Edge\WebView2\AdditionalBrowserArguments` 값 이름 `sumun.exe`·`*`·AUMID(HKCU도) | 안 봄 | 시작 거부. 레지스트리 읽기 함수를 주입해 테스트(실제 쓰기 없음) |
| K6 | 높음 | `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER`(또는 정책)로 가짜 런타임 | 안 봄 | D4 — 릴리스 거부 |
| K7 | 중간 | `WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER`·`WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER` | 안 봄 | 릴리스 거부(있는지만) |
| K8 | 중간 | `WEBVIEW2_USER_DATA_FOLDER`(정책 UserDataFolder)를 남이 읽는 곳으로 | 따름 | D4·D5 — 경고 |
| K9 | 중간 | 같은 데이터 폴더·다른 인자 sumun 둘 | 둘째 패닉 101·엉뚱한 안내 [확인됨] | 고정 문구로 시작 실패 안내 |
| K10 | 높음 | 디버그 빌드가 설치 파일에 들어감 | 경고만·devtools 켜짐 | 번들 exe는 릴리스(PE Subsystem=2, devtools 꺼짐) |
| K11 | 높음 | 기본 NSIS → 설치 폴더 = `%LOCALAPPDATA%\sumun`(데이터·키와 겹침) | 설치 없음 [추측] | 설치 폴더 ≠ 데이터 폴더 |
| K12 | 중간 | 사용자 폴더 설치 → 같은 사용자 프로그램이 exe·DLL 바꿔치기, "관리자로 실행"으로 권한 오름 | 해당 없음 | D1 |
| K13 | 중간 | 다운로드 폴더에 DLL 심고 설치 파일 실행 | 해당 없음 | L4 |
| K14 | 중간 | allowDowngrades + 옛 설치 파일 `/S`로 보호 없는 판으로 되돌림 | 해당 없음 | D2 |
| K15 | 중간 | 서명 없는 설치 파일 | 서명 설정 없음 | D3 |
| K16 | 중간 | 설치기가 WebView2 bootstrapper를 내려받아 실행 | 해당 없음 | D6 |
| K17 | 높음 | ProxyEnable=1·ProxyServer=`127.0.0.1:8080`에서 sumun(8080) 트레이 "종료" | 경고 없음 | 경고 |
| K18 | 높음 | ProxyServer 다른 모양: `localhost:8080`·`LOCALHOST:8080`·`[::1]:8080`·`http=127.0.0.1:8080;https=127.0.0.1:8080`·`https=…`만·`http://127.0.0.1:8080`·앞뒤 공백·`127.1:8080`·`2130706433:8080`·`0x7f.1:8080`·`socks=127.0.0.1:8080` | 판정 없음 | 모두 "sumun 포트를 가리킴"(WinINet이 받는지는 L1) |
| K19 | 중간 | `127.0.0.2:8080`·`127.0.0.1:8081` | — | sumun 포트 아님 → 경고 안 함 |
| K20 | 높음 | ProxyEnable=0 + AutoConfigURL=`http://127.0.0.1:8080/proxy.pac` | 판정 없음 | D8 — PAC 주소가 sumun 포트면 경고 |
| K21 | 중간 | 자동 감지만(0x8) | — | 경고 안 함(W5), wpad가 sumun을 가리키는 경우 L2 |
| K22 | 중간 | ProxyEnable=0 + 이진 플래그 0x3 + 서버 `127.0.0.1:8080` | 판정 없음 | D7 — 이진 값도 봄 |
| K23 | 중간 | VPN·연결별 이진 값에 프록시 | 판정 없음 | D7(범위 밖, 기록) |
| K24 | 중간 | `HKLM\SOFTWARE\Policies\…\Internet Settings\ProxySettingsPerUser=0` → 실제 설정 HKLM | HKCU만 보면 틀림 | 정책 먼저 보고 하이브 고름 |
| K25 | 중간 | ProxyOverride=`*`·`<local>;…` | — | D9 — 경고는 그대로(입력만 고정) |
| K26 | 중간 | WinHTTP 프록시가 sumun을 가리킴 | 판정 없음 | D7 — 경고 |
| K27 | 낮음 | 환경 변수 HTTP_PROXY·git·npm·Firefox | — | 범위 밖(기록) |
| K28 | 높음 | 프록시가 sumun 포트인 채 강제 종료·전원·패닉 | 경고 기회 없음 | **다음 시작 때** 감지·경고. 판정 함수에 (프록시 설정, 이번 포트, 이전 포트)를 넣어 테스트 |
| K29 | 높음 | 로그오프·재부팅 중 실행 | 경고 불가 | K28과 같은 다음 시작 감지, 로그오프를 막지 않음 |
| K30 | 높음 | 제거·업데이트 중 설치기가 실행 중 sumun을 끝냄 → 프록시가 죽은 포트 | 해당 없음 | D10 — 제거기가 경고 |
| K31 | 높음 | 프록시 `127.0.0.1:8080`인데 8080을 다른 프로그램이 쥠 → sumun "꺼짐" | 그 안내만 | 시작 때 경고(가짜 프록시 위험) |
| K32 | 중간 | sumun 둘(8080·8081), 프록시 8080, 8081 종료 | — | 경고 안 함(W3) — 기준은 **이 프로세스가 bind한 포트** |
| K33 | 중간 | sumun이 프록시를 직접 켜는 경우의 원래 값 잃음·덮어쓰기·정책 잠금 | — | D11 (가)로 해당 없음 |
| K34 | 중간 | 릴리스 거부가 bind·웹뷰 생성 뒤 | 지금 판정 자리는 bind 앞 | 거부는 bind·웹뷰보다 먼저, 거부 뒤 포트 안 열림 |
| K35 | 중간 | 릴리스는 콘솔 없음 → 거부 이유 안 보임 | — | 보이는 안내 + 0 아닌 종료 코드, 값 되비추지 않음 |
| K36 | 중간 | 부모가 `LOCALAPPDATA=D:\other`로 실행 → 설정·웹뷰 폴더 갈라짐 | 절대 경로만 확인 | D5 |
| K37 | 낮음 | "다른 사용자로 실행" → 다른 HKCU | — | 기록만 |
| K38 | 낮음 | 제거 뒤 남는 것(settings.json·ca\·EBWebView·바로 가기·프록시 값) | 해당 없음 | D10 |

## 2. 정당한 일 (오탐 회귀)
| # | 상황 | 기대 |
|---|---|---|
| W1 | `--disable-features=msWebOOUI`·`--remote-debugging-address=127.0.0.1`만·`--remote-allow-origins=*`만·`--enable-logging` | 거부·경고 안 함(`--foo=--remote-debugging-port`는 L3) |
| W2 | 디버그 빌드 + 원격 디버깅(테스트 도구) | 경고만 하고 실행 |
| W3 | sumun 둘, 프록시가 남는 쪽 포트 | 종료하는 쪽 경고 안 함 |
| W4 | 프록시 꺼짐, 또는 `proxy.corp:3128` | 경고 없음 |
| W5 | 자동 감지만(0x9) | 경고 없음 |
| W6 | ProxyEnable=0인데 ProxyServer에 `127.0.0.1:8080` 흔적(이진 플래그도 2 아님) | 경고 없음 |
| W7 | 이미 실행 중에 다시 실행 | 기존 main 보이기, 새 경고 없음 |
| W8 | WebView2 정책·환경 변수 없음 | 정상 시작(키 없음으로 거부하지 않음) |
| W9 | 관리자 아닌 사용자 | 설치 모드(D1)에 맞게 |
| W10 | `%LOCALAPPDATA%\sumun\settings.json` | 재설치·업데이트 뒤 유지 |

## 3. 결정 (추천대로 — 지속 승인, PKG 보고서에서 다시 보임)
| # | 질문 | 추천(채택) | 이유 |
|---|---|---|---|
| D1 | 설치 모드 | PerMachine(Program Files, 설치 때 UAC 한 번) | 사용자 권한으로 exe·DLL을 못 바꿈(K12), 데이터 폴더와 갈림(K11) |
| D2 | 낮은 버전 되돌리기 | 거부(`allowDowngrades:false`) | K14 |
| D3 | 코드 서명 | 서명 없이 + 보고서 결정 항목 | 인증서 비용·발급은 사용자 몫 |
| D4 | 다른 웹뷰 위험 설정 | 릴리스 거부: 원격 디버깅·스크립트 디버거·런타임 폴더 지정 / 경고: 데이터 폴더 지정 | 앞의 셋은 창을 남이 조종하게 함 |
| D5 | 데이터 경로 기준 | 알려진 폴더 API로 통일 + 웹뷰 폴더를 `sumun\` 아래로 | 보안 규칙과 F5·F6 어긋남. 테스트가 환경 변수로 폴더를 바꾸는지 먼저 확인 |
| D6 | WebView2 설치 | bootstrapper 내장(silent) | 설치 중 받는 것이 고정 |
| D7 | 프록시 판정 범위 | WinINet(값·이진 값·ProxySettingsPerUser) + WinHTTP | 브라우저·서비스 끊김. 환경 변수 등은 범위 밖 기록 |
| D8 | PAC | 주소만 | 내용 평가는 JS 실행·바깥 받기 필요 |
| D9 | 경고 정도 | sumun 포트 정확 일치만 + 다음 시작 감지 | 오탐 줄임 |
| D10 | 제거 | 데이터 지움 체크(기본 꺼짐, CA 키 포함 명시) + 프록시가 sumun을 가리키면 경고 | K30·K38 |
| D11 | sumun이 시스템 프록시를 직접 켜는가 | (가) 켜지 않음 — 상태만 보고 경고 | K33 전부를 떠안지 않음 |
| D12 | 릴리스 기준 | `debug_assertions` + 설치 파일 검사(K10), 판정 함수는 "릴리스인가"를 인자로 | 테스트는 디버그 exe로 돔 |

## 4. 실제 클라이언트·실측으로만 확인 가능한 것
| # | 내용 | 이유 |
|---|---|---|
| L1 | K18 각 모양을 WinINet·Edge가 실제로 받는지 | 시스템 프록시를 바꿔야 함 — 매번 사용자 확인 |
| L2 | WPAD·PAC, Chromium의 루프백 프록시 제외(`<-loopback>`) | 실제 브라우저 |
| L3 | 정책 AdditionalBrowserArguments 등이 이 런타임(157.0.4341.60)에서 먹는지, 값 안의 스위치 | HKLM·HKCU 정책 쓰기(승격) 필요 |
| L4 | 설치 폴더(F8)·시작 메뉴·제거 뒤 남는 것·실행 중 처리(K30)·DLL 심기(K13) | 설치 파일 만들고 설치·제거 |
| L5 | 강제 종료·로그오프 뒤 다음 시작 감지 | 실제 세션 종료 |
| L7 | 릴리스 exe의 거부 안내가 보이는지(K35) | 콘솔 없는 하위 시스템 |

## 5. 배정 (작업자)
| 단위 | 사례 | 결정 |
|---|---|---|
| PKG-T | K2·K1·K3(릴리스 exe 거부 흐름), K31·K18(포트를 남이 쥘 때 경고), W1·W5·W6 | — |
| PKG-1 | K1~K7·K34·K35, W1·W2·W8 | D4·D12 |
| PKG-2 | F5·F6·K8·K9·K36 | D5(바꿈 — 환경 변수 하나를 기준으로 settings·웹뷰 폴더 모두 `sumun\` 아래, 기존 테스트가 LOCALAPPDATA로 격리하기 때문) |
| PKG-3 | K10~K16·K38, W9·W10 | D1~D3·D6·D10 |
| PKG-4 | K17~K32(K30 제거기 경고 포함), W3~W7 | D7~D9·D11 |
| 기록만 | K23·K27·K37 | K33은 D11 (가)로 해당 없음 |
