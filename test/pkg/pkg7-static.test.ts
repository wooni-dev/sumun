// [PKG-7] 새 동작(정적): 시작 때 다른 포트 확인은 연결 시도 대신 OS 듣기 표(포트 주인)로, 주인이 sumun이 아니면 FOREIGN 경고
// (PKG 보고서 F4·F5, 결정 3)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

test('F4: run이 sysproxy::foreign_port를 부르고 proxy_state가 FOREIGN_WARNING을 붙임', () => {
  const app = read('src/app.rs');
  assert.match(app, /sysproxy::foreign_port\(/, 'run이 foreign_port를 부름');
  const ps = app.slice(app.indexOf('fn proxy_state('), app.indexOf('fn proxy_state(') + 2000);
  assert.match(ps, /sysproxy::FOREIGN_WARNING/, 'proxy_state가 FOREIGN_WARNING을 붙임');
  const m = read('src/core/sysproxy.rs').match(/pub const FOREIGN_WARNING: &str = "([^"]*)";/);
  assert.ok(m && m[1].startsWith('⚠') && m[1].includes('시스템 프록시'), `FOREIGN_WARNING 고정 글자: ${m?.[1]}`);
});

test('F5: 시작 때 포트 확인에 연결 시도(TcpStream::connect_timeout) 없음 — 듣기 표(port_owners_sumun)로', () => {
  const app = read('src/app.rs');
  assert.equal(app.includes('TcpStream::connect_timeout'), false, '루프백 연결 시도 없음');
  assert.match(app, /app_single::port_owners_sumun\(/, 'app.rs가 듣기 표 주인 판정을 씀');
  assert.match(read('src/app_single.rs'), /pub fn port_owners_sumun\(/, 'app_single.rs에 port_owners_sumun');
});
