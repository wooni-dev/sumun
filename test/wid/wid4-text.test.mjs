// [WID-4] ui/widget.js 순수 함수 — 새 동작. 화면 스크립트(일반 스크립트)를 vm 문맥에서 text.js 다음에 실행해 전역 함수를 부른다(app7-text와 같은 방식).
// 사례: docs/ai/wid-cases.md WD12·WD14·WD15·WD16, WE1, 결정 WJ2 (가)·WJ5 (나), wid3-cases WK13·WN5 (가), 계획 결정 W4a·W4b·W4c(progress.md "[WID-4] 계획").
// 숨은 문자는 String.fromCodePoint로 만든다(도구가 \u 표기를 실제 글자로 바꾸는 일을 피함).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const ctx = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'text.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'widget.js'), 'utf8'), ctx);
const { widgetHost, widgetLine, keepRecent, groupCount } = ctx;

const cp = (...c) => String.fromCodePoint(...c);
const RLO = cp(0x202e);
const LS = cp(0x2028);
const HF = cp(0x3164); // 한글 채움
const CYR_A = cp(0x430); // 키릴 а
const ZWJ = cp(0x200d);
const FAMILY = cp(0x1f468) + ZWJ + cp(0x1f469) + ZWJ + cp(0x1f467);
const flow = (o) => ({ id: 1, rev: 1, method: 'GET', url: 'http://a.test/', status: 200, error: null, ...o });

test('WJ2·W4b: 위젯 호스트 = 평문은 호스트:포트만(사용자 정보·경로·쿼리·조각 뺌), CONNECT 대상은 사용자 정보만 빼고 그대로', () => {
  const cases = [
    ['http://u:pw@127.0.0.1:8080/secret-path?token=MARK#frag', '127.0.0.1:8080'],
    ['http://accounts.google.com@evil.test/login', 'evil.test'],
    ['http://a.test?q=1', 'a.test'],
    ['http://a.test#f', 'a.test'],
    ['http://a.test/p?x=@b.test', 'a.test'],
    ['https://[::1]:8443/x?y', '[::1]:8443'],
    ['a.test:443', 'a.test:443'],
    ['u:p@a.test:443', 'a.test:443'],
    ['<svg/onload=x>:443', '<svg/onload=x>:443'],
  ];
  const bad = cases.filter(([u, want]) => widgetHost(u) !== want).map(([u, want]) => `${u} → ${JSON.stringify(widgetHost(u))} (기대 ${want})`);
  assert.deepEqual(bad, []);
});

test('WD15·WK13: 줄 글자(메서드·호스트·결과)에 쿼리·경로·비밀번호가 없다 — 호스트는 있다(긍정 전제)', () => {
  const l = widgetLine(flow({ method: 'POST', url: 'http://wd4user:wd4pass@127.0.0.1:9000/secret-path?token=WD4MARK#frag', status: 201 }));
  assert.ok(l, '줄 글자가 있음');
  assert.equal(l.method, 'POST');
  assert.equal(l.host, '127.0.0.1:9000', '긍정 전제: 호스트');
  assert.equal(l.result, '201');
  const all = JSON.stringify(l);
  for (const no of ['WD4MARK', 'secret-path', 'wd4pass', 'wd4user', 'frag', 'http']) assert.equal(all.includes(no), false, `줄 글자에 ${no} 없음: ${all}`);
});

test('결과 칸: 상태 숫자, 없으면 오류 코드, 둘 다 없으면 진행 중 표시', () => {
  assert.equal(widgetLine(flow({ status: 404 }))?.result, '404');
  assert.equal(widgetLine(flow({ status: null, error: 'unreachable' }))?.result, 'unreachable');
  assert.equal(widgetLine(flow({ method: 'CONNECT', url: 'a.test:443', status: null, error: null }))?.result, '…');
});

