# CORE-4b 사례: 리바인딩 허용 이름 목록 (O10·O59: 설정 파일이 새 입력 경로라 새로 받음)

## 0. 작업자 재확인 (2026-11-15)
- 에이전트가 [확인됨]으로 적은 실험 중 paths·json·pipe·lock을 작업자가 같은 스크립트로 다시 실행했고, 결과가 같았다.
  - 명령: `node scripts/probe/core4b-review/run.mjs paths`, `… json`, `… pipe`, `… lock`
  - 결과 [확인됨]: `LOCALAPPDATA` 빈 값·상대 경로 → 상대 경로(absolute=false), UNC·`\.\pipe` → absolute=true, `USERPROFILE`을 바꾸면 SHGetKnownFolderPath 실패(None). 파이프는 metadata가 파일로 보이고, 아무것도 보내지 않으면 1024KiB 상한을 둬도 3초 안에 끝나지 않음. UTF-8 BOM·UTF-16 → serde_json "expected value at line 1 column 1". 같은 키 두 번 → Value는 뒤 값, 구조체는 `duplicate field`. 타입 오류 문구에 파일 값이 들어감(`invalid type: string "myapp.test"`). 이름 100만 개 3551ms, 이름 하나 50MB 5744ms. 다른 프로그램이 잠근 파일 → os 오류 32, 1ms.
  - link·acl·read 모드는 다시 돌리지 않았다. 실험이 남긴 큰 임시 파일(`%TEMP%\sumun-core4b-review\files\big.bin`·`long.json`·`many.json`)은 작업자가 지웠다.
- 해결안은 에이전트에게 알려 주지 않았다. 준 것: 목표 문서, CLAUDE.md 보안 규칙, core4-cases.md·core-cases.md, 현재 코드, 테스트 예, CORE-4b 기능 설명(L5·L6·L14).
- 번호: 사례 A1~A31, 오탐 H1~H9, 결정 질문 M1~M17(처음부터 이 번호로 받음).

## 1. 머리 (에이전트)
- 출처: 2026-11-15, 별도 컨텍스트의 보안 검토 에이전트. 작업자의 계획·해결안은 보지 않았다. 받은 것은 CORE-4b 기능 설명(L5·L6·L14)뿐이다.
- 읽은 것: `docs/ai/purpose-tree.md`, `CLAUDE.md` "보안 규칙" 절, `docs/ai/core4-cases.md`(전부), `docs/ai/core-cases.md`의 C11·Q5(grep), `src/core/{dest,relay,flow,port}.rs`, `src/app.rs`, `src/main.rs`, `src/lib.rs`, `build.rs`, `ui/main.js`, `capabilities/default.json`, `tauri.conf.json`, `Cargo.toml`·`Cargo.lock`(serde_json·dirs 판), `test/core/rebind.rs` 1~80행, `test/core/core4-app.test.ts`, `test/core/_app.mjs`, `test/core/core1-app.test.ts` 55~95행·상태 문구 grep, `test/core/CORE-T.test.ts` 180~215행. 의존 크레이트 원본: `tauri-2.12.5/src/path/desktop.rs`(`local_data_dir`·`app_local_data_dir`), `dirs-sys-0.5.0/src/lib.rs`(`known_folder`).
- 읽지 않은 것: `docs/ai/progress.md`, `docs/for-me/`, `docs/method-feedback.md`, git 커밋 메시지 본문.
- 실험 범위:
  - 파일·경로 실험은 모두 `%TEMP%\sumun-core4b-review\` 아래. 실제 `%LOCALAPPDATA%\sumun\`은 **목록만 봤다**(이미 있는 빈 폴더, `settings.json` 없음 [확인됨 `ls -la "$LOCALAPPDATA/sumun"`]). 만들거나 바꾸지 않았다.
  - Rust 실험 크레이트 `%TEMP%\sumun-core4b-review\r4bprobe`(std + serde_json 1.0.154(제품과 같은 판) + windows-sys 0.61.2)를 `cargo build --offline`으로만 빌드. 소스 사본 `scripts/probe/core4b-review/r4bprobe.rs`, `Cargo.toml.txt`. 실행기 `run.mjs`, `junction.mjs`.
  - 네트워크: 이름 있는 파이프(로컬)만. UNC는 `\\127.0.0.1\nosuchshare`(없는 공유, 루프백)만. 바깥 주소로 SMB를 보내지 않았다.
  - 앱(sumun.exe)은 띄우지 않았다(CORE-4b 구현이 없어 지금 앱으로 볼 것이 없음). hosts·레지스트리·방화벽·시스템 프록시·인증서 저장소는 바꾸지 않았다. 관리자 권한 없음. `cargo test`·`npm test` 실행 안 함, `test/`에 쓰지 않음.
  - 정리: `%TEMP%` 아래 실험 파일(300MiB `big.bin`, 50MB `long.json` 등)이 남아 있다. 지워도 된다.
- 환경 [확인됨]: Windows 11 Home 10.0.26300, Node v24, 개발자 모드 꺼짐(관리자 없이 파일 심볼릭 링크 실패), 이 환경의 PowerShell은 `$PSDefaultParameterValues['Out-File:Encoding']='utf8'`(그래서 `>`가 UTF-8 BOM으로 씀).
- 표시: [확인됨] 실험 결과, [코드 읽음] 소스를 읽고 판단, [문서] 문서·이전 사례, [추측] Claude 판단.

## 2. 실험 표
| 스크립트 | 실행 명령 원문 | 결과 [확인됨] |
|---|---|---|
| run.mjs paths | `node scripts/probe/core4b-review/run.mjs paths` | env `LOCALAPPDATA`를 바꾸면 `env::var_os`는 그 값을 그대로 준다: 임시 폴더·`""`(→ 경로 `sumun\settings.json`, **상대 경로**)·`rel-lad`(상대)·`\\127.0.0.1\nosuchshare`(UNC, **`is_absolute()=true`**)·`\\.\pipe`(파이프 장치, **`is_absolute()=true`**). **`SHGetKnownFolderPath(FOLDERID_LocalAppData)`는 env `LOCALAPPDATA`를 무시**하고 늘 `C:\Users\wooni\AppData\Local`. 그러나 **env `USERPROFILE`을 바꾸면 `SHGetKnownFolderPath`가 실패(None)**. 변수를 아예 지우면 env는 None, known folder는 정상. |
| (코드) | `tauri-2.12.5/src/path/desktop.rs` 86·265행 | [코드 읽음] Tauri `local_data_dir()` = `dirs::data_local_dir()` = known folder. **`app_local_data_dir()` = `…\Local\dev.sumun.app`**(번들 identifier) — `sumun`이 아니다. 실제로 `%LOCALAPPDATA%\dev.sumun.app`가 있다(WebView2 자료) [확인됨 ls]. |
| run.mjs json | `node scripts/probe/core4b-review/run.mjs json` | serde_json 1.0.154로 `Value` / 구조체(모르는 키 무시) / 구조체(`deny_unknown_fields`): **UTF-8 BOM → 셋 다 오류** "expected value at line 1 column 1". UTF-16LE+BOM → 오류. `//` 주석·끝 쉼표·NaN·잘린 JSON·뒤에 쓰레기·두 문서·빈 파일·공백만 → 오류. **같은 키 두 번: `Value`는 뒤의 값으로 OK, 구조체는 "duplicate field" 오류.** 모르는 키(`alow`): 구조체(무시)는 OK, deny는 오류. 키 대소문자 `Allow` → 구조체 "missing field". 타입 틀림(문자열·null·숫자 섞임·객체·최상위 배열·`{}`) → 구조체 오류. **오류 문구에 파일 내용이 들어간다**: `invalid type: string "myapp.test", expected a sequence`. 깊은 중첩 10만 → 1ms에 오류(재귀 한도 128). **`"myapp.test\u0000.evil.com"`(NUL)·`" myapp.test "`(앞뒤 공백)·`"카페.test"`(한글) → 그대로 OK인 문자열**. `\u002e` → `.`로 풀림. 외톨이 `\ud800` → 오류. **이름 100만 개(14.9MB) → OK, 2.4초**(디버그 빌드). **이름 하나 50MB → OK, 5.6초.** |
| run.mjs read | `node scripts/probe/core4b-review/run.mjs read` | 300MiB 파일 전체 읽기 184ms(메모리에 다 올림), `take(1MiB+1)` 상한 2ms. 폴더 이름이 `settings.json` → PermissionDenied(os 5). 없는 파일 → NotFound(os 3, 폴더 없음 / os 2). **없는 UNC 공유 → NotFound(os 67) 26ms**("파일 없음"과 같은 종류로 보임). `폴더\NUL` → 0바이트 OK(장치). |
| run.mjs pipe | `node scripts/probe/core4b-review/run.mjs pipe` | 같은 사용자 프로그램이 `\\.\pipe\sumun\settings.json` 파이프를 열어 둠(= env `LOCALAPPDATA=\\.\pipe`일 때 앱이 열 경로). **`metadata().is_file()=true`, 길이 0.** 아무것도 안 보내면 **읽기가 3초 안에 끝나지 않음(크기 상한을 둬도 막힘)**. 끝없이 보내면 상한 없을 때 3초 안에 안 끝남, 1MiB 상한이면 5ms에 상한 초과로 끝남. |
| run.mjs lock | `node scripts/probe/core4b-review/run.mjs lock` | 다른 프로그램이 FileShare None으로 열고 있으면 → 오류 os 32(Uncategorized) 0ms. 기다리지 않는다. |
| run.mjs acl | `node scripts/probe/core4b-review/run.mjs acl` | `icacls /deny 사용자:(R)` 뒤에도 읽기 OK — 거부가 적용되지 않았다(원인 미확인, 결론 없음). |
| run.mjs link | `node scripts/probe/core4b-review/run.mjs link` | `mklink /J`(관리자 없이 됨)로 `LOCALAPPDATA\sumun` → 다른 폴더: 그 폴더의 `settings.json`을 그대로 읽음. 하드 링크(`mklink /H`)도 됨. 파일 심볼릭 링크는 "권한 없음"(개발자 모드 꺼짐). |
| junction.mjs | `node scripts/probe/core4b-review/junction.mjs` | `mklink /J`로 `\\.\pipe\…`, `\\127.0.0.1\c$`, `\\?\GLOBALROOT\Device\NamedPipe\…`를 가리키기 → 셋 다 실패(exit 1). 드라이브 문자 경로 안의 정션으로는 파이프·UNC에 닿지 못했다(mklink 기준 — 재분석 지점 API를 직접 쓰면 다를 수 있음 [추측]). |
| PowerShell | `'{"allow":["myapp.test"]}' > $p` / `Set-Content -Encoding UTF8` | 둘 다 첫 바이트 `ef bb bf`(BOM). 이 환경 프로필 설정 때문이고, Windows PowerShell 5.1 기본값의 `>`는 UTF-16LE다 [문서·추측]. **사용자가 PowerShell이나 메모장 "UTF-8(BOM)"으로 만든 파일은 serde_json 그대로면 깨진 파일이 된다.** |

