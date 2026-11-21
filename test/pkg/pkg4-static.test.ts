// [PKG-4] 새 동작(정적): 시스템 프록시 경고가 들어가는 자리(docs/ai/pkg-cases.md K17·K30·K31·W3·W7, D11)
// - 시험 입력 SUMUN_TEST_SYSPROXY는 디버그 빌드에서만(PKG-T 계약 — 릴리스는 실제 레지스트리만)
// - K31 판정은 bind "사용 중" 가지의 notify_first(같은 포트 sumun이면 그 창을 보이고 끝남 — W7) 뒤
// - 트레이 "종료"는 이 프로세스 포트로 exit_warning을 본 뒤에만 app.exit(0)
// - 제거기(PREUNINSTALL)는 업데이트가 아닐 때 시스템 프록시가 루프백을 가리키면 경고, 조용한 제거는 막지 않음(/SD IDOK)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => (existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), 'utf8') : '');

test('시험 입력 SUMUN_TEST_SYSPROXY는 debug_assertions 안에서만 읽음', () => {
  const sp = read('src/core/sysproxy.rs');
  const i = sp.indexOf('"SUMUN_TEST_SYSPROXY"');
  assert.ok(i >= 0, 'sysproxy.rs가 SUMUN_TEST_SYSPROXY를 읽음');
  assert.equal(sp.indexOf('"SUMUN_TEST_SYSPROXY"', i + 1), -1, '읽는 곳은 한 곳');
  const before = sp.slice(Math.max(0, i - 300), i);
  assert.match(before, /cfg!\(debug_assertions\)|#\[cfg\(debug_assertions\)\]/, `읽기 바로 앞에 debug_assertions 조건: ${before.slice(-120)}`);
  for (const f of ['src/app.rs', 'src/app_tray.rs', 'src/app_single.rs']) assert.equal(read(f).includes('SUMUN_TEST_SYSPROXY'), false, `${f}는 시험 입력을 직접 읽지 않음`);
});

test('K31·W7: InUse 가지에서 notify_first 뒤에 sysproxy::points_to, proxy_state가 HELD_WARNING·STALE_WARNING을 붙임', () => {
  const app = read('src/app.rs');
  const inUse = app.slice(app.indexOf('Err(listen::BindError::InUse'), app.indexOf('Err(listen::BindError::InUse') + 900);
  const nf = inUse.indexOf('notify_first(');
  const pt = inUse.indexOf('sysproxy::points_to(');
  assert.ok(nf >= 0 && pt > nf, `InUse 가지: notify_first(${nf}) 뒤 sysproxy::points_to(${pt})`);
  const ps = app.slice(app.indexOf('fn proxy_state('), app.indexOf('fn proxy_state(') + 1500);
  assert.match(ps, /sysproxy::HELD_WARNING/, 'proxy_state가 HELD_WARNING을 붙임');
  assert.match(ps, /sysproxy::STALE_WARNING/, 'proxy_state가 STALE_WARNING을 붙임');
  assert.match(app, /sysproxy::stale_port\(/, 'run이 stale_port로 지난 실행의 죽은 포트를 봄(K28)');
  const sp = read('src/core/sysproxy.rs');
  for (const name of ['HELD_WARNING', 'STALE_WARNING', 'EXIT_WARNING']) {
    const m = sp.match(new RegExp(`pub const ${name}: &str = "([^"]*)";`));
    assert.ok(m && m[1].includes('시스템 프록시'), `${name} 고정 글자에 "시스템 프록시": ${m?.[1]}`);
  }
});

test('K17·W3: 트레이 Quit 가지는 이 프로세스 포트로 sysproxy::exit_warning을 본 뒤에만 app.exit(0)', () => {
  const tray = read('src/app_tray.rs');
  const q = tray.indexOf('Some(Action::Quit)');
  assert.ok(q >= 0, 'Quit 가지');
  const arm = tray.slice(q, q + 200);
  assert.equal(/Some\(Action::Quit\)\s*=>\s*app\.exit\(0\)/.test(arm), false, `Quit이 바로 app.exit(0)이 아님: ${arm.slice(0, 80)}`);
  const ew = tray.indexOf('sysproxy::exit_warning(');
  assert.ok(ew >= 0, 'app_tray.rs가 sysproxy::exit_warning을 부름');
  assert.match(tray.slice(ew, ew + 80), /exit_warning\(&[^,]+,\s*port\)/, 'exit_warning에 트레이가 받은 bind 포트(port)를 넘김');
  assert.match(tray, /sysproxy::EXIT_WARNING/, '확인 창 글자는 고정 상수');
});

test('K30: 제거기 PREUNINSTALL — 업데이트가 아닐 때 ProxyEnable·ProxyServer·AutoConfigURL에서 루프백을 찾으면 경고(/SD IDOK)', () => {
  const src = read('installer/hooks.nsh');
  const m = src.match(/!macro NSIS_HOOK_PREUNINSTALL([\s\S]*?)!macroend/);
  assert.ok(m, 'NSIS_HOOK_PREUNINSTALL 매크로');
  const body = m[1];
  assert.match(body, /\$UpdateMode\s*<>\s*1/, '업데이트일 때는 경고하지 않음');
  for (const v of ['ProxyEnable', 'ProxyServer', 'AutoConfigURL']) assert.match(body, new RegExp(`HKCU\\s+"Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Internet Settings"\\s+"${v}"`), `HKCU Internet Settings ${v} 읽음`);
  for (const h of ['"127.0.0.1"', '"localhost"', '"[::1]"']) assert.ok(body.includes(h), `루프백 표기 ${h}를 찾음`);
  assert.match(body, /MessageBox[^\n]*\/SD IDOK/, '경고 창은 조용한 제거에서 기본 확인(/SD IDOK)');
  assert.equal(/WriteReg|DeleteReg/.test(body), false, '레지스트리는 읽기만(D11)');
});
