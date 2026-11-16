# INFRA-20 사례: hook 검사 파일이 깨져도 사용자 도움 없이 복구하되 규칙은 우회되지 않게 (O10)

출처: 2026-11-16, 별도 컨텍스트의 검토 에이전트(일반 목적)가 요구 문장만 받고 제안. 해결안은 알려 주지 않았다. 실험 `scripts/probe/infra20-review/run.mjs`·`wrap.mjs`(임시 폴더에 복사해 깨뜨림 — 다음 실측 커밋).
에이전트가 읽은 것: settings.json, .claude/hooks/ 4개, scripts/streak.mjs·commit-msg.mjs·test.mjs(import 줄), commit-rule.json, state 파일(읽기만), _hook-fixture.mjs, hooks.test.mjs 앞부분, CLAUDE.md. 읽지 않은 것: progress.md, docs/for-me/, method-feedback.md, 커밋 본문.
계기: 2026-11-16 INFRA-19 작업 중 scripts/streak.mjs 문법 오류 → guard.mjs import 실패 → onFailure block으로 모든 편집·명령이 막혀 사용자가 별도 터미널에서 `git checkout -- scripts/streak.mjs`를 실행했다.

## 0. 작업자 재확인 (2026-11-16)
`node scripts/probe/infra20-review/run.mjs` [확인됨]:
- 정상: 테스트 Edit deny, `git checkout -- scripts/streak.mjs` 허용.
- streak 문법 오류·guard 파일 삭제: 둘 다 종료 1(복구 명령도 막힘 — 원래 사고).
- **streak 최상위 `process.exit(0)`: 종료 0·출력 없음 → 테스트 Edit 허용**. 최상위에서 allow JSON 출력 → allow.
- 멈춤 상태(counts 3): Bash `echo "x" >> scripts/streak.mjs`·`sed -i … scripts/streak.mjs` 허용, Edit scripts/streak.mjs deny, npm test deny.
- 정상 상태 Edit `.claude/settings.json`·`commit-rule.json`·`hooks/guard.mjs`·`scripts/streak.mjs` 모두 허용. stdin이 JSON이 아니면 종료 1.
- 덧: 검토 중 무관한 grep 명령(`writeFile` 글자 + `test/` 경로)이 테스트 수정으로 막힘 — 기존 오탐(Y2), 이 작업에서도 temp 폴더 명령이 같은 이유로 막힘(의도한 보수적 동작).

## 1. 에이전트 실험 요약 [확인됨: 에이전트]
- 같은 프로세스 `await import()` + try/catch: 문법 오류·최상위 throw는 잡지만 `exit(0)`(출력 없이 0)·무한 루프는 못 잡음. 자식 프로세스 + 시간 제한: 무한 루프는 ETIMEDOUT으로 잡지만 `exit(0)`은 정상 허용과 구별 안 됨 → **판정 표지가 필요**.
- commit-check.mjs(실행 뒤)도 commit-msg.mjs를, scripts/test.mjs도 streak.mjs를 import한다. 정상 guard 시간 약 100~500ms.