참고 [코드 읽음]:
- `dest::parse_host`는 이름을 **소문자로, 끝 점 하나를 뗀** `Host::Name`으로 만든다. `_`·`-` 허용, 비ASCII는 400. `localhost`·`*.localhost`는 `Host::Local`, 숫자 이름은 IP 글자 또는 400(L9), 쓸모없는 IP 글자는 400(L12).
- `dest::decide`의 `Decision::Rebind(IpAddr)`는 **문제가 된 첫 주소 하나만** 담는다. 풀린 주소 목록 전체는 버린다. 허용을 `Rebind` 다음에 끼우면 "그 주소 하나로만 연결"하거나 "다시 해석"하는 구현이 되기 쉽다(A13).
- `route`는 `Rebind`일 때 **그 첫 주소만** `is_self`로 본다. 목록 중 뒤의 주소가 자기 포트여도 `Connect` 경로처럼 전체를 보지 않는다(A8).
- 창 명령은 `build.rs`·`capabilities/default.json`에 `proxy_state`·`flows_since` 둘뿐. 상태는 `AppState.state: String` 하나이고 창은 `textContent`로 넣는다.
- 기존 실제 앱 테스트(`core1-app`·`core3-app`·`core4-app`·`CORE-T`)는 앱을 사용자의 **실제 환경 변수 그대로** 띄운다(`_app.mjs launchApp`에 env 옵션 없음). 상태는 `includes('켜짐')`·`includes('꺼짐')`으로 본다. `core1-app`은 `proxy_state` 값에 `OneDrive`가 없는지 본다.

## 3. 사례
목록 예시는 아래 표기를 쓴다: 목록 `L = ["myapp.test", "*.nip.io"]`. 이름 해석은 `serve_net`류 Rust API에 넘기는 해석기로 주입(B14 그대로), 주입 결과 기본값 `[127.0.0.1]`, 목적지 D는 127.0.0.1:D에 연 서버, P는 프록시 포트. "허용"은 200·목적지 연결 1, "거절"은 403 rebind·목적지 연결 0.

