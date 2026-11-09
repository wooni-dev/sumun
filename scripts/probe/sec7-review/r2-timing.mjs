// [SEC-7 검토] 종료 때 읽기에 걸리는 시간(읽기만). 종료 제한은 지금 2초(src/index.ts SIGINT).
//   node scripts/probe/sec7-review/r2-timing.mjs
// reg.exe(사용자 Root 인증서, Internet Settings), PowerShell(컴퓨터 Root 지문 — winstore.machineRootThumbprints와 같은 명령)을 각각 5번.
import { execFile } from 'node:child_process';
const SYS = 'C:\\Windows\\System32';
const time = (exe, args) =>
  new Promise((r) => {
    const t = process.hrtime.bigint();
    execFile(exe, args, { encoding: 'latin1', windowsHide: true, timeout: 20000, maxBuffer: 64 * 1024 * 1024 }, (err, out) =>
      r({ ms: Number(process.hrtime.bigint() - t) / 1e6, code: err ? err.code : 0, bytes: String(out ?? '').length }),
    );
  });
const cases = [
  ['reg Internet Settings', `${SYS}\\reg.exe`, ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings']],
  ['reg HKCU Root Blob(/s)', `${SYS}\\reg.exe`, ['query', 'HKCU\\Software\\Microsoft\\SystemCertificates\\Root\\Certificates', '/s', '/v', 'Blob']],
  ['reg HKLM Root Blob(/s, 크기 비교용)', `${SYS}\\reg.exe`, ['query', 'HKLM\\Software\\Microsoft\\SystemCertificates\\Root\\Certificates', '/s', '/v', 'Blob']],
  ['powershell 컴퓨터 Root 지문', `${SYS}\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', 'Get-ChildItem Cert:\\LocalMachine\\Root | ForEach-Object { $_.Thumbprint }']],
];
for (const [name, exe, args] of cases) {
  const xs = [];
  let last;
  for (let i = 0; i < 5; i++) xs.push((last = await time(exe, args)).ms);
  xs.sort((a, b) => a - b);
  console.log(`${name}: 종료 ${last.code}, 출력 ${last.bytes}B, ms 최소 ${xs[0].toFixed(0)} / 중간 ${xs[2].toFixed(0)} / 최대 ${xs[4].toFixed(0)}`);
}
