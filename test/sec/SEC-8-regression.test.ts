// [SEC-8] 회귀: 구현 전에도 통과해야 정상(O9). 인증서 칸은 상세에만 — 목록 요약·실시간 알림·터미널 요약 줄·평문 기록에는 없다(sec8-cases P8).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/store/store.ts';
import { formatSummary } from '../../src/cli.ts';
import type { Flow } from '../../src/flow/flow.ts';

const SHA = 'AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89';
const SUBJECT = 'CN=peer-subject-marker.test';
const flow = (id: number): Flow =>
  ({
    id,
    startedAt: Date.now(),
    durationMs: 1,
    request: { method: 'GET', url: '/x', httpVersion: '1.1', headers: [['host', 'a.test']], target: { scheme: 'https', host: 'a.test', port: 443, path: '/x' }, body: Buffer.alloc(0), bodySize: 0, bodyTruncated: false },
    response: { status: 200, statusMessage: 'OK', httpVersion: '1.1', headers: [], body: Buffer.alloc(0), bodySize: 0, bodyTruncated: false },
    tls: { sni: 'a.test', peer: { subject: SUBJECT, issuer: 'CN=issuer-marker', san: 'DNS:san-marker.test', sha256: SHA, validFrom: 1, validTo: 2 } },
  }) as Flow;

test('회귀 P8: 목록 요약(store.list)과 실시간 알림(subscribe)에 인증서 글자가 없다 — 요약은 있다(전제)', () => {
  const store = createStore();
  const events: unknown[] = [];
  store.subscribe((e) => void events.push(e));
  store.addFlow(flow(1));
  const list = store.list();
  assert.equal(list.length, 1, '긍정 전제: 요약이 있다');
  assert.ok(events.length >= 1, '긍정 전제: 알림이 있다');
  const text = JSON.stringify([list, events]);
  for (const m of ['peer-subject-marker', 'issuer-marker', 'san-marker', SHA]) assert.ok(!text.includes(m), m);
});

test('회귀 P8: 터미널 요약 줄(formatSummary)에 인증서 글자가 없다 — 줄은 있다(전제)', () => {
  const line = formatSummary(flow(2));
  assert.match(line, /GET a\.test:443 200/, '긍정 전제');
  for (const m of ['peer-subject-marker', 'issuer-marker', 'san-marker', SHA]) assert.ok(!line.includes(m), m);
});
