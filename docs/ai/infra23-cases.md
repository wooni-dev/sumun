# [INFRA-23] 사례·결정: 테스트 실행기의 연결 포트 기다림

- 근거: APP 보고서 결정 3 (가) — 사용자 "모두 추천대로"(2026-11-17). 보고서의 ①(WebDriver 연결 재사용)은 조사 결과 효과가 없어 빼고 ②(실행기 기다림)만 한다(아래 0절).
- O10: 실행기가 결과를 합치는 방식(따로 묶음을 파일마다 호출)이 바뀌어 판정(셈·full·red)에 닿는다 → 별도 컨텍스트 검토 에이전트에게 사례를 받았다(해결안은 알려 주지 않음). 에이전트 실험은 `scripts/probe/infra23-review/`(다음 `[INFRA-23] 실측` 커밋).

## 0. 조사(계획 전) [확인됨: `node scripts/probe/infra23-timewait.mjs`, 다음 실측 커밋]
따로 묶음 21개 파일을 하나씩 `npm.cmd test -- <파일>`로 돌리고 전후 TIME_WAIT 쌍을 비교:
| 파일 | 새 TIME_WAIT | 내 포트가 동적 범위 | 시간 |
|---|---|---|---|
| test/app/app4-regression.test.ts | 24,400 | 16,250(상대 포트 하나에 16,208) | 51.9초 |
| test/core/core5d-app.test.ts | 10,053 | 3(받는 쪽) | 9.8초 |
| test/core/core5b-app.test.ts | 701 | 1 | 4.7초 |
| test/app/app3-app.test.ts | 634 | 330 | 31.0초 |
| test/app/app4-app.test.ts | 604 | 303 | 9.5초 |
| 나머지 16개 | 0~212 | 0~108 | |
- 동적 포트 49152부터 16,384개, 제외 범위 50000~50059 → 쓸 수 있는 것 16,324개 [확인됨: `netsh int ipv4 show dynamicport tcp`·`show excludedportrange protocol=tcp`]. app4-regression 하나가 99%를 쓴다.
- 따로 묶음은 이름순이라 app4-regression 뒤 2분 안에 app5-app·CORE-T가 돈다 — 그동안 EADDRINUSE로 흔들린 두 파일.
- WebDriver 연결은 파일마다 수십 개 → 보고서 결정 3의 ①은 효과 없음.
- 작업자 재확인: `netstat -ano -p TCP` 0.097초, 픽스처 복사 목록 다섯 파일(`test/infra/_runner-fixture.mjs:9`), 제외 범위 50000~50059 [확인됨].

## 1. 검토 에이전트 사실(F)
- F1 IPv4·IPv6 동적 범위 모두 49152/16384, netsh 머리말은 한국어. F2 `Get-NetTCPSetting` 첫 줄 Automatic은 값 비어 있음. F3 제외 범위 50000~50059.
- F4 `Get-NetTCPConnection` 한 번 0.95초(5개)~3.9초(3,755개), `netstat -ano -p TCP` 24~91ms.
- F5 GNTC 오류에도 stdout `0`·종료 0(오류는 stderr, CP949). F6 IPv6 TIME_WAIT는 `-p TCPv6`에만.
- F7 서버가 먼저 닫으면 동적 로컬 포트 TIME_WAIT 1000개가 실제 포트 1개. F8 TIME_WAIT는 약 111초 그대로 있다가 121초에 한꺼번에 사라짐.
- F9 파일 하나씩 돌려도 테스트 키·종료 코드 같음. 불러오기 실패는 `파일::파일=F`, 테스트 없는 파일 `파일::파일=P`, 도중 `process.exit(0)`은 파일 단위 P 하나(지금도 같음).

## 2. 사례(V) — 요약
(a) 실패가 통과로·수 빠짐: V1 상한에 닿은 파일을 건너뛰고 아무것도 안 남김(높음) / V2 그 파일이 CORE-T면 bigTodo가 빠져 check-method "대기 0"(높음) / V3 같은 junit 경로를 묶음 시작에만 지우면 앞 파일 결과를 다시 읽음(중간) / V4 junit 없는 파일들이 같은 키 `node::runner::serial`로 겹침(중간) / V5 예측 가능한 junit 경로에 남은 프로세스가 가짜 통과를 써 둠(중간) / V6 `process.exit(0)`은 파일 단위 통과 하나(지금 동작, 범위 밖).
(b) last-run: V7 check-method는 exitCode를 보지 않음(지금도) / V8 실행 시간이 늘면 도중 코드 변경 가능성↑ / V9 측정 실패를 problems로 하면 Mac 등에서 full이 늘 거짓.
(c) 셈·red: V10 red에서 상한 뒤 그대로 돌면 EADDRINUSE 실패로 red 거짓 성공(높음) / V11 새 모듈이면 픽스처가 복사 못 해 기존 실행기 테스트가 모두 실패(높음) / V12 픽스처 실행기도 실제 PC를 재고 기다리면 120초 제한에 걸림(높음) / V13 기다린 시간을 phaseMs.serial에 섞거나 이름 표에 없는 키.
(d) 끝나지 않음: V14 측정 호출이 멈춤(높음) / V15 다른 프로그램이 계속 기준 이상 → 파일마다 상한(높음) / V16 "N초 동안 줄지 않으면 포기"는 F8 때문에 직전에 포기 / V17 측정이 느리면 파일마다 수 초 / V18 병렬 묶음 앞 보호 없음, app4 자체 여유 74개 / V19 `Date.now()` 벽시계 / V20 Rust 앞 기다림은 대개 쓸모없음.
(e) 잘못 셈: V21 PowerShell 오류가 0으로 보임(높음) / V22 줄마다 출력하면 maxBuffer 초과로 적게 셈 / V23 IPv6 빠뜨림 / V24 서버 쪽 TIME_WAIT를 많이 셈(F7) / V25 TIME_WAIT만 세면 다른 상태 점유를 놓침 / V26 범위 고정·언어별 netsh 파싱·제외 범위 / V27 "수"와 실패가 단순 비례가 아닐 수 있음 / V28 평소 다른 프로그램 연결 / V29 Mac / V30 권한·제한 언어 모드.
(f) 시간으로 속이기: V31 테스트가 일부러 연결을 쌓아 상한까지 기다리게 함, 기록이 없으면 모름 / V32 junit "새로 생김"을 mtime 1초 여유로 판정 / V33 기다림을 끄는 환경 변수·옵션.

