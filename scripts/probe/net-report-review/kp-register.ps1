# NET 검토(새 컨텍스트) — 일반 권한. Kernel-Process·Kernel-Network·DNS-Client 공급자 GUID를 사용자 모드에서 등록(EventRegister)할 수 있는지만 본다.
# 등록만 하고 바로 해제한다. 이벤트는 쓰지 않는다(켜진 세션이 없으면 어차피 아무 데도 가지 않음). 파일·레지스트리 변경 없음.
# 목적: 수집기 owner.rs/route.rs는 Kernel-Process 시작 이벤트(ProcessID·SessionID 칸)를 머리 PID 확인 없이 믿는다.
#       일반 사용자가 이 GUID로 등록·쓰기가 되면 남의 PID를 자기 세션으로 배우게 할 수 있는지(계정 거르기 우회) 판단 근거.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probe/net-report-review/kp-register.ps1
Add-Type -AssemblyName System.Core
$list = [ordered]@{
  'Kernel-Process' = [Guid]'22FB2CD6-0E7B-422B-A0C7-2FAD1FD0E716'
  'Kernel-Network' = [Guid]'7DD42A49-5329-4832-8DFD-43D979153A88'
  'DNS-Client'     = [Guid]'1C95126E-7EEA-49A9-A3FE-A378B03DDB4D'
}
foreach ($k in $list.Keys) {
  try {
    $p = New-Object System.Diagnostics.Eventing.EventProvider $list[$k]
    "$k register=ok enabled_now=$($p.IsEnabled())"
    $p.Dispose()
  } catch {
    $m = if ($_.Exception.InnerException) { $_.Exception.InnerException.Message } else { $_.Exception.Message }
    "$k register=fail error=$m"
  }
}
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$admin = (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
"elevated=$admin"
