# [NET-16 검토] Microsoft-Windows-Kernel-Network 매니페스트에서 이벤트별 칸(이름·InType)·키워드를 읽는다.
# 일반 권한, ETW 세션을 만들지 않음(TdhEnumerateManifestProviderEvents·TdhGetManifestEventInformation — 등록된 매니페스트만 읽음).
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net16-template.ps1
$src = @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Tdh16 {
  [DllImport("tdh.dll")] static extern int TdhEnumerateManifestProviderEvents(ref Guid p, IntPtr buf, ref int size);
  [DllImport("tdh.dll")] static extern int TdhGetManifestEventInformation(ref Guid p, IntPtr desc, IntPtr buf, ref int size);
  public static string Run(string g, int[] want) {
    var guid = new Guid(g);
    var sb = new StringBuilder();
    int size = 0;
    int r = TdhEnumerateManifestProviderEvents(ref guid, IntPtr.Zero, ref size);
    if (r != 122) return "enum_err=" + r;
    IntPtr buf = Marshal.AllocHGlobal(size);
    r = TdhEnumerateManifestProviderEvents(ref guid, buf, ref size);
    if (r != 0) return "enum_err2=" + r;
    int n = Marshal.ReadInt32(buf);
    // PROVIDER_EVENT_INFO { ULONG NumberOfEvents; ULONG Reserved; EVENT_DESCRIPTOR EventDescriptorsArray[]; } EVENT_DESCRIPTOR = 16 bytes
    for (int i = 0; i < n; i++) {
      IntPtr d = buf + 8 + i * 16;
      int id = Marshal.ReadInt16(d) & 0xffff;
      int ver = Marshal.ReadByte(d + 2);
      long kw = Marshal.ReadInt64(d + 8);
      if (Array.IndexOf(want, id) < 0) continue;
      int s2 = 0;
      int r2 = TdhGetManifestEventInformation(ref guid, d, IntPtr.Zero, ref s2);
      if (r2 != 122) { sb.AppendLine("id=" + id + " info_err=" + r2); continue; }
      IntPtr ib = Marshal.AllocHGlobal(s2);
      r2 = TdhGetManifestEventInformation(ref guid, d, ib, ref s2);
      if (r2 != 0) { sb.AppendLine("id=" + id + " info_err2=" + r2); continue; }
      // TRACE_EVENT_INFO: TopLevelPropertyCount at offset 0x58? compute: ProviderGuid16 EventGuid16 EventDescriptor16 DecodingSource4 ProviderNameOffset4 LevelNameOffset4 ChannelNameOffset4 KeywordsNameOffset4 TaskNameOffset4 OpcodeNameOffset4 EventMessageOffset4 ProviderMessageOffset4 BinaryXMLOffset4 BinaryXMLSize4 ActivityIDNameOffset4/EventNameOffset RelatedActivityIDNameOffset4/EventAttributesOffset PropertyCount4 TopLevelPropertyCount4 Flags4 EventPropertyInfoArray
      int propCount = Marshal.ReadInt32(ib + 48 + 4 * 13);
      int top = Marshal.ReadInt32(ib + 48 + 4 * 14);
      var names = new StringBuilder();
      for (int j = 0; j < top; j++) {
        IntPtr e = ib + 48 + 4 * 16 + j * 24; // EVENT_PROPERTY_INFO = 24 bytes
        int flags = Marshal.ReadInt32(e);
        int nameOff = Marshal.ReadInt32(e + 4);
        int inType = Marshal.ReadInt16(e + 8) & 0xffff;
        string name = Marshal.PtrToStringUni(ib + nameOff);
        names.Append(name + ":" + inType + (flags != 0 ? ("/f" + flags) : "") + " ");
      }
      sb.AppendLine("id=" + id + " ver=" + ver + " kw=0x" + kw.ToString("x") + " props=" + propCount + " top=" + top + " | " + names.ToString().Trim());
      Marshal.FreeHGlobal(ib);
    }
    Marshal.FreeHGlobal(buf);
    return sb.ToString();
  }
}
"@
Add-Type -TypeDefinition $src
[Tdh16]::Run("7dd42a49-5329-4832-8dfd-43d979153a88", @(10,11,12,13,14,15,16,17,18,26,27,28,29,30,31,32,34,42,43,49,58,59))
