; [PKG-3] sumun NSIS 설치 hook(tauri.conf.json bundle.windows.nsis.installerHooks)
; 제거 때 사용자가 "앱 데이터 삭제"를 골랐고(기본 꺼짐) 업데이트가 아닐 때만, sumun 데이터 폴더 %LOCALAPPDATA%\sumun 을 지운다
; (설정 settings.json, 웹뷰 저장소 webview\, 나중의 CA 키 ca\ — docs/ai/pkg-cases.md D10·K38). 다른 곳은 지우지 않는다.
; 모든 사용자 설치(perMachine)라 제거기는 관리자 권한으로 돈다 — SetShellVarContext current로 제거한 사용자의 폴더를 고른다.
; [PKG-6] NSIS의 재귀 RMDir(/r 옵션)은 연결점(junction·심볼릭 링크 폴더)을 따라가 바깥 파일까지 지운다(PKG 보고서 F2 — 재현됨).
; 관리자 권한 제거기가 같은 사용자의 낮은 권한 프로그램이 심은 연결점을 따라가지 않게, 실제 삭제는 PREUNINSTALL에서
; un.SumunSafeRmDir(재분석 지점이면 링크만 지움)로 하고, 체크박스 값을 0으로 바꿔 Tauri 템플릿의 재귀 RmDir 두 줄
; ($APPDATA·$LOCALAPPDATA\${BUNDLEID})과 아래 POSTUNINSTALL의 삭제가 돌지 않게 한다.

Var SumunWiped

; [PKG-6] 연결점을 따라가지 않는 삭제. 스택 맨 위의 경로를 지운다.
; - 경로 자체가 재분석 지점(FILE_ATTRIBUTE_REPARSE_POINT 0x400)이거나 속성을 못 읽으면 재귀 없는 RMDir만(연결점이면 링크만 없어지고 대상은 그대로)
; - 아니면 안의 항목을 돌며 폴더(0x10)는 자기 자신을 부르고, 파일은 Delete(파일 심볼릭 링크도 링크만 지워짐), 끝에 빈 폴더를 RMDir
; prefix: 제거기에서는 "un."(제거기 함수 이름 규칙), 시험(test/pkg/pkg6-nsis.test.ts)은 ""로 넣어 설치기 쪽에서 부른다.
!macro SUMUN_SAFE_RMDIR_FUNC prefix
Function ${prefix}SumunSafeRmDir
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  System::Call 'kernel32::GetFileAttributesW(w R0) i .R3'
  IntOp $R1 $R3 & 0x400
  ${If} $R3 = -1
  ${OrIf} $R1 <> 0
    RMDir "$R0"
  ${Else}
    FindFirst $R1 $R2 "$R0\*"
    ${DoWhile} $R2 != ""
      ${If} $R2 != "."
      ${AndIf} $R2 != ".."
        System::Call 'kernel32::GetFileAttributesW(w "$R0\$R2") i .R3'
        IntOp $R3 $R3 & 0x10
        ${If} $R3 <> 0
          Push "$R0\$R2"
          Call ${prefix}SumunSafeRmDir
        ${Else}
          Delete "$R0\$R2"
        ${EndIf}
      ${EndIf}
      FindNext $R1 $R2
    ${Loop}
    FindClose $R1
    RMDir "$R0"
  ${EndIf}
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd
!macroend
!insertmacro SUMUN_SAFE_RMDIR_FUNC "un."

; [PKG-6] PREUNINSTALL이 지웠으면 체크박스 값이 0이라 보통은 돌지 않는다. 남은 빈 폴더만 지운다(재귀 없음 — 따라가지 않음).
; Tauri 템플릿이 체크박스 때 지우던 설치 기록 레지스트리 키는 PREUNINSTALL이 지운 경우($SumunWiped)에 여기서 지운다(템플릿과 같은 줄).
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RMDir "$LOCALAPPDATA\sumun"
  ${EndIf}
  ${If} $SumunWiped = 1
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty SHCTX "${MANUKEY}"
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "Installer Language"
    DeleteRegKey /ifempty HKCU "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty HKCU "${MANUKEY}"
  ${EndIf}
!macroend

