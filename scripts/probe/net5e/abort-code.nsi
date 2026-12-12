; [NET-5e 실측] 조용한 설치에서 절 안 SetErrorLevel 뒤 Abort의 종료 코드, 그리고 32비트 NSIS에서 GetFinalPathNameByHandleW
; 실행: node scripts/probe/net5e/abort-code.mjs
Unicode true
!include LogicLib.nsh
OutFile "${OUT}"
RequestExecutionLevel user
SilentInstall silent
Section
!if "${MODE}" == "final"
    System::Call 'kernel32::CreateFileW(w "${P}", i 0, i 7, p 0, i 3, i 0x02000000, p 0) p .r1'
    System::Call 'kernel32::GetFinalPathNameByHandleW(p r1, w .r2, i 1024, i 0) i .r3'
    System::Call 'kernel32::CloseHandle(p r1)'
    FileOpen $4 "${LOG}" w
    FileWrite $4 "$3|$2"
    FileClose $4
!else
    SetErrorLevel ${CODE}
    Abort
!endif
SectionEnd