### 가. 이름 매칭
- **A1 (높음) 접미 패턴이 라벨 경계를 지키지 않음**
  - 목록 `["*.nip.io"]`. 거절: `evilnip.io`, `xnip.io`, `nip.io.evil.com`, `a.nip.io.evil.com`, `nip.iox`, `a.nip.io-evil.com`, `anip.io`. 허용: `a.nip.io`, `127.0.0.1.nip.io`, `x.y.z.nip.io`.
  - 관찰: 거절 쪽 모두 403·연결 0, 기록 `rebind`. "끝이 `nip.io`인가"(점 없이)·"`nip.io`를 포함하는가" 구현이면 잡힌다.
  - 긍정 전제: 같은 실행에서 `a.nip.io` 200·연결 1(목록이 실제로 읽혔고 먹음).
- **A2 (높음) 정확한 이름이 하위 이름·비슷한 이름까지 엶**
  - 목록 `["myapp.test"]`. 거절: `a.myapp.test`, `myapp.test.evil.com`, `xmyapp.test`, `myapp.tes`, `myapp.testx`, `myapp-test`. 허용: `myapp.test`.
  - 관찰: 위와 같다(정확한 이름은 하위 이름을 포함하지 않음 — M1·M2와 함께).
- **A3 (중간) 요청 쪽 정규화와 맞추기(포트·대소문자·끝 점)**
  - 목록 `["myapp.test"]`. 허용(평문·CONNECT 둘 다): `http://myapp.test:D/`, `http://MYAPP.TEST:D/`, `http://myapp.test.:D/`, `http://MyApp.Test.:D/`, `CONNECT myapp.test:D`, `CONNECT MYAPP.TEST.:D`.
  - 거절: `http://myapp.test..:D/`는 지금처럼 400(빈 라벨, L13) — 허용 목록이 400을 바꾸지 않는다.
  - 관찰: 판정이 `Host::Name`(소문자·끝 점 뗀 글자)으로 이뤄진다. URL의 `authority`(`myapp.test:3000`)나 받은 글자 그대로와 비교하면 포트 있는 요청이 막히거나(오탐) 대문자로 우회된다. 기록 URL은 받은 글자 그대로(B7).
- **A4 (중간) 목록 쪽 글자 정규화**
  - 목록 `["MyApp.TEST"]` → `myapp.test` 허용. 목록 `["myapp.test."]`(끝 점) → M4 결정대로(추천: 허용). 목록 `["*.NIP.IO"]` → `a.nip.io` 허용.
  - 관찰: 위와 같고, 목록 글자 정규화가 요청 쪽(parse_host)과 같은 규칙이다.
- **A5 (높음) 틀린 모양의 항목이 넓게 열림**
  - 하나씩 목록에 넣고 `evil.test`·`a.b.c`·`nip.io`·`x.nip.io`로 시험(해석 `[127.0.0.1]`): `"*"`, `"*."`, `"**.nip.io"`, `"*.*.io"`, `"a*.nip.io"`, `"*app.test"`, `"*nip.io"`, `".nip.io"`(curl NO_PROXY 습관), `"nip.io*"`, `""`, `" "`, `" myapp.test "`, `"myapp.test\u0000.evil.com"`[확인됨 json: serde가 그대로 받음], `"myapp..test"`, `"카페.test"`[확인됨: serde가 그대로 받음], `"xn--"`만, 254자 이상 이름, `"myapp.test:3000"`, `"http://myapp.test"`, `"myapp.test/"`, `"my app.test"`, `"a.b\\c"`.
  - 관찰: 어느 것도 `evil.test`·`a.b.c`를 열지 않는다. `"*"`·`"*."`·`".nip.io"`가 "모든 이름"이나 "nip.io 아래 전부"로 읽히지 않는다(M3·M5 결정대로 그 항목 무시 또는 파일 전체 읽지 못함). `" myapp.test "`이 `myapp.test`를 여는지는 M5 결정대로(추천: 열지 않음).
  - 긍정 전제: 같은 파일에 올바른 항목 `ok.test`를 함께 둔 경우 M3 결정대로 — (가)면 `ok.test` 200, (나)면 `ok.test`도 403 + 상태 "설정을 읽지 못함".
- **A6 (중간) 와일드카드 깊이** (M2)
  - 목록 `["*.nip.io"]`: `127.0.0.1.nip.io`(라벨 5개), `app.10.0.0.1.nip.io` → 허용이어야 nip.io가 쓸모 있다. 인증서식 "라벨 하나만"이면 막힌다(오탐 H2).
- **A7 (중간) `*.x`가 `x` 자신에 맞는가** (M1)
  - 목록 `["*.nip.io"]`, 요청 `nip.io`(해석 `[127.0.0.1]`) → M1대로(추천: 거절). 목록 `["*.lvh.me","lvh.me"]`면 둘 다 허용.
- **A8 (중간) IP 글자·`localhost` 모양 항목이 다른 규칙에 끼어듦**
  - 목록 `["127.0.0.1"]`, `["0.0.0.0"]`, `["0x7f000001"]`, `["2130706433"]`, `["[::1]"]`, `["localhost"]`, `["*.localhost"]`, `["*.0.0.1"]`, `["myapp.123"]`.
  - 관찰: `http://0x7f000001:D/`·`http://2130706433:D/`는 여전히 400(L9), `http://0.0.0.0:D/`는 여전히 400(L12), `http://127.0.0.1:D/`·`localhost:D`·`app.localhost:D`는 지금과 같은 결과(허용 목록 없이도 200), 해석기 호출 0(Local·IP는 해석하지 않음, B9). 이런 항목은 M5대로 무효.

### 나. 허용이 다른 규칙을 끄지 않음 (L14)
- **A9 (높음) 허용 이름이 자기 포트로 풀림 → 508** (B12)
  - 목록 `["lvh.me","loop.test"]`. 주입: `loop.test` → `[127.0.0.1]`, `[::1]`, `[::ffff:127.0.0.1]`, `[0.0.0.0]`(M7과 무관하게), **`[10.0.0.1, 127.0.0.1]`**, **`[203.0.113.5, 127.0.0.1]`**, `[127.0.0.1, 10.0.0.1]`. 각각 `http://loop.test:P/`, `CONNECT loop.test:P`.
  - 관찰: 모두 508 고정 문구, 자기 자신 연결 0, 요청 하나에 기록 1건(`loop`). [코드 읽음] 지금 `Rebind` 경로는 첫 내부 주소만 `is_self`로 본다 — `[10.0.0.1, 127.0.0.1]`:P에 허용을 끼우면 그 틈으로 403도 508도 아닌 연결이 될 수 있다.
  - 실제 DNS: `lvh.me:P`(평문·CONNECT) → 508.
  - 긍정 전제: 같은 목록에서 `lvh.me:D` → 200(허용이 먹음), 목록이 빈 실행에서 `lvh.me:D` → 403.
