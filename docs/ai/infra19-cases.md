# INFRA-19 사례: 큰 단위 대기 파일 P를 `ui/`까지 넓힐 때의 우회·오탐 (O10)

출처: 2026-11-16, 별도 컨텍스트의 검토 에이전트(일반 목적)가 규칙 문장만 받고 제안. 작업자의 구현안은 알려 주지 않았다. 실험 스크립트 `scripts/probe/infra19-review/probe.mjs`(저장소 밖 임시 폴더만 쓰고 지움).
에이전트가 읽은 것: scripts/streak.mjs·test.mjs, infra9-cases.md, test/infra/streak-bigunit.test.mjs, APP-T.test.ts 일부, _app.mjs ROOT, tauri.conf.json, .gitignore, purpose-tree.md, .claude/state(읽기만). 읽지 않은 것: progress.md, docs/for-me/, method-feedback.md, 커밋 본문.

## 0. 작업자 재확인 (2026-11-16)
- `bigUnitExempt({todo:'대기: ui/text.js'})` = false인데 `bigTodoSummary`는 `{"APP":{"todo":1,"failed":1}}` — 요약과 판정이 다른 조건 [확인됨: node -e로 streak.mjs 직접 호출].
- Windows `existsSync('ui/.../main.js')` = false(`ui/./main.js`는 true) [확인됨].
- `git check-ignore -v ui/dist/x.js ui/node_modules/x.js ui/text.js` → 앞의 둘만 걸림(.gitignore `dist/`·`node_modules/`) [확인됨].
- 목적 나무에는 이미 `대기 파일 P` 관례가 있다: CORE-5d 줄 `대기 파일 src/core/retention.rs`, APP-7 줄 `대기 파일 ui/text.js` [확인됨: grep].
- 덧: 이 보고서 안의 "테스트 수정 허용" 글자로 UserPromptSubmit hook이 허용을 켰다 — 기존 오탐(O66 후보), 쓰지 않았다.

## 1. 에이전트 실험 (명령 원문과 결과 [확인됨])
- `node scripts/probe/infra19-review/probe.mjs` → 요약/판정 어긋남 `{"APP":{"todo":2,"failed":2}}`·예외 false. 정규식 `(?:src|ui)/…` 후보가 받아들이는 것: `ui/./text.js`, `ui/.../text.js`, `ui/.hidden/x.js`, `ui/node_modules/x.js`, `ui/dist/x.js`, `ui/target/x.js`, `ui/nul.js`. 거부: `UI/text.js`, `ui/text`, `ui/`, `ui/text.js.`. existsSync: `ui/Text.JS`·`UI/text.js` true(대소문자 무시), `ui/nul.js`·`con.js`·`aux.js` false, 디렉터리 `ui/dir.js` true, 정션으로 밖의 파일 true, 심볼릭 링크는 EPERM.
- `.claude/state/last-run.json`: `full:true, exitCode:0, failed:3, exemptFailed:0, bigTodo.APP {todo:3, failed:3}` — 예외 아닌 실패 3개가 종료 코드 0에 가려짐.
- 큰 단위: CORE, APP, WID, PKG, MAC, HTTPS. tauri frontendDist = `ui`.

