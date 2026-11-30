# [INFRA-37] 개발 방식 검사 도구가 큰 진행 기록을 읽게        커밋: cd4d70e..(이 문서 커밋)

## 한 줄 요약
진행 기록(`docs/ai/progress.md`)이 1MiB를 넘자, 개발 방식 검사 도구(check-method)가 그 파일을 읽지 못하고 판정을 틀리게 냈습니다. 도구가 git에서 읽는 양의 한도를 256MiB로 늘렸습니다. 판정 규칙은 바꾸지 않았습니다.

## 무엇이 문제였나
| 내용 | 근거 |
|---|---|
| node가 다른 프로그램 출력을 받는 기본 한도는 1MiB(1,048,576바이트) | node `execFileSync` 기본 `maxBuffer` |
| progress.md가 NET-3c 병합 뒤 기록 커밋(68e9550)에서 1,048,970바이트가 됨 | 진단 `scripts/probe/net3e-enobufs.mjs`(feat/NET-3e 3502123) — HEAD·main `ENOBUFS`, 그 전 79d75a8은 1,032,178로 정상 [확인됨] |
| 도구가 실패를 "진행 기록 없음"으로 받아 모든 노드의 예상·허용 판정이 틀림 | NET-3e 전체 테스트에서 check-method 시험 5개 실패 [확인됨] |

## 확인한 것 (예상과 결과)
| 예상 | 결과 |
|---|---|
| E764 고치기 전 새 시험 1개 실패(전제 "1MiB 넘음"은 통과) | 일치 [확인됨] |
| E765 고친 뒤 새 시험과 실패했던 check-method 시험 모두 통과 | 일치 — 19/19 [확인됨] |
| E766 `check-method --id NET-3c`의 예상 판정 ✅ | 일치 — E756~E759 모두 실측 기록 있음 [확인됨] |

## 알아 두실 것
- NET-3c를 병합한 직후의 검사 결과(✅ 12)는 그때 진행 기록이 1MiB 미만이어서 맞았던 것으로 봅니다 [추측: 79d75a8 크기로].
- 진행 기록은 계속 커집니다. 한도 256MiB까지는 여유가 큽니다.

## 먼저 볼 코드
- `scripts/check-method.mjs:46` — GIT_MAX_BUFFER: git 출력 한도
- `scripts/check-method.mjs:364` — show: HEAD의 진행 기록·문서 읽기
