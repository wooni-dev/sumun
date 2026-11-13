# [INFRA-15] 목표 변경에 따른 정리        커밋: 2a495bb([RULE])·7107f49(계획)..(이 문서 커밋)

## 한 줄 요약
목표를 "Rust + Tauri로 만드는 설치형 프로그램 + 위젯"으로 바꾸면서 Node 버전 제품(프록시·CA·웹 대시보드)의 코드, 테스트, 실측 스크립트, 사례 문서, 저장소 밖 CA 키를 지웠습니다. 개발 방식 도구(hook, 검사, 테스트 실행기)는 그대로 남았고, 옛 버전 전체는 git 태그 **`node-final`**로 언제든 꺼내 볼 수 있습니다.

## 무엇이 어떻게 되었나
| 구분 | 내용 |
|---|---|
| 지움 | `src/`(31개), 제품 테스트 `test/prx·tls·sto·ui·sec·ca`(78개), `scripts/probe/`·`scripts/review/`(174개), `docs/ai/`의 사례 문서 20개, `node-forge` 의존성과 `npm start`·`npm run ca` 명령 |
| 저장소 밖에서 지움 | `%LOCALAPPDATA%\sumun\ca\`(루트 CA 인증서·개인키)와 `ca-command.log`. Windows 인증서 저장소에는 원래 등록되어 있지 않았습니다(확인: 0개) |
| 남김 | `CLAUDE.md`, `.claude/`(hook·감사 에이전트), `scripts/`의 방식 도구 4개, `test/infra/`(235개 테스트), `docs/method-feedback.md`, 보안 사례 출발점 `docs/ai/sec-cases.md` |
| 남겼지만 원래는 지우려던 것 | `docs/for-me/`의 옛 문서 59개, `docs/ai/progress.md`의 옛 로그(맨 아래 "옛 기록(보관)" 절로 옮김) — 아래 "예상 밖이었던 것" |
| 새로 씀 | 목적 나무(새 최종 목적·큰 단위 CORE·APP·WID·PKG·MAC, HTTPS ⏸), `map.md`·`research.md`(새 목표용), CLAUDE.md 프로젝트 설명·루프백 규칙 문구 |

## 예상 밖이었던 것
방식 검사(`check-method`)는 **지금(HEAD)의** `progress.md`와 `docs/for-me/<ID>.md`를 읽어 옛 노드를 판정합니다. 그리고 `test/infra`의 일부 테스트는 이 검사를 **실제 저장소 이력**에 돌려 결과를 봅니다.

```
 46e8001 제품 테스트 삭제
     │  check-method: "STO-5의 테스트 파일이 테스트 커밋 뒤에 바뀌었다" → ❌
     ▼
 test/infra 3개 실패 (TLS-T·TLS-2b·STO-5를 실제 이력으로 검사하는 테스트)
     │  ① progress.md에 "46e8001 … 허용" 한 줄 → ❌가 "⚠ 허용됨"으로 (O40 규칙대로)
     │  ② STO-5 테스트는 "모두 ✅"를 요구 → "test-unchanged는 ⚠ 허용됨도 됨"으로 고침(사용자 허용)
     ▼
 다 통과. 그런데 progress.md 옛 로그와 docs/for-me 옛 문서도 같은 방식으로 읽힘
     → 지우면 또 깨지므로 남김 (지우려면 check-method를 바꾸는 INFRA 작업이 필요)
```

## 확인한 것
| 예상 | 결과 |
|---|---|
| E446 정리 뒤 지운 경로에 `docs/for-me/INFRA-15.md`만, `docs/ai`는 9개 | 불일치 — `docs/for-me`의 옛 문서 59개를 남겼다(위 이유). `docs/ai` 9개는 일치 [확인됨: 병합 전 `git ls-files`] |
| E447 `npm test` 실패 0, 대기 0, `test/infra/`만 | 일치 — 235 / 235 [확인됨] |
| E448 `node-forge` 없음 | 일치 [확인됨] |
| E449 CA 폴더 없음, 저장소 등록 0개 | 일치 [확인됨] |

## 먼저 볼 코드
- `scripts/check-method.mjs:27` — `allowedFix`: 제목에 "(사용자 허용"이 있고 progress.md 한 줄에 그 해시와 "허용"이 함께 있으면 테스트 수정을 ⚠ 허용됨으로 본다
- `scripts/check-method.mjs:236` — `progressHead`: 판정에 쓰는 progress.md를 HEAD에서 읽는다(옛 로그를 지우면 안 되는 이유)
- `scripts/check-method.mjs:244` — `docText`: 사용자 문서도 HEAD에서 읽는다(옛 `docs/for-me`를 남긴 이유)
- `test/infra/check-method-infra12-regression.test.mjs:39` — 이번에 고친 STO-5 테스트: test-unchanged만 ⚠ 허용됨도 받는다

## 다음
[INFRA-16] Rust 설치(Visual Studio Build Tools는 관리자 권한 창에서 "예"를 눌러 주셔야 함)와 `cargo test`를 방식 도구에 연결 → [CORE] 시작.
