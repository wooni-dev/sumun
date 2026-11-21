// [WID-7] 새 동작(WID 보고서 결정 5, wid2b-cases §7·WP1): 트레이 "창 열기"·왼쪽 클릭으로 main을 열 때도 tao set_focus를 쓰지 않는다.
// tao set_focus는 앞 창 권한이 없으면 가짜 왼쪽 Alt 입력을 보낸 뒤 다시 시도한다 [확인됨: tao 0.37.2 force_window_active — wid2b-cases].
// 트레이 숨은 창은 메시지를 누가 보냈는지 보지 않아, 다른 프로그램의 메시지로도 이 길을 탈 수 있다.
// 대신 보이기 + 보통 앞 창 요청(SetForegroundWindow — 권한이 없으면 Windows가 거절)만 — src/app_single.rs show_main_quietly와 같은 방식.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const code = (t) => t.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const FOCUS = /\.set_focus\s*\(/g;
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

test('결정 5: 제품 소스 어디에도 set_focus 부름이 없고, 트레이 show_main은 보이기 + 되살리기 + 보통 앞 창 요청만 한다', () => {
  const sample = '// w.set_focus(); 주석은 세지 않음\npub fn show_main(app: &A) {\n  w.show();\n  let _ = w.set_focus();\n}';
  assert.equal((code(sample).match(FOCUS) ?? []).length, 1, '긍정 전제: 주석 밖 set_focus 부름을 셈');
  const files = fs.globSync('src/**/*.rs', { cwd: ROOT });
  const hits = files.filter((f) => (code(fs.readFileSync(path.join(ROOT, f), 'utf8')).match(FOCUS) ?? []).length > 0).map((f) => f.replaceAll('\\', '/'));
  const b = body(code(fs.readFileSync(path.join(ROOT, 'src', 'app_tray.rs'), 'utf8')), 'show_main');
  assert.deepEqual(
    { setFocusFiles: hits, show: /\.show\(\)/.test(b), unminimize: /\.unminimize\(\)/.test(b), foreground: /SetForegroundWindow\s*\(/.test(b) },
    { setFocusFiles: [], show: true, unminimize: true, foreground: true },
    `show_main 본문: ${b}`,
  );
});
