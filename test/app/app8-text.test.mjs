// [APP-8] ui/text.js: 숨은 문자를 유니코드 범주(Cc·Cf·Zl·Zp)로 넓힘, 긴 xn-- 이름은 해독하지 않고 경고.
// 근거: APP 보고서 결정 1 (검토 에이전트 text-gaps.mjs — 형식 문자 57개, punyDecode 60,000자 224ms). 화면 스크립트를 vm 문맥에서 실행한다.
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
const CAT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const LONG_WARN = ' ⚠ 이름이 DNS 길이 제한을 넘음';
const CYR_A = String.fromCodePoint(0x430);

test('결정 1: 검토 에이전트가 찾은 빈틈 57개 — 하나마다 ⟨U+XXXX⟩ 하나, 본문(keepLines)에서도', () => {
  const GAP = [
    ...range(0x0600, 0x0605), 0x06dd, 0x070f, 0x0890, 0x0891, 0x08e2, 0x180e, 0x2028, 0x2029, ...range(0x2061, 0x2064), ...range(0x206a, 0x206f),
    ...range(0xfff9, 0xfffb), 0x110bd, 0x110cd, ...range(0x13430, 0x1343f), ...range(0x1bca0, 0x1bca3), ...range(0x1d173, 0x1d17a),
  ];
  assert.equal(GAP.length, 57, '긍정 전제: 57개');
  const bad = [];
  for (const cp of GAP) {
    const s = `a${String.fromCodePoint(cp)}b`;
    for (const keep of [false, true]) {
      if (visible(s, keep) !== `a${mark(cp)}b` || hiddenCount(s, keep) !== 1) bad.push(`${mark(cp)} keep=${keep} → ${JSON.stringify(visible(s, keep))}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('결정 1: 범주 Cc·Cf·Zl·Zp 전부(탭·LF·CR은 본문에서만 그대로) — 빠진 코드포인트 0', () => {
  const all = [];
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    if (CAT.test(String.fromCodePoint(cp))) all.push(cp);
  }
  assert.ok(all.length > 150, `긍정 전제: 대상 ${all.length}개`);
  const missLine = all.filter((cp) => hiddenCount(`a${String.fromCodePoint(cp)}b`, false) !== 1);
  const missBody = all.filter((cp) => ![9, 10, 13].includes(cp) && hiddenCount(`a${String.fromCodePoint(cp)}b`, true) !== 1);
  assert.deepEqual(missLine.map(mark), [], '줄(keepLines 아님)');
  assert.deepEqual(missBody.map(mark), [], '본문(keepLines)');
});

// 63자 넘는 xn-- 꼬리표: URL API로 만든다(지금 해독기가 실제로 해독하는 이름)
const longHost = new URL(`http://${CYR_A.repeat(70)}.invalid/`).hostname;

test('결정 1: xn-- 꼬리표가 63자를 넘으면 해독하지 않고 길이 경고', () => {
  const label = longHost.split('.')[0];
  assert.ok(label.startsWith('xn--') && label.length > 63, `긍정 전제: ${label.length}자 xn-- 꼬리표`);
  assert.equal(hostNote(`http://${longHost}/a8`), LONG_WARN);
  assert.equal(hostNote(`${longHost}:443`), LONG_WARN, 'CONNECT 대상');
  assert.equal(punyDecode(label.slice(4)), null, '59자 넘는 punycode는 해독하지 않음');
});

test('결정 1: 꼬리표는 짧아도 이름 전체가 253자를 넘으면 길이 경고', () => {
  const host = `${Array.from({ length: 5 }, () => 'a'.repeat(60)).join('.')}.xn--pple-43d.invalid`;
  assert.ok(host.length > 253, `긍정 전제: ${host.length}자`);
  assert.equal(hostNote(`http://${host}/`), LONG_WARN);
});