test('WD12: 숨은 문자(방향 바꿈·줄 구분·한글 채움)는 메서드·호스트·결과 모두 ⟨U+XXXX⟩ 표시로', () => {
  const l = widgetLine(flow({ method: `GET${RLO}`, url: `a${RLO}gnp.exe${LS}x${HF}.test:443`, status: null, error: `e${RLO}` }));
  assert.ok(l, '줄 글자가 있음');
  assert.equal(l.method, 'GET⟨U+202E⟩');
  assert.equal(l.host, 'a⟨U+202E⟩gnp.exe⟨U+2028⟩x⟨U+3164⟩.test:443');
  assert.equal(l.result, 'e⟨U+202E⟩');
  for (const c of [RLO, LS, HF]) assert.equal(JSON.stringify(l).includes(c), false, `원래 글자 U+${c.codePointAt(0).toString(16)} 없음`);
  // 긍정 전제: 숨은 문자 없는 줄은 표시 0
  assert.equal(JSON.stringify(widgetLine(flow({ url: 'http://plain.test/' }))).includes('⟨U+'), false);
});

test('WD14·WE1·W4a: 동형(섞인 문자)은 경고, apple.com·한글 도메인·이모지는 경고 없음, 국제 이름은 유니코드로·IDN 표시', () => {
  const c = (url) => widgetLine(flow({ method: 'CONNECT', url, status: 200 }));
  const puny = c('xn--pple-43d.com:443');
  assert.equal(puny?.warn, '⚠ 섞인 문자', `xn--pple-43d.com: ${JSON.stringify(puny)}`);
  assert.equal(puny.host, `${CYR_A}pple.com:443`, 'xn--는 유니코드로');
  assert.equal(puny.idn, true);
  const raw = c(`${CYR_A}pple.com:443`);
  assert.equal(raw?.warn, '⚠ 섞인 문자', '유니코드로 온 섞인 이름');
  assert.equal(raw.idn, true);
  const apple = c('apple.com:443');
  assert.equal(apple?.warn, '', 'apple.com 경고 없음');
  assert.equal(apple.idn, false, 'ASCII 이름은 IDN 표시 없음');
  const ko = c('xn--3e0b707e.kr:443');
  assert.equal(ko?.host, `${cp(0xd55c, 0xad6d)}.kr:443`, '한국.kr로 읽힘');
  assert.equal(ko.warn, '', '한글 도메인 경고 없음');
  assert.equal(ko.idn, true);
  const emoji = c(`${FAMILY}.test:443`);
  assert.equal(emoji?.host, `${FAMILY}.test:443`, '이모지 결합(ZWJ)은 그대로');
  assert.equal(emoji.warn, '');
  // DNS 길이 제한(꼬리표 63자)을 넘는 이름은 해독하지 않고 경고
  const long = c(`${'a'.repeat(64)}.test:443`);
  assert.equal(long?.warn, '⚠ 긴 이름');
});

test('WD16·WK13·W4c: keepRecent는 id가 큰 n줄만 줄 글자로 둔다(URL 원문 없음), 같은 id는 갱신, 작은 옛 id는 들이지 않음', () => {
  const store = new Map();
  const flows = Array.from({ length: 2000 }, (_, i) => flow({ id: i + 1, rev: i + 1, url: `http://h${i + 1}.test/p?token=KEEPMARK` }));
  assert.equal(keepRecent(store, flows, 8), true, '바뀜');
  assert.deepEqual([...store.keys()].sort((a, b) => a - b), [1993, 1994, 1995, 1996, 1997, 1998, 1999, 2000]);
  assert.equal(store.get(2000)?.host, 'h2000.test', '줄 글자');
  const kept = JSON.stringify([...store.values()]);
  assert.equal(kept.includes('KEEPMARK') || kept.includes('http'), false, `남긴 것에 URL 원문 없음: ${kept.slice(0, 200)}`);
  // 같은 id 갱신(CONNECT 결과가 나중에 옴)
  assert.equal(keepRecent(store, [flow({ id: 2000, rev: 2001, method: 'CONNECT', url: 'h2000.test:443', status: 404 })], 8), true);
  assert.equal(store.get(2000)?.result, '404');
  // 지금 둔 것보다 작은 옛 id(오래된 터널이 끝남)는 들이지 않음
  assert.equal(keepRecent(store, [flow({ id: 5, rev: 2002 })], 8), false);
  assert.equal(store.has(5), false);
  assert.equal(store.size, 8);
  // 빈 응답은 바뀐 것 없음
  assert.equal(keepRecent(store, [], 8), false);
});

test('WJ5: 건수 글자는 세 자리마다 쉼표(줄이지 않음)', () => {
  assert.equal(groupCount(0), '0');
  assert.equal(groupCount(999), '999');
  assert.equal(groupCount(1234567), '1,234,567');
});
