// [NET-5e] 새 동작(정적·빌드 결과): 설치기 hook의 도구 실행·환경·레지스트리 보기, 판정 차례, 시험 정의가 묶음에서 열리지 않음,
// 묶음에 들어가는 수집기 릴리스에 디버그 세션 이름 글자 0(사례 docs/ai/net5-cases.md I14·I15·I16·I17·I18·I30, 결정 D-I13·D-I18).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const read = (f) => (existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), 'utf8') : '');
// 주석 줄(;·#로 시작)을 뺀 hook 본문
const code = () => read('installer/hooks.nsh').split(/\r?\n/).filter((l) => !/^\s*[;#]/.test(l)).join('\n');
const macro = (src, name) => src.match(new RegExp(`!macro ${name}\\b([\\s\\S]*?)!macroend`))?.[1] ?? '';
const fn = (src, name) => src.match(new RegExp(`Function ${name.replace(/[.${}]/g, '\\$&')}\\b([\\s\\S]*?)FunctionEnd`))?.[1] ?? '';

test('s1 I14·I15·I16·I17·D-I18: hook의 바깥 실행은 모두 "$INSTDIR\\sumun-svc.exe", 셸·환경 변수·임시 폴더·레지스트리 쓰기 0', () => {
  const src = code();
  assert.ok(src.includes('NSIS_HOOK_PREUNINSTALL'), '긍정 전제: hook 파일을 읽음');
  const execs = [...src.matchAll(/^\s*(ExecWait|Exec|ExecShell|ExecShellWait|nsExec::\w+|ExecDos::\w+)\s+(.*)$/gm)];
  assert.ok(execs.filter((m) => m[1] === 'ExecWait').length >= 3, `긍정 전제: ExecWait ≥3(stop·install·uninstall): ${execs.length}`);
  for (const m of execs) assert.match(m[2], /^'"\$INSTDIR\\sumun-svc\.exe" (stop|install|uninstall)'/, `실행 파일 자리는 "$INSTDIR\\sumun-svc.exe"만: ${m[0].trim()}`);
  assert.equal(/CreateProcess|ShellExecute|WinExec/i.test(src), false, 'System::Call로 프로세스 만들기 0');
  assert.equal(/\b(powershell|pwsh|cmd|wscript|cscript|mshta|rundll32)\b/i.test(src), false, '셸·스크립트 호스트 0');
  assert.equal(/ReadEnvStr|ExpandEnvStrings|%[A-Za-z_]+%/.test(src), false, '환경 변수로 만든 경로 0');
  assert.equal(/\$TEMP|\$PLUGINSDIR|CopyFiles/i.test(src), false, '임시 폴더 복사·실행 0');
  assert.equal(/WriteReg/i.test(src), false, '레지스트리 쓰기 0(I14)');
  const pfd = src.indexOf('"ProgramFilesDir"');
  assert.ok(pfd >= 0, 'HKLM ProgramFilesDir를 읽음(환경 변수 대신 — I16)');
  assert.match(src.slice(0, pfd).split('\n').slice(-4).join('\n'), /SetRegView 64/, `ProgramFilesDir 읽기 바로 앞 SetRegView 64: ${src.slice(Math.max(0, pfd - 200), pfd)}`);
  assert.match(src.slice(pfd - 120, pfd), /ReadRegStr \$\w+ HKLM "SOFTWARE\\Microsoft\\Windows\\CurrentVersion"/, 'HKLM에서 읽음');
});

test('s2 I1·I4·I5·I18·D-I13: 창·설치 절·제거 절 모두 실행 전에 판정 함수를 부르고, 제거 hook의 도우미 호출은 업데이트 조건 밖', () => {
  const src = code();
  const ver = fn(src, '.onVerifyInstDir');
  assert.match(ver, /Call SumunDirOk/, '.onVerifyInstDir가 SumunDirOk를 부름');
  assert.match(ver, /Abort/, '판정 실패면 Abort(다음 단추 막기)');
  const pre = macro(src, 'NSIS_HOOK_PREINSTALL');
  const pc = pre.indexOf('Call SumunDirOk');
  assert.ok(pc >= 0, 'PREINSTALL이 SumunDirOk를 부름');
  assert.ok(pre.indexOf('ExecWait') > pc, 'PREINSTALL 판정이 stop 실행보다 먼저');
  assert.match(pre.slice(pc), /SetErrorLevel 3/, '판정 실패 종료 코드 3(D-I17)');
  const post = macro(src, 'NSIS_HOOK_POSTINSTALL');
  assert.match(post, /ExecWait '"\$INSTDIR\\sumun-svc\.exe" install'/, 'POSTINSTALL이 install');
  const un = macro(src, 'NSIS_HOOK_PREUNINSTALL');
  const uc = un.indexOf('Call un.SumunDirOk');
  const ue = un.indexOf('sumun-svc.exe" uninstall');
  assert.ok(uc >= 0 && ue > uc, `제거 hook이 un.SumunDirOk 판정 뒤 uninstall: ${uc}, ${ue}`);
  const firstUpd = un.indexOf('$UpdateMode');
  assert.ok(firstUpd > ue, `uninstall 호출이 $UpdateMode 조건보다 앞(업데이트 표시와 상관없이): ${ue}, ${firstUpd}`);
  assert.match(src, /!insertmacro SUMUN_DIR_FUNC ""/, '설치기용 판정 함수');
  assert.match(src, /!insertmacro SUMUN_DIR_FUNC "un\."/, '제거기용 판정 함수');
  const body = macro(src, 'SUMUN_DIR_FUNC');
  assert.match(body, /GetFullPathNameW/, '전체 경로(.. · 끝 점)');
  assert.match(body, /GetFinalPathNameByHandleW/, '최종 경로(정션·짧은 이름)');
});

test('s3 D-I18: 시험용 기본 폴더 정의 SUMUN_TEST_PFDIR는 hooks.nsh의 !ifdef 한 곳에만, 빌드 설정에는 0', () => {
  const src = code();
  assert.equal((src.match(/!ifdef SUMUN_TEST_PFDIR\b/g) ?? []).length, 1, 'hooks.nsh에 !ifdef SUMUN_TEST_PFDIR 한 곳');
  assert.equal((src.match(/SUMUN_TEST_PFDIR/g) ?? []).length, 2, '정의를 쓰는 곳은 !ifdef와 그 안 한 줄뿐');
  assert.equal(/!define\s+SUMUN_TEST_PFDIR/.test(src), false, 'hooks.nsh가 스스로 정의하지 않음');
  for (const f of ['tauri.conf.json', 'Cargo.toml', 'build.rs']) assert.equal(read(f).includes('SUMUN_TEST_PFDIR'), false, `${f}에 SUMUN_TEST_PFDIR 0`);
});

function releaseBin(name) {
  const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
  const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--release', '--bin', name, '--message-format=json-render-diagnostics'],
    { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  let file;
  for (const line of (r.stdout ?? '').split('\n')) {
    if (!line.startsWith('{')) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.reason === 'compiler-artifact' && m.target?.name === name && m.executable) file = m.executable;
  }
  assert.ok(r.status === 0 && file, `${name} 릴리스 빌드: 종료 ${r.status ?? r.error?.code}`);
  return file;
}
function count(buf, s) {
  let c = 0;
  for (const enc of ['latin1', 'utf16le']) {
    const n = Buffer.from(s, enc);
    for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++;
  }
  return c;
}

test('s4 I30: 설치 묶음에 들어가는 수집기 릴리스에 디버그 세션 앞머리 sumun-collector-dbg 0', () => {
  const rel = readFileSync(releaseBin('sumun-collector'));
  assert.ok(count(rel, 'StartServiceCtrlDispatcherW') >= 1, '긍정 전제: 글자 세기가 수집기 릴리스를 읽음');
  assert.ok(count(rel, 'sumun-collector') >= 1, '긍정 전제: 릴리스 앞머리 글자는 있음');
  for (const s of ['sumun-collector-dbg', '--etw', '--replay', '--panic-test', 'SUMUN_TEST_COLLECTOR_PIPE', 'SUMUN_TEST_SYSPROXY']) assert.equal(count(rel, s), 0, `수집기 릴리스에 ${s} 0`);
});
