// [SEC-6 검토] cmd.exe에서 npm을 치면 현재 폴더의 npm.cmd가 먼저 실행되는가(PowerShell은 현재 폴더를 찾지 않는다).
// 주의: Claude Code 셸은 NoDefaultCurrentDirectoryInExePath=1을 넣는다(사용자 레지스트리에는 없음) — 자식에서는 뺀다.
// 실행: node scripts/probe/sec6-review/g4-cmd-cwd.mjs   — 임시 폴더에서만, 끝나면 지운다
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const base = path.join(os.tmpdir(), 'sumun-sec6-review');
fs.mkdirSync(base, { recursive: true });
const root = fs.mkdtempSync(path.join(base, 'g4-'));
const run = (exe, args) => {
  try {
    return execFileSync(exe, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: (({ NoDefaultCurrentDirectoryInExePath: _, ...rest }) => ({ ...rest, npm_config_update_notifier: 'false' }))(process.env) }).trim();
  } catch (e) {
    return `${String(e.stdout).trim()} ${String(e.stderr).trim().slice(0, 120)} (종료 코드 ${e.status})`;
  }
};
try {
  fs.writeFileSync(path.join(root, 'npm.cmd'), '@echo PLANTED npm.cmd in cwd\r\n');
  console.log('E8 cmd.exe /c npm --version     :', run('C:\\Windows\\System32\\cmd.exe', ['/d', '/c', 'npm --version']));
  console.log('E8 powershell -c npm --version  :', run('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-Command', 'npm --version']));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  console.log('정리: 지움', root);
}
