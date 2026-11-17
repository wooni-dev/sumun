// [WID-3] O26 결함 재현(3bae9e3 기록): 트레이 "위젯 보이기/숨기기"로 숨긴 위젯을 다시 보이면 위젯이 앞 창이 된다 — 새 동작
// 원인: tao의 show()는 처음 만들 때만 SW_SHOWNOACTIVATE, 그 뒤에는 SW_SHOW(활성화) [확인됨: tao 0.37.2, node scripts/probe/wid3/real.mjs 2339108 판본].
// 트레이 메뉴는 자동 테스트에서 누를 수 없어(WJ13) 정적으로 본다: toggle_widget은 show()·unminimize()·set_focus()를 쓰지 않고
// 활성화 없이 보이는 도우미(show_no_activate — Win32 ShowWindow(SW_SHOWNOACTIVATE))를 부른다. 실제 확인은 E594 실측.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
// 주석 줄은 보지 않는다
const code = (t) => t.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

// 함수 본문(첫 여는 중괄호부터 짝이 맞는 닫는 중괄호까지)
function body(src, name) {
  const i = src.search(new RegExp(`\\bfn\\s+${name}\\b`));
  if (i < 0) return '';
  const open = src.indexOf('{', i);
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}' && --depth === 0) return src.slice(open, k + 1);
  }
  return '';
}

test('WK3(O26): 트레이의 위젯 보이기는 앞 창을 빼앗지 않는다 — show()·unminimize()·set_focus() 없이 활성화 없는 보이기', () => {
  const sample = 'pub fn show_main(app: &A) {\n  w.show();\n  w.set_focus();\n}\nfn other() { x.show(); }';
  assert.equal(/\.show\(\)/.test(body(sample, 'show_main')), true, '긍정 전제: 함수 본문만 떼어 .show()를 찾음');
  assert.equal(body(sample, 'show_main').includes('other'), false, '긍정 전제: 다음 함수는 본문에 안 들어감');
  const tray = code(fs.readFileSync(path.join(ROOT, 'src', 'app_tray.rs'), 'utf8'));
  assert.equal(/\.show\(\)/.test(body(tray, 'show_main')), true, '긍정 전제: show_main(main 창)은 show()를 씀');
  const t = body(tray, 'toggle_widget');
  assert.ok(t.length > 0, 'src/app_tray.rs에 toggle_widget');
  assert.deepEqual({ show: /\.show\(\)/.test(t), unminimize: /\.unminimize\(\)/.test(t), focus: /\.set_focus\(\)/.test(t) }, { show: false, unminimize: false, focus: false }, `toggle_widget이 활성화하는 부름을 쓰지 않음: ${t}`);
  assert.match(t, /\bshow_no_activate\s*\(/, 'toggle_widget이 활성화 없는 보이기 도우미를 부름');
  const all = fs.globSync('src/**/*.rs', { cwd: ROOT }).map((f) => code(fs.readFileSync(path.join(ROOT, f), 'utf8'))).join('\n');
  assert.match(all, /SW_SHOWNOACTIVATE/, '도우미는 ShowWindow(SW_SHOWNOACTIVATE)');
});
