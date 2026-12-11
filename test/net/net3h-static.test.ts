// [NET-3h] 새 동작(정적): ETW 콜백은 OS에 묻지 않고(D-U13·U13), 판정 층(Tracker)으로 주인을 정한다.
// - src/core/etw.rs에서 owner_win:: 부르기는 fn resolver 안에만(콜백 handle·on_event에는 0)
// - handle은 Tracker로 판정(tracker.event)하고, 내보낼 때 keep_fields(SessionID는 앱으로 안 감 — U24)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => (existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), 'utf8') : '');

// 이름이 name인 fn의 본문(다음 최상위 fn/impl/struct 앞까지)
function body(src, name) {
  const re = new RegExp(`\\n(?:pub )?(?:unsafe )?(?:extern "system" )?fn ${name}\\b`);
  const m = re.exec(src);
  if (!m) return '';
  const rest = src.slice(m.index + 1);
  const next = rest.slice(1).search(/\n(?:pub )?(?:unsafe )?(?:extern "system" )?(?:fn|impl|struct|enum|const|static) /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test('U13·D-U13: etw.rs의 owner_win 부르기는 resolver 안에만, 콜백에는 0', () => {
  const src = read('src/core/etw.rs');
  const all = [...src.matchAll(/owner_win::/g)].length;
  const r = body(src, 'resolver');
  assert.ok(r.length > 0, '긍정 전제: fn resolver가 있음');
  const inResolver = [...r.matchAll(/owner_win::/g)].length;
  assert.ok(inResolver >= 3, `긍정 전제: resolver가 목록·세션·서비스를 조회(${inResolver})`);
  assert.equal(all, inResolver, `owner_win:: 은 resolver 안에만(전체 ${all}, resolver ${inResolver})`);
  for (const f of ['handle', 'on_event']) {
    const b = body(src, f);
    assert.ok(b.length > 0, `긍정 전제: fn ${f}가 있음`);
    for (const api of ['owner_win', 'WTSQuerySessionInformation', 'LookupAccountName', 'EnumServicesStatus', 'NtQuerySystemInformation']) {
      assert.equal(b.includes(api), false, `${f} 안에 ${api} 0`);
    }
  }
});

test('U24·U9: handle은 Tracker로 판정하고 내보낼 때 칸 목록(keep_fields)을 거침', () => {
  const src = read('src/core/etw.rs');
  const h = body(src, 'handle');
  assert.ok(h.includes('tracker.event('), 'handle이 tracker.event로 판정');
  const iEvent = h.indexOf('tracker.event(');
  const iKeep = h.lastIndexOf('keep_fields(');
  assert.ok(iKeep > iEvent, '판정 뒤에 keep_fields(내보내는 칸 거르기)');
  assert.equal(h.includes('owners.route('), false, '옛 길(Owners::route 바로 부르기) 0');
});
