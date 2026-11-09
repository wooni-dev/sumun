# SEC-7 사례: 끌 때 CA 안내·시스템 프록시 읽기 경고의 우회·오탐 (O10·O59: 검토 에이전트가 제안)

출처: 2026-11-10, 별도 컨텍스트의 검토 에이전트. 준 것은 사용자 결정 Q4·Q7의 규칙 문구뿐이고 구현 방법은 알려 주지 않았다. 레지스트리·인증서 저장소를 새로 읽어 터미널에 보이는 것은 새 입력 경로라 큰 단위 사례(S9·S11·S13·S26)를 그대로 쓰지 않고 새로 받았다(O59). 읽은 것: purpose-tree, sec-cases, sec3-cases, `src/index.ts`·`cli.ts`·`ca-cmd.ts`·`ca/winstore.ts`·`ca/command.ts`·`ca/ca.ts`(일부)·`proxy/server.ts`(close)·`net/loopback.ts`. 레지스트리·저장소·시스템 프록시·WinHTTP는 바꾸지 않았다(읽기와 Chrome `--proxy-server` 인자만).

작업자 재확인(2026-11-10, PowerShell) [확인됨]: `reg query "HKCU\...\Internet Settings" /v ProxyEnable` → 0x0, `/v ProxyServer` → 값 없음. `Measure-Command { reg query "HKLM\SOFTWARE\Microsoft\SystemCertificates\Root\Certificates" /s /v Blob }` → 1147ms, 같은 키 목록만(`/s` 없이) → 29ms.

## 실험 (`scripts/probe/sec7-review/`) [확인됨: 에이전트]
| 스크립트 | 결과 |
|---|---|
| `r1-where.mjs`(PowerShell에서) | 이 PC: HKCU ProxyEnable=0, ProxyServer·AutoConfigURL 없음. `Connections`에 DefaultConnectionSettings·SavedLegacySettings(flags 0x9 = 직접+자동 감지). HKLM 정책·ProxySettingsPerUser·Chrome/Edge 정책·*_PROXY 환경 변수 없음. HKLM WinHttpSettings flags 0x1(직접). 일반 권한으로 읽힘. `netsh winhttp show proxy`는 한국어 출력(해석에 부적합). reg 한 번 28~43ms |
| `r2-timing.mjs` | reg Internet Settings 31~43ms. HKCU Root `/s /v Blob`(winstore.userRoot) 0개라 24~30ms. 같은 명령 HKLM Root(12개) 1194~1269ms. PowerShell 컴퓨터 Root 지문 349~471ms |
| `r3-reg-slow.mjs` | 느린 원인은 Blob 16진 출력. 키 목록만 24~38ms(키 이름 = SHA-1). 인증서 1개당 약 100ms [추측: 비례] |
| `r4-chrome-forms.mjs` | Chrome `--proxy-server`로 루프백 P에 닿는 표기: `127.0.0.1:P`, `localhost:P`(::1로), `[::1]:P`, `[0:0:0:0:0:0:0:1]:P`, `[::ffff:127.0.0.1]:P`, `http://` 붙임, 공백, `127.1:P`, `2130706433:P`, `0x7f.1:P`, `127.000.000.001:P`, `:0P`, `127.0.0.2:P`, `socks=…`. `http=`는 GET만, `https=`는 CONNECT만. `127.0.0.1:P:x`는 안 닿음. 시스템 프록시 문자열을 같은 파서로 읽는지는 [추측] |
| `r5-naive-match.mjs` | 단순 문자열 검사는 808↔8080 앞부분 일치·`ftp=`·ProxyEnable=0을 잡고(오탐), `[::1]`·`127.1`·`:08080`을 놓침 |
| `npm run ca -- --sec7-probe` | PowerShell에서도 `--` 뒤 인자가 전달됨 — 안내 문구 `npm run ca -- uninstall` 그대로 동작 |

