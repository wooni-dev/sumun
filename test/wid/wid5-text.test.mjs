// [WID-5] 위젯 호스트 칸은 호스트:포트만 — 스킴 없는 주소·http:/ 꼴·경로 붙은 CONNECT 대상·사용자 정보 속 ?에서도 경로·쿼리·비밀번호가 보이지 않는다.
// 사례: WID 보고서 결정 1(검토 에이전트 scripts/review/wid/widget-review.mjs A·B 입력). ui/widget.js를 vm 문맥에서 text.js 다음에 실행한다(wid4-text와 같은 방식).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const ctx = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'text.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'widget.js'), 'utf8'), ctx);
const { widgetHost, widgetLine } = ctx;
const flow = (o) => ({ id: 1, rev: 1, method: 'GET', url: 'http://a.test/', status: null, error: 'bad-request', ...o });

// 각 입력의 호스트 칸이 기대와 같다. 같은 실행에서 평범한 주소는 호스트가 보인다(긍정 전제 — O30)
function assertHosts(cases) {
  const bad = cases.filter(([u, want]) => widgetHost(u) !== want).map(([u, want]) => `${u} → ${JSON.stringify(widgetHost(u))} (기대 ${want})`);
  assert.deepEqual(bad, []);
  assert.equal(widgetHost('http://u:pw@127.0.0.1:8080/p?q=1'), '127.0.0.1:8080', '긍정 전제: 평범한 주소는 호스트:포트');
}

test('결정 1: 스킴 없이 /로 시작하는 주소(프록시에 바로 보낸 요청)는 고정 글자 "(경로만)"', () => {
  assertHosts([
    ['/login?password=SECRET', '(경로만)'],
    ['//host.example/p?password=SECRET', '(경로만)'],
    ['/', '(경로만)'],
  ]);
});

test('결정 1: 슬래시가 하나뿐인 스킴(http:/h/p?…)도 호스트만', () => {
  assertHosts([
    ['http:/host.example/p?password=SECRET', 'host.example'],
    ['https:/host.example:8443?x=SECRET', 'host.example:8443'],
  ]);
});

test('결정 1: 사용자 정보 속 ?·# 뒤에 @가 있으면(호스트가 애매) 고정 글자 "(주소 해석 못 함)" — 비밀번호 앞부분이 보이지 않음', () => {
  assertHosts([
    ['http://user:pa?ss@host.example/', '(주소 해석 못 함)'],
    ['http://user:pa#ss@host.example/x', '(주소 해석 못 함)'],
    ['http://a.test?x=@b.test', '(주소 해석 못 함)'],
  ]);
});

test('결정 1: 경로·쿼리·조각이 붙은 CONNECT 대상은 고정 글자 "(잘못된 대상)"', () => {
  assertHosts([
    ['host.example/p?secret=SECRET:443', '(잘못된 대상)'],
    ['host.example:443#SECRET', '(잘못된 대상)'],
    ['u:p@host.example?SECRET:443', '(잘못된 대상)'],
  ]);
});

test('결정 1: 위 입력의 위젯 줄 글자 전체에 SECRET·password·secret·경로·사용자 정보가 없다(결과 칸은 있음 — 긍정 전제)', () => {
  const urls = ['/login?password=SECRET', '//host.example/p?password=SECRET', 'http:/host.example/p?password=SECRET', 'http://user:pa?ss@host.example/',
    'host.example/p?secret=SECRET:443'];
  for (const url of urls) {
    const l = widgetLine(flow({ url, method: url.includes(':443') ? 'CONNECT' : 'GET' }));
    assert.equal(l.result, 'bad-request', '긍정 전제: 줄 글자가 만들어짐');
    const all = JSON.stringify(l);
    for (const no of ['SECRET', 'password', 'secret', 'login', '/p', 'user', 'pa']) assert.equal(all.includes(no), false, `${url}: 줄 글자에 ${no} 없음 — ${all}`);
  }
});