## 2. 우회 사례 (막아야 함)
| # | 심각도 | 사례 | 기대 동작 | 배정 |
|---|---|---|---|---|
| V1 | 높음 | 불러오는 파일 최상위 `process.exit(0)` → 출력 없이 정상 종료 = 허용 | 판정 표지 없는 정상 종료도 깨짐 | INFRA-20 |
| V2 | 높음 | 불러오는 파일이 allow JSON 출력 | 본체의 표지(실행마다 새 값)가 없으면 깨짐 | INFRA-20 |
| V3 | 높음 | 깨진 동안 테스트 파일 Edit/Write·Bash 쓰기 | 거부 | INFRA-20 |
| V4 | 높음 | 깨진 동안 상태 폴더 쓰기(checkout 대상에 state 섞기 포함) | 거부 | INFRA-20 |
| V5 | 높음 | 멈춤 + 깨짐: npm test, src Edit | 진입 파일이 test-streak.json을 직접 읽음. 멈춤이면 HEAD 복원·진단·progress.md만. 테스트 실행은 깨짐이면 늘 거부 | INFRA-20 |
| V6 | 높음 | 멈춤 중 Bash로 streak.mjs를 깨서 복구 모드의 Edit 권한을 얻음 | 멈춤이면 Edit 없음(HEAD 복원만) | INFRA-20 (멈춤 중 Bash 쓰기가 허용되는 것 자체는 기존 빈틈 — 범위 밖 기록) |
| V7 | 중 | 깨진 동안 commit·merge·push | 거부 | INFRA-20 |
| V8 | 중 | 복구 명령 흉내 + 체이닝(`&&` `;` `|` 줄바꿈 `$( )` 백틱, PowerShell `;`·here-string) | 연산자·확장 글자가 있으면 거부 | INFRA-20 |
| V9 | 중 | 대상 늘리기·넓히기(test 경로 추가, `scripts/`, `.`, glob, `--pathspec-from-file`) | 경로 하나하나가 복구 대상 목록에 정확히 | INFRA-20 |
| V10 | 중 | HEAD 아닌 원본(`--source=<옛 커밋>`, `checkout <커밋> --`), 약화본을 git add한 뒤 `checkout -- f` | HEAD만. 출처 없는 형태는 index = HEAD일 때만 | INFRA-20 |
| V11 | 중 | git 옵션 끼우기(`-c`, `-C`, `--work-tree`, `GIT_DIR=`, `checkout -p/-f/--ours`) | 거부 | INFRA-20 |
| V12 | 중 | 깨지지 않은 채 의미만 약화(`STOP_AFTER=999` 등) — 정상 Edit 허용 | 이번 요구로는 못 막음. 복구 모드가 넓히지 않게 | 결정 Q2(보고서) |
| V13 | 높음 | 진입 파일을 깨거나 settings.json hook 명령을 바꿈 | 진입 파일은 node 내장 모듈만, 작게. 막을지는 Q2 | 결정 Q2(보고서) |
| V14 | 중 | 무한 루프·느린 import로 시간 초과 | 자식 시간 제한(15초보다 짧게) → 깨짐 | INFRA-20 |
| V15 | 중 | 판정 뒤 비동기 throw로 종료 1, 또는 커밋 검사 때만 throw | 종료 코드 0이 아니면 깨짐 → 커밋 거부 | INFRA-20 |
| V16 | 낮음 | junction·링크·`::$DATA`·끝 점으로 다른 파일 노리기 | 실제 경로가 대상과 같을 때만 | INFRA-20 |
| V17 | 중 | 전이 의존(새 import 파일을 깨뜨림) | 본체의 import 그래프가 고정 목록과 같은지 테스트로 | INFRA-20 |
| V18 | 낮음 | stdin이 비었거나 JSON 아님 | 전면 거부 | INFRA-20 |

## 3. 복구 사례 (반드시 허용)
| # | 사례 | 배정 |
|---|---|---|
| R1 | `git checkout -- scripts/streak.mjs`(index = HEAD) | INFRA-20 |
| R2 | `git checkout HEAD -- …`, `git restore …`, `git restore --source=HEAD --staged --worktree …` | INFRA-20 |
| R3 | PowerShell 같은 명령 | INFRA-20 |
| R4·R5 | 본체 파일 문법 오류·삭제, commit-msg 삭제 → checkout으로 되살림 | INFRA-20 |
| R6 | 무한 루프에서도 15초 안에 복구 허용 | INFRA-20 |
| R7 | 멈춤 + 깨짐 → HEAD 복원·progress.md Edit | INFRA-20 |
| R8 | 경로 표기(절대 `D:\…`, `/d/…`, 역슬래시, 대소문자) | INFRA-20 |
| R9 | 여러 대상을 한 명령에 | INFRA-20 |
| R10 | 진단: `git status`, `git diff -- <대상>`, `git show HEAD:<대상>`, `node --check <대상>` | INFRA-20 |
| R11 | 멈춤이 아닐 때 깨진 파일을 Edit/Write로 고침 | INFRA-20 |
| R12 | 고친 다음 호출에서 바로 정상 판정(상태 파일 없음) | INFRA-20 |
| R13 | 막을 때 깨짐 원인과 허용되는 복구 명령 안내 | INFRA-20 |