## 3. 지켜야 할 지금 동작(Y)
Y1 테스트 키 `상대경로::이름` 그대로 / Y2 따로 묶음은 병렬 뒤, 서로 겹치지 않음, `all` 순서 / Y3 시작 때 last-run `running: true, full: false` / Y4 junit 없는 묶음(파일)은 고정 키 실패·full 거짓 / Y5 red: 지정 파일마다 결과, 통과·고정 키 실패가 있으면 red 실패 / Y6 mergeStatus / Y7 빈 묶음은 호출 안 함, 앱 파일 없으면 안내 줄 없음 / Y8 `ℹ 따로 실행(하나씩): n개` / Y9 대기 예외·bigTodo·인정 안 된 -T 종료 코드 / Y10 Rust 합치기·같은 키 검사·isFull / Y11 모든 호출이 nodeTestArgs / Y12 진입점은 npm test 하나.

## 4. 결정(Q) — 지속 승인 "추천대로"(2026-11-15)로 에이전트 추천을 따름, 다른 것은 표시
| Q | 결정 | 이유·사례 |
|---|---|---|
| Q1 상한에 닿으면 | (나) 그대로 실행 + last-run `portWaits`에 `capped: true`, **red는 거부** | V1·V2·V10 |
| Q2 junit 없는 파일의 키 | (나) `node::runner::serial::<파일>` — 옛 키 `node::runner::serial`이 셈에 남는 것은 기록만 | V4 |
| Q3 junit 경로 | (나) 파일마다 경로(실행마다 무작위 토큰 + 순번), 호출 직전에 지우고 읽은 뒤 지움 | V3·V5·V32 |
| Q4 측정 | (나) `netstat -ano -p TCP`와 `-p TCPv6`, 호출마다 시간 제한 5초 | F4·F6, V14·V17 |
| Q5 무엇을 셈 | (나) 로컬 포트가 동적 범위인 **서로 다른 포트 수(모든 상태)** | V24·V25 |
| Q6 동적 범위 | (가) 49152~65535 고정 + 출력·기록에 측정값 | V26(범위가 다른 PC는 보고서 결정 항목) |
| Q7 측정 실패 | (나) 경고 출력, 기다리지 않고 진행, last-run에 `failed: true`와 이유. 0으로 보지 않음 | V9·V21·V29 |
| Q8 상한 | (나) 파일(자리)당 150초, 실행 전체 600초, 측정 호출 5초. 시간은 단조 시계(`performance.now`) | V14·V15·V17·V19 |
| Q9 어디서 | (나) 병렬 묶음 앞 + 따로 묶음 파일마다 + Rust 앞(Rust가 해당될 때만) | V18·V20 |
| Q10 코드 자리 | (나) 기존 `scripts/node-plan.mjs` | V11 |
| Q11 픽스처에서도 실제로 잴까 | **에이전트 추천 (나)와 다르게 (가)**: 픽스처 실행기도 실제로 잰다. 끄는 손잡이(환경 변수·인자)를 만들지 않는다(V33). 픽스처 실행은 병렬 묶음에서 돌고, 포트를 크게 쓰는 파일은 따로 묶음이라 겹치지 않는다. 바깥 실행기가 병렬 묶음 앞에서 먼저 기다린다 [추측]. 측정 함수는 `waitForPorts`에 인자로 넘겨 단위 테스트에서만 가짜를 쓴다 | V12는 결정 항목(보고서)에 남김 |
| Q12 기록 | (나) last-run `portWaits: [{label, from, to, waitedMs, capped, failed, reason}]`, `portLimit` | V31 |
| Q13 파일별 시간 제한 | 넣지 않음 — 결정 항목에만 | 범위 밖 |
- 기준: 동적 포트 1,000개 넘게 쓰고 있으면 기다림(5초 간격). app4-regression 측정 때 앞 파일들이 약 700개를 쓰고 있었고 통과했다 [확인됨: 0절 합계]. 시간은 `phaseMs.wait`(이름 "포트 기다림")로 따로(V13).
