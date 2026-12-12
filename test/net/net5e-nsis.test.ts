// [NET-5e] 새 동작(실제 NSIS): installer/hooks.nsh의 설치기 연결을 Tauri가 받아 둔 makensis로 시험 설치기·제거기에 넣어
// %TEMP% 안에서 일반 권한으로 돌린다(PKG-6 방식, 사례 docs/ai/net5-cases.md I1~I5·I15·I18·I20, 결정 D-I5·D-I13·D-I17·D-I18).
// - 기본 폴더는 컴파일 때 정의 SUMUN_TEST_PFDIR(시험 "Program Files")로 바꾼다 — 실행 때 입력으로는 바뀌지 않는다(net5e-static s3).
// - 가짜 등록 도우미(sumun-svc.exe)와 표식 도구(sc.exe 등)는 같은 makensis로 만든 작은 exe로, 이름·인자를 기록 파일에 덧붙인다.
// - 시험 설치기는 Tauri 템플릿 차례(P8)를 흉내 낸다: SetOutPath → PREINSTALL → 복사("copy" 기록) → POSTINSTALL,
//   제거기는 PREUNINSTALL → 지우기("delete" 기록). 실제 서비스·HKLM·Program Files는 만지지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const makensis = path.join(process.env.LOCALAPPDATA ?? '', 'tauri', 'NSIS', 'makensis.exe');
const HOOKS = path.join(ROOT, 'installer', 'hooks.nsh');
const TOOLS = ['sc.exe', 'cmd.exe', 'powershell.exe', 'reg.exe', 'taskkill.exe', 'logman.exe', 'icacls.exe', 'net.exe'];
const junction = (link, target) => spawnSync('cmd.exe', ['/c', 'mklink', '/J', link, target], { encoding: 'utf8' });

