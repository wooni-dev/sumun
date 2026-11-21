# [INFRA-26b] 장치 파일은 "설정 수정 허용" 뒤에만 고치기        커밋: 752c694..(이 문서 커밋)

## 한 줄 요약
이 프로젝트를 지키는 장치(hook, 설정, 테스트 실행기, git 설정)도 결국 Claude가 쓸 수 있는 파일입니다. 이번 단위부터 Claude는 이 파일들을 **사용자가 채팅에 `설정 수정 허용`만 따로 보낸 뒤 30분 동안만** 고칠 수 있습니다. `설정 잠금`을 보내면 바로 닫힙니다.

| 길 | 예 | 지금 |
|---|---|---|
| 장치 파일을 Edit·Write로 고치기 | `.claude/settings.json`, `.claude/hooks/*.mjs`, `scripts/streak.mjs`, `package.json`, `~/.claude/settings.json` | 허용 창 밖이면 거부 (경로 표기·정션·하드 링크를 바꿔도 거부) |
| 셸 명령으로 쓰기 | `echo x >> .claude/loop.md`, `sed -i … guard-core.mjs`, `npm pkg set` | 거부 |
| 링크·환경 변수로 바꿔치기 | `mklink`, `New-Item -ItemType Junction`, `setx NODE_OPTIONS` | 거부 |
| 옛 브랜치로 옮겨 장치 없애기 | `git checkout <옛 브랜치>`, `git reset --hard <ref>`, `git restore --source=<ref>`, `git config core.fsmonitor` | 장치 파일이 달라지면 거부. HEAD로 되돌리기는 허용 |
| **작업 위치를 옮겨 우회** (원래 열려 있던 길) | `cd .claude/state` 뒤 `echo … > tests-unlocked.json` (= 테스트 허용 위조) | 허용 창 안에서도 거부 |

- "테스트 수정 허용"과 "설정 수정 허용"은 서로 상관이 없습니다. 하나를 열어도 다른 하나는 열리지 않습니다.
- 메시지 전체가 정확히 `설정 수정 허용`이어야 합니다. "설정 수정 허용해도 될까?"처럼 다른 글이 섞이거나, 알림·하위 에이전트 보고 속에 이 글자가 들어 있으면 열리지 않고 안내만 나옵니다.

## 확인한 것 (예상과 결과)
| 예상 | 결과 |
|---|---|
| E646 `gen/` 파일 4개 지움 | 일치 — 0개 [확인됨] |
| E647 새 테스트가 구현 전 모두 실패 | 일치 — 단언 실패, 오류 0 [확인됨] |
| E648 회귀 테스트(정당한 일)가 구현 전 통과 | 일치 [확인됨] |
| E649 고친 기존 테스트 Y4가 구현 전 하나만 실패 | 일치 [확인됨] |
| E650 구현 뒤 hook 테스트 묶음(17개 파일) | 일치 — 144개 실패 0 [확인됨] |
| E651 전체 `npm test`(최대 2번 중 한 번) | 일치 — 2회차 734개 실패 0 [확인됨]. 1회차 실패 2개는 결함이었음(아래 5번) |
| E652 이 세션의 실제 hook | ① 창 밖 `echo x >> .claude/loop.md` 거부 [확인됨] (처음엔 창 **안에서** 잘못 실행 — 아래 3번). ② `git checkout main` 거부 ③ 허용 뒤 통과는 progress.md(병합 때) |
| E653 [탐색] `cd`가 다음 명령까지 이어지는지 | 이어짐 — 세션이 "작업 위치 바뀜"을 알린 뒤부터 [확인됨]. 그래서 V22 차단이 실제로 필요함 |
| 추가 실측(계획 밖) | 작업 위치가 `.claude`일 때 `echo x > cwdprobe.txt` → 허용 창 안에서도 거부 [확인됨] |

## 알아 두실 것 (다음 보고서 결정 항목)
1. **장치 작업을 할 때마다 사용자가 `설정 수정 허용`을 보내셔야 합니다.** INFRA 작업 대부분이 여기에 해당합니다. `main`과 장치 파일이 다른 브랜치로 `git checkout`하는 것(병합 직전 포함)도 막힙니다.
2. **아직 열린 길이 있습니다**(사례 문서 4절): 글자를 쪼개 숨기기·두 단계로 나누기·다른 언어로 쓰기(V31·V32·L1)는 글자 검사로는 원리상 막을 수 없습니다. 복구 모드(V38)와 check-method 사후 대조(V44~V46)는 이번에 손대지 않았습니다.
3. **이 세션의 실수**: 허용 창이 열려 있을 때 "거부되는지 보는 실측"(`echo x >> .claude/loop.md`)을 실행해서, 실제로 파일이 하나 생겼습니다. 바로 지웠습니다(2바이트, 추적 안 되던 새 파일). 거부 실측은 창이 끝난 뒤에 다시 쟀습니다.
4. CLAUDE.md에는 아직 "설정 수정 허용" 절차를 적지 않았습니다. 적으려면 `[RULE]` 커밋이 필요하니 다음 보고서에서 결정해 주세요.
5. **구현 중 찾은 결함(고침)**: 처음에는 `git revert`·`git cherry-pick`을 모두 막아서, 장치와 상관없는 `git revert -n HEAD`·`git revert --abort`까지 막혔습니다(기존 테스트 2개 실패). 지금은 **되돌릴 커밋이 장치 파일을 건드릴 때만** 막고, `--abort` 같은 정리 명령은 허용합니다. 보안 검사를 좁힌 것이라 결정 항목에 올립니다. 추천은 "이대로 둠"입니다. 이유: 모르는 커밋 이름이나 오류가 나면 막는 쪽으로 판정하기 때문입니다.
6. Bash 도구로 `git commit -F "C:\…"`(역슬래시 경로)를 쓰면 커밋 규칙에 막힙니다. PowerShell로는 통과합니다. 의도한 보수적 동작으로 봤습니다.

## 먼저 볼 코드
- `.claude/hooks/on-prompt.mjs:118` — 설정 허용·잠금 판정: 단독 메시지면 `settings-unlocked.json`에 30분, 잠금이 먼저
- `.claude/hooks/guard-core.mjs:123` — settingsUnlocked: 허용 창이 열려 있는지
- `.claude/hooks/guard-core.mjs:142` — realTarget: 도구가 준 경로를 실제 파일 경로로 바꿈(Git Bash 표기·`::$DATA`·끝 점·정션)
- `.claude/hooks/guard-core.mjs:158` — protectedName: 보호 대상 목록(저장소 안 + 사용자 폴더 설정)
- `.claude/hooks/guard-core.mjs:187` — commitTouches: revert·cherry-pick 대상 커밋이 장치 파일을 건드리는지
- `.claude/hooks/guard-core.mjs:212` — gitRisk: ref 이동·plumbing·config 쓰기 판정(대상 ref의 장치 파일이 HEAD와 다를 때만)
- `.claude/hooks/guard-core.mjs:258` — protectProblem: 셸 명령의 보호 파일 쓰기·링크·환경 변수·npm 설정 판정
- `.claude/hooks/guard-core.mjs:283` — Edit/Write에서 보호 대상·하드 링크를 막는 곳
- `.claude/hooks/guard-core.mjs:299` — Bash·PowerShell에서 cwd 판정(V22)과 protectProblem을 부르는 곳