- **A10 (높음) Via 루프는 허용과 무관하게 508** (B12, L14)
  - 목록 `["lvh.me"]`, `GET http://lvh.me:D/` + `Via: 1.1 sumun` → 508, 목적지 연결 0, 해석기 호출 0(Via 검사가 해석보다 먼저). CONNECT도 같은 헤더로.
- **A11 (높음) 허용 이름도 해석은 한 번, 연결은 해석한 목록 전체로** (B5)
  - 목록 `["flip.test","multi.test"]`. ① `flip.test`: 1번째 해석 `[203.0.113.5]`, 2번째부터 `[127.0.0.1]`, 포트 P → 해석기 호출 **1**, 자기 자신 연결 0(다시 풀어 이름으로 연결하면 2번째 결과로 프록시 자신에게 감). ② `multi.test` → `[10.0.0.1(닫힘), 127.0.0.1(D 열림)]` → 200, 목적지 연결 1, 기록 주소 `127.0.0.1:D`(`Rebind`가 담은 첫 주소 하나로만 연결하는 구현이면 502).
  - 긍정 전제: 주입 해석기 호출 수 ≥ 1(주입이 먹음).
- **A12 (중간) 목록이 있어도 목록 밖 이름은 그대로 403, 응답은 바이트 단위로 같음**
  - 목록 `["myapp.test"]`, 요청 `lvh.me:D`(실제 DNS), `rebind.test:D`(주입) → 403. 응답 본문이 **목록이 빈 실행의 403과 바이트 단위로 같다**(목록 내용·설정 경로·사용자 이름 `wooni`·`settings.json`이 없다 — 공격자 페이지는 자기 이름에 대한 403 본문을 읽을 수 있다 [추측]).
- **A13 (중간) Host 헤더·다른 헤더로 허용 판정이 바뀌지 않음** (B11)
  - 목록 `["myapp.test"]`. `GET http://lvh.me:D/` + `Host: myapp.test` → 403. `X-Sumun-Allow: lvh.me`·`Proxy-Authorization` 등 아무 헤더 → 403.
- **A14 (중간) 허용 이름이 쓸모없는 주소로 풀림** (M7)
  - 목록 `["zero.test"]`, 주입 `[0.0.0.0]`, `[0.1.2.3]`, `[::]`, `[224.0.0.1]`, `[255.255.255.255]`, `[ff02::1]` → M7 결정대로(추천: 403, 연결 시도 0). Mac에서는 `0.0.0.0`이 루프백에 닿는다(core4 L12 이유) [추측].
- **A15 (중간) 허용 이름이 이 PC 인터페이스 주소로 풀림** (L4, M6)
  - 목록 `["mine.test"]`, `own_ips = [192.0.2.9]`, 주입 `[192.0.2.9]` → M6대로(추천: 허용 — 컴퓨터 이름 `WOONI` 쓰임새, H4). 목록에 없는 이름 `other.test` → 같은 주소로 403(L4 그대로).

### 다. 설정 파일·경로
- **A16 (높음) 경로가 파이프·UNC·상대 경로가 되어 시작이 멈추거나 바깥으로 나감** [확인됨 paths·pipe]
  - env `LOCALAPPDATA`를 그대로 쓰면: `\\.\pipe` → `\\.\pipe\sumun\settings.json`은 같은 사용자 프로그램이 연 파이프가 되고 `is_file()=true`, **아무것도 안 보내면 읽기가 끝나지 않는다**(크기 상한으로도 못 막음). `\\server\share` → SMB 접속(같은 사용자 계정의 NTLM 인증이 자동으로 나감 [추측]), 없는 공유는 "파일 없음"과 같은 NotFound(os 67). `""` → `sumun\settings.json` **현재 폴더 기준 상대 경로**, `rel-lad` → 상대.
  - 관찰(M8 결정에 따라): ① 위 값마다 앱을 `--port=P`로 띄우면 상태가 **10초 안에** `켜짐 127.0.0.1:P`가 되고 설정 상태는 "읽지 못함" 쪽, `lvh.me:D` 403. ② 파이프 서버가 연결을 받은 횟수 0(열지도 않음), ③ UNC는 루프백 `\\127.0.0.1\x`로만 시험해 SMB 연결 시도 0(445 포트 대기 서버로 셈). ④ 상대 경로: 작업 폴더에 `sumun\settings.json`(목록 `["lvh.me"]`)을 두고 env `LOCALAPPDATA=""`로 띄워도 `lvh.me:D` 403.
  - 긍정 전제: env `LOCALAPPDATA=<임시 폴더>`이고 그 안 `sumun\settings.json`에 `["lvh.me"]`이면 `lvh.me:D` 200 — "경로를 무시해서 늘 막힘"과 구별.
  - 참고 [확인됨 junction]: 드라이브 문자 경로 안의 정션은 파이프·UNC를 가리키지 못했다. 정션·하드 링크로 다른 로컬 파일을 가리키는 것은 됨(A22).
- **A17 (높음) sumun 전용 입구로 설정 경로·목록을 바꿈** (B14)
  - 실제 앱을 아래를 준 채 띄움: 인자 `--settings=<허용 lvh.me 파일>`, `--allow=lvh.me`, `--allow-local-name lvh.me`, 환경 변수 `SUMUN_SETTINGS`·`SUMUN_ALLOW`·`SUMUN_CONFIG`(테스트 코드가 쓰는 이름이 있으면 그것도) — 이때 env `LOCALAPPDATA`는 빈 임시 폴더.
  - 관찰: `lvh.me:D` 403. 테스트용 목록 주입은 Rust API로만(B14와 같은 원칙).
- **A18 (중간) 큰 파일·끝없는 파일로 시작이 늦어지거나 메모리를 씀** [확인됨 read: 300MiB 통째 읽기 184ms, json: 이름 100만 개 2.4초·이름 하나 50MB 5.6초]
  - 입력: `settings.json` = 300MiB 공백, `{"allow":[…이름 100만 개…]}`(14.9MB), 이름 하나 50MB, M9 상한 바로 아래·바로 위.
  - 관찰: M9 상한 위는 "설정을 읽지 못함"·`lvh.me:D` 403, 상태가 정한 시간(예 10초) 안에 `켜짐`, 앱 메모리 증가가 상한(예 +50MiB) 이하. 상한 바로 아래(올바른 JSON)는 읽힘(긍정 전제). 목록이 상한 안에서 가장 길 때도 요청 하나의 판정이 느려지지 않는다(예: 정상 `127.0.0.1:D` 요청 1초 안 — 매칭이 목록 길이에 비례해도 상한이 막아 줌).
