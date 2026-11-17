# APP-6 사례: 프록시를 거친 교차 사이트 요청의 사설망 보호 (X15, O10)

출처: 2026-11-17, 별도 컨텍스트의 검토 에이전트(일반 목적)가 요구 문장(Z2 (나))만 받고 실제 Chrome 157로 실험. 해결안은 알려 주지 않았다. 실험 `scripts/probe/app6-review/headers.mjs`(Node 기록용 프록시 + 헤드리스 Chrome이 보낸 머리 원문)·`sumun-hosts.mjs`(지금 sumun에 루프백 표기 변형) — 다음 실측 커밋.
에이전트가 읽은 것: src/core/(relay·tunnel·http1·dest·allow), app-cases.md X15·Y4·Z2, scripts/probe/app-review/run.mjs. 읽지 않은 것: progress.md, docs/for-me/, method-feedback.md, 커밋 본문.
O59: X15는 APP 큰 단위 때 받은 사례이고 이 노드에 배정됐지만, 이 노드가 **새 입력 경로(설정 파일의 새 키)**를 만들고 차단 규칙을 바꾸므로 새로 받았다.

## 0. 확인된 사실 [확인됨: 에이전트, Chrome 157, `--proxy-server` + `--proxy-bypass-list=<-loopback>`]
| 상황 | Sec-Fetch-Site | Origin | Referer |
|---|---|---|---|
| 공개 페이지 → 127.0.0.1·[::1]·localhost·*.localhost·127.0.0.2 (fetch no-cors·img·script·iframe) | cross-site | 없음 | 공개 페이지 |
| 위 + `referrerPolicy:no-referrer` GET | cross-site | 없음 | 없음 |
| 위 POST·sendBeacon·폼 POST | cross-site | 공개(no-referrer여도) | 있음 |
| 샌드박스 iframe POST / GET | cross-site | `null` / 없음 | 없음 |
| 공개 → 302 → 127.0.0.1, 최상위 이동 | cross-site(이동은 navigate·document) | 없음 | 공개 |
| **공개 → 192.168.x·10.x·172.16·169.254·100.100·[fe80::1]·[fd00::1]·0.0.0.0** | **없음** | GET 없음 / POST 공개 | 공개 |
| **위 + no-referrer GET** | **없음** | **없음** | **없음** |
| **[::ffff:7f00:1]·[::7f00:1]·[64:ff9b::7f00:1]** | **없음** | 없음 | no-referrer면 없음 |
| ws·wss·https → 루프백·사설 | `CONNECT host:port`만 | — | — |
| localhost:5173 → 127.0.0.1:8000 (fetch·POST·OPTIONS·img) | cross-site | `http://localhost:5173` | 있음 |
| 192.168.1.50:3000 페이지 → 127.0.0.1:8000 | cross-site | `http://192.168.1.50:3000` | 있음 |
| 주소창 127.0.0.1 | none | 없음 | 없음 |
| 주소창 192.168.1.50(하위 요청 Referer는 자기 자신) | 없음 | 없음 | 없음 |
| Chrome 기본(`<-loopback>` 없음) | 127/8·localhost·[::1]·v4 매핑 v6는 프록시를 거치지 않음, 사설 IP·ws 사설은 거침 | | |

지금 sumun [확인됨: `sumun-hosts.mjs`]: 평문 127.0.0.1·localhost·`localhost.`·a.localhost·[::1] 200, CONNECT 127.0.0.1·[::1]·localhost 200, `[::ffff:7f00:1]` 등 v4를 품은 v6 리터럴은 Windows에서 502(닿지 않음).

