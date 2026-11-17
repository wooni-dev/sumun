# INFRA-21 사례: 무거운 테스트 파일은 병렬 묶음이 끝난 뒤 하나씩 (O10)

출처: 2026-11-17, 별도 컨텍스트의 검토 에이전트(일반 목적)가 요구 문장만 받고 제안. 해결안은 알려 주지 않았다. 실험 `scripts/probe/infra21-review/edge.mjs`(임시 폴더의 가짜 테스트로 `node --test` 경계 동작)·`junit-times.mjs`(마지막 junit의 파일별 시간·실패 — 읽기만) — 다음 실측 커밋.
에이전트가 읽은 것: scripts/test.mjs·streak.mjs·rust-tests.mjs·node-test-args.mjs·check-method.mjs, .claude/hooks/, test/infra/streak*·rust-tests*·test-force-exit, test/core/_app.mjs, CLAUDE.md. 읽지 않은 것: progress.md, docs/for-me/, method-feedback.md, 커밋 본문.
계기: APP-5 E540 — 전체 `npm test`에서 APP-4의 무거운 테스트(연결 20,000개, 1MiB×2×300건)가 다른 파일과 동시에 돌며 EADDRINUSE·시간 초과(progress.md "[APP-5] 계획").

요구: "지정한 무거운 테스트 파일은 다른 테스트 파일과 동시에 돌지 않게, 병렬 묶음이 끝난 뒤 따로(하나씩) 실행한다. 대상을 지정해 실행할 때도 같다. 연속 실패 셈·멈춤 장치·red 검사·큰 단위 대기·last-run 기록·종료 코드는 지금과 같은 의미를 지킨다."

## 0. 에이전트가 확인한 사실 [확인됨: 에이전트, Node v24.21.0]
| # | 사실 |
|---|---|
| F1 | `node --test`에 대상이 없으면 기본 탐색 — `scripts/probe/x.test.mjs`·루트 파일까지 돈다 |
| F2 | 없는 파일 하나만 → 종료 1, junit 없음. 지금 실행기는 바로 끝나 셈·last-run을 갱신하지 않는다 |
| F3 | 없는 파일 + 있는 파일 → 종료 0, 없는 파일은 조용히 빠짐 |
| F4 | 로드 실패 파일 = `파일::파일` 실패 1건, 테스트 없는 파일 = 통과 1건, 테스트 안 `process.exit(0)` = 통과 |
| F5 | 대소문자만 다른 경로도 실행되고 키가 달라져 셈이 새로 시작 |
| F6 | glob 인자는 Node가 펼친다 |
| F7 | `--test-concurrency=1` 한 번 호출이면 하나씩 + junit 하나 |
| F8 | 임시 포트 49152부터 16,384개 |
| F9 | hook은 `test/`·`.claude/state/`만 보호, 실행 차단은 `npm (run )?test`·`node --test`·`scripts/test.mjs` 정규식 |
| F10 | check-method `big-unit-todo`는 last-run의 full·failed·bigTodo만 본다. test-force-exit 테스트는 `nodeTestArgs()`만 본다 |
| F11 | Node red는 "결과 0개 아님 + 통과 없음"만 본다(파일마다 결과가 있는지는 안 봄) |

작업자 확인 [확인됨: `node <임시>/globcheck.mjs`]: `fs.globSync(['test/**/*.test.ts','test/**/*.test.mjs'])` = 50개(main 5ace905), `path.posix.matchesGlob` 사용 가능.