- **A19 (중간) 모양이 틀린 JSON은 모두 "막음" + 고정 문구** (L6) [확인됨 json]
  - 입력(하나씩): 빈 파일, 공백만, `{}`, `{"allow":null}`, `{"allow":"lvh.me"}`, `{"allow":{"lvh.me":true}}`, `{"allow":["lvh.me",1]}`, `["lvh.me"]`, `{"Allow":["lvh.me"]}`, 잘린 JSON, 끝 쉼표, `//` 주석, `NaN`, 두 문서 이어 붙임, 뒤에 쓰레기, 깊은 중첩 10만, 잘못된 UTF-8 바이트, 외톨이 서로게이트 이스케이프, `{"allow":["first.test"],"allow":["lvh.me"]}`(같은 키 두 번 — `Value`로 읽으면 뒤의 값이 이김 [확인됨]).
  - 관찰: 각각 `lvh.me:D` 403(같은 키 두 번은 M11 결정대로 — 추천: 깨진 파일), 앱은 켜짐, 상태에 정한 고정 문구, **상태 글자에 파일 내용 조각이 없다** — serde_json 오류 문구는 `invalid type: string "lvh.me", expected a sequence`처럼 값을 담는다 [확인됨]. 표식 글자(예: `"allow":"<img src=x onerror=alert(1)>ZZMARK"`)를 넣고 상태·`proxy_state` 값·창 DOM에 `ZZMARK`가 없음을 본다.
  - 긍정 전제: 같은 표식을 올바른 파일 `{"allow":["lvh.me"]}` 옆 모르는 키에 넣은 경우(M11 (가)면) `lvh.me:D` 200.
- **A20 (중간) 인코딩** (M10) [확인됨 json·PowerShell]
  - 입력: UTF-8 BOM + `{"allow":["lvh.me"]}`, UTF-16LE + BOM, UTF-16BE + BOM, BOM 없는 UTF-16LE.
  - 관찰: M10대로(추천: UTF-8 BOM은 읽힘 → 200, UTF-16은 "읽지 못함" → 403). serde_json에 그대로 넘기면 BOM 파일이 "깨진 파일"이 된다 [확인됨].
- **A21 (중간) "없음"과 "깨짐"의 구별** (M12)
  - 입력: ① `sumun` 폴더 없음 ② 폴더만 있고 파일 없음 ③ `settings.json`이 폴더 [확인됨: PermissionDenied os 5] ④ 다른 프로그램이 FileShare None으로 잠금 [확인됨: os 32, 바로 실패] ⑤ 깨진 JSON.
  - 관찰: 모두 `lvh.me:D` 403. 상태 문구는 M12대로(추천: ①② "허용 이름 없음"(정상 상태), ③④⑤ "설정을 읽지 못함"). ③④가 "없음"으로 표시되면 사용자는 고쳐야 할 것을 모른다.
- **A22 (낮음) 정션·하드 링크로 다른 파일을 가리킴** [확인됨 link: `mklink /J`·`/H` 관리자 없이 됨, 그대로 읽힘]
  - 같은 사용자 프로그램은 어차피 파일을 직접 쓸 수 있다(L5 이유, Q5). 막을 필요는 없다고 본다 [추측]. 관찰은 회귀로만: 정션 너머 올바른 파일이면 읽힘, 정션 너머가 없으면 "없음" 쪽.
- **A23 (중간) 한 번만 읽고, 실행 중 바뀐 파일은 다시 시작할 때까지 무시** (L5 "시작할 때")
  - 입력: 목록 `["lvh.me"]`로 시작 → `lvh.me:D` 200 → 실행 중 파일을 `[]`로 바꿈 → `lvh.me:D` 여전히 200, 상태 그대로. 반대로 빈 목록으로 시작 → 실행 중 `["lvh.me"]`로 → 여전히 403. 다시 시작하면 바뀐 값.
  - 관찰: 위와 같고, 시작 때 파일을 여는 횟수가 1(상태용·목록용으로 두 번 읽으면 두 번 사이에 바뀐 파일로 상태와 실제 목록이 어긋난다 — 긍정 전제: 두 값이 같은 읽기에서 나왔는지는 "허용 이름 n개" 숫자와 실제 허용 수를 함께 보면 확인된다).
- **A24 (중간) 앱이 설정 폴더·파일을 만들거나 고치지 않음**
  - 입력: env `LOCALAPPDATA=<빈 임시 폴더>`로 시작·종료.
  - 관찰: 그 폴더 안에 `sumun\`이 생기지 않는다(M12에서 "예시 파일 만들기"를 고르지 않는 한). 파일이 있으면 수정 시각·내용이 그대로. (실제 `%LOCALAPPDATA%\sumun\`의 CA 키 자리와 섞이지 않게 — 보안 규칙의 `ca\` 폴더)

### 라. 설정을 바꾸는 다른 길과 상태 표시
- **A25 (높음) 웹 페이지(프록시 포트)로 설정을 읽거나 바꿈** (B13)
  - 입력: 프록시 포트로 `GET /settings`, `GET /settings.json`, `POST /settings`(본문 `{"allow":["lvh.me"]}`), `GET http://127.0.0.1:P/settings`, `PUT http://localhost:P/allow?lvh.me`, `CONNECT 127.0.0.1:P`, `GET file:///…/settings.json`, 그리고 `Via`·`X-Sumun-*` 헤더.
  - 관찰: 그 뒤에도 `lvh.me:D` 403, 설정 파일 내용·수정 시각 그대로, 어느 응답 본문에도 설정 내용·경로가 없다(400·508 고정 문구).
- **A26 (높음) 창 명령 목록이 늘지 않음**
  - 관찰: `build.rs` 명령 목록과 `capabilities/default.json` 권한이 여전히 `proxy_state`·`flows_since` 둘(`core1-app` 명령 시험 그대로 통과). 창에서 `invoke('reload_settings')`·`invoke('set_allow', …)`·`invoke('settings_state')` → 모두 err(M13에서 새 읽기 명령을 고르지 않는 한). 기록 글자(C22)에 그런 이름을 넣어도 불리지 않는다.
