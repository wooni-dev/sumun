// [CORE-4b] 실제 앱(이번 빌드 sumun.exe)을 임시 LOCALAPPDATA로 켜고(M17 (나) — 사용자의 실제 설정과 떼어 놓음),
// 허용 목록 파일이 실제로 읽히는지, 깨진 파일이면 막는 쪽·고정 문구인지 본다.
// 사례: docs/ai/core4b-cases.md A16·A19·A21·A27·A28·A30, 결정 M3·M12·M13·M14.
// _app.mjs는 불러올 때 LOCALAPPDATA로 드라이버 위치를 정하므로, 앱을 켜기 직전에만 바꾸고 끝나면 되돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, curl } from './_app.mjs';

function dest() {
  const s = { conns: 0, port: 0, server: null };
  s.server = net.createServer((k) => {
    s.conns++;
    k.on('error', () => {});
    k.on('data', () => k.end('HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok'));
  });
  return new Promise((r) => s.server.listen(0, '127.0.0.1', () => { s.port = s.server.address().port; r(s); }));
}

function tempLad(settings) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-core4b-app-'));
  if (settings != null) {
    fs.mkdirSync(path.join(d, 'sumun'));
    fs.writeFileSync(path.join(d, 'sumun', 'settings.json'), settings);
  }
  return d;
}

// 앱 창(WebView2)이 임시 폴더에 남긴 파일이 아직 잠겨 있을 수 있다 — 지우기 실패는 무시한다
function cleanup(d) {
  try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
}

async function launchWith(exe, port, lad) {
  const saved = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = lad;
  try {
    return await launchApp(exe, String(port));
  } finally {
    process.env.LOCALAPPDATA = saved;
  }
}

test('A28·M13·M14: 허용 목록의 lvh.me는 200·줄에 허용, 목록 밖은 403, 상태에 "허용 이름 1개"', async () => {
  const exe = build();
  const d = await dest();
  const lad = tempLad('{"allow":["lvh.me"]}');
  const port = await freePort();
  const app = await launchWith(exe, port, lad);
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    const st = await app.state();
    assert.ok(st.includes('허용 이름 1개'), `상태: ${st}`);
    const ok = await curl(['-x', `http://127.0.0.1:${port}`, `http://lvh.me:${d.port}/allowed`]);
    assert.equal(ok.code, '200', `허용한 lvh.me: ${ok.code} ${ok.body}`);
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/allowed') && t.includes('허용') && t.includes(`→ 127.0.0.1:${d.port}`)), 5000, '/allowed 줄에 허용과 연결 주소');
    const before = d.conns;
    const no = await curl(['-x', `http://127.0.0.1:${port}`, `http://localhost.lvh.me:${d.port}/unlisted`]);
    assert.equal(no.code, '403', `목록 밖 localhost.lvh.me: ${no.code}`);
    assert.equal(d.conns, before, '목록 밖 이름으로 목적지 연결 0');
  } finally {
    // [INFRA-18] app.close가 실패해도 서버는 닫는다
    try { await app.close(); } finally {
      d.server.close();
      cleanup(lad);
    }
  }
});

test('M3·M12·A19·A27: 깨진 설정이면 "설정을 읽지 못함"·lvh.me 403, 상태에 파일 내용·경로 없음', async () => {
  const exe = build();
  const d = await dest();
  const lad = tempLad('{"allow":"lvh.me"}');
  const port = await freePort();
  const app = await launchWith(exe, port, lad);
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    const st = await app.state();
    assert.ok(st.includes('설정을 읽지 못함'), `상태: ${st}`);
    assert.ok(!st.includes('lvh.me') && !st.includes(lad) && !st.includes('sumun-core4b-app') && !st.includes('꺼짐'), `상태에 내용·경로·꺼짐 없음: ${st}`);
    const r = await curl(['-x', `http://127.0.0.1:${port}`, `http://lvh.me:${d.port}/broken`]);
    assert.equal(r.code, '403', `깨진 설정에서 lvh.me: ${r.code}`);
    assert.equal(d.conns, 0, '목적지 연결 0');
  } finally {
    try { await app.close(); } finally {
      d.server.close();
      cleanup(lad);
    }
  }
});
