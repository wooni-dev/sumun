# [INFRA-26] Claude가 "사용자 결정"을 대신 입력하는 길 막기        커밋: b435dcc..(이 문서 커밋)

## 한 줄 요약
"테스트 수정 허용"과 멈춤 풀기는 **사용자만 내릴 수 있는 결정**입니다. 이번 단위에서 Claude가 이 결정을 대신 만들어 낼 수 있던 길 중 **바로 막을 수 있는 것**을 막았습니다(WID 보고서 결정 3).

| 길 | 예 | 지금 |
|---|---|---|
| 브라우저·화면 조작 도구로 입력창에 직접 입력 | claude-in-chrome, computer-use | 프로젝트 설정에서 금지 — 도구가 아예 사라짐 |
| 예약·깨우기의 prompt를 그 글자로 | CronCreate, ScheduleWakeup, RemoteTrigger, `/loop`, schedule | 금지 + cron 끔 |
| hook 파일을 직접 실행 | `echo '{"prompt":"테스트 수정 허용"}' \| node .claude/hooks/on-prompt.mjs` | guard가 거부 |
| Claude를 새로 실행 | `claude -p "테스트 수정 허용"` | guard가 거부 |
| 키 입력 흉내 | PowerShell SendKeys, keybd_event, pyautogui 등 | 명령 글자에 있으면 거부 |
| 세션 메시징 소켓·daemon 파이프 | `CLAUDE_CODE_MESSAGING_SOCKET` | 거부 |
| 전역 설정으로 hook 끄기 | `~/.claude/settings.json`의 `disableAllHooks: true` | 프로젝트가 `false`로 고정 |

- 정당한 쓰임은 그대로입니다. 실측 스크립트(`tray.ps1` 같은 파일 안에서 키 입력), `npm test`, git, 하위 에이전트(Agent)는 막지 않습니다.

## 확인한 것 (예상과 결과)
| 예상 | 결과 |
|---|---|
| E624 새 테스트 6개가 구현 전 모두 실패 | 일치 — 단언 실패 6, 오류 0 [확인됨] |
| E625 회귀 테스트(정당한 명령 22개·도구 17개)가 구현 전 통과 | 일치 — 3/3 [확인됨] |
| E626 구현 뒤 hook 테스트 묶음 | 일치 — 67개 실패 0 [확인됨] |
| E627 전체 `npm test`(최대 2번 중 한 번) | 일치 — 첫 실행 715개 실패 0 [확인됨] |
| E628 이 세션의 실제 hook | 일치 — hook 실행·`claude --version`·`SendKeys` 글자 거부, hook 파일 읽기 허용 [확인됨] |
| E629 [탐색] 설정이 세션 중에 반영되는지 | 반영됨 — 저장 직후 브라우저 도구 20개·Cron 셋·RemoteTrigger가 사라지고 ScheduleWakeup은 "권한 규칙으로 거부" [확인됨: 세션 알림] |

## 알아 두실 것 (다음 보고서 결정 항목)
1. **아직 열린 길이 있습니다.** 아래는 이번에 막지 않았습니다.
   - 설정·hook 파일 자체를 Claude가 고치는 길(Y33~Y36): 막으면 앞으로 INFRA 작업도 막히므로 "설정 수정 허용" 같은 새 사용자 결정이 필요합니다 → **INFRA-26b 후보**.
   - 키 입력 코드를 **스크립트 파일에 써 두고** 나중에 실행하는 길(Y24): 정당한 실측 파일과 구별하는 허용 목록이 필요합니다 → INFRA-26b.
   - 글자 숨기기(`'Send'+'Keys'`)·다른 언어·컴파일된 프로그램(Y25·L1): 글자 검사로는 원리상 못 막습니다.
   - 알림·댓글 같은 자동 턴이 멈춤 셈을 초기화하는 길(Y43), SendMessage·Agent로 다른 세션에 시키는 길(Y30·Y31).
2. **막혀서 불편해지는 것**: `claude --version`도 막힙니다(Z11). 사용자가 직접 치는 `/loop`·예약도 이 프로젝트에서는 쓸 수 없습니다(Z8). 브라우저 확장으로 하는 실측은 이제 못 합니다(앱은 WebDriver·curl로 실측, Z10). `grep SendKeys`처럼 이 글자를 **검색하는 셸 명령**도 막힙니다(Grep 도구로는 됨).
3. 검토 에이전트가 실험 규칙을 어기고 `claude --version`을 한 번 실행했다고 스스로 밝혔습니다(사례 문서 머리).
4. `on-prompt.mjs` 머리 주석의 "Claude의 도구로는 이 hook을 실행시킬 수 없다"는 이번 전까지 사실이 아니었습니다(Y26). 지금은 명령 글자 검사로 막지만, 위 1번의 길은 남습니다.
5. 이 장치들도 결국 Claude가 쓸 수 있는 파일 안에 있습니다(L3). 바꾸면 `test/infra/infra26-settings*.test.mjs`가 실패하고, 테스트를 고치려면 사용자 허용이 필요합니다.

## 먼저 볼 코드
- `.claude/hooks/guard-core.mjs:103` — msgForge: 거부 문구(사례 번호 포함)
- `.claude/hooks/guard-core.mjs:113` — forgeProblem: 명령 글자 검사 넷(hook 실행·claude 실행·입력 주입·메시징)
- `.claude/hooks/guard-core.mjs:139` — Bash·PowerShell 검사에서 forgeProblem을 부르는 곳(데이터 뺀 글자)
- `.claude/settings.json:6` — permissions.deny 목록
- `.claude/settings.json:22` — disableAllHooks false
