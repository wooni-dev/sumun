// [WID-2b] 한 번만 실행 정적 검사 — 새 동작
// 사례: docs/ai/wid2b-cases.md WP1·WP2·WP5·WP6·WP13·WP14·WP16, 결정 WR1·WR7 (가). WP13 ③·WP1 실행 관찰은 이 정적 검사로 대신한다(사례 문서 0절 — 보고서 결정 항목).
// - 실행 사이 신호 길은 src/app_single.rs 한 곳: 이름 있는 이벤트(내용 없음)만 쓰고, 앞 창은 두 번째가 권한을 넘기는 방식(AllowSetForegroundWindow) —
//   tao set_focus(권한 없으면 SendInput 가짜 Alt)·SendInput·keybd_event를 쓰지 않는다.
// - 통로로 데이터를 읽지 않고(파이프·WM_COPYDATA·소켓 없음), 세션 밖 이름(Global\)·창 메시지 필터 열기 없음, 파일·레지스트리에 남기지 않음.
// - stderr에는 고정 바이트만(WP16). 프록시 길이 통로를 모른다(WP6)는 구현 전에도 통과하는 회귀라 wid2b-static-regression.test.ts(O9·O15).
// - 두 번째 판정은 Tauri를 띄우기 전(WP12 — 창·트레이·웹뷰 0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '');
// 줄 주석을 뺀 코드
const code = (t) => t.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');

test('WP1·WR7: 신호 길에 가짜 입력·강제 앞 창 없음, 두 번째는 앞 창 권한을 넘김(긍정 전제: 이벤트를 만들고·열고·신호함)', () => {
  const s = code(read('src/app_single.rs'));
  for (const need of ['CreateEventW', 'OpenEventW', 'SetEvent', 'WaitForSingleObject', 'AllowSetForegroundWindow']) assert.equal(s.includes(need), true, `src/app_single.rs에 ${need}`);
  const bad = ['set_focus', 'SendInput', 'keybd_event', 'mouse_event', 'AttachThreadInput', 'force_window_active'].filter((k) => s.includes(k));
  assert.deepEqual(bad, [], `신호 길의 금지 호출: ${bad.join(', ')}`);
});

test('WP2·WP5·WP13: 통로로 데이터를 읽지 않고 네트워크·세션 밖에서 닿지 않음', () => {
  const s = code(read('src/app_single.rs'));
  const c = code(read('src/core/single.rs'));
  assert.ok(s.length > 0 && c.length > 0, '긍정 전제: 두 파일이 있음');
  const bad = ['ReadFile', 'WM_COPYDATA', 'CreateNamedPipe', 'ConnectNamedPipe', 'TcpListener', 'UdpSocket', 'TcpStream', 'ChangeWindowMessageFilter', 'Global\\\\', 'Global\\', 'CreateFileMapping', 'MapViewOfFile']
    .filter((k) => s.includes(k) || c.includes(k));
  assert.deepEqual(bad, [], `통로 금지 API·이름: ${bad.join(', ')}`);
});

test('WP14·WP16: 통로는 파일·레지스트리에 남기지 않고, stderr에는 고정 바이트만', () => {
  const s = code(read('src/app_single.rs'));
  assert.ok(/stderr\(\)/.test(s), '긍정 전제: 알리지 못했을 때 stderr에 씀');
  const bad = ['std::fs::', 'fs::write', 'File::create', 'OpenOptions', 'RegSetValue', 'RegCreateKey', 'format!', 'eprintln!', 'println!', 'eprint!'].filter((k) => s.includes(k));
  assert.deepEqual(bad, [], `금지: ${bad.join(', ')}`);
});

test('WP12: 두 번째 판정은 tauri::Builder보다 앞, 첫 번째의 기다림은 setup 안', () => {
  const s = code(read('src/app.rs'));
  const decide = s.search(/app_single::\w+\(/);
  const builder = s.indexOf('tauri::Builder');
  assert.ok(decide >= 0, 'run()이 app_single을 부름');
  assert.ok(builder >= 0, '긍정 전제: tauri::Builder');
  assert.ok(decide < builder, '한 번만 실행 판정이 Tauri를 띄우기 전');
  const setup = s.slice(s.indexOf('.setup('));
  assert.match(setup, /app_single::\w*(watch|wait|listen)\w*\(/, 'setup 안에서 신호 기다림 시작');
  assert.match(read('src/main.rs'), /mod app_single;/, 'main.rs에 mod app_single');
});