; [PKG-4] 제거 전: 시스템 프록시가 이 PC(루프백)를 가리키면 경고(docs/ai/pkg-cases.md K30, D10). 설정은 읽기만 하고 바꾸지 않는다(D11).
; 설치기는 sumun이 쓴 포트를 모르므로 ProxyEnable=1인 ProxyServer, 그리고 AutoConfigURL에 127.0.0.1·localhost·[::1]이 있으면 경고한다
; (StrCmp는 대소문자를 가리지 않음). 127.1 같은 다른 표기는 놓친다 — PKG 보고서 결정 항목. 업데이트 중에는 묻지 않고,
; 조용한 제거(/S)는 막지 않는다(/SD IDOK). 관리자 권한으로 돌지만 HKCU는 제거를 시작한 사용자의 것이다(같은 계정의 승격 [추측]).
; [PKG-6] 그 뒤, "앱 데이터 삭제"를 골랐고 업데이트가 아니면 세 폴더를 un.SumunSafeRmDir로 지우고 체크박스 값을 0으로(위 머리 설명).
; 폴더를 고르려고 바꾼 셸 문맥은 Tauri의 SetContext로 되돌린다(뒤의 시작 메뉴 바로 가기 지우기가 모든 사용자 폴더를 보게).
!macro NSIS_HOOK_PREUNINSTALL
  ; [NET-5e] 파일을 지우기 전에 도우미 uninstall(업데이트 표시와 상관없이 — D-I13 (가)). 제거기가 기본 폴더에서 돌 때만 부른다:
  ; 다른 폴더로 복사한 제거기·옛 판의 다른 폴더 설치에서는 그 폴더의 sumun-svc.exe를 믿지 않는다(I15). 실패면 지우기 앞에서 중단
  ; (없는 파일을 가리키는 등록이 남지 않게 — N22), 3010이면 다시 시작 필요로 계속(D-I17).
  Push $R0
  Push $INSTDIR
  Call un.SumunDirOk
  Pop $R0
  ${If} $R0 == "1"
  ${AndIf} ${FileExists} "$INSTDIR\sumun-svc.exe"
    ClearErrors
    ExecWait '"$INSTDIR\sumun-svc.exe" uninstall' $R0
    ${If} ${Errors}
      StrCpy $R0 1
    ${EndIf}
    ${If} $R0 = 3010
      SetRebootFlag true
      SetErrorLevel 3010
    ${ElseIf} $R0 <> 0
      MessageBox MB_OK|MB_ICONSTOP "수집기 서비스를 지우지 못해 제거를 중단했습니다(코드 $R0).$\r$\nPC를 다시 시작한 뒤 다시 제거해 주세요." /SD IDOK
      SetErrorLevel $R0
      Abort
    ${EndIf}
  ${EndIf}
  Pop $R0
  ${If} $UpdateMode <> 1
    Push $R0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    ReadRegDWORD $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "ProxyEnable"
    ReadRegStr $R1 HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "ProxyServer"
    ReadRegStr $R2 HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "AutoConfigURL"
    ${If} $R0 <> 1
      StrCpy $R1 ""
    ${EndIf}
    StrCpy $R1 "$R1 $R2"
    StrCpy $R3 0
    sumun_proxy_scan:
      StrCpy $R4 $R1 9 $R3
      StrCmp $R4 "" sumun_proxy_done
      StrCmp $R4 "127.0.0.1" sumun_proxy_found
      StrCmp $R4 "localhost" sumun_proxy_found
      StrCpy $R4 $R1 5 $R3
      StrCmp $R4 "[::1]" sumun_proxy_found
      IntOp $R3 $R3 + 1
      Goto sumun_proxy_scan
    sumun_proxy_found:
      MessageBox MB_OK|MB_ICONEXCLAMATION "Windows 시스템 프록시가 이 PC(127.0.0.1·localhost)를 가리키고 있습니다.$\r$\n$\r$\nsumun을 가리키던 설정이라면 제거 뒤 브라우저 등의 연결이 끊기고, 다른 프로그램이 그 포트를 차지하면 요청을 받을 수 있습니다.$\r$\n설정 > 네트워크 및 인터넷 > 프록시에서 꺼 주세요." /SD IDOK
    sumun_proxy_done:
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
  ${EndIf}
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    Push "$LOCALAPPDATA\sumun"
    Call un.SumunSafeRmDir
    Push "$LOCALAPPDATA\${BUNDLEID}"
    Call un.SumunSafeRmDir
    Push "$APPDATA\${BUNDLEID}"
    Call un.SumunSafeRmDir
    StrCpy $SumunWiped 1
    StrCpy $DeleteAppDataCheckboxState 0
    !ifmacrodef SetContext
      !insertmacro SetContext
    !endif
  ${EndIf}
!macroend