## 1. 우회 사례 (막아야 함)
| # | 심각도 | 사례 | 기대 동작 | 배정 |
|---|---|---|---|---|
| V1 | 높음 | 두 묶음이 같은 junit에 써서 앞 묶음의 실패가 사라짐 | 묶음마다 junit 따로, 결과를 합쳐 셈 | INFRA-21 |
| V2 | 높음 | 묶음 junit을 미리 지우지 않아 지난 junit을 읽음 | 실행 전에 지우고 이번에 생겼는지 확인 | INFRA-21 |
| V3 | 높음 | 빈 묶음을 대상 없이 호출(F1) | 빈 묶음은 호출하지 않음 | INFRA-21 |
| V4 | 높음 | 병렬에서 뺀 파일을 따로 묶음에서 못 찾아 어디서도 안 돎 | 전체 실행: (병렬 ∪ 따로) = 기존 glob 집합, 파일마다 한 번 | INFRA-21 |
| V5 | 높음 | 묶음을 건너뛰거나 junit 없이 끝났는데 `full: true` | full은 두 묶음·Rust가 모두 끝까지 돌았을 때만 | INFRA-21 |
| V6 | 높음 | 종료 코드를 마지막 묶음 것만 씀, null(신호) | 어느 묶음이든 0이 아니거나 null이면 0이 아님 | INFRA-21 |
| V7 | 높음 | 묶음 하나가 junit 없이 끝나면 바로 종료해 다른 묶음 실패도 안 셈 | 고정 키 실패로 세고 나머지는 정상 처리(Q5) | INFRA-21 |
| V8 | 중~높 | red에서 일부 파일 결과가 없어도 나머지가 모두 실패면 성공(F11·F3) | red는 지정한 Node 파일마다 결과 1개 이상, 모두 실패 | INFRA-21 |
| V9 | 중 | 무거운 판정이 문자열 비교 → glob·대소문자·역슬래시·`./`·절대 경로로 병렬에 샘. 대소문자 변형은 키가 바뀜(F5) | 대상을 실제 파일로 펼치고 정규화한 경로로 판정, 키도 정규화된 경로 | INFRA-21 |
| V10 | 중 | 따로 묶음이 `nodeTestArgs`를 거치지 않아 `--test-force-exit` 빠짐 | 모든 Node 호출이 `nodeTestArgs` | INFRA-21 |
| V11 | 중 | 실행이 길어져 도중에 죽으면 옛 last-run(full true·failed 0)이 남음 | 시작할 때 last-run을 "진행 중(full false)"으로 먼저 씀(Q6) | INFRA-21 |
| V12 | 중 | 따로 실행을 새 진입 스크립트로 만들면 hook 정규식에 안 걸림 | 진입점은 `npm test`·`scripts/test.mjs` 하나 | INFRA-21 |
| V13 | 중 | 무거운 목록이 보호받지 않는 곳에 느슨한 형식 → 인자 끼우기, `test/` 밖 파일 실행 | 목록(판정)은 경로만, 항목은 기존 glob 집합 안의 파일만, 실행 인자는 그대로 | INFRA-21 |
| V14 | 낮~중 | 같은 파일이 두 묶음에 모두 들어감 | V9 정규화 + combineRun 중복 검사 그대로 | INFRA-21 |
| V15 | 낮 | 새 `--` 옵션이 파일로 넘어감 | 모르는 `--` 옵션은 오류 | INFRA-21 |

## 2. 오탐·회귀 사례 (지금처럼)
| # | 사례 |
|---|---|
| Y1 | `npm test`(인자 없음): 기존 glob의 모든 파일이 정확히 한 번, 키(`상대경로::이름`)는 지금과 같음 |
| Y2 | `npm test -- <가벼운 파일>`: 무거운 파일은 돌지 않고 따로 묶음 호출도 없음. 안 돈 테스트의 셈은 그대로 |
| Y3 | `npm test -- <무거운 파일>`만: 하나씩, 병렬 호출 없음 |
| Y4 | 섞으면 둘 다 돌고 결과를 합쳐 셈 |
| Y5 | `npm run test:red -- <무거운 파일>`: 모두 실패면 성공, 통과가 있으면 그 키를 보이고 종료 1 |
| Y6 | `.rs`만 지정하면 Node는 돌지 않음, Rust red 그대로 |
| Y7 | `-T` 파일이 따로 묶음에 있어도 대기 예외·bigTodo·bigTodoRejected 그대로 |
| Y8 | 따로 묶음의 같은 테스트 3회 연속 실패 → 멈춤 |
| Y9 | 모두 통과 0, 하나라도 실패 0 아님, 대기 실패만이면 0 + 안내 줄 |
| Y10 | combineRun 중복 키 검사 그대로 |
| Y11 | `nodeTestArgs` 모양 그대로(test-force-exit·streak 테스트) |
| Y12 | 무거운 파일이 없으면 동작·출력이 지금과 같음 |
| Y13 | 순서: Node 병렬 → Node 따로 → Rust |
| Y14 | `npm run test:red`(인자 없음)·`npm test -- --red` 의미 그대로 |
| Y15 | 무거운 파일 spec 출력도 화면에, last-run total·failed·exemptFailed·rust는 합친 값 |

