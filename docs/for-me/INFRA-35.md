# [INFRA-35] 테스트 직접 실행 검사의 기존 빈틈 막기        커밋: 627e97d..(이 문서 커밋)

## 한 줄 요약
INFRA-32의 "테스트 직접 실행 금지" 검사가 놓치던 우회 18가지(INFRA-34 사례 문서 묶음 D)를 막았습니다. 검색·보기 명령은 INFRA-34대로 그대로 됩니다.

### 무엇이 문제였나 (단계별)
1. 예전 검사는 명령 **글자 모양**(`node --test`, `tsx test/…ts`)만 봤습니다.
2. 그래서 이름이나 경로를 조금만 바꿔도 지나갔습니다. 예:
   - 실행기 이름 감추기: `"/c/Program Files/nodejs/node.exe" --test …`, `./node_modules/.bin/tsx …`, `npx node@22 …`, `no""de …`, PowerShell `` n`ode ``
   - 경로 바꾸기: `cd test && node a.test.ts`, 절대 경로, `.jsx`
   - 파일을 간접으로 넘기기: `… | xargs node`, `find … -exec tsx {}`, `for f in test/*.test.ts; do node "$f"; done`, `ForEach-Object { node … }`
   - 그 밖: `cat test/… | node -`, `node <<EOF import('./test/…')`, `bun test`, here-string에 넣고 `iex`

### 이제 어떻게 보나
- 명령을 셸처럼 낱말로 나누고(따옴표는 풀어서), 낱말 중에 **실행기**가 있는지 봅니다.
  - 경로·`.exe`·`@버전`·대소문자·PowerShell 백틱·`n=node`의 값까지 정리해서 node·tsx·bun·deno 등인지 확인합니다.
- 실행기가 있으면, 같은 명령에 다음 중 하나라도 있을 때 거부합니다.
  - `--test`
  - 테스트 파일 경로(`…/test/…`, `*.test.ts` 등)
  - `bun test`·`deno test`
- `iex`·`eval`·`bash -c` 같은 문자열 실행기가 있으면 원래 명령 글자에도 예전 검사를 한 번 더 겁니다.
- 검색·보기 전용 명령만 있으면 INFRA-34대로 이 검사를 건너뜁니다.

### 알고 받아들인 것 (한계)
- **오탐**: 실행기와 테스트 경로가 서로 다른 조각에 있어도 거부됩니다(예: `git add test/a.test.ts; node scripts/check-method.mjs …`). 두 명령으로 나누면 됩니다. 조각을 가리면 `xargs`·`for`처럼 다른 조각으로 파일을 넘기는 우회를 놓치기 때문입니다.
- 글자 검사의 원리적 한계(스크립트 파일 안에서 부르기, 난독화, 여러 호출에 나눈 상태 등 L1~L9)는 그대로입니다.
- `node --check test/…`와 스크립트에 테스트 경로를 넘기는 명령은 계속 거부합니다(INFRA-34 결정).

## 확인한 것 (예상과 결과)
| 예상 | 결과 |
|---|---|
| E716 새 테스트 4개가 구현 전 모두 실패 | 일치 — 단언 실패 4, 오류 0 [확인됨] |
| E717 회귀 테스트 2개가 구현 전에도 통과 | 일치 — 2/2 [확인됨] |
| E718 guard 관련 9개 파일 실패 0 | 일치 — 60/60 [확인됨] |
| E719 사례 실측: 우회(Q)·섞인 명령(MIX)은 모두 거부, 정상(N)은 N19·N23만 거부 | 일치 [확인됨] |
| E720 전체 `npm test`, 2번 안에 한 번 실패 0 | 일치(2회차) — 829개 실패 0, Rust 214/214 [확인됨]. 1회차는 이 작업과 관계없는 Rust 제품 테스트 `test/core/query.rs` n10이 한 번 흔들림(단독 통과, 흔들림 대장에 기록) |

## 먼저 볼 코드
- `.claude/hooks/guard-core.mjs:54` — RUNNER_NAMES: 실행기로 보는 이름
- `.claude/hooks/guard-core.mjs:397` — runnerName: 낱말을 정리해 실행기인지 판정
- `.claude/hooks/guard-core.mjs:405` — directRunProblem: 실행기와 --test·테스트 경로·bun test가 함께 있는지
- `.claude/hooks/guard-core.mjs:373` — W30 거부 조건