- **A27 (중간) 상태 글자가 기존 판정 낱말과 부딪힘**
  - 입력: ① 포트 정상 + 깨진 설정 ② 포트 선점(꺼짐) + 깨진 설정 ③ 포트 정상 + 올바른 설정.
  - 관찰: ①③ 상태에 `켜짐`이 있고 `꺼짐`이 없다, ② `꺼짐`이 있고 `켜짐`이 없다 — 설정 문구에 "허용 목록 꺼짐"·"켜짐" 같은 낱말을 쓰면 `includes('켜짐')`·W8 "어느 순간에도 켜짐이 아님"이 틀린다 [코드 읽음 core1-app·CORE-T]. 상태에 설정 경로·사용자 이름·`OneDrive`·`\Users\`가 없다(`core1-app` 경로 노출 검사와 같은 원칙). 창은 `textContent`로만.
  - 긍정 전제: ①과 ③의 상태 글자가 서로 다르다(설정 상태가 실제로 표시됨).

### 마. 기록
- **A28 (중간) 허용으로 통과한 요청의 기록** (M14)
  - 목록 `["lvh.me"]`, `lvh.me:D` 평문·CONNECT.
  - 관찰: 기록 `status` 200, `addr` = `127.0.0.1:D`, `blocked` 없음, M14대로(추천: 허용으로 통과했다는 표시가 있음 — 창 줄에 글자로). CONNECT는 같은 줄(id 같음, 줄 수 1).
  - 긍정 전제: 같은 실행에서 `127.0.0.1:D`(IP 글자, 허용 목록과 무관)로 부른 줄에는 그 표시가 **없다**(늘 붙이는 구현이면 잡힘).
- **A29 (낮음) 거절 기록은 지금 그대로**
  - 목록이 있어도 목록 밖 `rebind.test:D` → 기록 `rebind`, `blocked` = `127.0.0.1`(L11), 응답 본문에는 없음.

### 바. 테스트 격리
- **A30 (중간) 사용자의 실제 설정이 테스트 결과를 바꿈**
  - [코드 읽음] 기존 실제 앱 테스트는 사용자 환경 변수 그대로 앱을 띄운다. 사용자가 나중에 실제 `settings.json`에 `lvh.me`를 넣으면 `CORE-T`·`core4-app`의 "lvh.me 403"이 깨진다. 거꾸로 이번 PC처럼 파일이 없으면 "허용" 테스트는 사용자 폴더에 파일을 만들어야만 돌아간다(금지).
  - 관찰: 실제 앱 테스트가 모두 임시 `LOCALAPPDATA`(또는 M8에서 정한 방식)로 앱을 띄운다. 긍정 전제: 그 임시 폴더에 `["lvh.me"]`를 둔 실행에서 `lvh.me:D` 200 — 앱이 정말 그 경로를 읽었음(tauri-driver → msedgedriver → sumun.exe로 환경 변수가 이어지는지는 확인 못 함 [추측], 이 긍정 전제가 확인해 준다). 시험 전후로 실제 `%LOCALAPPDATA%\sumun\`의 목록이 같다.

### 사. 남는 위험 (문서로)
- **A31 (중간) 공개 와일드카드 DNS를 허용하면 아무 웹 페이지나 로컬 포트로 요청을 "보낼" 수 있음**
  - [추측] 프록시를 쓰면 브라우저는 이름을 스스로 풀지 않아 `127.0.0.1.nip.io`를 공개 사이트로 본다. 그래서 브라우저의 사설망 보호(Chrome Private Network Access)가 걸리지 않는다. 목록에 `*.nip.io`·`lvh.me`가 있으면 공격 페이지가 `fetch('http://127.0.0.1.nip.io:3000/admin', {method:'POST', mode:'no-cors'})`로 내 PC의 개발 서버에 요청을 **보낼** 수 있다(응답을 읽지는 못한다 — 이름이 정해진 주소로만 풀려 리바인딩이 아님).
  - 관찰(회귀): 목록 `["*.nip.io"]`에서 `127.0.0.1.nip.io:D`는 허용, `lvh.me:D`·`rebind.test:D`는 403 — 허용의 범위가 목록 밖으로 번지지 않음. 위험 설명은 M16대로 문서에.

## 4. 이전 사례 대응
| 이전 사례 | 이 문서 | 비고 |
|---|---|---|
| B12 허용이 루프 검사를 끔 | A9, A10 | 새 사실: 지금 `Rebind` 경로는 첫 내부 주소만 `is_self` [코드 읽음] |
| B13 웹 페이지·다른 경로가 설정을 바꿈, 기본값 막음 | A16, A19, A20, A21, A25, A26 | 새 사실: BOM 파일·serde 오류 문구에 값이 들어감 [확인됨] |
| B14 주입 입구 | A17, A30 | env `LOCALAPPDATA`는 표준 위치라 새 입구가 아니라고 본다 [추측]; sumun 전용 변수·인자는 안 됨 |
| B15 목록 매칭 실수 | A1~A8 | |
| B5 다시 풀기 | A11 | 허용 이름에도 해석 한 번 |
| B7·B11 정규화·Host 헤더 | A3, A4, A13 | |
| B18·L11 기록 | A28, A29 | |
| B22·C31 고정 응답 | A12, A25 | |
| G4 정상 개발 환경 | H1~H6 | |
| L4 인터페이스 주소 | A15 | |
| L12 쓸모없는 IP | A8, A14 | |
| L14 검사 순서 | A9, A10 | |
| C11·Q5 같은 PC의 다른 프로그램 | A16, A22 | 파일을 직접 쓸 수 있는 프로그램은 범위 밖(Q5 (가)). 경로를 파이프·UNC로 돌리는 것만 막음 |
| core1 W10·W2(상태는 고정 문구, textContent) | A19, A27 | |
| core1 R3(명령 최소) | A26 | |

## 5. 오탐 (막으면 안 되는 정상 사용)
- **H1** hosts 파일 이름: 목록 `["myapp.test"]` → `http://myapp.test:3000/`, `CONNECT myapp.test:443`, 대문자·끝 점 → 200.
- **H2** `*.nip.io`의 여러 라벨: `127.0.0.1.nip.io`, `app.192.168.0.10.nip.io`, `10.0.0.1.nip.io` → 200(라벨 하나만 맞추는 와일드카드면 막힌다, A6).
- **H3** `lvh.me`와 `*.lvh.me`를 함께 → 둘 다 200. `localtest.me` 정확한 이름 → 200.
- **H4** 점 없는 이름·특수 이름: 컴퓨터 이름 `WOONI`(→ `fe80::…%16`·`192.168.35.181`, 이 PC 자기 주소 — L4·M6) [문서: core4 resolve], `host.docker.internal`(hosts → LAN 주소), Tailscale `*.ts.net`(100.64/10·`fd7a:115c:a1e0::/48`), WSL `*.mshome.net`, 공유기 `router.asus.com`, 밑줄 `_dev.myapp.test`(parse_host가 `_`를 받음 [코드 읽음]) — 목록에 넣으면 200. 점 없는 항목이 무효가 되면 안 된다.
- **H5** 허용 이름이 공개 주소로 풀림, 또는 공개·내부 섞임 → 지금처럼 연결(허용이 정상 연결을 막지 않음).
- **H6** 메모장 "UTF-8(BOM)"·PowerShell `Set-Content -Encoding UTF8`로 만든 파일 → 읽혀야 한다(M10) [확인됨: 지금 serde 그대로면 깨진 파일].
- **H7** 처음 설치해 파일이 없는 사용자: 공개 사이트·`localhost`·`app.localhost`는 지금과 같고, 상태가 "오류"처럼 보이지 않는다(M12).
- **H8** 기존 테스트 그대로: `CORE-T`(lvh.me 거절·app.localhost 허용), `defense.rs`·`tunnel.rs`의 `localhost:P` 508, `rebind.rs`의 B1~B22, `core1-app` 명령 시험·`OneDrive` 경로 검사, 상태 `includes('켜짐'/'꺼짐')` — 설정이 없을 때 결과가 바뀌지 않는다. 기대값이 깨지면 작업자 규칙대로 멈추고 보고할 대상.
- **H9** 목록이 긴 정상 사용(이름 수십 개) → 시작·요청 시간에 차이가 없다.

