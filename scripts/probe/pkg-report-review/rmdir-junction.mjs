// [PKG 검토] installer/hooks.nsh의 `RMDir /r "$LOCALAPPDATA\sumun"`이 연결점(junction)을 따라가 바깥 파일을 지우는가.
// 제거기는 perMachine이라 관리자로 돈다. 같은 사용자의 낮은 권한 프로그램이 %LOCALAPPDATA%\sumun(또는 그 안)을
// 다른 폴더로 가는 연결점으로 바꿔 두면 관리자 삭제가 그 폴더로 번질 수 있는지 본다.
// 실제 설치기·제거기는 실행하지 않는다. 같은 NSIS(Tauri가 받은 makensis)로 RMDir /r 한 줄짜리 exe를 임시 폴더에 만들어
// 일반 권한으로, 임시 폴더 안에서만 돌린다.
// 사용: node scripts/probe/pkg-report-review/rmdir-junction.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const makensis = path.join(process.env.LOCALAPPDATA, 'tauri', 'NSIS', 'makensis.exe');
if (!existsSync(makensis)) { console.log(`makensis 없음: ${makensis}`); process.exit(2); }
const ver = spawnSync(makensis, ['/VERSION'], { encoding: 'utf8' }).stdout.trim();

const T = mkdtempSync(path.join(os.tmpdir(), 'sumun-review-rmdir-'));
const junction = (link, target) => spawnSync('cmd.exe', ['/c', 'mklink', '/J', link, target], { encoding: 'utf8' });

function scenario(name, setup) {
  const base = path.join(T, name);
  const outside = path.join(base, 'outside');
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(outside, 'canary.txt'), 'keep');
  const del = setup(base, outside);
  const nsi = path.join(base, 'rm.nsi');
  const exe = path.join(base, 'rm.exe');
  writeFileSync(nsi, `Unicode true\nOutFile "${exe}"\nRequestExecutionLevel user\nSilentInstall silent\nSection\n  RMDir /r "${del}"\nSectionEnd\n`, 'utf8');
  const c = spawnSync(makensis, ['/V1', nsi], { encoding: 'utf8' });
  if (c.status !== 0) return `${name}: makensis 실패 ${c.status} ${c.stdout}${c.stderr}`;
  const r = spawnSync(exe, [], { encoding: 'utf8', timeout: 30000 });
  return `${name}: rm.exe 종료 ${r.status}, 지울 경로 남음=${existsSync(del)}, 바깥 canary 남음=${existsSync(path.join(outside, 'canary.txt'))}, 바깥 목록=${JSON.stringify(readdirSync(outside))}`;
}

try {
  console.log(`makensis ${ver}`);
  // ① 지울 폴더 자체가 연결점: sumun -> outside
  console.log(scenario('top', (base, outside) => {
    const del = path.join(base, 'sumun');
    const j = junction(del, outside);
    if (j.status !== 0) throw new Error(`mklink 실패: ${j.stdout}${j.stderr}`);
    return del;
  }));
  // ② 지울 폴더 안의 하위 폴더가 연결점: sumun\webview -> outside
  console.log(scenario('nested', (base, outside) => {
    const del = path.join(base, 'sumun');
    mkdirSync(del);
    writeFileSync(path.join(del, 'settings.json'), '{}');
    const j = junction(path.join(del, 'webview'), outside);
    if (j.status !== 0) throw new Error(`mklink 실패: ${j.stdout}${j.stderr}`);
    return del;
  }));
} finally {
  rmSync(T, { recursive: true, force: true });
}
