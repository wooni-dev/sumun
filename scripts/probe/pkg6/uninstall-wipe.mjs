// [PKG-6] 실측(E691 — 사용자 확인 뒤): 실제 설치 → %LOCALAPPDATA%\sumun\webview 안에 바깥 임시 폴더(canary)로 가는 연결점을 만듦 →
// 사람이 제거 화면에서 "앱 데이터 삭제"를 골라 제거 → %LOCALAPPDATA%\sumun·dev.sumun.app 없음, 바깥 canary 그대로, 설치 폴더 없음.
// 설치·제거는 관리자 확인 창(UAC)이 뜬다 — 사람이 "예"를 누른다. 제거는 조용한 모드가 아니라 화면으로(체크박스를 사람이 고름).
// 주의: 제거 때 %LOCALAPPDATA%\sumun(설정·웹뷰 저장소)과 %LOCALAPPDATA%\dev.sumun.app이 실제로 지워진다. 시스템 프록시·인증서는 건드리지 않는다.
// 실행: node scripts/probe/pkg6/uninstall-wipe.mjs <설치 파일 경로>
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const setup = process.argv[2];
if (!setup || !existsSync(setup)) throw new Error(`설치 파일 없음: ${setup}`);
const PF = process.env.ProgramW6432 ?? process.env.ProgramFiles ?? 'C:\\Program Files';
const instDir = path.join(PF, 'sumun');
const exe = path.join(instDir, 'sumun.exe');
const userData = path.join(process.env.LOCALAPPDATA, 'sumun');
const tauriLocal = path.join(process.env.LOCALAPPDATA, 'dev.sumun.app');
const tauriRoaming = path.join(process.env.APPDATA, 'dev.sumun.app');
const list = (d) => (existsSync(d) ? readdirSync(d).sort() : null);
const runElevatedAware = (file, args) => {
  const a = args ? ` -ArgumentList '${args}'` : '';
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$p = Start-Process -FilePath '${file.replaceAll("'", "''")}'${a} -Wait -PassThru; exit $p.ExitCode`], { encoding: 'utf8' });
  return r.status;
};

const before = { installed: existsSync(exe), userData: list(userData), tauriLocal: list(tauriLocal), tauriRoaming: list(tauriRoaming) };
console.log(JSON.stringify({ step: '설치 전', ...before }));
if (before.installed) throw new Error('이미 설치돼 있음 — 실측 전 상태가 깨끗하지 않음');

const ic = runElevatedAware(setup, '/S');
console.log(JSON.stringify({ step: '설치 뒤', exitCode: ic, installed: existsSync(exe) }));
if (!existsSync(exe)) throw new Error('설치되지 않음');

// 바깥 canary와 연결점(같은 사용자 권한 — 낮은 권한 프로그램이 심는 모양)
const outside = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg6-canary-'));
writeFileSync(path.join(outside, 'canary.txt'), 'keep');
mkdirSync(path.join(userData, 'webview'), { recursive: true });
const link = path.join(userData, 'webview', 'pkg6-probe-link');
const j = spawnSync('cmd.exe', ['/c', 'mklink', '/J', link, outside], { encoding: 'utf8' });
console.log(JSON.stringify({ step: '연결점', ok: j.status === 0, link, outside }));
if (j.status !== 0) throw new Error(`mklink 실패: ${j.stdout}${j.stderr}`);

console.log('제거 화면이 뜨면 "앱 데이터 삭제"(Delete the application data)를 체크하고 제거를 누르세요.');
const un = path.join(instDir, 'uninstall.exe');
const uc = runElevatedAware(un, '');
for (let i = 0; i < 240 && existsSync(exe); i++) spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 500']);

const after = {
  exitCode: uc,
  installed: existsSync(exe),
  instDirLeft: existsSync(instDir),
  userDataLeft: list(userData),
  tauriLocalLeft: list(tauriLocal),
  tauriRoamingLeft: list(tauriRoaming),
  canary: list(outside),
};
console.log(JSON.stringify({ step: '제거 뒤', ...after }));
const ok = !after.installed && !after.instDirLeft && after.userDataLeft === null && after.tauriLocalLeft === null && JSON.stringify(after.canary) === JSON.stringify(['canary.txt']);
rmSync(outside, { recursive: true, force: true });
console.log(ok ? '결과: 모두 OK' : '결과: 확인 필요');
process.exit(ok ? 0 : 1);
