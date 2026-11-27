# [NET-1] 실측: 수집기가 믿을 수 있는 것        커밋: 5f74cdb..(이 문서 커밋)

## 한 줄 요약
수집 서비스를 설계하기 전에, **Windows 기록(ETW)을 다른 프로그램이 꾸밀 수 있는지**를 관리자 권한으로 재 봤습니다.
- **연결 기록(크기·상대):** 일반 프로그램은 꾸밀 수 없습니다.
- **DNS 이름 기록:** 아무 프로그램이나 가짜를 쓸 수 있습니다. 다만 그 가짜에는 **쓴 프로그램의 번호(PID)가 그대로** 찍힙니다.

그래서 규칙은 이렇게 정합니다. "DNS 이름은 그 이름을 물어본 프로그램 자신의 연결에만 붙인다"(검토 결정 D12 (가)). 이렇게 하면 악성 프로그램이 크롬의 연결에 엉뚱한 이름을 붙일 수 없습니다.

| 확인한 것 | 결과 | 설계에 주는 뜻 |
|---|---|---|
| E729 일반 프로그램이 DNS 기록 이름으로 쓴 가짜 | **들어옴**: 45초에 62개, `sumun-fake.example → 192.0.2.66`이 진짜처럼 해석됨. 그러나 **머리 PID = 가짜를 쓴 프로그램**(16868) | DNS 이름은 머리 PID의 프로그램에만 붙임 |
| E730 일반 프로그램이 연결 기록 이름으로 쓴 가짜 | **등록부터 거부**("Access is denied"), 들어온 것 0 | 연결 크기·상대는 믿어도 됨 |
| 진짜 연결 기록의 PID | 머리 PID는 늘 4(System), **내용의 PID 칸**이 실제 프로그램 | 연결은 내용 PID를 씀(DNS와 반대) |
| E731 짧은 프로그램의 이름 | 일치: 0.14초짜리 curl도 시작 기록에 `…\System32\curl.exe` | 프로그램이 끝난 뒤에도 이름을 알 수 있음 |
| E732 낮은 권한 서비스 계정(LOCAL SERVICE)으로 기록 열기 | **판정 못함**: 결과 파일이 생기지 않음(작업이 안 돌았는지, 그 폴더에 못 썼는지 모름) | 서비스 계정 정하기(D4) 전에 다시 잼 |
| E733 기록을 연 프로그램이 끝나면 | 일치: 세션이 **남음** | 서비스가 죽어도 기록이 계속 돎 → 시작할 때 지난 세션을 정리해야 함(N22·N23) |

## 흐름 (이번에 본 실제 값)
```
가짜 writer(일반 권한, PID 16868)
  ├─ DNS-Client 이름으로 "sumun-fake.example → 192.0.2.66" ─▶ sumun 세션에 들어옴(머리 PID 16868)
  └─ Kernel-Network 이름으로 등록 시도 ──────────────────────▶ Access is denied

curl(PID 15120) ── 연결 ─▶ example.com:80
  Kernel-Network: 머리 PID 4, 내용 PID 15120 / Kernel-Process 시작: ImageName …\curl.exe
```

## 알아 두실 것
1. 이번 실측으로 PC에 생겼던 것(15초 기록 세션, 임시 예약 작업 `sumun-net1-ls`, %TEMP% 파일)은 모두 지웠습니다 [확인됨: 남은 것 0].
2. LOCAL SERVICE 시험은 결과를 얻지 못했습니다. 서비스 계정을 정할 때(NET-3 전) 다른 방법으로 다시 재겠습니다. 그때도 관리자 실행이 필요합니다.
3. 관리자 권한의 악성 프로그램은 어차피 PC 전체를 쥐므로 범위 밖으로 봅니다.

## 먼저 볼 코드
- `scripts/probe/net1-fake-writer.ps1:13` — Kernel-Network 이름 등록(일반 권한은 거부됨, 오류 기록)
- `scripts/probe/net1-fake-writer.ps1:27` — DNS-Client 이름으로 표식 가짜 이벤트 쓰기
- `scripts/probe/net1-etw.ps1:38` — logman이 끝난 뒤 세션이 남았는지(E733)
- `scripts/probe/net1-etw.ps1:63` — 들어온 DNS 가짜 찾기(머리 PID 또는 표식)
- `scripts/probe/net1-etw.ps1:73` — 들어온 Kernel-Network 가짜 찾기
- `scripts/probe/net1-etw.ps1:87` — curl의 프로세스 시작 이벤트(E731)
- `scripts/probe/net1-etw.ps1:97` — LOCAL SERVICE 임시 예약 작업(E732)
- `scripts/probe/net1-etw.ps1:114` — 끝에 기록 파일 지우기(N38)
