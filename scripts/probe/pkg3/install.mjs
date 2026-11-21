// [PKG-3] 실측(E675·E676 — 사용자 확인 2026-11-21 "둘 다 진행"): 설치 파일의 exe가 릴리스(GUI 하위 시스템)인지,
// 조용한 설치(/S) → Program Files·시작 메뉴·제거 정보, 조용한 제거(/S) → 모두 없어지고 %LOCALAPPDATA%\sumun은 그대로인지 본다.
// 설치·제거는 관리자 확인 창(UAC)이 뜬다 — 사람이 "예"를 누른다. 시스템 프록시·인증서는 건드리지 않는다.
// 실행: node scripts/probe/pkg3/install.mjs <설치 파일 경로>
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const setup = process.argv[2];
if (!setup || !existsSync(setup)) throw new Error(`설치 파일 없음: ${setup}`);
const PF = process.env.ProgramW6432 ?? process.env.ProgramFiles ?? 'C:\\Program Files';
const instDir = path.join(PF, 'sumun');
const exe = path.join(instDir, 'sumun.exe');
const startMenu = path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
const userData = path.join(process.env.LOCALAPPDATA, 'sumun');

// PE 하위 시스템: 2 = GUI(콘솔 창 없음 — 릴리스 windows_subsystem), 3 = 콘솔
function subsystem(f) {
  const b = readFileSync(f);
  const pe = b.readUInt32LE(0x3c);
  return b.readUInt16LE(pe + 4 + 20 + 68);
}
const shortcuts = () => {
  const out = [];
  for (const e of readdirSync(startMenu, { withFileTypes: true })) {
    if (/sumun/i.test(e.name)) out.push(e.name);
  }
  return out;
};
const uninstallKeys = () => spawnSync('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'sumun', '/d'], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter((l) => l.startsWith('HKEY_')).length;
const snapshot = (d) => (existsSync(d) ? readdirSync(d).sort().map((n) => `${n}:${statSync(path.join(d, n)).mtimeMs}`) : null);
// 관리자 확인이 필요한 exe는 PowerShell Start-Process로(-Wait), 종료 코드를 돌려받는다
const runElevatedAware = (file, args) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$p = Start-Process -FilePath '${file.replaceAll("'", "''")}' -ArgumentList '${args}' -Wait -PassThru; exit $p.ExitCode`], { encoding: 'utf8' });
  return r.status;
};

const before = { installed: existsSync(exe), shortcuts: shortcuts(), uninstallKeys: uninstallKeys(), userData: snapshot(userData) };
console.log(JSON.stringify({ step: '설치 전', setupSize: statSync(setup).size, ...before }));
if (before.installed) throw new Error('이미 설치돼 있음 — 실측 전 상태가 깨끗하지 않음');

const ic = runElevatedAware(setup, '/S');
const after = { exitCode: ic, installed: existsSync(exe), subsystem: existsSync(exe) ? subsystem(exe) : null, shortcuts: shortcuts(), uninstallKeys: uninstallKeys(), instDirIsNotUserData: instDir.toLowerCase() !== userData.toLowerCase() };
console.log(JSON.stringify({ step: '설치 뒤', instDir, ...after }));

const un = path.join(instDir, 'uninstall.exe');
const uc = existsSync(un) ? runElevatedAware(un, '/S') : null;
// NSIS 제거기는 자기 복사본을 띄우고 먼저 끝날 수 있다 — 설치 폴더가 사라질 때까지 기다린다
for (let i = 0; i < 60 && existsSync(exe); i++) spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 500']);
const removed = { exitCode: uc, installed: existsSync(exe), instDirLeft: existsSync(instDir), shortcuts: shortcuts(), uninstallKeys: uninstallKeys(), userDataSame: JSON.stringify(snapshot(userData)) === JSON.stringify(before.userData) };
console.log(JSON.stringify({ step: '제거 뒤', ...removed }));

const ok = ic === 0 && after.installed && after.subsystem === 2 && after.shortcuts.length > 0 && after.uninstallKeys > 0 && after.instDirIsNotUserData
  && !removed.installed && removed.shortcuts.length === 0 && removed.uninstallKeys === 0 && removed.userDataSame;
console.log(ok ? '결과: 모두 OK' : '결과: 확인 필요');
process.exit(ok ? 0 : 1);