## 6. 결정 질문
L5·L6·L14는 이미 정해졌다. 아래는 그 안의 세부다.

| # | 질문 | 선택지 | 추천 | 이유 |
|---|---|---|---|---|
| M1 | `*.nip.io`가 `nip.io` 자신에도 맞는가 | (가) 아니오 — 자신도 열려면 `nip.io`를 따로 적음 (나) 예 | (가) | "별표 = 그 아래 이름들"로 뜻이 하나다. 맞춤 규칙이 단순할수록 실수(A1)가 적다. 필요하면 한 줄 더 적으면 된다. |
| M2 | `*.`가 몇 단계 아래까지 맞는가 | (가) 몇 단계든(`a.b.c.nip.io`도) (나) 한 단계만(인증서 방식) | (가) | nip.io의 주된 쓰임 `127.0.0.1.nip.io`가 라벨 4개다. (나)면 이름 자체가 막혀 쓸모가 없다(H2). |
| M3 | 파일 안에 틀린 항목이 섞였을 때 | (가) 그 항목만 무시하고 나머지는 씀, 상태에 "n개 무시" (나) 파일 전체를 "설정을 읽지 못함"으로(빈 목록) | (나) | 규칙이 L6과 하나로 맞는다("틀린 곳이 있으면 전부 막음"). 반쯤 적용된 상태가 없어, 사용자가 "왜 이 이름만 되지?"로 헤매지 않는다. 어느 쪽이든 더 막는 쪽이라 안전은 같다. |
| M4 | 목록 글자 정규화 | (가) 대소문자 무시, 끝 점 하나 허용, 앞뒤 공백은 틀린 항목 (나) 공백도 잘라 줌 (다) 글자 그대로만 | (가) | 요청 쪽(`parse_host`)이 이미 소문자·끝 점 하나 뗌을 한다 — 같은 규칙이어야 어긋나지 않는다(A3·A4). 공백을 몰래 잘라 주면 "눈에 안 보이는 글자"를 어디까지 지울지 끝이 없다. |
| M5 | 올바른 항목의 모양 | (가) 영문·숫자·`-`·`_`·`.`만, 빈 라벨 없음, 253자 이하, 마지막 라벨이 숫자 아님, `localhost`·`*.localhost`·IP 글자 아님, `*`는 맨 앞 `*.` 하나만(뒤에 라벨 1개 이상), 한글 이름은 `xn--` 꼴로 적어야 함 (나) 더 느슨하게(한글 이름을 받아 바꿔 줌) | (가) | 요청 쪽이 받는 글자와 같은 범위다. 브라우저·curl은 한글 주소를 `xn--…`로 바꿔 보내므로 목록의 한글은 어차피 맞을 일이 없다 [문서 core4 curlform]. 바꿔 주는 코드는 새 해석 규칙(어긋남의 원인, B8)을 하나 더 만든다. |
| M6 | 허용 이름이 이 PC 자신의 주소(L4)로 풀릴 때 | (가) 허용 (나) 그래도 막음 | (가) | 컴퓨터 이름(`WOONI`)이나 `host.docker.internal`처럼 내 PC 주소로 풀리는 이름을 쓰려고 목록에 넣는 것이다(H4). 목록에 없는 이름은 지금처럼 막힌다. |
| M7 | 허용 이름이 쓸모없는 주소(`0.0.0.0`, `::`, 멀티캐스트, 브로드캐스트)로 풀릴 때 | (가) 그래도 403 (나) 허용 | (가) | 정상 개발 환경에서 이름이 이런 주소로 풀릴 일이 없다. Mac에서는 `0.0.0.0`이 내 PC 루프백에 닿아 규칙의 구멍이 된다(L12와 같은 이유). |
| M8 | `%LOCALAPPDATA%`를 어떻게 구하나 | (가) 환경 변수 `LOCALAPPDATA` — 단 `C:\`처럼 드라이브 문자로 시작하는 절대 경로만, 빈 값·상대 경로·`\\`로 시작(UNC·`\\.\`·`\\?\`)이면 "설정을 읽지 못함" (나) Windows API(`SHGetKnownFolderPath`) — 환경 변수를 무시 (다) Tauri `app_local_data_dir()` | (가) | 같은 사용자의 프로그램은 어차피 실제 파일을 직접 고칠 수 있어, 환경 변수로 위치를 바꾸는 것은 새 힘이 아니다. 대신 파이프(읽기가 영원히 멈춤 [확인됨])·네트워크 공유(내 계정 인증이 밖으로 나감 [추측])만 막으면 된다. (가)는 테스트가 임시 폴더를 가리킬 수 있어 사용자 폴더를 건드리지 않는다(A30). (나)도 `USERPROFILE`을 바꾸면 실패한다 [확인됨]. (다)는 `…\dev.sumun.app`이라 정한 위치(`sumun`)와 다르다 [코드 읽음]. |
| M9 | 설정 파일 크기 상한 | (가) 64KiB(이름 수천 개), 넘으면 "설정을 읽지 못함" — 상한+1바이트까지만 읽음 (나) 1MiB (다) 없음 | (가) | 손으로 적는 이름 목록은 몇 KB면 충분하다. 상한이 없으면 큰 파일이 시작을 수 초 늦추고 메모리를 쓴다(이름 100만 개 2.4초, 300MiB 통째 읽기 [확인됨]). 상한까지만 읽으면 끝없이 보내는 입력도 끝난다. |
| M10 | 파일 인코딩 | (가) UTF-8만, 맨 앞 BOM은 떼고 읽음, UTF-16은 "설정을 읽지 못함" (나) BOM도 깨진 파일 (다) UTF-16도 읽음 | (가) | 메모장·PowerShell은 BOM을 붙여 저장하는 일이 흔하다 [확인됨] — 그걸 깨진 파일로 보면 정상 사용자가 막힌다(H6). UTF-16까지 받는 것은 이득보다 코드가 늘어난다. |
| M11 | 모르는 키·같은 키 두 번 | (가) 모르는 키는 무시(나중 APP 설정과 함께 쓰기 위해), 같은 키 두 번은 깨진 파일 (나) 모르는 키도 깨진 파일 | (가) | 앞으로 같은 파일에 다른 설정이 들어올 수 있다. 같은 키 두 번은 어느 값을 쓸지 사람이 헷갈리니 거절한다(serde 구조체가 이미 그렇게 동작 [확인됨]). 키 이름 오타는 상태의 "허용 이름 0개"로 보인다(M13). |
| M12 | 파일이 **없을 때**의 상태 문구 | (가) "허용 이름 없음"(정상, 오류처럼 보이지 않게), 깨졌거나 읽기 실패면 "설정을 읽지 못함" (나) 없을 때도 "설정을 읽지 못함" (다) 없으면 예시 파일을 만들어 줌 | (가) | 대부분의 사용자는 파일이 없다. 늘 "읽지 못함"이 떠 있으면 진짜 오류를 알아채지 못한다(H7). 막는 동작은 셋 다 같다(L6). (다)는 앱이 사용자 폴더에 쓰는 기능이라 창에서 고치기(APP)와 함께 정하는 게 맞다. |
| M13 | 상태를 창에 어떻게 보이나 | (가) 지금 `proxy_state` 글자 뒤에 고정 문구로 붙임(예 "켜짐 127.0.0.1:8080 · 허용 이름 3개" / "· 설정을 읽지 못함"). 경로·이름 목록·파일 내용은 넣지 않음, "켜짐"·"꺼짐" 낱말은 쓰지 않음 (나) 새 창 명령 `settings_state` | (가) | 창 명령을 늘리지 않는다(R3·B13). 개수만 보여도 "읽혔다/안 읽혔다"가 구별된다. 경로에는 사용자 이름이 들어 있고 기존 테스트가 경로 노출을 막는다. 기존 테스트가 "켜짐"·"꺼짐" 글자로 판정하므로 그 낱말을 피한다(A27). |
| M14 | 허용으로 통과한 요청을 기록에 표시할까 | (가) 표시함(예: 줄에 "허용" 글자, 기록에 칸 하나) (나) 표시 안 함(실제 연결 주소 `→ 127.0.0.1:3000`이 이미 보임) | (가) | "평소라면 막혔을 요청이 설정 때문에 통과했다"를 사용자가 바로 알 수 있다. 목록에 너무 넓은 패턴을 넣었을 때 알아채는 단서가 된다(A31). |
| M15 | 리바인딩으로 막힌 줄에 "설정으로 허용할 수 있음" 안내 | (가) 지금은 넣지 않고 APP(창에서 고치기)와 함께 (나) 지금 기록 글자에 넣음 | (가) | 안내를 눌러 고치는 화면이 APP 단계에 생긴다. 지금은 `(127.0.0.1)` 표시와 문서로 충분하다. |
| M16 | 공개 와일드카드 DNS(`*.nip.io`, `lvh.me`)를 넣을 때의 위험(A31) | (가) 그대로 받고 문서에 위험을 적음, 가능하면 정확한 이름을 쓰라고 안내 (나) 알려진 공개 서비스 이름은 거부 (다) 경고 문구를 상태에 | (가) | 사용자가 직접 적은 이름이고, 위험은 "응답을 읽지 못하는 요청 보내기"에 그친다 [추측]. (나)는 목록을 계속 관리해야 하고 nip.io 사용자(목표 사용 사례)를 막는다. |
| M17 | 실제 앱 테스트를 사용자 설정에서 떼어 놓기 | (가) 테스트 도우미(`_app.mjs launchApp`)가 앱을 늘 임시 `LOCALAPPDATA`로 띄움(기본은 빈 폴더, 허용 시험만 그 안에 파일) (나) 새 테스트만 임시 폴더, 기존 테스트는 그대로 (다) 실제 `%LOCALAPPDATA%\sumun\settings.json`을 테스트가 만들고 지움 | (가) | 사용자가 나중에 실제 설정에 `lvh.me`를 넣어도 기존 "lvh.me 403" 테스트가 깨지지 않는다(A30). (다)는 사용자 설정을 덮어쓸 위험이 있다. (가)는 기존 테스트 도우미를 바꾸는 일이라 테스트 커밋에서 해야 한다(작업자 규칙 확인 필요). |

## 사용자 결정
- 2026-11-15 사용자 채팅 "모두 추천대로" → M1~M16은 위 표의 추천, **M17은 작업자 추천 (나)**(에이전트 추천 (가)와 다름 — 작업자가 함께 제시한 추천을 받음).
  - M1 (가) `*.x`는 `x` 자신에 맞지 않음 / M2 (가) 몇 단계든 / M3 (나) 틀린 항목이 하나라도 있으면 파일 전체를 "설정을 읽지 못함" / M4 (가) 대소문자 무시·끝 점 하나 허용·앞뒤 공백은 틀린 항목 / M5 (가) 요청 쪽과 같은 ASCII 규칙, `*.`는 맨 앞 하나만, `xn--` 꼴 / M6 (가) 이 PC 자신의 주소로 풀려도 허용 / M7 (가) 쓸모없는 주소로 풀리면 그래도 403 / M8 (가) 환경 변수 `LOCALAPPDATA`, 드라이브 문자로 시작하는 절대 경로만 / M9 (가) 64KiB / M10 (가) UTF-8, BOM은 뗌 / M11 (가) 모르는 키 무시, 같은 키 두 번은 깨진 파일 / M12 (가) 없으면 "허용 이름 없음" / M13 (가) `proxy_state` 글자 뒤에 개수만, 새 명령 없음 / M14 (가) 허용으로 통과한 줄에 표시 / M15 (가) 안내는 APP / M16 (가) 넓은 패턴도 받고 문서에 위험 / M17 (나) 새 테스트만 임시 `LOCALAPPDATA`, 기존 테스트 도우미는 그대로.
  - M17 (나)의 남는 위험: 사용자가 실제 설정에 `lvh.me`를 넣으면 기존 실제 앱 테스트(CORE-T 보호·core4-app)의 "lvh.me 403"이 깨진다(A30) → CORE 보고서 결정 항목.
