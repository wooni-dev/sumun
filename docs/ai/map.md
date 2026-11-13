# 설계 지도

새 목표(2026-11-13, Rust + Tauri 설치형 프로그램 + 위젯)로 다시 만든다. 모든 내용은 구현하고 실측하기 전까지 [추측]이다.
멈추는 기준: 기능마다 5개 질문(진입점 / 거치는 모듈 / 입출력 / 공유 부분 / 외부 의존)에 답할 수 있으면 된다.
Node 버전의 지도는 태그 `node-final`의 이 파일에 있다.

## 전체 흐름 (초안 [추측] — CORE 첫 작은 단위에서 확인)

```
 브라우저/curl ──(프록시 설정: 127.0.0.1:8080)──▶ [core: 프록시] ──▶ 실제 서버
                                                     │
                       HTTP: 요청·응답 기록           │  HTTPS(CONNECT): 사이트·포트를 시작 때,
                                                     │  크기·시간을 끝날 때 기록(복호화 없음)
                                                     ▼
                                               [core: 저장소] (상한·필터)
                                                     │ 새 기록 이벤트 (Tauri 이벤트)
                         ┌───────────────────────────┼──────────────────────────┐
                         ▼                           ▼                          ▼
                  [app] 큰 창                 [wid] 작은 창              [wid] 트레이 아이콘
                  목록·상세·필터              최근 요청                  켜기·끄기·건수
```

## 모듈
아직 없음. 큰 단위를 시작할 때 채운다.

## 개발 방식 도구 (Node — 그대로 씀)
| 파일 | 역할 |
|---|---|
| `.claude/hooks/guard.mjs` | 도구 실행 전 검사: 테스트 파일 수정·상태 폴더 쓰기·멈춤 장치·커밋 형식(규칙 C)·브랜치(규칙 D) |
| `.claude/hooks/verify-tests.mjs`, `commit-check.mjs`, `on-prompt.mjs` | 실행 뒤 테스트 파일 복구, 새 커밋 메시지 확인, "테스트 수정 허용" 입력 |
| `scripts/test.mjs`, `streak.mjs` | 테스트 실행기(junit 기록, 연속 실패 셈, 큰 단위 대기). [INFRA-17] Node와 Rust 결과를 합쳐 셈·last-run(`rust` 칸)에 넣는다 |
| `scripts/rust-tests.mjs` | [INFRA-17] Rust 테스트: `test/<폴더>/<이름>.rs` → 실행마다 묶음 `target/sumun-tests/harness.rs`, 정적 검사·환경 변수·설정 파일·Cargo 대상 검사, 고정 설정으로 `cargo nextest`, JUnit → 키 `test/…rs::이름` |
| `scripts/check-method.mjs`, `commit-msg.mjs` | PR·큰 단위 방식 검사, 커밋 메시지 형식 |
| `test/infra/` | 위 도구의 테스트 |

주의: Rust 테스트는 [INFRA-17]에서 연결했다 — Cargo 프로젝트는 저장소 루트, 루트 패키지에 `[[test]] name = "sumun_tests", path = "target/sumun-tests/harness.rs"`와 `autotests = false`가 있어야 한다(CORE에서 Cargo.toml을 만들 때).
check-method는 HEAD의 `docs/ai/progress.md`와 `docs/for-me/<ID>.md`를 읽는다 — 옛 노드 기록을 지우면 `test/infra`의 실제 이력 CLI 테스트가 깨진다(INFRA-15에서 확인).
