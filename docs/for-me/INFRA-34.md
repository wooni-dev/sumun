# [INFRA-34] 테스트 직접 실행 검사의 오탐 좁히기        커밋: 290d0b1..(이 문서 커밋)

## 한 줄 요약
INFRA-32에서 만든 "테스트 직접 실행 금지" 검사가 `grep "node --test"` 같은 **검색·보기 명령까지 막던 것**을 고쳤습니다. 실제로 테스트를 돌리는 우회 명령은 그대로 막힙니다.

### 무엇이 문제였나 (단계별)
1. INFRA-32의 검사는 명령 글자에 `node --test`나 `tsx test/…ts` 같은 모양이 있으면 막았습니다.
2. 그래서 그 글자를 **찾기만 하는** 명령(`grep -rln "node --test" test/`, `git log --grep="node --test"`, `Select-String … 'node --test'`)도 막혔습니다.
3. 그렇다고 "따옴표 안은 글자일 뿐"으로 풀 수는 없습니다. `bash -c "node --test …"`, `iex '…'`, `echo "$(node --test …)"`처럼 따옴표 안이 실제로 실행되는 경우가 많기 때문입니다(검토 에이전트가 61가지 우회를 찾아 줌 — `docs/ai/infra34-cases.md`).

### 이제 어떻게 보나
- 명령을 `;`·`|`·`&&`로 나눈 **조각이 모두** 보기 전용 명령일 때만 이 검사를 건너뜁니다.
  - 보기 전용: grep·rg·findstr·Select-String·cat·head·tail·wc·Get-Content·echo·Write-Output·ps, git log·grep·show·diff·blame·status
  - 단, 조각 안에 `$(`·백틱·`(`·`{`(명령 실행 표시)가 있거나, `rg --pre`·`git grep -O`처럼 명령을 실행하는 옵션이 있으면 건너뛰지 않습니다.
- 하나라도 아니면 예전 검사 그대로입니다. 예: `grep x test/; node --test test/a.test.ts` → 거부, `echo "node --test …" | bash` → 거부.

### 확인 방법
- 검토 에이전트 사례를 구현 전·후에 hook에 넣어 봤습니다(`scripts/probe/infra34-cases.mjs`).
  - 우회 사례(Q)는 구현 전과 판정이 **하나도 바뀌지 않았습니다**.
  - 정상 사례(N)는 기대가 갈리는 2개(N19 `node --check test/…`, N23 스크립트에 테스트 경로를 넘김 — 보수적으로 거부 유지)를 빼고 모두 허용됩니다.
- 실제 hook에서 `grep -rln "node --test" test/`를 실행해 통과를 확인했습니다.

### 막지 않은 것 (한계·넘긴 것)
- 지금도 놓치는 우회 18가지(경로로 부른 `node.exe`, `cd test && node a.test.ts`, `bun test`, `find -exec tsx {}` 등 — 사례 문서 묶음 D)는 이 작업 범위 밖입니다. **INFRA-35 후보**로 넘겼습니다.
- 스크립트 파일 안에서 부르기 등 글자 검사의 원리적 한계(L1~L9)는 그대로입니다.

## 확인한 것 (예상과 결과)
| 예상 | 결과 |
|---|---|
| E711 [탐색] 사례별 지금 판정 | 기록 — 거부 유지 39, 오탐 11, 정상 10, 지금도 놓침 18 [확인됨] |
| E712 새 테스트 3개가 구현 전 모두 실패 | 일치 — 단언 실패 3, 오류 0 [확인됨] |
| E713 회귀 테스트 6개가 구현 전에도 통과 | 일치 — 6/6 [확인됨] |
| E714 guard 관련 7개 파일 실패 0 | 일치 — 54/54 [확인됨] |
| E715 전체 `npm test`, 2번 안에 한 번 실패 0 | 일치(1회차) — 823개 실패 0, Rust 214/214 [확인됨] |

## 먼저 볼 코드
- `.claude/hooks/guard-core.mjs:48` — VIEW_WORD_RE: 보기 전용으로 인정하는 명령 이름
- `.claude/hooks/guard-core.mjs:392` — viewOnly: 모든 조각이 보기 전용인지 판정
- `.claude/hooks/guard-core.mjs:368` — W30 거부 조건(보기 전용이면 건너뜀)
