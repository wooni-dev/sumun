// [CORE-5 검토] 실험 실행기. 저장소 밖 파일은 %TEMP%\sumun-core5-review\ 아래에만 둔다. %LOCALAPPDATA%\sumun\은 건드리지 않는다.
// 사용: node scripts/probe/core5-review/run.mjs <zip|app> [sumun.exe 경로]
//  zip: Node zlib로 1GiB 0을 gzip·brotli·deflate로 압축한 크기(스트리밍, 메모리에 다 올리지 않음)
//  app: 이미 빌드된 target\debug\sumun.exe를 tauri-driver로 켜고 (1) 창에서 명령 인자·목록 밖 명령 (2) 끝나지 않는 응답의 기록 시점
//       (3) 다른 프로그램 역할의 가짜 요청 20,000개로 기록 늘리기 속도·메모리·DOM 줄 수·flows_since(0) 크기를 본다.
import zlib from 'node:zlib';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchApp, freePort, curl, sleep, waitFor } from '../../../test/core/_app.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const mode = process.argv[2];

function compressedSize(make, total) {
  return new Promise((res) => {
    const z = make();
    let n = 0;
    z.on('data', (c) => { n += c.length; });
    z.on('end', () => res(n));
    const chunk = Buffer.alloc(1024 * 1024);
    let left = total / chunk.length;
    const pump = () => {
      while (left > 0) {
        left--;
        if (!z.write(chunk)) return z.once('drain', pump);
      }
      z.end();
    };
    pump();
  });
}

if (mode === 'zip') {
  const G = 1024 * 1024 * 1024;
  for (const [name, make] of [
    ['gzip -9', () => zlib.createGzip({ level: 9 })],
    ['deflate -9', () => zlib.createDeflate({ level: 9 })],
    ['brotli q11', () => zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })],
  ]) {
    const t = Date.now();
    const n = await compressedSize(make, G);
    console.log(`1GiB 0 → ${name}: ${n}B (1:${Math.round(G / n)}), ${Date.now() - t}ms`);
  }
}

function workingSetMiB(pid) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).WorkingSet64`], { encoding: 'utf8' });
  return Math.round(Number(r.stdout.trim()) / 1024 / 1024);
}
function sumunPid(port) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`], { encoding: 'utf8' });
  return Number(r.stdout.trim());
}

// 연결 하나에 원문을 보내고 닫힐 때까지
function rawOnce(port, buf) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    k.on('connect', () => k.write(buf));
    k.on('data', () => {});
    k.on('close', () => res());
    k.on('error', () => res());
  });
}

