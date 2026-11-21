// [PKG-4] 실측(E681): installer/hooks.nsh의 NSIS_HOOK_PREUNINSTALL만 넣은 작은 실행 파일을 Tauri가 받아 둔 makensis로 컴파일하고
// 조용히(/S) 실행한다. 제거·삭제는 하지 않는다(POSTUNINSTALL은 넣지 않음). 실제 HKCU를 읽기만 한다.
// 실행: node scripts/probe/pkg4/nsis.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const makensis = path.join(process.env.LOCALAPPDATA ?? '', 'tauri', 'NSIS', 'makensis.exe');
if (!existsSync(makensis)) { console.log(`makensis 없음: ${makensis}`); process.exit(1); }
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg4-nsis-'));
const out = path.join(dir, 'preuninstall-sim.exe');
const nsi = path.join(dir, 'sim.nsi');
writeFileSync(nsi, [
  'Unicode true',
  '!include LogicLib.nsh',
  `OutFile "${out}"`,
  'RequestExecutionLevel user',
  'SilentInstall silent',
  'Var UpdateMode',
  'Var DeleteAppDataCheckboxState',
  `!include "${path.join(ROOT, 'installer', 'hooks.nsh')}"`,
  'Section',
  '  StrCpy $UpdateMode 0',
  '  StrCpy $DeleteAppDataCheckboxState 0',
  '  !insertmacro NSIS_HOOK_PREUNINSTALL',
  'SectionEnd',
  '',
].join('\r\n'), 'utf8');
const c = spawnSync(makensis, ['/V2', nsi], { encoding: 'utf8' });
const warnings = (c.stdout ?? '').split(/\r?\n/).filter((l) => /warning/i.test(l));
const compiled = c.status === 0 && existsSync(out);
let runCode = null;
let ms = null;
if (compiled) {
  const t = Date.now();
  const r = spawnSync(out, ['/S'], { timeout: 10000 });
  ms = Date.now() - t;
  runCode = r.status;
}
rmSync(dir, { recursive: true, force: true });
const res = { makensisExit: c.status, compiled, warnings, stderr: (c.stderr ?? '').trim().slice(0, 500), runCode, ms };
console.log(JSON.stringify(res, null, 1));
const okAll = compiled && runCode === 0 && ms < 10000;
console.log(okAll ? '결과: 모두 OK' : '결과: 다름 있음');
process.exit(okAll ? 0 : 1);