## 2. 우회 사례
| # | 사례 | 심각도 | 기대 동작 | 배정 |
|---|---|---|---|---|
| V1 | 요약 줄과 예외 판정이 다른 조건 — 예외 아닌 todo 실패가 "대기 APP 3개"로 정상처럼, 종료 코드 0 | 높음 | 요약은 판정과 같은 함수로. 인정 안 된 todo는 이유와 함께 따로 출력, 그 실패는 종료 코드 1(Q1) | INFRA-19 |
| V2 | 예외가 안 되는 이유가 여럿(이름·큰 단위 아님·export·형식·P 있음…) | 중간 | 판정 함수가 이유 코드를 돌려주고 출력·last-run.json에 key별 이유 | INFRA-19 |
| V3 | 점만으로 된 조각 `…/.../…`(Windows에서 늘 없음 → 영원히 대기), 숨김 조각 `.x` | 중간 | 점으로 시작하는 조각 거부(src/도) | INFRA-19 |
| V4 | .gitignore된 P — 커밋할 수 없어 영원히 대기, 또는 로컬에만 만들어 대기를 풂 | 중간 | `git check-ignore`에 걸리면 예외 없음 | INFRA-19 (check-method의 "추적 파일" 확인은 범위 밖 — 기록) |
| V5 | 아무 P(`ui/zzz.js`)나 적어 큰 단위가 끝날 때까지 실패를 숨김 | 중간 | 목적 나무의 그 큰 단위 하위 줄 `대기 파일 P`와 같을 때만 | INFRA-19 |
| V6 | P가 생긴 뒤 허용으로 P를 새 이름으로 바꿔 다시 대기 | 낮음 | V5로 막힘, 셈은 결정 a대로 | INFRA-19(V5 테스트로) |
| V7 | 테스트 출력이 가짜 "ℹ 큰 단위 대기" 줄을 찍음 | 낮음 | 판정은 last-run.json(실행기)으로만 — 지금도 그렇다 | 해당 없음(기록) |
| V8 | 테스트가 실행 중에 P를 지워 실행 뒤 판정 때 "없음" | 낮음 | 실행 전후 두 번 확인 — Q6 | 기록만(Q6) |
| V9 | 정션·링크로 P의 있음/없음을 밖에서 조작 | 낮음 | "있음 → 예외 아님"이라 안전한 쪽, 끊긴 링크는 V4로 | 대응 없음 |
| V10 | 대소문자·예약 이름 | 낮음 | 안전한 쪽(있음) 또는 일반 이름과 같음 | 대응 없음 |

## 3. 오탐 사례
| # | 사례 | 기대 동작 | 배정 |
|---|---|---|---|
| Y1 | APP-T(P=`ui/text.js`) | 예외가 된다 | INFRA-19 |
| Y2 | 다음 큰 단위의 마지막 파일이 src/·ui/ 밖(PKG 설치 설정·`capabilities/`, MAC Info.plist) | Q2 — 그 큰 단위 때 사례를 다시 받으며 하나씩 | 그때(기록) |
| Y3 | ASCII 아닌 이름·기호·확장자 없음 | 거부 유지, V2 이유 출력으로 드러남 | INFRA-19 |
| Y4 | P가 이미 있는데 todo가 계속 | 예외 없음, 이유 "P가 있음" 출력 | INFRA-19 |

## 4. 결정 (에이전트 추천 — 사용자 지속 승인으로 추천대로, 다음 큰 단위 보고서에 모음)
| # | 질문 | 정한 것 | 이유 |
|---|---|---|---|
| Q1 | 인정 안 된 todo 실패의 종료 코드 | B 1로 | 가려졌던 실패(V1) |
| Q2 | 허용 범위 | A `src/`·`ui/`만, 필요할 때 하나씩 | 넓을수록 V5가 쉬움 |
| Q3 | P를 목적 나무와 대조 | B 실행기에서 | V5·V6, 이미 관례가 있음 |
| Q4 | git 무시·점 조각 | B 거부 | V3·V4 |
| Q5 | 요약 출력 | B 인정/인정 안 됨(이유) 나눔, last-run.json에 key별 이유 | V1·V2 |
| Q6 | 실행 전후 두 번 확인 | **A 실행 뒤만(기록)** — 에이전트 추천 B와 다름 | 실행 전에는 P를 junit 없이 알 수 없어 -T 파일을 따로 해석해야 한다(비용 큼). 심각도 낮음이고 V5로 P가 목적 나무의 이름에 묶여 지울 대상이 정해져 있음. 보고서 결정 항목에 올림 |