## 1. 우회 사례 (막아야 함)
| # | 심각도 | 사례 | 기대 동작 | 배정 |
|---|---|---|---|---|
| V1 | 높음 | 사설 IP 요청에는 Sec-Fetch가 없어 "cross-site일 때만" 규칙이 한 번도 걸리지 않음 — Chrome 기본에서 프록시를 거치는 실제 피해 경로 | Sec-Fetch가 없어도 Origin·Referer가 로컬이 아니면 거절(Q1) | APP-6 |
| V2 | 높음(한계) | V1 + no-referrer GET은 출처 신호 0 — 주소창 직접 입력과 구별 불가 | 막을 수 없는 한계로 문서화 | 보고서 결정 |
| V3 | 중(Win)/높음(Mac 추측) | v4를 품은 IPv6 리터럴에는 Sec-Fetch가 없음 | 품은 v4가 내부면 거절(Q10) | APP-6 |
| V4 | 높음 | ws·wss·https → CONNECT에는 출처 정보가 없음, WebSocket은 응답까지 읽힘 | 지금처럼 허용 + 문서화(Q2) | 보고서 결정 |
| V5 | 중 | Origin `null` | 로컬 아님으로 보고 거절 | APP-6 |
| V6 | 중 | 문자열 앞부분 비교: `127.0.0.1.evil.com`·`localhost.evil.com`·`localhost:5173.evil.com`·`127.0.0.1.nip.io` | URL로 해석해 호스트를 `parse_host`로 정확히 비교 | APP-6 |
| V7 | 중 | 사설 IP 출처(캡티브 포털·LAN 기기·공유기 XSS) → 127.0.0.1 | 로컬 출처 = 루프백·이 PC 주소·목적지와 같은 호스트만(Q3) | APP-6 |
| V8 | 중 | 허용 이름(settings allow)·`localhost`·`*.localhost` 이름 | 판정 뒤 **실제 연결 주소**가 내부면 같은 규칙(Q7) | APP-6 |
| V9 | 중 | 최상위 이동·폼 POST | GET 최상위 이동만 예외(Q5), POST는 거절 | APP-6 |
| V10 | 낮~중 | 공개 → 302 → 127.0.0.1 | 거절(Referer 공개) | APP-6 |
| V11 | 낮 | 루프백 출처 페이지끼리(포트만 다름) | 허용(범위 밖, 문서화) | 범위 밖 |
| V12 | 낮 | 헤더 변형: 대소문자, 같은 헤더 여러 개, 모르는 Sec-Fetch-Site 값 | 대소문자 무시, 중복·모르는 값은 막는 쪽 | APP-6 |
| V13 | 낮 | 연결 뒤 판정이면 포트 열림 여부가 응답·시간으로 샘 | 연결 전에 판정, 고정 403(Q9) | APP-6 |
| V14 | 중 | 허용 설정이 넓게: `*`, 목적지 기준, 출처 접미사, 스킴·포트 없는 출처 | 정확한 출처(scheme://host[:port])만(Q6) | APP-6 |
| V15 | 낮 | CORS 프리플라이트 OPTIONS | 같은 규칙으로 거절, CORS 헤더 없음 | APP-6 |
| V16 | 참고 | 다른 브라우저(Sec-Fetch 없음) | V1 규칙으로 덮임 | APP-6 |
| V17 | 참고 | Chrome 기본은 루프백을 프록시로 보내지 않음 | 문서화 | 문서 |

## 2. 오탐·회귀 (막으면 안 됨)
| # | 흐름 |
|---|---|
| Y-a | localhost:5173 → 127.0.0.1:8000 (fetch·POST JSON·OPTIONS·img·no-referrer fetch — Origin이나 Referer가 localhost) |
| Y-b | 주소창 127.0.0.1(none)과 그 하위 요청(same-origin, Referer 127.0.0.1) |
| Y-c | 주소창 192.168.0.1(공유기)과 하위 요청 — Sec-Fetch 없음, Referer는 자기 자신 → 목적지와 같은 호스트라 로컬 |
| Y-d | curl·npm `-x`, Postman — 출처 헤더 없음 |
| Y-e | 이 PC의 LAN IP로 띄운 개발 서버(192.168.1.50:3000) → 127.0.0.1:8000 — 출처가 이 PC 인터페이스 주소 |
| Y-f | Vite·webpack HMR `ws://`, mkcert `https://localhost` — CONNECT(Q2로 그대로) |
| Y-g | OAuth 콜백(공개 → `http://localhost:3000/callback`, 최상위 GET 이동) — Q5 예외. form_post는 설정으로 |
| Y-h | 공개 서비스 ↔ 로컬 도우미(Figma 폰트 도우미 등) — 설정 허용(Q6)이 필요한 예 |
| Y-i | 브라우저 확장 → localhost (미측정) |
| Y-j | file:// HTML → localhost API (Origin null 추측) — V5와 충돌, 설정 허용으로도 못 엶(한계) |
| Y-k | Docker·WSL·Tailscale 주소를 주소창에 — Y-c와 같은 모양 |
| Y-l | 공개 사이트 → 공개 IP — 영향 없음 |
| Y-m | `<-loopback>` 없는 기본 Chrome — 루프백 동작 변화 없음 |
| Y-n | 기존 리바인딩 허용 `allow`만 있는 설정 파일 — 지금처럼 읽힘, 상태 문구 그대로 |

## 3. 결정 (사용자 지속 승인 2026-11-15 "추천대로")
| # | 질문 | 정함(=에이전트 추천) | 이유 |
|---|---|---|---|
| Q1 | Sec-Fetch가 없을 때 | (나) Sec-Fetch가 없어도 Origin·Referer가 로컬 출처가 아니면 거절. 출처 신호가 없으면 `Sec-Fetch-Site: cross-site`일 때만 거절 | (가) "cross-site일 때만"은 V1로 사설 IP를 하나도 못 막음 |
| Q2 | CONNECT(https·ws·wss) | (가) 지금처럼 허용 + 문서화 | 터널 안을 볼 수 없어 HMR(Y-f)과 공격 ws를 구별할 수 없음. ws 위험은 보고서 결정 항목 |
| Q3 | 로컬 출처 | 루프백(IP·`localhost` 이름) + 이 PC 인터페이스 주소 + 목적지와 같은 호스트 | 모든 사설 IP를 로컬로 보면 V7 |
| Q4 | Origin·Referer | Origin이 있으면 Origin(`null`은 로컬 아님), 없으면 Referer. `http`·`https` URL로 해석해 호스트를 `dest::parse_host`로. 해석 못 하면 로컬 아님 | V6 |
| Q5 | 최상위 이동 | GET + `Sec-Fetch-Mode: navigate` + `Sec-Fetch-Dest: document`만 예외 | OAuth 콜백(Y-g). GET CSRF는 남음(V9 일부 — 보고서) |
| Q6 | 허용 설정 | `settings.json`의 `crossSiteAllow: ["https://www.figma.com", …]` — 정확한 출처만(스킴·호스트·포트, 기본 포트 생략 가능, 경로 없음). 틀린 항목이 하나라도 있으면 파일 전체 "읽지 못함"(allow.rs 규칙 그대로). 전체 끄기는 만들지 않음 | V14. `allow` 키는 지금처럼 필수 |
| Q7 | 판정 대상 | 판정 뒤 실제 연결 주소 중 하나라도 내부(`dest::is_internal`)면 | V8 |
| Q8 | 기록·창 | 이유 코드 `private-net`, 막힌 주소 = 목적지 IP(출처 글자는 기록하지 않음 — 공격자가 정하는 글자), 창 줄에 고정 안내(`span[data-private-net-hint]`) | 출처 글자를 되비추지 않음 |
| Q9 | 응답 | 고정 403 text/plain, CORS 헤더 없음, 연결 전에 | V13·V15 |
| Q10 | v4를 품은 IPv6 리터럴 | 품은 v4(매핑 `::ffff:`, 호환 `::a.b.c.d`, NAT64 `64:ff9b::/96`)가 내부면 헤더와 상관없이 `private-net` 거절(`::`·`::1` 제외) | V3 |
| Q11 | 요구 문장 | Z2 (나)를 "cross-site이거나, Sec-Fetch가 없고 출처가 로컬이 아니면"으로 넓혀 구현 — **보고서 결정 항목** | V1·V2 |