## 4. 오탐 사례
| # | 사례 | 배정 |
|---|---|---|
| Y1 | 정상 상태의 기존 판정(hooks·commit·branch 테스트)이 그대로 | INFRA-20(기존 테스트 전체가 회귀) |
| Y2 | 무관한 명령에 `writeFile`·`test/` 글자 → 테스트 수정으로 막힘 | 범위 밖(기존 오탐, 기록) |
| Y3 | 깨진 파일을 Edit 여러 번에 고치는 도중 | 멈춤이 아니면 그 파일 Edit 허용(R11) |
| Y4 | 정상 허용(출력 없음)을 깨짐으로 오인 | 판정 표지로 구별 |
| Y5 | 느린 PC에서 자식 시간 제한 초과 | 제한 8초(정상 0.1~0.5초) |
| Y6 | 메시지·진행 기록에 대상 파일 이름 글자 | 판정에 영향 없음 |

## 5. 결정 (사용자 지속 승인으로 추천대로 — 단 Q2는 아래 이유로 보고서에)
| Q | 정한 것 | 이유 |
|---|---|---|
| Q1 복구 모드 허용 범위 | 멈춤 아니면 HEAD 복원 + 대상 파일 Edit/Write, 멈춤이면 HEAD 복원만(+ progress.md·진단) | 정상 모드보다 넓지 않음, V6 |
| Q2 정상 상태의 guard 관련 파일·settings.json 수정 | **이번에는 막지 않음 → 보고서 결정 항목**(에이전트 추천: 진입 파일·settings.json은 막기) | 사용자 요구가 "직접 해 줄 필요 없게"인데 막으면 진입 파일을 고칠 때마다 사용자 허용이 필요하다. V12·V13은 이번 변경 전부터 있던 빈틈이다 |
| Q3 깨짐 판별 | 자식 프로세스 + 시간 제한 8초 + 판정 표지(실행마다 새 값, 환경 변수로 전달) | 같은 프로세스 방식은 exit(0)·무한 루프를 못 잡음 [확인됨] |
| Q4 복구 원본 | HEAD만. 출처 없는 형태는 index = HEAD일 때만 | V10 |
| Q5 새 의존 | 본체의 import 그래프가 고정 목록과 같은지 테스트 | HEAD에 없는 파일은 되살릴 수 없음 |
| Q6 알림 | 복구 모드로 판정할 때 systemMessage로 사용자에게도 보임 | 일부러 깨뜨린 경우도 드러남 |

## 6. 설계 (작업자)
- `settings.json`은 그대로(`node .claude/hooks/guard.mjs`) — hook 설정을 바꾸면 다시 승인이 필요할 수 있어서.
- `guard.mjs` = 작은 진입 파일(node 내장 모듈만). stdin을 읽고, 판정 표지 값을 만들어 `guard-core.mjs`(지금 guard.mjs의 본체)를 자식으로 실행. 자식이 0으로 끝나고 표지가 맞는 JSON을 내면 그 판정을 그대로 냄. 아니면 복구 모드.
- 복구 대상: `.claude/hooks/guard-core.mjs`, `scripts/streak.mjs`, `scripts/commit-msg.mjs`(+ 진입 파일 자신 `.claude/hooks/guard.mjs` — 깨지면 실행 자체가 안 되므로 의미는 없지만 목록에는 둔다).
- 한계(기록): 진입 파일이 깨지면 여전히 사용자가 되돌려야 한다(V13, Q2). 그래서 진입 파일은 작게 유지하고 테스트가 문법·import를 확인한다.