let seq = 0;
function compile(dir, lines) {
  const nsi = path.join(dir, `c${++seq}.nsi`);
  writeFileSync(nsi, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
  const c = spawnSync(makensis, ['/V1', nsi], { encoding: 'utf8' });
  assert.equal(c.status, 0, `makensis 컴파일 0: ${((c.stdout ?? '') + (c.stderr ?? '')).slice(-700)}`);
}

// 이름·인자를 log에 덧붙이고 동사별 종료 코드로 끝나는 exe
function fakeExe(dir, file, name, log, codes = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  const lines = [
    'Unicode true', '!include LogicLib.nsh', '!include FileFunc.nsh',
    `OutFile "${file}"`, 'RequestExecutionLevel user', 'SilentInstall silent',
    'Section',
    '  ${GetParameters} $0',
    `  FileOpen $1 "${log}" a`, '  FileSeek $1 0 END', `  FileWrite $1 "${name} $0$\\r$\\n"`, '  FileClose $1',
  ];
  for (const [verb, code] of Object.entries(codes)) lines.push(`  \${If} $0 == "${verb}"`, `    SetErrorLevel ${code}`, '  ${EndIf}');
  lines.push('SectionEnd');
  compile(dir, lines);
}

// 시험 설치기(mode install) 또는 제거기만 쓰는 exe(mode mkun — 실행하면 unOut에 제거기를 씀)
function harness(dir, { exe, log, pf, mode = 'install', unOut = '', bareTool = false }) {
  const L = (what) => [`  FileOpen $9 "${log}" a`, '  FileSeek $9 0 END', `  FileWrite $9 "${what}$\\r$\\n"`, '  FileClose $9'];
  const lines = [
    'Unicode true', '!include LogicLib.nsh', '!include FileFunc.nsh',
    `OutFile "${exe}"`, 'RequestExecutionLevel user', 'SilentInstall silent',
    'Var UpdateMode', 'Var DeleteAppDataCheckboxState',
    '!define BUNDLEID "dev.sumun.app.net5e-test"', '!define MANUKEY "Software\\sumun-net5e-test"', '!define MANUPRODUCTKEY "Software\\sumun-net5e-test\\sumun"',
    ...(pf ? [`!define SUMUN_TEST_PFDIR "${pf}"`] : []),
    `!include "${HOOKS}"`,
    `InstallDir "${pf ?? 'C:\\nowhere'}\\sumun"`,
    'Function un.onInit', '  StrCpy $UpdateMode 0', '  ${GetOptions} $CMDLINE "/UPDATE" $0', '  ${IfNot} ${Errors}', '    StrCpy $UpdateMode 1', '  ${EndIf}', 'FunctionEnd',
    'Section',
  ];
  if (mode === 'mkun') lines.push(`  WriteUninstaller "${unOut}"`);
  else {
    lines.push('  SetOutPath $INSTDIR');
    if (bareTool) lines.push("  ExecWait 'sc.exe query sumun-net5e' $0");
    lines.push('  !insertmacro NSIS_HOOK_PREINSTALL', ...L('copy'), '  !insertmacro NSIS_HOOK_POSTINSTALL');
  }
  lines.push('SectionEnd', 'Section Uninstall', '  !insertmacro NSIS_HOOK_PREUNINSTALL', ...L('delete'), 'SectionEnd');
  compile(dir, lines);
}

const readLog = (log) => (existsSync(log) ? readFileSync(log, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : []);
const toolLines = (lines) => lines.filter((l) => TOOLS.some((t) => l.startsWith(`${t} `) || l === t));
const svcLines = (lines) => lines.filter((l) => !TOOLS.some((t) => l.startsWith(`${t} `) || l === t));

// 시험 한 벌: <T>\pf(기본 폴더 부모), <T>\dl(설치기 자리 — 표식 도구), <T>\cwd(현재 폴더 — 표식 도구)
function world() {
  const T = mkdtempSync(path.join(os.tmpdir(), 'sumun-net5e-'));
  const w = { T, pf: path.join(T, 'pf'), dl: path.join(T, 'dl'), cwd: path.join(T, 'cwd'), log: path.join(T, 'log.txt'), work: path.join(T, 'work') };
  for (const d of [w.pf, w.dl, w.cwd, w.work]) mkdirSync(d, { recursive: true });
  w.inst = path.join(w.pf, 'sumun');
  for (const t of TOOLS) {
    fakeExe(w.work, path.join(w.dl, t), t, w.log);
    copyFileSync(path.join(w.dl, t), path.join(w.cwd, t));
  }
  return w;
}
const done = (w) => rmSync(w.T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

function install(w, args = [], opts = {}) {
  const exe = path.join(w.dl, `setup${++seq}.exe`);
  harness(w.work, { exe, log: w.log, pf: w.pf, ...opts });
  rmSync(w.log, { force: true });
  const r = spawnSync(exe, ['/S', ...args], { cwd: w.cwd, timeout: 60000 });
  return { code: r.status ?? r.error?.code, lines: readLog(w.log) };
}

function uninstall(w, where, args = []) {
  mkdirSync(where, { recursive: true });
  const un = path.join(where, 'uninstall.exe');
  const mk = path.join(w.work, `mkun${++seq}.exe`);
  harness(w.work, { exe: mk, log: w.log, pf: w.pf, mode: 'mkun', unOut: un });
  assert.equal(spawnSync(mk, ['/S'], { timeout: 30000 }).status, 0, '제거기 만들기');
  for (const t of TOOLS) copyFileSync(path.join(w.dl, t), path.join(where, t));
  rmSync(w.log, { force: true });
  const r = spawnSync(un, ['/S', ...args, `_?=${where}`], { cwd: w.cwd, timeout: 60000 });
  return { code: r.status ?? r.error?.code, lines: readLog(w.log) };
}

const helper = (w, dir, codes = {}) => fakeExe(w.work, path.join(dir, 'sumun-svc.exe'), 'svc', w.log, codes);

test('n1 I2·I4·I5·D-I5: 폴더 판정 — 기본 폴더의 다른 표기는 모두 허용, 다른 곳·정션·UNC·빈 값은 거부', () => {
  assert.ok(existsSync(makensis), `makensis 있음: ${makensis}`);
  const w = world();
  try {
    mkdirSync(w.inst);
    mkdirSync(path.join(w.T, 'x', 'sumun'), { recursive: true });
    mkdirSync(path.join(w.inst, 'sub'));
    // 기본 폴더 자리가 바깥을 가리키는 정션인 세계
    const J = path.join(w.T, 'j');
    mkdirSync(path.join(J, 'pf'), { recursive: true });
    mkdirSync(path.join(J, 'evil'));
    assert.equal(junction(path.join(J, 'pf', 'sumun'), path.join(J, 'evil')).status, 0, 'mklink /J');
    // 기본 폴더가 아직 없는 세계
    const N = path.join(w.T, 'n');
    mkdirSync(path.join(N, 'pf'), { recursive: true });

    const judge = (pf, cases) => {
      const exe = path.join(w.work, `judge${++seq}.exe`);
      const log = path.join(w.work, `judge${seq}.txt`);
      const lines = [
        'Unicode true', '!include LogicLib.nsh', `OutFile "${exe}"`, 'RequestExecutionLevel user', 'SilentInstall silent',
        'Var UpdateMode', 'Var DeleteAppDataCheckboxState',
        '!define BUNDLEID "dev.sumun.app.net5e-test"', '!define MANUKEY "Software\\sumun-net5e-test"', '!define MANUPRODUCTKEY "Software\\sumun-net5e-test\\sumun"',
        ...(pf ? [`!define SUMUN_TEST_PFDIR "${pf}"`] : []),
        `!include "${HOOKS}"`, 'Section', `  FileOpen $9 "${log}" w`,
      ];
      cases.forEach(([input], i) => lines.push(`  Push "${input}"`, '  Call SumunDirOk', '  Pop $0', `  FileWrite $9 "${i}=$0$\\r$\\n"`));
      lines.push('  FileClose $9', 'SectionEnd');
      compile(w.work, lines);
      assert.equal(spawnSync(exe, ['/S'], { timeout: 30000 }).status, 0, '판정 exe 종료 0');
      const got = Object.fromEntries(readLog(log).map((l) => l.split('=')));
      cases.forEach(([input, want], i) => assert.equal(got[i], want ? '1' : '0', `${pf ?? 'HKLM ProgramFilesDir'} 기준 ${JSON.stringify(input.replace(w.T, '<T>'))} → ${want ? '허용' : '거부'}`));
    };

    const pf = w.pf;
    judge(pf, [
      [w.inst, true],
      [path.join(w.T, 'PF', 'SUMUN'), true],
      [`${w.inst}\\.`, true],
      [`${w.inst}.`, true],
      [`${w.inst}\\`, true],
      [`\\\\?\\${w.inst}`, true],
      [`${pf}\\..\\pf\\sumun`, true],
      [`${pf}\\..\\x\\sumun`, false],
      [`${w.inst}\\..\\..\\x`, false],
      [path.join(w.T, 'other'), false],
      [`${w.inst}x`, false],
      [path.join(w.inst, 'sub'), false],
      [`\\\\?\\UNC\\localhost\\${w.inst.replace(':', '$')}`, false],
      ['', false],
      ['sumun', false],
    ]);
    judge(path.join(N, 'pf'), [
      [path.join(N, 'pf', 'sumun'), true],
      [`${path.join(N, 'pf', 'SUMUN')}.`, true],
      [`${path.join(N, 'pf', 'sumun')}\\`, true],
      [path.join(N, 'pf', 'nope', 'sumun'), false],
    ]);
    judge(path.join(J, 'pf'), [
      [path.join(J, 'pf', 'sumun'), false],
      [path.join(J, 'evil'), false],
    ]);
    // 정의 없음 = 실제 HKLM ProgramFilesDir(64비트 보기). 이 PC의 짧은 이름 C:\PROGRA~1(P11)
    judge(null, [
      ['C:\\PROGRA~1\\sumun', true],
      ['c:\\program files\\SUMUN', true],
      ['C:\\Program Files (x86)\\sumun', false],
      [w.inst, false],
    ]);
  } finally {
    done(w);
  }
});

test('n2 I15·D-I18: 새 설치 — 복사 뒤 도우미 install 한 번, 설치기 폴더·현재 폴더의 표식 도구는 안 돎(긍정 전제: 이름만 쓴 호출은 표식이 잡힘)', () => {
  const w = world();
  try {
    mkdirSync(w.inst);
    helper(w, w.inst);
    const r = install(w);
    assert.deepEqual(svcLines(r.lines), ['copy', 'svc install'], `기록: ${JSON.stringify(r.lines)}`);
    assert.equal(r.code, 0, '종료 0');
    assert.deepEqual(toolLines(r.lines), [], '표식 도구 기록 0');
    const bare = install(w, [], { bareTool: true });
    assert.ok(toolLines(bare.lines).length >= 1, `긍정 전제: 이름만 쓴 sc.exe는 설치기 폴더의 표식이 돎: ${JSON.stringify(bare.lines)}`);
  } finally {
    done(w);
  }
});

test('n3 I20·D-I17: 업데이트(수집기 있음) — 멈춤이 복사보다 먼저, 등록은 복사 뒤', () => {
  const w = world();
  try {
    mkdirSync(w.inst);
    writeFileSync(path.join(w.inst, 'sumun-collector.exe'), 'old');
    helper(w, w.inst);
    const r = install(w, ['/UPDATE']);
    assert.deepEqual(svcLines(r.lines), ['svc stop', 'copy', 'svc install'], `기록: ${JSON.stringify(r.lines)}`);
    assert.equal(r.code, 0, '종료 0');
    assert.deepEqual(toolLines(r.lines), [], '표식 도구 기록 0');
  } finally {
    done(w);
  }
});

test('n4·n5 I20·D-I17: 멈춤 실패·도우미 없음이면 복사 0, 종료 코드 ≠0', () => {
  const w = world();
  try {
    mkdirSync(w.inst);
    writeFileSync(path.join(w.inst, 'sumun-collector.exe'), 'old');
    helper(w, w.inst, { stop: 1 });
    const a = install(w);
    assert.deepEqual(svcLines(a.lines), ['svc stop'], `stop 1 → 복사·install 0: ${JSON.stringify(a.lines)}`);
    assert.equal(a.code, 1, 'stop 1 → 종료 1');
    rmSync(path.join(w.inst, 'sumun-svc.exe'));
    const b = install(w);
    assert.deepEqual(svcLines(b.lines), [], `수집기 있고 도우미 없음 → 아무것도 안 함: ${JSON.stringify(b.lines)}`);
    assert.equal(b.code, 1, '도우미 없음 → 종료 1');
  } finally {
    done(w);
  }
});

test('n6 D-I17: 도우미 install 실패는 그 종료 코드, 3010은 다시 시작 필요로 3010', () => {
  const w = world();
  try {
    mkdirSync(w.inst);
    helper(w, w.inst, { install: 1 });
    const a = install(w);
    assert.deepEqual(svcLines(a.lines), ['copy', 'svc install'], `기록: ${JSON.stringify(a.lines)}`);
    assert.equal(a.code, 1, 'install 1 → 종료 1');
    helper(w, w.inst, { install: 3010 });
    const b = install(w);
    assert.deepEqual(svcLines(b.lines), ['copy', 'svc install'], `기록: ${JSON.stringify(b.lines)}`);
    assert.equal(b.code, 3010, 'install 3010 → 종료 3010');
  } finally {
    done(w);
  }
});

test('n7 I1·I4·D-I5: 기본 폴더가 아닌 /D= 설치(업데이트 표시 포함)는 복사·도우미 0, 종료 3 — 그 폴더에 심은 sumun-svc.exe도 안 돎', () => {
  const w = world();
  try {
    const other = path.join(w.T, 'other');
    mkdirSync(other);
    writeFileSync(path.join(other, 'sumun-collector.exe'), 'old');
    helper(w, other);
    for (const args of [[`/D=${other}`], ['/UPDATE', `/D=${other}`], [`/D=${w.inst}\\..\\..\\other`]]) {
      const r = install(w, args);
      assert.deepEqual(r.lines, [], `${JSON.stringify(args.map((a) => a.replace(w.T, '<T>')))} → 기록 0: ${JSON.stringify(r.lines)}`);
      assert.equal(r.code, 3, `${JSON.stringify(args.map((a) => a.replace(w.T, '<T>')))} → 종료 3`);
    }
  } finally {
    done(w);
  }
});

test('n8 I18·D-I13·D-I17: 제거 — 지우기 전에 도우미 uninstall(업데이트 표시와 상관없이), 실패면 지우기 0, 다른 폴더의 제거기는 그 폴더 도우미를 안 부름', () => {
  const w = world();
  try {
    helper(w, w.inst);
    const a = uninstall(w, w.inst);
    assert.deepEqual(svcLines(a.lines), ['svc uninstall', 'delete'], `제자리 제거: ${JSON.stringify(a.lines)}`);
    assert.equal(a.code, 0, '종료 0');
    assert.deepEqual(toolLines(a.lines), [], '표식 도구 기록 0');
    const b = uninstall(w, w.inst, ['/UPDATE']);
    assert.deepEqual(svcLines(b.lines), ['svc uninstall', 'delete'], `/UPDATE도 같음(D-I13 (가)): ${JSON.stringify(b.lines)}`);
    helper(w, w.inst, { uninstall: 1 });
    const c = uninstall(w, w.inst);
    assert.deepEqual(svcLines(c.lines), ['svc uninstall'], `uninstall 1 → 지우기 0: ${JSON.stringify(c.lines)}`);
    assert.equal(c.code, 1, 'uninstall 1 → 종료 1');
    helper(w, w.inst, { uninstall: 3010 });
    const d = uninstall(w, w.inst);
    assert.deepEqual(svcLines(d.lines), ['svc uninstall', 'delete'], `uninstall 3010 → 지우기 계속: ${JSON.stringify(d.lines)}`);
    assert.equal(d.code, 3010, 'uninstall 3010 → 종료 3010');
    rmSync(path.join(w.inst, 'sumun-svc.exe'));
    const e = uninstall(w, w.inst);
    assert.deepEqual(svcLines(e.lines), ['delete'], `도우미 없음 → 지우기만: ${JSON.stringify(e.lines)}`);
    const copy = path.join(w.T, 'copied');
    helper(w, copy);
    const f = uninstall(w, copy);
    assert.deepEqual(svcLines(f.lines), ['delete'], `다른 폴더로 복사한 제거기 → 그 폴더 sumun-svc.exe 안 돎: ${JSON.stringify(f.lines)}`);
    assert.deepEqual(toolLines(f.lines), [], '표식 도구 기록 0');
  } finally {
    done(w);
  }
});