## 사례
| # | 심각도 | 요약 | 근거 |
|---|---|---|---|
| W1 | 높음 | 끌 때 CA 확인이 2초 강제 종료를 넘기면 안내가 조용히 사라짐(Blob 읽기 인증서당 약 0.1초 + PowerShell 0.35초+) | [확인됨: r2·r3] 합산 [추측] |
| W2 | 높음 | 현재 CA 지문 하나로만 판정하면 다시 만든 뒤 남은 옛 sumun CA·깨진 ca-cert.pem을 놓침 | [추측: command.ts] |
| W3 | 높음 | `--decrypt`일 때만 확인하면 등록해 두고 평문 모드로 쓰는 사용자는 안내를 못 받음 | [추측: index.ts] |
| W4 | 높음 | 종료 경로에서 `loadOrCreateCA`를 부르면 CA를 새로 만듦(status·uninstall처럼 만들지 않아야) | [확인됨: ca.ts] |
| W5 | 중간 | 컴퓨터 Root에만 있을 때 "uninstall 하세요"는 틀린 안내(uninstall은 못 지움, S13) | [확인됨: command.ts] |
| W6 | 중간 | 이름만 비슷한 남의 인증서를 "sumun 등록됨"으로 보이면 uninstall 결과와 어긋남 | [추측] |
| W7 | 중간 | Ctrl+C 두 번·창 X·작업 관리자 종료는 끌 때 안내가 없음 | [확인됨: SIGINT 코드] 창 닫기 [추측] |
| W8 | 높음 | 시스템 프록시를 문자열 포함으로 판정하면 r4의 여러 표기를 놓침 — 숫자 해석 필요 | [확인됨: r4·r5] |
| W9 | 높음 | "이 sumun 포트"만 보면 어제 8080·오늘 9000처럼 아무도 없는 루프백 포트를 가리키는 경우를 놓침(S9의 대표 경우). `127.0.0.2:P`·LAN 주소도 | [확인됨: r4 127.0.0.2] 위험 [추측] |
| W10 | 높음 | 포트를 남이 잡아 시작이 실패(EADDRINUSE·EACCES)할 때가 가장 위험한데 경고 전에 종료 | [확인됨: index.ts fatal] |
| W11 | 중간 | PAC 주소(AutoConfigURL)가 sumun 포트를 가리키면 남이 그 포트에서 악성 PAC를 줄 수 있음. PAC 내용은 받지 않으면 모름 | [추측] |
| W12 | 중간 | ProxyEnable/ProxyServer와 Connections 이진 값(실제 원본)이 어긋날 수 있음, VPN 연결별 값 | [확인됨: 두 값 공존] 어긋남 [추측] |
| W13 | 중간 | WinHTTP 프록시가 sumun 포트면 서비스·SYSTEM 트래픽이 감. HKLM WinHttpSettings는 언어와 무관하게 읽힘 | [확인됨: r1] 위험 [추측] |
| W14 | 중간 | HKLM ProxySettingsPerUser=0이면 컴퓨터 설정이 HKLM에 | [추측] |
| W15 | 낮음~중간 | 사용자 환경 변수 HTTP(S)_PROXY가 sumun 포트면 curl·npm·git이 꺼진 동안에도 감 | [추측] |
| W16 | 중간 | 레지스트리 값 원문을 터미널에 찍으면 CP949 깨짐·제어 문자 위장·길이 문제 — sumun이 만든 숫자 주소만 | [확인됨: latin1 읽기] 위장 [추측] |
| W17 | 낮음 | 읽기 실패를 "가리키지 않음"·"등록 안 됨"으로 말하면 거짓 안심. 종료 1은 "값 없음"이기도 함 | [확인됨: r1] |
| W18 | 낮음 | 읽기에 시간 제한이 없으면 종료·시작이 늦어짐 | [추측] |
| W19 | 낮음 | 종료 출력 순서(요약 줄·`^C`·cmd의 Y/N과 섞임) | [추측] |
| W20 | 낮음 | 새 읽기 코드가 `SystemRoot` 환경 변수를 쓰면 S15 재발 — winstore `TOOLS`(절대 경로) | [확인됨: 코드] |

## 오탐
| # | 요약 |
|---|---|
| F1 | ProxyEnable=0(flags에 0x2 없음)인데 ProxyServer 문자열만 남은 경우 |
| F2 | 포트 앞부분 일치(808 ↔ 8080) |
| F3 | `ftp=` 항목, Chrome이 쓰지 않는 깨진 문자열(`:P:x`) |
| F4 | SavedLegacySettings(백업 사본)의 옛 값 |
| F5 | 경고 피로 — 일부러 시스템 프록시·CA 등록을 쓰는 사용자가 매번 봄 |
| F6 | "루프백 아무 포트"로 넓히면 Fiddler·회사 에이전트·다른 sumun 사용자에게 매번 경고 |
| F7 | 확인 실패마다 줄을 찍으면 잡음(정책 키 없음 = 정상 종료 1) |
| F8 | 다른 터미널에서 uninstall한 뒤 끄면 시작 때 캐시한 결과가 틀림 |

