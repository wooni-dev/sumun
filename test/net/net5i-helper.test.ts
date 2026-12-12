// [NET-5i] 도우미 소스의 Security 확인 자리(사례 docs/ai/net5i-cases.md J5·J12·J14 ②, 결정 D-J6 (다)).
// D-J6 (다)는 SetupOs::security_key에 기본 구현(없음 = 통과)을 두므로, 실제 WinSetup이 그것을 덮어써 HKLM 경로로 실제 읽기 함수를 부르는지
// 소스에서 본다(J14 ②). 읽기 함수는 링크를 따라가지 않고 읽기만 한다(J12). 판정은 다시 읽기 뒤·시작 앞(J5). 긍정 전제 함께(O30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

/** `head`로 시작하는 함수 몸(같은 들여쓰기의 닫는 중괄호까지) */
function body(src, head, indent) {
  const i = src.indexOf(head);
  assert.ok(i >= 0, `함수 찾기: ${head}`);
  const end = src.indexOf(`\n${indent}}\n`, i);
  assert.ok(end > i, `함수 끝 찾기: ${head}`);
  return src.slice(i, end);
}

test('h1 J14 ②·D-J6 (다): WinSetup이 security_key를 덮어써 HKLM + security_path()로 실제 읽기 함수를 부름', () => {
  const src = read('src/core/svc_setup_win.rs');
  const impl = src.slice(src.indexOf('impl SetupOs for WinSetup'));
  assert.ok(impl.includes('fn read_back(&mut self)'), '긍정 전제: WinSetup 구현 블록을 찾음');
  const m = body(impl, 'fn security_key(&mut self)', '    ');
  assert.match(m, /security_key\(HKEY_LOCAL_MACHINE as usize, &security_path\(\)\)/, 'HKLM + security_path()로 읽기 함수를 부름');
});

test('h2 J12·J2: 실제 읽기 함수는 OPEN_LINK·링크 값 확인·읽기만(쓰기 권한·쓰기 API 0)', () => {
  const src = read('src/core/svc_setup_win.rs');
  const f = body(src, 'pub fn security_key(', '');
  assert.ok(f.includes('REG_OPTION_OPEN_LINK'), '링크를 따라가지 않고 엶');
  assert.ok(f.includes('SymbolicLinkValue'), '링크 값 확인(D-J2 (가))');
  assert.ok(/\.sddl\(\)|RegGetKeySecurity/.test(f), '주인·그룹·DACL 읽기');
  for (const w of ['WRITE_DAC', 'WRITE_OWNER', 'KEY_SET_VALUE', 'KEY_ALL_ACCESS', 'KEY_WRITE', 'KEY_CREATE', 'DELETE', 'RegSet', 'RegDelete', 'RegCreate', 'NtDeleteKey', 'set_sd', 'delete_value']) {
    assert.equal(f.includes(w), false, `읽기 함수에 쓰기 글자 0: ${w}`);
  }
});

test('h3 J5: install_steps가 맞춰 보기 뒤·시작 앞에서 judge_security(&os.security_key())를 부름', () => {
  const src = read('src/core/svc_install.rs');
  const f = body(src, 'fn install_steps(', '');
  const j = f.indexOf('judge_security(&os.security_key())');
  assert.ok(j > 0, 'Security 판정을 부름');
  assert.ok(f.indexOf('matches(&want, &got)') >= 0 && j > f.indexOf('matches(&want, &got)'), '맞춰 보기 뒤');
  assert.ok(f.indexOf('os.start()') > j, '시작 앞');
});