if (mode === 'app') {
  const exe = process.argv[3] ?? path.join(ROOT, 'target', 'debug', 'sumun.exe');
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const ipc = (cmd, args) => app.asyncScript(`const done = arguments[arguments.length - 1];
    window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${args === undefined ? 'undefined' : JSON.stringify(args)})
      .then((v) => done({ ok: true, v: JSON.stringify(v).slice(0, 120) }), (e) => done({ ok: false, e: String(e).slice(0, 160) }));`);
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    const pid = sumunPid(port);
    console.log(`앱 켜짐: 포트 ${port}, pid ${pid}, 상태 "${await app.state()}"`);

    // (1) 창에서 명령 부르기
    console.log('## (1) 창 명령');
    for (const [cmd, args] of [
      ['flows_since', { after: 0 }], ['flows_since', { after: -1 }], ['flows_since', { after: '5' }], ['flows_since', { after: 1.5 }],
      ['flows_since', { after: 18446744073709551616 }], ['flows_since', {}], ['flows_since', { after: 0, extra: 'x' }],
      ['proxy_state', { anything: 1 }], ['pause', undefined], ['set_paused', { paused: true }],
      ['plugin:app|version', undefined], ['plugin:event|emit', { event: 'x', payload: 1 }], ['plugin:window|close', { label: 'main' }],
    ]) {
      console.log(`${cmd} ${JSON.stringify(args)} → ${JSON.stringify(await ipc(cmd, args))}`);
    }

    // (2) 끝나지 않는 응답(SSE 모양): 머리를 보낸 뒤 연결을 열어 둔다
    console.log('## (2) 끝나지 않는 응답');
    const dport = await freePort();
    const held = [];
    const dest = net.createServer((k) => {
      k.on('error', () => {});
      k.once('data', (d) => {
        const p = d.toString('latin1').split(' ')[1];
        held.push(k);
        if (p === '/sse') k.write('HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\ndata: 1\n\n');
        if (p === '/chunked') k.write('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n');
      });
    });
    await new Promise((r) => dest.listen(dport, '127.0.0.1', r));
    const clients = ['/sse', '/chunked'].map((p) => {
      const k = net.connect({ host: '127.0.0.1', port });
      let got = '';
      k.on('error', () => {});
      k.on('data', (d) => { got += d.toString('latin1'); });
      k.on('connect', () => k.write(`GET http://127.0.0.1:${dport}${p} HTTP/1.1\r\nHost: 127.0.0.1:${dport}\r\n\r\n`));
      return { p, k, got: () => got };
    });
    await sleep(2500);
    let rows = await app.rows();
    for (const c of clients) {
      console.log(`${c.p}: 클라이언트가 받은 바이트 ${c.got().length}(머리·첫 데이터 도착=${c.got().includes('\r\n\r\n')}), 2.5초 뒤 창에 그 줄 ${rows.some((t) => t.includes(c.p)) ? '있음' : '없음'}`);
    }
    for (const k of held) k.end();
    await sleep(1500);
    rows = await app.rows();
    for (const c of clients) console.log(`${c.p}: 목적지가 닫은 1.5초 뒤 창에 그 줄 ${rows.some((t) => t.includes(c.p)) ? '있음 ' + JSON.stringify(rows.find((t) => t.includes(c.p))) : '없음'}`);
    for (const c of clients) c.k.destroy();
    dest.close();

    // (3) 가짜 요청 20,000개(머리만, 프록시가 400으로 거절하고 기록하는 모양)
    console.log('## (3) 가짜 요청으로 기록 늘리기');
    const ws0 = workingSetMiB(pid);
    const rows0 = (await app.rows()).length;
    const N = 20000;
    const CONC = 50;
    const junk = Buffer.from('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
    const t0 = Date.now();
    let sent = 0;
    await Promise.all(Array.from({ length: CONC }, async () => {
      while (sent < N) { sent++; await rawOnce(port, junk); }
    }));
    const ms = Date.now() - t0;
    console.log(`보낸 가짜 요청 ${N}개: ${ms}ms (초당 ${Math.round(N / (ms / 1000))}개), 10,000개까지 약 ${Math.round(10000 / (N / ms))}ms`);
    const ok = await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${port + 0}/`]);
    console.log(`(참고) 폭주 직후 자기 포트 요청 응답 ${ok.code}`);
    const t1 = Date.now();
    await waitFor(async () => (await app.rows()).length >= rows0 + N, 60000, 'DOM 줄이 다 늘어남');
    console.log(`창 DOM 줄: ${rows0} → ${(await app.rows()).length} (다 그려지기까지 폭주 끝 뒤 ${Date.now() - t1}ms)`);
    const big = await app.asyncScript(`const done = arguments[arguments.length - 1]; const t = performance.now();
      window.__TAURI_INTERNALS__.invoke('flows_since', { after: 0 }).then((v) => done({ n: v.length, bytes: JSON.stringify(v).length, ms: Math.round(performance.now() - t) }), (e) => done(String(e)));`);
    console.log(`창에서 flows_since(0): ${JSON.stringify(big)}`);
    console.log(`sumun.exe 작업 집합: ${ws0}MiB → ${workingSetMiB(pid)}MiB`);
  } finally {
    await app.close();
  }
}
