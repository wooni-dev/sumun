// [PKG-6] 새 동작(정적): 제거기의 "앱 데이터 삭제"가 연결점을 따라가지 않는다(PKG 보고서 F2, 결정 2)
// - hooks.nsh 어디에도 재귀 삭제 RMDir /r 이 없다(NSIS RMDir /r 은 연결점을 따라감 — 재현됨)
// - 안전한 삭제 함수(매크로 SUMUN_SAFE_RMDIR_FUNC)는 재분석 지점(0x400)이면 들어가지 않고 링크만 지운다
// - PREUNINSTALL이 세 폴더를 그 함수로 지운 뒤 체크박스 값을 0으로 바꿔 Tauri 템플릿의 RmDir /r 두 줄을 건너뛴다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const hooks = () => readFileSync(path.join(ROOT, 'installer', 'hooks.nsh'), 'utf8');
const macro = (src, name) => src.match(new RegExp(`!macro ${name}\\b([\\s\\S]*?)!macroend`))?.[1];

test('F2: hooks.nsh에 재귀 삭제(RMDir /r) 없음', () => {
  const src = hooks();
  assert.ok(src.includes('NSIS_HOOK_POSTUNINSTALL'), '긍정 전제: hook 파일을 읽음');
  assert.equal(/RmDir\s+\/r/i.test(src), false, `RMDir /r 없음: ${(src.match(/.*RmDir\s+\/r.*/i) ?? [''])[0].trim()}`);
});

test('F2: 안전한 삭제 함수는 GetFileAttributesW로 재분석 지점(0x400)을 보고, 그렇다면 재귀 없는 RMDir만', () => {
  const body = macro(hooks(), 'SUMUN_SAFE_RMDIR_FUNC');
  assert.ok(body, 'SUMUN_SAFE_RMDIR_FUNC 매크로');
  assert.match(body, /Function \$\{[A-Za-z_]+\}SumunSafeRmDir/, '접두사(un.)를 받는 함수 SumunSafeRmDir');
  assert.match(body, /GetFileAttributesW/, '속성을 읽음');
  assert.match(body, /0x400/, '재분석 지점 비트');
  assert.match(body, /FindFirst/, '하위 항목을 돎');
  assert.match(body, /Call \$\{[A-Za-z_]+\}SumunSafeRmDir/, '하위 폴더는 자기 자신을 부름');
  assert.match(hooks(), /!insertmacro SUMUN_SAFE_RMDIR_FUNC "un\."/, 'hooks.nsh가 제거기용(un.)으로 넣음');
});

test('F2: PREUNINSTALL — 체크박스·업데이트 조건 안에서 세 폴더를 un.SumunSafeRmDir로 지운 뒤 체크박스 값을 0으로', () => {
  const body = macro(hooks(), 'NSIS_HOOK_PREUNINSTALL');
  assert.ok(body, 'NSIS_HOOK_PREUNINSTALL 매크로');
  const cond = body.indexOf('$DeleteAppDataCheckboxState = 1');
  assert.ok(cond >= 0, '체크박스 조건');
  const after = body.slice(cond);
  let last = -1;
  for (const p of ['$LOCALAPPDATA\\sumun', '$LOCALAPPDATA\\${BUNDLEID}', '$APPDATA\\${BUNDLEID}']) {
    const i = after.indexOf(`Push "${p}"`);
    assert.ok(i >= 0, `조건 안에서 ${p}를 넘김`);
    const c = after.indexOf('Call un.SumunSafeRmDir', i);
    assert.ok(c > i, `${p} 뒤 Call un.SumunSafeRmDir`);
    last = Math.max(last, c);
  }
  const zero = after.indexOf('StrCpy $DeleteAppDataCheckboxState 0');
  assert.ok(zero > last, `세 번 지운 뒤 체크박스 값 0(Tauri 템플릿의 RmDir /r 건너뜀): zero ${zero}, 마지막 Call ${last}`);
  assert.match(after.slice(0, zero), /\$UpdateMode\s*<>\s*1/, '업데이트일 때는 지우지 않음');
});
