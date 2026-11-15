// [CORE-5c] 실제 앱(이번 빌드 sumun.exe)·실제 curl: 평문 줄에 본문 크기가 보인다(R1 — 목록에는 크기만, N12).
// 사례: docs/ai/core5-cases.md V5·U1, 결정 N6·R1. 업로드는 목적지가 바이트 그대로 받는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, waitFor, curl } from './_app.mjs';

test('R1·V5: 2MiB 업로드 줄에 "요청 2097152B"와 (잘림), chunked 응답 줄에 "응답 10B", 목적지는 업로드를 그대로 받음', async () => {
  const exe = build();
  const got = {};
  const srv = http.createServer((req, res) => {
    const h = crypto.createHash('sha256');
    req.on('data', (d) => h.update(d));
    req.on('end', () => {
      got[req.url] = h.digest('hex');
      if (req.url === '/chunks') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('abc');
        res.write('defg');
        res.end('hij');
      } else res.end('ok');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const D = srv.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-core5c-app-'));
  const file = path.join(dir, 'up.bin');
  const data = Buffer.alloc(2 * 1024 * 1024, 7);
  fs.writeFileSync(file, data);
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    const up = await curl(['-x', `http://127.0.0.1:${port}`, '--data-binary', `@${file}`, '-H', 'Content-Type: application/octet-stream', `http://127.0.0.1:${D}/upload`]);
    assert.equal(up.code, '200', `업로드 ${up.code}`);
    assert.equal(got['/upload'], crypto.createHash('sha256').update(data).digest('hex'), '목적지가 받은 몸 = 보낸 2MiB');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/upload') && t.includes('요청 2097152B') && t.includes('(잘림)')), 5000, '업로드 줄에 요청 2097152B (잘림)');
    const ch = await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${D}/chunks`]);
    assert.equal(ch.body, 'abcdefghij');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/chunks') && t.includes('응답 10B') && !t.includes('(잘림)')), 5000, 'chunked 응답 줄에 응답 10B');
  } finally {
    // 서버를 먼저 닫는다 — app.close가 실패해도 열린 서버 때문에 파일이 끝나지 않는 일이 없게(CORE-5 결함 기록 2)
    srv.closeAllConnections();
    srv.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    await app.close();
  }
});
