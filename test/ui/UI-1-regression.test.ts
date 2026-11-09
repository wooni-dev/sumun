// [UI-1] 회귀(구현 전에도 통과해야 정상, O9): 대시보드는 루프백에만 열리고, close 뒤에는 닫힌다(SEC-1)
// [SEC-5] 테스트 수정(사용자 허용, 2026-11-09): 보안 규칙이 "127.0.0.1에만"에서 "루프백(127.0.0.1·::1)에만"으로 바뀌었다(SEC 결정 Q2, sec5-cases 결정 B).
//   원래 기대 "[::1]로는 안 된다" → "[::1]로도 접속되지만 Host [::1]은 허용 목록 밖(403)". close 뒤에는 두 주소 모두 닫힌다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createStore } from '../../src/store/store.ts';
import { startDashboard } from '../../src/dashboard/server.ts';

const connects = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(port, host, () => (s.destroy(), resolve(true)));
    s.on('error', () => resolve(false));
    s.setTimeout(1000, () => (s.destroy(), resolve(false)));
  });

// [::1]로 접속해 보낸 요청의 상태 줄
const statusVia6 = (port: number, host: string) =>
  new Promise<string>((resolve) => {
    const s = net.connect(port, '::1', () => s.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
    let buf = '';
    s.on('data', (c) => (buf += c));
    s.on('close', () => resolve(buf.split('\r\n')[0]));
    s.on('error', () => resolve(''));
    s.setTimeout(2000, () => s.destroy());
  });

test('회귀: 127.0.0.1과 [::1]로 접속되고 [::1]로 와도 Host [::1]은 403, close 뒤에는 둘 다 안 된다', async () => {
  const d = await startDashboard({ store: createStore(), port: 0 });
  try {
    assert.equal(await connects('127.0.0.1', d.port), true, '긍정 전제(O30)');
    assert.equal(await connects('::1', d.port), true, '[::1] 같은 포트(SEC-5)');
    assert.match(await statusVia6(d.port, `[::1]:${d.port}`), /^HTTP\/1\.1 403 /, 'Host [::1]은 허용 목록 밖');
  } finally {
    await d.close();
  }
  assert.equal(await connects('127.0.0.1', d.port), false);
  assert.equal(await connects('::1', d.port), false);
});