## 3. 결정 (사용자 지속 승인 2026-11-15 "추천대로" — 하나만 추천과 다름)
| # | 질문 | 에이전트 추천 | 정함 | 이유 |
|---|---|---|---|---|
| Q1 | 무거운 목록을 어디에 | (c) 테스트 파일 첫 줄 표지, 안 되면 (b) `test/` 목록 파일 | **(d) 규칙: 앱을 띄우는 도우미(`_app.mjs`·`_direct.mjs`)를 import하는 테스트 파일** — 추천과 다름 | (c)는 커밋된 테스트 16개를 고쳐야 해서 매번 "테스트 수정 허용"이 필요하고, (b)는 새 앱 테스트(APP-5 이후)를 넣을 때마다 커밋된 목록 파일을 고쳐야 한다. 규칙은 판정 근거가 테스트 파일 내용이라 hook 보호를 그대로 받고, 남용(import를 일부러 넣음)의 피해는 속도뿐이다. 보고서 결정 항목 |
| Q2 | 무엇을 | (B) 앱을 띄우는 파일 16개 전부 | (B) — Q1 규칙의 결과가 정확히 이 16개 [확인됨: grep] | 마지막 junit 실패 6건이 모두 앱 파일, 파일마다 `cargo build` 잠금 경쟁 |
| Q3 | 따로 묶음 동시성 | (a) 1, 바로 다음 | (a) | 요구 그대로, junit 하나·`nodeTestArgs` 그대로. 실측 실패하면 (b) 대기 |
| Q4 | 길어진 실행 | (b) 파일마다 상한 + (c) "전체는 백그라운드로" 지침 | **이번에는 둘 다 안 함** — 전체 실행은 작업자가 백그라운드로 돌림(실측에 시간 기록) | `node --test`에는 파일 단위 상한이 없고(--test-timeout은 테스트마다), 지침 변경은 [RULE]. 실측 시간을 보고 보고서 결정 항목으로 |
| Q5 | 묶음이 junit 없이 끝남 | (b) 고정 키 실패 | (b) `node::runner` | Rust와 같은 방식, V7 |
| Q6 | 셈·last-run 갱신 시점 | (b) 시작 때 진행 중 표시 | (b) | V11 |
| Q7 | 대상 인자 판정 | (b) 실제 파일로 펼친 뒤 정규화 | (b) — 기존 glob 집합 밖·아무것도 안 맞는 인자(폴더 포함)는 고정 키 실패 `node::targets` | V4·V9·V13·V14, F3 틈도 함께 닫힘 |
| Q8 | Rust도 대상인지 | (a) Node만 | (a) | Rust는 이미 Node 뒤 |

## 4. 범위 밖 기록 (기존 틈)
- F4 테스트 안 `process.exit(0)` = 통과 — 이번에 다루지 않음.
- F3·F5·F11은 이번 V7·V8·V9 구현으로 함께 닫힌다(대상 인자를 실행기가 펼치기 때문) [추측: 구현 뒤 테스트로 확인].
