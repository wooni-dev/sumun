// [PKG-3] 새 동작(정적): 설치 파일 설정 — NSIS, 모든 사용자 설치, 되돌리기 거부, WebView2 설치 도구 포함,
// 제거 때 "데이터 지우기"를 고를 때만 %LOCALAPPDATA%\sumun 삭제(docs/ai/pkg-cases.md K11·K14·K16·K38, D1·D2·D6·D10)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const conf = () => JSON.parse(readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));

test('설치 파일을 만든다: bundle.active true, targets에 nsis', () => {
  const b = conf().bundle ?? {};
  assert.equal(b.active, true, 'bundle.active');
  assert.ok(Array.isArray(b.targets) && b.targets.includes('nsis'), `targets에 nsis: ${JSON.stringify(b.targets)}`);
});

test('D1·D2·D6: 모든 사용자 설치(Program Files), 낮은 버전 되돌리기 거부, WebView2 설치 도구 포함(조용히)', () => {
  const w = conf().bundle?.windows ?? {};
  assert.equal(w.nsis?.installMode, 'perMachine', `installMode perMachine(K11·K12): ${w.nsis?.installMode}`);
  assert.equal(w.allowDowngrades, false, `allowDowngrades false(K14): ${w.allowDowngrades}`);
  assert.equal(w.webviewInstallMode?.type, 'embedBootstrapper', `webviewInstallMode embedBootstrapper(K16): ${JSON.stringify(w.webviewInstallMode)}`);
  assert.equal(w.webviewInstallMode?.silent, true, 'WebView2 설치 도구는 조용히');
});

test('D10·K38: 제거 hook은 "데이터 지우기"를 골랐고 업데이트가 아닐 때만 $LOCALAPPDATA\\sumun을 지우고, 다른 곳은 지우지 않음', () => {
  const hooks = conf().bundle?.windows?.nsis?.installerHooks;
  assert.equal(typeof hooks, 'string', `installerHooks 경로: ${hooks}`);
  const f = path.join(ROOT, hooks);
  assert.ok(existsSync(f), `hook 파일 있음: ${hooks}`);
  const src = readFileSync(f, 'utf8');
  const m = src.match(/!macro NSIS_HOOK_POSTUNINSTALL([\s\S]*?)!macroend/);
  assert.ok(m, 'NSIS_HOOK_POSTUNINSTALL 매크로');
  const body = m[1];
  assert.match(body, /\$DeleteAppDataCheckboxState\s*=\s*1/, '데이터 지우기 체크박스 조건');
  assert.match(body, /\$UpdateMode\s*<>\s*1/, '업데이트일 때는 지우지 않음');
  assert.match(body, /SetShellVarContext\s+current/, '지금 사용자의 LOCALAPPDATA');
  const rms = [...body.matchAll(/(RMDir|Delete)\s+(\/r\s+)?"([^"]+)"/g)].map((x) => x[3]);
  assert.deepEqual(rms, ['$LOCALAPPDATA\\sumun'], `지우는 곳은 $LOCALAPPDATA\\sumun 하나: ${JSON.stringify(rms)}`);
  const cond = body.indexOf('$DeleteAppDataCheckboxState');
  const rm = body.indexOf('RMDir');
  const end = body.indexOf('${EndIf}', cond);
  assert.ok(cond >= 0 && rm > cond && end > rm, '지우기는 조건 안에서만');
});
