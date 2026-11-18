// [WID-2] 정적 검사(wid-cases WD19·WD21, 결정 WJ4 (가)): 트레이 툴팁·메뉴 글자는 고정 문구와 숫자로만(tray.rs 함수) — 새 동작
// 근거: 툴팁·메뉴는 숨은 문자 표시를 할 수 없고 128칸에서 잘리며, 메뉴에서 &·탭이 다르게 보인다 [추측: tray-icon·muda 소스] — 기록 글자를 넣지 않는다.
// 툴팁 갱신은 타이머 한 곳에서만(기록마다 갱신하지 않음 — WD21).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const code = (t) => t.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
// 괄호 짝을 맞춰 부름의 인자 글자를 꺼낸다
function calls(text, re) {
  const out = [];
  const c = code(text);
  for (const m of c.matchAll(re)) {
    let i = m.index + m[0].length;
    let depth = 1;
    const start = i;
    while (i < c.length && depth > 0) {
      if (c[i] === '(') depth++;
      else if (c[i] === ')') depth--;
      i++;
    }
    out.push(c.slice(start, i - 1).trim());
  }
  return out;
}
const TIP = /(?:\.tooltip|\.set_tooltip)\s*\(/g;
const ITEM = /MenuItem::with_id\s*\(/g;
const TEXT = /\.set_text\s*\(/g;
// [WID-6] 포트를 붙인 tray::tooltip_at(…)도 허용(WID 보고서 결정 15 — 포트는 숫자뿐, 기록 글자 없음)
const okTip = (a) => /^(?:Some\()?\s*&?\s*tray::tooltip(?:_at)?\(/.test(a);
const okLabel = (a) => /^"[^"\\]*"$/.test(a) || /^tray::pause_label\(/.test(a);

test('WD19·WD21: 트레이 툴팁은 tray::tooltip으로만, 메뉴 글자는 고정 문구 또는 tray::pause_label로만, 툴팁 갱신 부름은 한 곳', () => {
  // 긍정 전제: 검사기가 인자를 꺼내고 판정한다
  const sample = 'let t = b.tooltip(tray::tooltip(on, p, n));\nt.set_tooltip(Some(f.url.clone()));\nt.set_tooltip(Some(tray::tooltip_at(port, on, p, n)));\nt.set_tooltip(Some(tray::tooltip_atx(f.host)));\nMenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;\nMenuItem::with_id(app, "pause", flow.host, true, None::<&str>)?;\nitem.set_text(tray::pause_label(p))?;';
  assert.deepEqual(calls(sample, TIP).map(okTip), [true, false, true, false]);
  assert.deepEqual(calls(sample, ITEM).map((a) => okLabel(a.split(',')[2].trim())), [true, false]);
  assert.deepEqual(calls(sample, TEXT).map(okLabel), [true]);
  const files = fs.globSync('src/**/*.rs', { cwd: ROOT }).filter((f) => !f.replaceAll('\\', '/').endsWith('core/tray.rs'));
  const src = files.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const tips = calls(src, TIP);
  assert.ok(tips.length >= 1, `툴팁 설정이 있음(${tips.length}개)`);
  assert.deepEqual(tips.filter((a) => !okTip(a)), [], '툴팁 인자는 tray::tooltip(…)·tray::tooltip_at(…)만');
  const items = calls(src, ITEM);
  assert.ok(items.length >= 3, `메뉴 항목 3개 이상(${items.length}개)`);
  assert.deepEqual(items.map((a) => a.split(',')[2]?.trim() ?? '').filter((a) => !okLabel(a)), [], '메뉴 글자는 고정 문구 또는 tray::pause_label(…)');
  assert.deepEqual(calls(src, TEXT).filter((a) => !okLabel(a)), [], 'set_text 인자는 고정 문구 또는 tray::pause_label(…)');
  assert.equal(calls(src, /\.set_tooltip\s*\(/g).length, 1, '툴팁 갱신 부름은 한 곳(타이머)');
});
