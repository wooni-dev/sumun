// [APP-7] 회귀(구현 전에도 통과해야 정상, O9): 보통 글자는 그대로(Y1), 화면 스크립트에 바깥 주소·innerHTML 없음(X5·X3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const src = fs.readFileSync(path.join(ROOT, 'ui', 'text.js'), 'utf8');
const ctx = vm.createContext({ URL });
vm.runInContext(src, ctx);
const cp = (...c) => String.fromCodePoint(...c);

test('Y1: 한글·이모지·아랍어·히브리어·결합 이모지(U+200D)는 그대로, 숨은 문자 0', () => {
  const samples = [
    cp(0xd55c, 0xae00) + ' /검색?q=' + cp(0xc0ac, 0xacfc),
    cp(0x1f600) + ' ok',
    cp(0x645, 0x631, 0x62d, 0x628, 0x627),
    cp(0x5e9, 0x5dc, 0x5d5, 0x5dd),
    cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
    cp(0x1f3f3, 0xfe0f, 0x200d, 0x1f308),
    'GET http://127.0.0.1:8000/api?x=1 200',
  ];
  for (const s of samples) {
    assert.equal(ctx.visible(s), s, `그대로: ${JSON.stringify(s)}`);
    assert.equal(ctx.hiddenCount(s), 0, `숨은 문자 0: ${JSON.stringify(s)}`);
  }
});

test('X5·X3 정적: ui/text.js에 바깥 주소 글자·innerHTML·eval 없음', () => {
  assert.equal(src.includes('function visible'), true, '긍정 전제: 화면 스크립트를 읽음');
  for (const re of [/https?:\/\//, /\.innerHTML\s*=/, /outerHTML/, /insertAdjacentHTML/, /\beval\s*\(/, /new Function/, /fetch\s*\(/]) {
    assert.equal(re.test(src), false, `ui/text.js에 ${re} 없음`);
  }
});
