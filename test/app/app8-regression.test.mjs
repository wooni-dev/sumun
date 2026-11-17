// [APP-8] 회귀: 범주로 넓혀도 보통 글자는 그대로 — 한글·히브리어·아랍어·이모지 결합(ZWJ·VS16)·본문 탭과 줄바꿈, 짧은 xn-- 꼬리표는 지금처럼.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const ctx = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'text.js'), 'utf8'), ctx);
const { visible, hiddenCount, hostNote } = ctx;
const cps = (...a) => String.fromCodePoint(...a);

test('Y1·Y2: 보통 글자는 표시 없이 그대로', () => {
  const samples = {
    한글: cps(0xd55c, 0xad6d, 0xc5b4),
    히브리어: cps(0x5e9, 0x5dc, 0x5d5, 0x5dd),
    아랍어: cps(0x627, 0x644, 0x639, 0x631, 0x628, 0x64a, 0x629),
    가족이모지: cps(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
    하트VS16: cps(0x2764, 0xfe0f),
    국기: cps(0x1f1f0, 0x1f1f7),
  };
  for (const [name, s] of Object.entries(samples)) {
    assert.equal(visible(s), s, name);
    assert.equal(hiddenCount(s), 0, name);
  }
  assert.equal(visible('a\tb\nc\r\nd', true), 'a\tb\nc\r\nd', '본문의 탭·줄바꿈');
});

test('X8: 짧은 xn-- 꼬리표는 지금처럼 유니코드형과 섞인 문자 경고', () => {
  assert.equal(hostNote('http://xn--3e0b707e.kr/'), ` [유니코드 ${cps(0xd55c, 0xad6d)}.kr]`);
  assert.equal(hostNote('http://xn--pple-43d.com/'), ` [유니코드 ${cps(0x430)}pple.com] ⚠ 섞인 문자`);
  assert.equal(hostNote('http://example.com/'), '');
});
