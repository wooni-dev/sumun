// [APP-7] ui/text.js 함수: 숨은 문자 표시(X7·Z4), punycode 해독·호스트 꼬리표·섞인 문자 경고(X8·Z7).
// 화면 스크립트(일반 스크립트)를 vm 문맥에서 실행해 전역 함수를 부른다. 사례 docs/ai/app-cases.md X7·X8, Y2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const ctx = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'text.js'), 'utf8'), ctx);
const { visible, hiddenCount, punyDecode, hostNote } = ctx;

const mark = (cp) => `⟨U+${cp.toString(16).toUpperCase().padStart(4, '0')}⟩`;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const HIDDEN = [
  ...range(0x202a, 0x202e), ...range(0x2066, 0x2069), 0x200e, 0x200f, 0x061c, ...range(0x200b, 0x200d), 0x2060, 0xfeff, 0x00ad,
  0x3164, 0x115f, 0x1160, 0xffa0, 0xe0001, ...range(0xe0020, 0xe007f), ...range(0x00, 0x1f), 0x7f, ...range(0x80, 0x9f),
];
const CYR_A = String.fromCodePoint(0x430); // 키릴 а
const HANGUK = String.fromCodePoint(0xd55c, 0xad6d); // 한국

test('X7·Z4: 숨은 문자 하나마다 보이는 표시 ⟨U+XXXX⟩ 하나 — 원래 글자는 남지 않는다', () => {
  assert.equal(HIDDEN.length, 184, '긍정 전제: 대상 문자 184개');
  const bad = [];
  for (const cp of HIDDEN) {
    const c = String.fromCodePoint(cp);
    const out = visible(`a${c}b`);
    if (out !== `a${mark(cp)}b` || hiddenCount(`a${c}b`) !== 1) bad.push(`${mark(cp)} → ${JSON.stringify(out)}`);
  }
  assert.deepEqual(bad, [], '표시로 바뀌지 않은 문자');
});

test('X7: 여러 개가 이어져도 순서대로 하나씩, URL의 탭·줄바꿈도 표시로', () => {
  const s = `/a${String.fromCharCode(0x202e)}${String.fromCharCode(0x200b)}gnp.exe\t\n`;
  assert.equal(visible(s), `/a${mark(0x202e)}${mark(0x200b)}gnp.exe${mark(9)}${mark(10)}`);
  assert.equal(hiddenCount(s), 4);
});

test('X7: 본문(keepLines)은 탭·줄바꿈·CR을 그대로 두고 나머지는 표시로', () => {
  const s = `a\tb\nc\r\nd${String.fromCharCode(0x202e)}e${String.fromCharCode(0)}`;
  assert.equal(visible(s, true), `a\tb\nc\r\nd${mark(0x202e)}e${mark(0)}`);
  assert.equal(hiddenCount(s, true), 2);
});

test('Z7: punycode 해독기 — 키릴 섞인 apple, 한글, 잘못된 꼬리표는 null', () => {
  assert.equal(punyDecode('pple-43d'), `${CYR_A}pple`);
  assert.equal(punyDecode('3e0b707e'), HANGUK);
  assert.equal(punyDecode('zz'), null, 'xn--zz는 원문 그대로 둔다');
});

test('X8: xn-- 호스트 줄에 유니코드형과 섞인 문자 경고, apple.com은 경고 0', () => {
  const n = hostNote('http://xn--pple-43d.com/x7');
  assert.equal(n.includes(`${CYR_A}pple.com`), true, `유니코드형: ${n}`);
  assert.equal(n.includes('섞인 문자'), true, `경고: ${n}`);
  assert.equal(hostNote('http://apple.com/'), '', '긍정 대조: 평범한 이름은 꼬리표 없음');
  assert.equal(hostNote('http://xn--zz.com/'), '', '해독 못 하는 꼬리표는 원문만');
});

test('X8: 유니코드 원문 호스트 줄에도 punycode, CONNECT 대상(host:port)도', () => {
  const n = hostNote(`http://${CYR_A}pple.com/`);
  assert.equal(n.includes('xn--pple-43d.com'), true, `punycode: ${n}`);
  assert.equal(n.includes('섞인 문자'), true, `경고: ${n}`);
  const c = hostNote('xn--pple-43d.com:443');
  assert.equal(c.includes(`${CYR_A}pple.com`), true, `CONNECT 대상: ${c}`);
});

test('Y2: 한글 IDN은 유니코드로 보이고 경고 없음', () => {
  const n = hostNote('http://xn--3e0b707e.kr/');
  assert.equal(n.includes(`${HANGUK}.kr`), true, `유니코드형: ${n}`);
  assert.equal(n.includes('섞인 문자'), false, `경고 없음: ${n}`);
});
