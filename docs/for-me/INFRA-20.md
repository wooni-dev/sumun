# [INFRA-20] hook 검사 파일이 깨져도 스스로 복구        커밋: 96ce8d7..(이 문서 커밋)

## 한 줄 요약
이제 hook이 쓰는 파일(`scripts/streak.mjs` 등)이 깨져도 모든 도구가 막히지 않습니다. hook이 **복구 모드**로 바뀌어 그 파일을 되돌리거나 고치는 것만 허락하므로, 사용자께서 별도 터미널을 열어 주실 필요가 없습니다. 일부러 깨뜨려 규칙을 피하는 것은 여전히 막힙니다.

## 무엇이 바뀌었나
```
전: settings.json → guard.mjs(규칙 + streak.mjs·commit-msg.mjs 불러옴)
    불러오기 실패 → hook 오류 → 모든 편집·명령 막힘(되돌리는 명령도)

후: settings.json → guard.mjs(작은 진입 파일, 내장 모듈만)
                      └ 자식 프로세스로 guard-core.mjs(규칙 본체) 실행 — 8초 제한, 실행마다 새 "판정 표지"
                         · 정상(표지 맞음) → 그 판정 그대로
                         · 깨짐(오류·표지 없음·시간 초과) → 복구 모드
```
복구 모드에서 허용하는 것:
- `git checkout -- <검사 파일>`, `git checkout HEAD -- …`, `git restore …`(HEAD 기준)
- `git status`, `git diff -- <검사 파일>`, `git show HEAD:<검사 파일>`, `node --check <검사 파일>`
- 검사 파일 Edit·Write(멈춤 상태가 아닐 때만), `docs/ai/progress.md` 편집

그 밖(테스트 파일, 상태 폴더, 커밋, `npm test`, `&&` 같은 연산자가 든 명령)은 모두 막고, 막을 때 깨진 파일과 복구 명령을 알려 줍니다. 사용자 화면에도 경고(systemMessage)가 뜹니다.

## 실제로 해 본 것 (이 세션, E526)
1. Edit로 `scripts/streak.mjs`에 문법 오류를 넣음
2. `echo x` → 막힘. 사유: "hook 검사 파일이 깨져 복구 모드로 판정합니다(… SyntaxError …). HEAD와 다른 검사 파일: scripts/streak.mjs. 허용: git checkout -- <파일> …"
3. `git status --short && echo 통과됨` → 막힘(연산자)
4. `git checkout -- scripts/streak.mjs` → 허용, 파일이 HEAD와 같아짐
5. 다음 명령부터 바로 정상 판정

## 확인한 것
| 예상 | 결과 |
|---|---|
| E524 새 테스트가 구현 전에 모두 실패 | 일치 — 15개 AssertionError, 오류 0 [확인됨] |
| E525 전체 `npm test` 실패 0 | 첫 실행 **불일치**(APP-2의 시간 검사 X12가 부하로 3.3초 — 이 작업과 무관, 혼자 돌리면 통과), 다시 실행 **일치**(342개 + Rust 161개, 실패 0) [확인됨] |
| E526 실제 세션에서 깨뜨리고 스스로 복구 | 일치(위 1~5) [확인됨] |
| E527 [탐색] 더해진 시간 | 도구 호출마다 약 +190ms(중앙값 491 → 683ms) |

## 알아 두실 것 (결정 항목)
1. **진입 파일(guard.mjs) 자체가 깨지면** 여전히 사용자께서 되돌려 주셔야 합니다. 그래서 작게(내장 모듈만) 두고 테스트가 확인합니다.
2. **정상 상태에서 hook 파일·settings.json을 고치는 것은 지금도 허용**됩니다(검토 에이전트는 진입 파일·settings.json 수정을 막자고 추천). 막으면 그 파일을 고칠 때마다 사용자 허용이 필요해 "직접 해 줄 필요 없게"와 부딪혀서 막지 않았습니다. 정할 것: 그대로 둘지, 막을지.
3. 멈춤(3회 연속 실패) 상태에서도 Bash로 코드 파일을 쓰는 것은 막히지 않습니다(원래 있던 빈틈 — 기록만).
4. 모든 도구 호출이 약 0.2초 느려졌습니다.
5. Claude Code는 `cd <작업 폴더> && …`의 앞부분을 hook에 넘기기 전에 떼는 것으로 보입니다 [추측] — 복구 모드에서 `cd … && git status`가 허용된 이유.

## 먼저 볼 코드
- `.claude/hooks/guard.mjs:40` — 본체를 자식으로 실행(시간 제한·판정 표지 확인)
- `.claude/hooks/guard.mjs:85` — help: 복구 모드 안내 문구 / 113행 편집 도구 판정
- `.claude/hooks/guard.mjs:150` — recoveryCommand: 허용하는 git·node 명령 / 128행 wordsOf: 연산자 거부 / 146행 indexIsHead: 약화본 방지
- `.claude/hooks/guard-core.mjs:69` — NONCE: 판정 표지 / 415행 허용 표지 출력
