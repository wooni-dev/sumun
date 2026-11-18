// [WID-5] O26 결함 재현: 호스트 칸의 고정 글자("(경로만)" 등)는 이름이 아니므로 IDN·섞인 문자·긴 이름 표시가 붙지 않는다(E616 실측에서 IDN이 붙음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const ctx = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'text.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'widget.js'), 'utf8'), ctx);
const { widgetLine } = ctx;
const flow = (o) => ({ id: 1, rev: 1, method: 'GET', url: 'http://a.test/', status: null, error: 'bad-request', ...o });

test('O26: 고정 글자 호스트 칸에는 IDN·경고 표시가 없다(진짜 국제 이름에는 IDN — 긍정 전제)', () => {
  for (const [url, host] of [['/login?password=X', '(경로만)'], ['http://user:pa?ss@h.example/', '(주소 해석 못 함)'], ['h.example/p?x:443', '(잘못된 대상)']]) {
    const l = widgetLine(flow({ url }));
    assert.equal(l.host, host);
    assert.equal(l.idn, false, `${url}: IDN 표시 없음`);
    assert.equal(l.warn, '', `${url}: 경고 없음`);
  }
  assert.equal(widgetLine(flow({ url: 'http://xn--3e0b707e.test/', status: 200, error: null })).idn, true, '긍정 전제: 진짜 국제 이름은 IDN');
});
