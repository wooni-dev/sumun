# SEC-6 사례: 코드 폴더 권한 검사의 우회·오탐과 사용자 절차 (O10: 검토 에이전트가 제안)

출처: 2026-11-09, 별도 컨텍스트의 검토 에이전트. 준 것은 사용자 결정 Q3의 규칙 문구뿐이고 구현 방법은 알려 주지 않았다. 읽은 것: `src/ca/*`, `src/ca-cmd.ts`, `src/index.ts`, `package.json`, `.gitignore`, `test/`(spawn 테스트), sec·sec3·tls2-cases. 권한 실험은 `%TEMP%\sumun-sec6-review\`에서만(끝나고 지움), 실제 저장소·D:·`%LOCALAPPDATA%\sumun`은 읽기만, 다른 계정 실행·시스템 설정 변경 없음.
규칙(사용자 결정 Q3): (가) 사용자가 직접 저장소 폴더 권한을 본인·SYSTEM·Administrators만으로 (나) `--decrypt`·`ca` 명령이 시작할 때 코드 폴더에 다른 계정의 쓰기 권한이 있으면 거부하고 고치는 방법을 안내.

## 먼저 알아야 할 것 [확인됨: 에이전트]
1. **`game` 계정은 Administrators 그룹이다**(`net user game`). 관리자는 승격하면 소유권·권한을 모두 무시한다 → 폴더를 잠가도 game은 막지 못한다(G1).
   - **정정(2026-11-09, 사용자 지적)**: 에이전트는 "Password required: No"를 "암호가 없다"로 해석했고 Claude가 확인 없이 전달했다. 이 항목은 "빈 암호도 허용"이라는 설정일 뿐이다. `net user game` → "Password last set 2026-10-10"으로 **암호가 있다** [확인됨]. 사용자: "나혼자 사용하는데 PC", game도 본인 계정 → G1의 실제 위험은 낮다(로그인에 암호 필요).
2. 검사 코드도 저장소 안에 있다. `package.json` scripts, 프로젝트 `.npmrc`(node-options), 현재 폴더의 `node.cmd`·`npm.cmd`는 검사보다 먼저 실행된다(E4·E5·E7·E8) → 검사는 "문이 잠겼는지 확인"이지 이미 들어온 침입을 찾지 못한다(G23).
3. 평문 `npm start`도 `ca.ts`·node-forge를 정적 import로 불러 wooni 권한으로 실행한다 — `--decrypt`·`ca`만 검사하면 빈틈(G2).

## 실험 (`node scripts/probe/sec6-review/<파일>`) [확인됨: 에이전트]
- 읽기: D:\에 `Authenticated Users:(M)`이 직접 있고 아래로 상속, `C:\Program Files\nodejs`는 Users·AU RX(안전), wooni는 일반 창에서 Administrators가 "거부 전용".
- `g1-sddl-parse.mjs`: `icacls /save`는 16진수·글자 권한 표기, 조건부 ACE `(XA;…;WD;(Member_of …))`를 `ca.ts` daclOf 정규식이 잘못 읽어 Everyone 허용을 놓침(G10).
- `g2-esm-order.mjs`: 비동기 검사를 첫 정적 import로 둬도 다음 모듈이 먼저 실행됨 — 검사를 먼저 끝낸 뒤 동적 import 해야 함(G4).
- `g3-npm-plant.mjs`: 루트 `node.cmd`가 `npm start`에서 진짜 node 대신 실행, `.npmrc` node-options `--require`가 index보다 먼저, `src/ca/node_modules/forge`가 루트 것을 가림(G3·G5).
- `g4-cmd-cwd.mjs`: cmd.exe에서 현재 폴더 `npm.cmd`가 실행됨.
- `g5-fix-procedure.mjs`: 임시 폴더에서 상속 끊기 → 본인 추가 → AU·Users 제거 → `/reset /T` 절차가 동작, 본인을 빼먹으면 EPERM이 되지만 소유자라 `/reset`으로 복구, `/reset /T`로 원래대로.
- `g6-repo-scan.mjs`(읽기만): 저장소 1127개 항목 `icacls /save /T` 127ms, 명시 ACE 0, 상속 끊김 0, 소유자 모두 wooni, 링크 0, `.git\hooks`에 sample 아닌 파일 0, 루트에 `.npmrc`·`node.*`·`npm.*` 0.

## 우회 사례 (요약)
| # | 심각도 | 요약 |
|---|---|---|
| G1 | 높음 | game이 관리자·암호 없음 — 검사로 못 막음, 계정을 바꿔야 함 |
| G2 | 높음 | 검사를 `--decrypt`·`ca`에만 두면 평문 `npm start`·`npm test`·git hook·Claude Code hook이 같은 권한으로 코드 실행 |
| G3 | 높음 | 검사보다 먼저 실행: package.json scripts, `.npmrc`, 루트 `node.cmd`·`npm.cmd` — 루트 폴더의 "파일·하위 폴더 추가" 권한을 봐야 함 |
| G4 | 높음 | ESM 순서 — 검사가 끝나기 전에 node-forge·ca.ts가 실행되지 않게 |
| G5 | 높음 | 새 파일 만들기(`src/ca/node_modules/…`) — 모든 폴더의 추가 권한을 봐야 함 |
| G6 | 높음 | 상위 폴더 바꿔치기(D:\secretary 이름 바꾸고 가짜 sumun) — 드라이브 바로 아래 조상까지 |
| G7 | 중간 | 다른 계정 소유 파일은 ACL을 다시 바꿀 수 있음 — 소유자 확인 |
| G8 | 중간 | "M만 찾기"는 DELETE·하위 지우기·WRITE_DAC·WRITE_OWNER·GA·GW·16진수를 놓침 — 읽기·실행 밖 비트는 모두 쓰기로 |
| G9 | 중간 | 상속 전용(IO) ACE — 이후 생길 파일에 붙음 |
| G10 | 중간 | 조건부 ACE(XA)·모르는 ACE 종류 — 해석 못 하면 거부 |
| G11 | 낮음~중간 | 거부 ACE를 믿으면 다른 계정이 빠짐 — 허용 ACE만 보고 판정 |
| G12 | 중간 | 차단 목록 방식은 빠짐 — 허용 목록(본인·SY·BA…) 밖은 모두 남 |
| G13 | 중간 | 정션·심볼릭 링크가 바깥을 가리킴 — 실제 경로와 그 조상 |
| G14·G15 | 낮음 | 하드 링크·대체 데이터 스트림 — 새 우회 아님 |
| G16 | 중간 | node.exe·npm 위치(nvm 등)가 남이 쓸 수 있는 곳이면 가짜 node |
| G17 | 중간 | npm 설정 파일 위치들 |
| G18 | 낮음 | NODE_OPTIONS·NODE_PATH(같은 사용자 범위 밖) |
| G19 | 낮음~중간 | 검사 도구 속이기 — `%SystemRoot%` 경로(S15), icacls 표시 출력은 언어마다 다름, PowerShell 프로필 |
| G20 | 중간 | 검사를 끄는 장치는 습관이 되고 `.npmrc`로 켜질 수 있음 |
| G21 | 낮음 | 검사와 로드 사이 경쟁 — G4·G5·G13으로 덮임 |
| G22 | 높음(sumun 밖) | `.git\hooks`·`.git\config`·`.claude\settings.json`은 sumun 실행과 관계없이 실행 — 폴더 잠금으로만 |
| G23 | 높음 | 잠그기 전에 이미 바뀐 코드는 남음 — git 비교·재설치로 확인 |
| G24·G25 | 낮음 | 이동해 온 파일의 ACL, 동기화·백업 복원 |

## 오탐 (요약)
F1 읽기·실행 권한(Users RX)은 막으면 안 됨 / F2 TrustedInstaller / F3 SYSTEM·Administrators / F4 CREATOR OWNER(IO) / F5 드라이브 루트 D:\의 AU:M(조상을 엄격히 보면 모든 D: 저장소가 막힘) / F6 회사 도메인 그룹 / F7 동기화·백업 도구 / **F8 `test/tls/TLS-4.test.ts:533`이 실제 `--decrypt`를 저장소에서 spawn — 폴더를 고치기 전에는 `npm test` 실패** / F9 임시 폴더·worktree / F10 game이 정말 같이 쓰는 경우 / F11 권한을 읽지 못하는 항목 / F12 이동·명시 ACE / F13 소유자 전부 확인은 1.6초.

## 사용자 절차 (에이전트 제안, g5로 임시 폴더에서 확인) — `D:\secretary` 단위로 잠금
1. 기록: `whoami /user`, `icacls D:\secretary /save "$env:USERPROFILE\secretary-acl-before.txt" /T /C`
2. 잠그기(②를 ③보다 먼저): `icacls D:\secretary /inheritance:d` → `icacls D:\secretary /grant:r "*<내 SID>:(OI)(CI)F"` → `icacls D:\secretary /remove:g "*S-1-5-11" "*S-1-5-32-545"` → `icacls "D:\secretary\*" /reset /T /C /Q`
3. 확인: `icacls D:\secretary`(SYSTEM·Administrators·나만), `icacls D:\secretary\sumun /T /C | Select-String "Authenticated Users|Everyone|BUILTIN\\Users|INTERACTIVE"`(없어야 함)
4. 되돌리기: `icacls D:\secretary /reset /T /C /Q`. 본인을 빼먹어 접근을 잃어도 소유자면 같은 명령으로 복구
5. 잠근 뒤: `git status --ignored`·`git diff`, `.git\hooks`, `git config --local --list`, `.claude\settings.json` 확인, `npm ci`

## 사용자 결정 (2026-11-09, "진행해" — 추천대로로 이해)
| # | 정한 것 |
|---|---|
| A (Q1) | game 계정은 그대로(사용자 2026-11-09: 혼자 쓰는 PC, game도 본인 계정이고 암호 있음 — 위 정정). 이 단위는 계정을 바꾸지 않는다 |
| 다시 확인 | 사용자가 SEC-6의 의미를 다시 묻고 선택지 ①(폴더 잠그고 검사 유지)·②(경고만)·③(검사 빼기) 중 ①을 골랐다가(2026-11-10 채팅 "1"), 잠금 명령을 본 뒤 **③ 기능 빼기**로 바꿨다(2026-11-10 "그냥 '기능 빼기'로 할게") |

## 최종 결정: 기능 빼기 (2026-11-10)
- SEC-6(코드 폴더 권한 검사)은 넣지 않는다. 이유: 혼자 쓰는 PC이고 다른 계정(game)도 본인 것·암호 있음 → 막아 줄 상대가 없다. 폴더 잠금(D:\secretary)도 하지 않는다.
- 남는 위험(SEC 보고서에 기록): 다른 계정이 생기면 저장소 코드를 고쳐 wooni 권한으로 CA 키를 다룰 수 있다(S5). D:\의 기본 권한 때문에 새로 만드는 폴더도 같다. 다시 넣으려면 이 문서의 사례(G1~G25)·절차와 브랜치 `feat/SEC-6`의 테스트(c0dd5de)가 출발점이다.
- 함께 빠진 것: S15(`src/ca/ca.ts`가 `SystemRoot`로 icacls·whoami 경로를 정함 — 낮음), G10(ca.ts daclOf가 조건부 ACE를 잘못 읽음 — CA 폴더 검사의 빈틈) → SEC 보고서 결정 항목.
| B (Q2·Q7) | `--decrypt`·`ca install|uninstall`은 거부, 평문 `npm start`·`ca status`는 경고 한 줄(규칙 Q3 (나)에 평문 경고를 더함) |
| C | 사용자가 구현 커밋 **전에** `D:\secretary`를 잠근다(위 절차). Claude는 읽기만으로 확인 |
| 나머지 | Q3 저장소 전체 + 조상(D:\secretary) + node 실행 폴더·npm 폴더 / Q4 드라이브 루트는 하위 지우기(0x40)·WRITE_DAC·WRITE_OWNER·GA·GW만 / Q5 믿는 계정 = 본인·SYSTEM·Administrators·TrustedInstaller, CREATOR OWNER·OWNER RIGHTS는 상속 전용일 때만 / Q6 쓰기 계열만(읽기·실행 밖 비트는 모두 쓰기) / Q8 끄는 장치 없음, 판정은 순수 함수로 테스트 / Q9 판정 불가면 거부 / Q10 변조 여부는 문서 절차로 / Q11 소유자는 폴더만 / Q12 기존 ca.ts daclOf는 이 단위에서 바꾸지 않고(XA 해석 빈틈 G10은 SEC 보고서 결정 항목), ca.ts 도구 경로만 고정(S15) |

## 에이전트의 정할 것 Q1~Q12 (요약)
Q1 game 계정(표준 사용자+암호 / 끄기 / 그대로) / Q2 검사 시점(`--decrypt`·`ca`만 / 모든 진입점) / Q3 범위(저장소 전체 + 조상 + node·npm 폴더) / Q4 상위 폴더(드라이브 바로 아래까지 엄격, 루트는 일부) / Q5 믿는 계정(본인·SY·BA·TrustedInstaller, CO·OWNER RIGHTS는 IO만) / Q6 쓰기 계열만 거부 / Q7 `--decrypt`·`ca`는 거부, 평문은 경고 / Q8 끄는 장치 없음, 함수 주입으로 테스트 / Q9 판정 불가면 거부 / Q10 변조 여부는 문서로만 / Q11 소유자는 폴더만 / Q12 기존 daclOf·me는 고쳐서.