## 결정 질문 (에이전트 추천)
| # | 질문 | 선택지 | 추천 |
|---|---|---|---|
| Q1 | CA 안내를 언제 | (가) 끌 때만 (나) 끌 때 + 켤 때 (다) 켤 때만 | (나) |
| Q2 | `--decrypt` 없이도 CA 확인 | (가) decrypt일 때만 (나) 항상(만들지 않고 읽기만) | (나) |
| Q3 | "등록됨" 판정 | (가) 현재 CA 지문만 (나) + 옛 sumun CA 모양(uninstall이 지우는 범위와 같게) (다) (나) + 비슷한 이름 | (나) |
| Q4 | 저장소 읽기 속도 | (가) userRoot 그대로 (나) 키 이름 목록 먼저, 필요할 때만 Blob | (나) |
| Q5 | 컴퓨터 저장소에만 있을 때 | (가) 보지 않음 (나) 켤 때만 보고 "관리자 권한으로 직접 지워야" 문구 | (나) |
| Q6 | 시스템 프록시 경고 대상 | (가) 지금 sumun 포트만 (나) + 켤 때 루프백의 다른 포트면 "그 포트에 sumun 없음 — 남이 열 수 있음" | (나) |
| Q7 | 어디까지 읽나 | (가) HKCU ProxyEnable/ProxyServer (나) + Connections 이진값·PAC 주소의 호스트:포트·HKLM 정책·WinHTTP (다) (나) + 환경 변수 | (나) |
| Q8 | 시작 실패 때도 확인 | (가) 아니요 (나) EADDRINUSE·EACCES 때 "시스템 프록시가 이 포트를 가리킴" | (나) |
| Q9 | 값 원문을 보일까 | (가) safeText 원문 (나) sumun이 만든 숫자 주소만 + 설정 위치 안내 | (나) |
| Q10 | 확인 실패하면 | (가) 조용히(끌 때 시간 제한) (나) "확인하지 못함" 한 줄 | (가) — 실패를 "안전"으로 말하지 않음 |

## 범위 밖 (에이전트)
PAC 내용 해석·WPAD 결과(네트워크 요청·JS 실행), Firefox 자체 설정, Chrome·Edge 정책, git·npm·pip 설정 파일 proxy, hosts 이름(`myproxy:P`), 같은 사용자 악성 프로그램의 값 꾸미기(출력 위장만 W16), WinINet이 Chrome과 다르게 해석하는지 실측(설정을 바꿔야 함 — 사용자 실측 후보), 시스템 프록시 켜고 끄기(결정상 안 함), 다른 언어 Windows(reg 형식 줄은 ASCII [추측]).

## 사용자 결정 (2026-11-10, "모두 추천대로")
| # | 정한 것 |
|---|---|
| Q1 | (나) CA 안내를 켤 때와 끌 때 |
| Q2 | (나) `--decrypt`와 상관없이 항상 확인. CA를 만들지 않고 `ca-cert.pem`을 읽기만(W4) |
| Q3 | (나) 현재 CA + 옛 sumun CA 모양(uninstall이 지우는 범위 = command.ts `sumunShape`). 이름만 비슷한 것은 넣지 않음 |
| Q4 | (나) 사용자 Root의 키 이름(SHA-1) 목록을 먼저 읽고, 현재 CA가 없고 목록이 비어 있지 않을 때만 Blob을 읽음 |
| Q5 | (나) 켤 때만 컴퓨터 Root를 보고, 있으면 "uninstall로 못 지움 — 관리자 권한으로 직접" 문구 |
| Q6 | (나) 지금 sumun 포트 + 켤 때 루프백의 다른 포트(127.0.0.2 등 sumun이 열지 않은 주소 포함)도 "그 포트에 sumun 없음" |
| Q7 | (나) HKCU ProxyEnable/ProxyServer·AutoConfigURL, HKCU Connections 이진 값(SavedLegacySettings 제외), HKLM 정책 ProxySettingsPerUser=0이면 HKLM 설정, WinHTTP(WinHttpSettings). 환경 변수는 문서로. PAC 내용은 받지 않음 |
| Q8 | (나) 프록시 포트 EADDRINUSE·EACCES로 멈출 때도 확인 |
| Q9 | (나) 값 원문 없이 sumun이 정규화한 루프백 주소·포트와 고정된 출처 이름만 + "설정 > 네트워크 및 인터넷 > 프록시" |
| Q10 | (가) 실패는 조용히(끌 때 시간 제한), 실패를 "안전"·"등록 안 됨"으로 말하지 않음 |
