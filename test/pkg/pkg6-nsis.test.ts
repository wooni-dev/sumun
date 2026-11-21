// [PKG-6] 새 동작(실제 NSIS): installer/hooks.nsh의 안전한 삭제 함수를 Tauri가 받아 둔 makensis로 컴파일해 임시 폴더에서 실행한다.
// 연결점(junction)을 따라 바깥 파일을 지우지 않는다(PKG 보고서 F2 — 같은 NSIS의 RMDir /r 은 지웠다).
// 제거기용 이름(un.)은 설치기 쪽에서 부를 수 없어, 같은 매크로를 접두사 없이 넣는다. 임시 폴더 밖은 만들거나 지우지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const makensis = path.join(process.env.LOCALAPPDATA ?? '', 'tauri', 'NSIS', 'makensis.exe');
const junction = (link, target) => spawnSync('cmd.exe', ['/c', 'mklink', '/J', link, target], { encoding: 'utf8' });

// del을 안전한 삭제 함수로 지우는 exe를 만들어 실행한다
function wipe(dir, del) {
  const exe = path.join(dir, 'wipe.exe');
  const nsi = path.join(dir, 'wipe.nsi');
  writeFileSync(nsi, [
    'Unicode true',
    '!include LogicLib.nsh',
    `OutFile "${exe}"`,
    'RequestExecutionLevel user',
    'SilentInstall silent',
    'Var UpdateMode',
    'Var DeleteAppDataCheckboxState',
    '!define BUNDLEID "dev.sumun.app.test"',
    '!define MANUKEY "Software\\sumun-test"',
    '!define MANUPRODUCTKEY "Software\\sumun-test\\sumun"',
    `!include "${path.join(ROOT, 'installer', 'hooks.nsh')}"`,
    '!insertmacro SUMUN_SAFE_RMDIR_FUNC ""',
    'Section',
    `  Push "${del}"`,
    '  Call SumunSafeRmDir',
    'SectionEnd',
    '',
  ].join('\r\n'), 'utf8');
  const c = spawnSync(makensis, ['/V1', nsi], { encoding: 'utf8' });
  assert.equal(c.status, 0, `makensis 컴파일 0: ${(c.stdout ?? '') + (c.stderr ?? '')}`.slice(0, 600));
  const r = spawnSync(exe, [], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, `삭제 exe 종료 0(${r.status ?? r.error?.code})`);
}

test('F2: 안전한 삭제 — 안의 연결점·지울 폴더 자체가 연결점이어도 바깥 canary는 그대로, 안의 보통 파일·폴더는 지워짐', () => {
  assert.ok(existsSync(makensis), `makensis 있음(PKG-3에서 Tauri가 받음): ${makensis}`);
  const T = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg6-'));
  try {
    // ① 지울 폴더 안의 webview가 바깥 폴더로 가는 연결점
    const a = path.join(T, 'nested');
    const outA = path.join(a, 'outside');
    const delA = path.join(a, 'sumun');
    mkdirSync(outA, { recursive: true });
    writeFileSync(path.join(outA, 'canary.txt'), 'keep');
    mkdirSync(path.join(delA, 'sub', 'deeper'), { recursive: true });
    writeFileSync(path.join(delA, 'settings.json'), '{}');
    writeFileSync(path.join(delA, 'sub', 'deeper', 'x.bin'), 'x');
    assert.equal(junction(path.join(delA, 'webview'), outA).status, 0, 'mklink /J(안)');
    wipe(a, delA);
    assert.equal(existsSync(delA), false, '긍정 전제: 지울 폴더가 없어짐(보통 파일·하위 폴더·연결점 링크 모두)');
    assert.deepEqual(readdirSync(outA), ['canary.txt'], '바깥 폴더 그대로(안의 연결점을 따라가지 않음)');

    // ② 지울 폴더 자체가 연결점
    const b = path.join(T, 'top');
    const outB = path.join(b, 'outside');
    const delB = path.join(b, 'sumun');
    mkdirSync(outB, { recursive: true });
    writeFileSync(path.join(outB, 'canary.txt'), 'keep');
    assert.equal(junction(delB, outB).status, 0, 'mklink /J(자체)');
    wipe(b, delB);
    assert.equal(existsSync(delB), false, '연결점 링크는 없어짐');
    assert.deepEqual(readdirSync(outB), ['canary.txt'], '바깥 폴더 그대로(지울 폴더 자체가 연결점)');
  } finally {
    rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