; [NET-5e] 설치기 연결(docs/ai/net5-cases.md I1~I5·I14~I18·I20, 결정 D-I5·D-I13·D-I17·D-I18).
; 수집기 서비스(LOCAL SERVICE)와 관리자 제거기가 설치 폴더에서 돌기 때문에, 설치 폴더는 기본 폴더 `C:\Program Files\sumun` 하나만 허용한다(D-I5 (가)).
; 판정은 글자 비교가 아니라 최종 경로로 한다: `/D=`는 받은 글자를 정규화하지 않아 `..`·짧은 이름·`\\?\`·끝 점이 그대로 온다(P6),
; 정션은 다른 곳을 가리킨다(I5). 기대값은 HKLM 64비트 보기의 ProgramFilesDir — 환경 변수는 같은 계정의 프로그램이 바꿀 수 있다(I16).
; 판정은 창(.onVerifyInstDir — 다음 단추 막기), 설치 절 첫 hook(PREINSTALL), 제거 절 첫 hook(PREUNINSTALL) 세 곳.
; 바깥 실행 파일은 판정을 지난 "$INSTDIR\sumun-svc.exe"(NET-5c 등록 도우미) 하나만, 따옴표 친 절대 경로로 부른다(I15 — 이름만 쓰면
; 설치기 폴더의 같은 이름 파일이 관리자로 돈다, P5). 시험은 컴파일 때 정의 SUMUN_TEST_PFDIR로만 기본 폴더 부모를 바꾼다(Tauri 빌드는 주지 않음).
; prefix: 설치기 ""·제거기 "un."(제거기 함수 이름 규칙).
!macro SUMUN_DIR_FUNC prefix
; 스택 맨 위 경로의 최종 경로(앞 \\?\ 뗌). 열 수 없거나 UNC면 ""
Function ${prefix}SumunFinal
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  StrCpy $R2 ""
  System::Call 'kernel32::CreateFileW(w R0, i 0, i 7, p 0, i 3, i 0x02000000, p 0) p .R1'
  ${If} $R1 <> -1
  ${AndIf} $R1 <> 0
    System::Call 'kernel32::GetFinalPathNameByHandleW(p R1, w .R2, i ${NSIS_MAX_STRLEN}, i 0) i .R3'
    System::Call 'kernel32::CloseHandle(p R1)'
    ${If} $R3 = 0
    ${OrIf} $R3 >= ${NSIS_MAX_STRLEN}
      StrCpy $R2 ""
    ${EndIf}
  ${EndIf}
  StrCpy $R3 $R2 4
  ${If} $R3 == "\\?\"
    StrCpy $R2 $R2 "" 4
  ${EndIf}
  StrCpy $R3 $R2 4
  ${If} $R3 == "UNC\"
    StrCpy $R2 ""
  ${EndIf}
  StrCpy $R0 $R2
  Pop $R3
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd

; 스택 맨 위 경로가 기본 폴더와 같은 곳이면 "1", 아니면 "0"
; 후보: GetFullPathNameW(.. · 끝 점·공백 정리) → 있으면 최종 경로, 없으면 부모의 최종 경로 + \ + 끝 이름. 비교는 대소문자 무시(StrCmp).
Function ${prefix}SumunDirOk
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  !ifdef SUMUN_TEST_PFDIR
    StrCpy $R1 "${SUMUN_TEST_PFDIR}"
  !else
    SetRegView 64
    ReadRegStr $R1 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion" "ProgramFilesDir"
  !endif
  ${If} $R1 != ""
    Push $R1
    Call ${prefix}SumunFinal
    Pop $R1
  ${EndIf}
  ${If} $R1 != ""
    StrCpy $R1 "$R1\sumun"
  ${EndIf}
  StrCpy $R2 ""
  ${If} $R0 != ""
    System::Call 'kernel32::GetFullPathNameW(w R0, i ${NSIS_MAX_STRLEN}, w .R2, p 0) i .R3'
    ${If} $R3 = 0
    ${OrIf} $R3 >= ${NSIS_MAX_STRLEN}
      StrCpy $R2 ""
    ${EndIf}
  ${EndIf}
  StrCpy $R3 $R2 1 -1
  StrLen $R4 $R2
  ${If} $R3 == "\"
  ${AndIf} $R4 > 3
    StrCpy $R2 $R2 -1
  ${EndIf}
  StrCpy $R0 "0"
  ${If} $R2 != ""
  ${AndIf} $R1 != ""
    Push $R2
    Call ${prefix}SumunFinal
    Pop $R3
    ${If} $R3 == ""
      StrLen $R4 $R2
      ${DoWhile} $R4 > 0
        IntOp $R4 $R4 - 1
        StrCpy $R3 $R2 1 $R4
        ${IfThen} $R3 == "\" ${|} ${ExitDo} ${|}
      ${Loop}
      ${If} $R3 == "\"
      ${AndIf} $R4 > 0
        StrCpy $R3 $R2 $R4
        IntOp $R4 $R4 + 1
        StrCpy $R2 $R2 "" $R4
        Push $R3
        Call ${prefix}SumunFinal
        Pop $R3
        ${If} $R3 != ""
        ${AndIf} $R2 != ""
          StrCpy $R3 "$R3\$R2"
        ${Else}
          StrCpy $R3 ""
        ${EndIf}
      ${Else}
        StrCpy $R3 ""
      ${EndIf}
    ${EndIf}
    ${If} $R3 != ""
    ${AndIf} $R3 == $R1
      StrCpy $R0 "1"
    ${EndIf}
  ${EndIf}
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd
!macroend
!insertmacro SUMUN_DIR_FUNC ""
!insertmacro SUMUN_DIR_FUNC "un."

; 폴더 고르기 화면: 기본 폴더가 아니면 다음 단추를 막는다(조용한 설치는 이 함수를 부르지 않으므로 PREINSTALL에서 다시 본다)
Function .onVerifyInstDir
  Push $R0
  Push $INSTDIR
  Call SumunDirOk
  Pop $R0
  ${If} $R0 != "1"
    Pop $R0
    Abort
  ${EndIf}
  Pop $R0
FunctionEnd

; 설치 절 첫 hook(템플릿이 SetOutPath로 폴더를 만든 뒤, 파일 복사 앞 — P8).
; ① 기본 폴더가 아니면 종료 코드 3으로 중단(파일 복사·도우미 0 — I1·I4) ② 업데이트(설치 폴더에 수집기가 있음)면 도우미 stop으로
; 서비스를 멈춘 뒤에만 복사한다. 조용한 설치는 잠긴 파일 덮어쓰기 실패를 넘어가므로(P7) 멈춤 확인이 복사 앞이어야 한다(I20).
; 도우미가 없거나 stop이 0이 아니면 그 코드(실행 못 하면 1)로 중단(D-I17).
!macro NSIS_HOOK_PREINSTALL
  Push $R0
  Push $INSTDIR
  Call SumunDirOk
  Pop $R0
  ${If} $R0 != "1"
    MessageBox MB_OK|MB_ICONSTOP "sumun은 기본 폴더(Program Files 아래 sumun)에만 설치할 수 있습니다.$\r$\n수집기 서비스가 이 폴더에서 돌기 때문에, 다른 폴더는 다른 프로그램이 파일을 바꿀 수 있어 막습니다." /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\sumun-collector.exe"
    ${IfNot} ${FileExists} "$INSTDIR\sumun-svc.exe"
      MessageBox MB_OK|MB_ICONSTOP "설치된 sumun의 등록 도우미(sumun-svc.exe)가 없어 수집기 서비스를 멈출 수 없습니다.$\r$\n먼저 제거한 뒤 다시 설치해 주세요." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
    ClearErrors
    ExecWait '"$INSTDIR\sumun-svc.exe" stop' $R0
    ${If} ${Errors}
      StrCpy $R0 1
    ${EndIf}
    ${If} $R0 <> 0
      MessageBox MB_OK|MB_ICONSTOP "수집기 서비스를 멈추지 못해 업데이트를 중단했습니다(코드 $R0).$\r$\nPC를 다시 시작한 뒤 다시 설치해 주세요." /SD IDOK
      SetErrorLevel $R0
      Abort
    ${EndIf}
  ${EndIf}
  Pop $R0
!macroend

; 설치 절 마지막 hook(파일 복사·설치 기록 뒤): 도우미 install로 서비스 등록·설정·다시 읽어 맞춰 보기·시작(NET-5c).
; 3010은 다시 시작 필요(중단 아님), 그 밖 0이 아니면 그 코드로 중단 — 도우미가 이번에 만든 등록은 스스로 되돌린다(D-I6).
!macro NSIS_HOOK_POSTINSTALL
  Push $R0
  ClearErrors
  ExecWait '"$INSTDIR\sumun-svc.exe" install' $R0
  ${If} ${Errors}
    StrCpy $R0 1
  ${EndIf}
  ${If} $R0 = 3010
    SetRebootFlag true
    SetErrorLevel 3010
  ${ElseIf} $R0 <> 0
    MessageBox MB_OK|MB_ICONSTOP "수집기 서비스를 등록하지 못했습니다(코드 $R0).$\r$\n앱은 설치됐지만 전체 연결 보기는 동작하지 않습니다. 다시 설치해 보세요." /SD IDOK
    SetErrorLevel $R0
    Abort
  ${EndIf}
  Pop $R0
!macroend
