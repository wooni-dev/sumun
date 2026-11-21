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
