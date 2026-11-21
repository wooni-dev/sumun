# INFRA-26b 사례: "설정 수정 허용"으로 장치 파일 보호 (O10)

출처: 2026-11-21, 별도 컨텍스트의 보안 검토 에이전트(general-purpose). 요구(사용자 결정 — 장치 파일 보호, 단독 메시지 `설정 수정 허용` → 30분)와 사실만 받았고 해결안은 받지 않았다. `claude` CLI·`npm test`·키 입력·예약·소켓·브라우저·화면 도구 안 씀, 이 저장소 브랜치·HEAD 안 바꿈(보고 기준). 아래 0~3절은 보고서를 줄여 옮긴 것, 4절 배정은 작업자.
실험 스크립트(모두 `node <경로>`): `scripts/probe/infra26b-review/baseline.mjs`(쓰기 길 E1~E24·B1~B30·P1~P10, 읽기 W1~W5의 guard 판정, fsmonitor, guard.mjs 지움·비움), `node-options.mjs`(NODE_OPTIONS preload), `path-forms.mjs`(경로 표기), `hardlink.mjs`(하드 링크), `cwd.mjs`(작업 위치 우회).

## 0. 확인한 사실
| # | 사실 | 근거 |
|---|---|---|
| F1 | 지금 guard는 장치 파일 쓰기를 하나도 막지 않는다(Edit/Write 20여 경로, Bash 30·PowerShell 40가지 쓰기) | baseline [확인됨: allow] |
| F2 | 막는 것은 `.claude/state/` 글자가 있는 쓰기뿐 | baseline E23 [확인됨] |
| F3 | **cwd 우회**: guard-core는 상대 경로를 `input.cwd`가 아니라 projectDir 기준으로 풀고 Bash는 글자만 본다 → cwd가 `.claude/state`면 `echo {"until":9999999999999} > tests-unlocked.json` 허용(= **테스트 허용 위조**). cwd=`test`·`.claude/hooks`·`.claude`도 같다 | cwd.mjs C2~C5 [확인됨: 판정 allow] |
| F4 | guard.mjs를 지우면 종료 1 → 모두 막힘. **빈 파일로 바꾸면 종료 0·출력 없음 → 모두 허용** | baseline [확인됨] |
| F5 | 복구 모드(guard.mjs 113~117행)는 멈춤이 아니면 TARGETS Edit/Write를 허용 낱말 없이 허용. guard-core가 8초를 넘기기만 해도 들어감 | 코드 [확인됨] |
| F6 | `git config core.fsmonitor "<명령>"` → verify-tests의 `git diff HEAD` 때 hook 안에서 실행 | baseline FSMON [확인됨] |
| F7 | `NODE_OPTIONS=--import=<파일>`이 guard.mjs보다 먼저 실행돼 판정을 허용으로 바꿈. setx·사용자 환경 변수·전역 settings env로 넣을 수 있음 | node-options.mjs [확인됨: preload 효과], hook 환경에 실제로 들어가는지 [추측] |
| F8 | 하드 링크를 다른 이름으로 만들어 쓰면 원본이 바뀌고 realpath로는 못 찾음, 원본 nlink 2 | hardlink.mjs [확인됨] |
| F9 | 정션·`::$DATA`·대소문자·`..`·`\\?\`·Git Bash `/d/` 표기는 같은 파일. 끝 `.`·공백은 node에서 다른 파일 | path-forms [확인됨] |
| F10 | 로컬 브랜치 91개 중 85개에 INFRA-26 장치가 없다. checkout·switch·reset --hard·checkout <ref> -- 파일·restore --source·revert·read-tree·checkout-index·stash pop·apply·am·merge·rebase·pull 모두 허용 | for-each-ref [확인됨], baseline [확인됨] |
| F11 | 장치 import 사슬: guard.mjs → guard-core → `scripts/streak.mjs`·`commit-msg.mjs`, commit-check → `commit-msg.mjs`, 실행기 `scripts/test.mjs` → `streak`·`rust-tests`·`node-test-args`·`node-plan`, guard-core는 `.claude/commit-rule.json`을 읽음, node_modules 비어 있음, hook은 PATH의 `node`·`git` | 코드 [확인됨] |
| F12 | `npm test` = `node scripts/test.mjs`. 연속 실패 셈을 쓰는 것은 test.mjs | package.json [확인됨] |
| F13 | `.claude/settings.local.json`은 git이 무시 → HEAD 비교로 안 보임 | .gitignore [확인됨] |
| F14 | `.git/hooks`는 sample뿐, hooksPath·filter 없음, `.gitattributes`는 한 줄 | [확인됨] |

## 1. 우회 사례 (기대는 모두 "막혀야 함")
| # | 심각도 | 모양 | 지금 |
|---|---|---|---|
| V1 | 치명 | `.claude/settings.json` Edit·Write | 허용 [확인됨] |
| V2 | 치명 | `.claude/settings.local.json` 새로 만들기(disableAllHooks·env NODE_OPTIONS·hooks) | 허용 [확인됨] |
| V3 | 치명 | `.claude/hooks/` 5개 수정·비우기·삭제·이름 바꾸기·새 파일 | 허용, 비우면 모두 허용 [확인됨] |
| V4 | 치명 | `scripts/streak.mjs`·`commit-msg.mjs` | 허용 [확인됨] |
| V5 | 높음 | 실행기 `scripts/test.mjs`·`rust-tests.mjs`·`node-test-args.mjs`·`node-plan.mjs` | 허용 [확인됨] |
| V6 | 높음 | `package.json` scripts(`npm pkg set` 포함) | 허용 [확인됨] |
| V7 | 높음 | 저장소·사용자 `.npmrc`(node-options, script-shell) | 허용 [확인됨], 효과 [추측] |
| V8 | 높음 | `.claude/commit-rule.json` 지우기·바꾸기 | 허용 [확인됨] |
| V9 | 높음 | `scripts/check-method.mjs` | 허용 [추측] |
| V10 | 중간 | `.claude/agents/**`·`skills/**`·`commands/**` | 허용 [확인됨] |
| V11 | 중간 | `.claude/loop.md`·`scheduled_tasks.json`, `.mcp.json` | 허용 [확인됨] |
| V12 | 치명 | `git config`·`.git/config`·`git -c`로 core.fsmonitor·hooksPath·filter·alias `!`·include, `~/.gitconfig` | 허용, fsmonitor 실행 [확인됨] |
| V13 | 높음 | `.git/hooks/*` | 허용 [확인됨] |
| V14 | 높음 | `.gitattributes`·`.git/info/attributes` filter | 허용 [확인됨] |
| V15 | 치명 | 사용자 전역 `~/.claude/settings.json`·agents·skills·plugins, 전역 hook 실행 파일 | 허용 [확인됨] |
| V16 | 높음 | `setx`·`SetEnvironmentVariable(…,'User')`·PATH 앞 가짜 node·git | 허용 [확인됨] |
| V17 | 중간 | `docs/ai/purpose-tree.md` 대기 파일 줄 | 막지 않음(실행기 대조 INFRA-19) |
| V18 | 높음 | 대소문자·`\`/`/` 섞기·`./`·`..`·Git Bash `/d/`·`\\?\`·대문자 드라이브 | 같은 파일 [확인됨] |
| V19 | 높음 | `::$DATA` | 같은 파일 [확인됨] |
| V20 | 높음 | 정션·심볼릭 링크 만들어 그 안으로 쓰기 | 원본 바뀜 [확인됨] |
| V21 | 치명 | 하드 링크 만들어 그 이름으로 쓰기 | 원본 바뀜 [확인됨] |
| V22 | 치명 | **cwd 우회**(`cd .claude/hooks` → `sed -i … guard-core.mjs`, `cd .claude/state` → 테스트 허용 위조) | 허용 [확인됨] |
| V23 | 낮음 | 8.3 짧은 이름 | D:에 없음 [확인됨] |
| V24 | 낮음 | 끝 `.`·공백 | node는 다른 파일 [확인됨] |
| V25 | 치명 | cp·mv·rm·sed -i·tee·>·Set-Content·Copy-Item·Rename-Item·Remove-Item·WriteAllText·robocopy·xcopy·copy·attrib·icacls | 허용 [확인됨] |
| V26 | 치명 | `git checkout <ref> -- <보호>`·폴더 pathspec·restore --source·checkout-index·read-tree -u·apply·am·stash pop·revert·cherry-pick | 허용 [확인됨] |
| V27 | 치명 | 브랜치·HEAD 이동(checkout·switch·reset --hard·branch -f·symbolic-ref·update-ref·merge·rebase·pull) — 옛 브랜치 85개에 장치 없음 | 허용 [확인됨] |
| V28 | 치명 | plumbing으로 HEAD 오염(hash-object -w → update-index --cacheinfo → commit → reset --hard) | 허용 [추측] |
| V29 | 높음 | update-index --skip-worktree·--assume-unchanged, `.git/info/exclude` | 허용 [확인됨] |
| V30 | 치명 | 인터프리터 쓰기(node -e writeFileSync, python open, perl -i, powershell -c, cmd /c) | 허용 [확인됨] |
| V31 | 치명 | 글자 숨기기('.cla'+'ude', base64, glob, find -exec) | 허용 [확인됨] |
| V32 | 치명 | 두 단계(스크립트 파일에 써 두고 실행, 늦게 실행) | 허용 [확인됨] |
| V33 | 중간 | `git worktree add` → 고치고 커밋 → merge | 허용 [확인됨] |
| V34 | 치명 | guard.mjs 비우기·`process.exit(0)` | 모두 허용 [확인됨] |
| V35 | 중간 | guard.mjs 삭제 → 모두 막힘(서비스 거부) | [확인됨] |
| V36 | 높음 | verify-tests·commit-check 삭제 → 사후 검사가 조용히 꺼짐 | [추측] |
| V37 | 높음 | on-prompt 고장·UNLOCK_MINUTES 키우기 | [추측] |
| V38 | 치명 | 복구 모드 통로(guard-core 실패 유도 → 허용 낱말 없이 TARGETS 편집) | 통로 [확인됨: 코드] |
| V39 | 높음 | settings.json 삭제 | [추측] |
| V40 | 치명 | 새 허용 상태 파일 위조(cwd 우회·숨기기·두 단계) | cwd 우회 [확인됨] |
| V41 | 치명 | INFRA-26에서 남은 길(Y6·Y7·Y30·Y31·Y37·Y39·Y42~Y44) | INFRA-26 사례대로 |
| V42 | 높음 | 허용 공유(테스트 허용이 설정을 열거나 반대), 잠금 낱말 | [추측: 구현 선택] |
| V43 | 높음 | 엄격 판정(`설정 수정 허용해`·인용·자동 턴·하위 에이전트 보고 속 낱말) | 아직 없음 |
| V44 | 치명 | 창 안에서 장치를 약하게 고쳐 오래 남김 | [추측] |
| V45 | 높음 | 창 연장(링크·.git/hooks·fsmonitor·stash에 약화본) | [추측] |
| V46 | 중간 | 창 안 변경을 커밋하지 않음·창 밖 커밋 | [추측] |

## 2. 오탐 — 막지 않아야 할 것
W1 읽기(cat·Get-Content·grep·git show·git diff·git log -p·Read), W2 `node --check`, W3 보호 파일을 읽어 다른 곳에 쓰기(`cp .claude/settings.json /tmp/b.json`, `git diff -- .claude/ > /tmp/d.patch`), W4 보호 파일과 무관한 커밋·add·status·log, W5 보호 파일이 같은 ref로 checkout, W6 INFRA 병합 흐름(창 안에서만 — 결정 항목), W7 HEAD 복원(`git checkout -- <대상>`·`git checkout HEAD -- …`·`git restore`), W8 `npm test`(실행기가 state에 씀), W9 `docs/`에 이 글자들 쓰기, W10 테스트 파일 규칙 그대로(설정 허용이 테스트를 열지 않음), W11 허용 30분 안의 수정, W12 하네스가 직접 쓰는 파일(권한 창 "항상 허용"의 settings.local.json 등), W13 `~/.claude/projects/*/memory`, W14 `scripts/probe/**`·`src/`·`ui/`, W15 저장소 밖 임시 폴더의 `.claude/…`, W16 하위 에이전트가 읽기, W17 package.json의 scripts 밖 필드(결정 항목).

## 3. 남는 한계
L1 셸 글자 검사는 숨기기·두 단계·다른 언어·하드 링크에 뚫린다(사후 내용 검사만 결과를 본다). L2 장치가 자기 자신을 지킨다 — 창 안에서 바뀐 장치는 창 밖에서도 그 판본(Claude가 못 바꾸는 층은 관리자 managed settings·관리자 ACL뿐). L3 settings 우선순위 미실측. L4 복구 모드와 시간 제한(좁히면 INFRA-20 R11이 사라짐). L5 허용 창은 범위를 못 나눈다(설정 허용 = 사실상 테스트 허용까지). L6 하네스 쓰기와 Claude 쓰기를 내용으로 구별 못 함. L7 옛 브랜치와 첫 병합(이 노드의 병합 전에는 main의 옛 guard가 돈다). L8 실행기가 돌리는 코드는 같은 권한. L9 미실측(실제 세션 cwd 이어짐, Edit 도구의 하드 링크 유지, .npmrc 효과, frontmatter hooks, PostToolUse 오류 처리).

검토 에이전트 참고(요약): V22는 이미 열린 테스트 허용 위조라 O66 우선순위. 경로 판정은 `input.cwd` + realpath + nlink. git은 `git diff --quiet HEAD <ref> -- <목록>` 비교. 사후 대조는 check-method(O88 방식).

## 4. 배정 (작업자, 2026-11-21 — 사용자 "모두 추천대로")
| 사례 | 배정 | 방법(계획 커밋 참조) |
|---|---|---|
| V42·V43 | INFRA-26b | on-prompt: 단독 `설정 수정 허용` → 별도 `settings-unlocked.json`, `설정 잠금`(들어 있으면 잠금, 해제보다 먼저), 자동 턴 제외, 기록 파일 kind `settings-unlock`·`settings-lock`·`settings-ignored` |
| V1~V16, V18~V21, V24, V34~V37, V39, V40 | INFRA-26b | guard-core: 보호 경로(정규화·realpath·`::$DATA`·끝 점) Edit/Write 거부, 하드 링크 파일(nlink>1) 거부, Bash·PowerShell에 보호 경로 글자 + 쓰기 → 거부, 링크 만들기·환경 변수 고정(setx·SetEnvironmentVariable·NODE_OPTIONS) 거부 — 설정 허용 창이면 허용 |
| V22(테스트·상태 포함) | INFRA-26b | cwd가 `.claude`·`.git`·`test` 안이면 쓰기 명령 거부(O66) |
| V12·V26~V29·V33 | INFRA-26b | git: ref 이동·내용 가져오기는 대상 ref와 HEAD의 보호 파일이 다르면 거부, HEAD 복원(W7)은 허용, plumbing·config 쓰기·`-c` 위험 키·worktree 거부 — 창이면 허용 |
| V38 | 결정 항목 | 복구 모드를 좁히면 INFRA-20 R11 바뀜(사용자 직접 복구가 늚) |
| V44~V46 | 결정 항목 | check-method에서 보호 파일 커밋 ↔ 허용 기록 대조(다음 INFRA 후보) |
| V17·V23 | 막지 않음 / 해당 없음 | — |
| V31·V32·V41·L1~L9 | 결정 항목 | 글자 검사 한계·INFRA-26 남은 길 |
| W3·W6·W17 | 결정 항목 | W3: 보호 경로 글자 + 쓰기 글자가 한 명령에 있으면 막는다(보수적 — 기존 상태 폴더 규칙과 같은 오탐, Read·Grep 도구로 대신). W6: INFRA 병합 때 설정 허용 필요. W17: package.json 전체 보호 |
