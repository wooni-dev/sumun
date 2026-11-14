// CORE-4 보안 검토 실험(별도 컨텍스트 에이전트, 2026-11-14).
// 실행: node scripts/probe/core4-review/run.mjs [resolve|order|addrs|curlform|app|raw|all]  (all은 전부)
// - r4probe.rs 를 %TEMP%\sumun-core4-review\r4probe 에 복사해 cargo build --offline 으로 빌드한다(std만).
// - 127.0.0.1·::1(과 addrs 모드에서 0.0.0.0/::)의 임시 포트만 쓴다. hosts·레지스트리·방화벽·시스템 프록시는 바꾸지 않는다.
// - app 모드는 이미 빌드된 target/debug/sumun.exe(현재 main = CORE-3까지)를 --port 로 띄워 curl로 지금 동작을 본다. 끝나면 끈다.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve as pres } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repo = pres(here, '..', '..', '..');
const mode = process.argv[2] ?? 'all';
const on = (m) => mode === m || mode === 'all';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildProbe() {
  const crate = join(os.tmpdir(), 'sumun-core4-review', 'r4probe');
  const cargo = join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
  mkdirSync(join(crate, 'src'), { recursive: true });
  copyFileSync(join(here, 'r4probe.rs'), join(crate, 'src', 'main.rs'));
  writeFileSync(join(crate, 'Cargo.toml'), '[package]\nname = "r4probe"\nversion = "0.0.0"\nedition = "2021"\n\n[dependencies]\n');
  execFileSync(cargo, ['build', '--offline', '-q'], { cwd: crate, stdio: 'inherit' });
  return join(crate, 'target', 'debug', 'r4probe.exe');
}

function freePort(host = '127.0.0.1') {
  return new Promise((res) => { const s = net.createServer().listen(0, host, () => { const p = s.address().port; s.close(() => res(p)); }); });
}
// 목적지 역할: 받은 연결 수를 세고 HTTP 200 + 표식을 돌려준다
function dest(host, port, tag) {
  return new Promise((res, rej) => {
    const st = { connections: 0, lines: [] };
    const s = net.createServer((k) => {
      st.connections++;
      k.on('error', () => {});
      let buf = '';
      k.on('data', (d) => {
        buf += d.toString('latin1');
        if (buf.includes('\r\n\r\n')) {
          st.lines.push(buf.split('\r\n')[0]);
          k.end(`HTTP/1.1 200 OK\r\nContent-Length: ${tag.length}\r\nConnection: close\r\n\r\n${tag}`);
        }
      });
    });
    s.once('error', rej);
    s.listen({ host, port, ipv6Only: host === '::' ? false : undefined }, () => res({ s, st }));
  });
}
// curl은 비동기로 띄운다(같은 프로세스의 가짜 서버가 응답할 수 있게)
function curl(args, maxTime = 8) {
  const t = Date.now();
  return new Promise((res) => {
    const c = spawn('curl', ['-s', '-o', '-', '-w', '\n%{http_code}', '--max-time', String(maxTime), ...args]);
    let out = '';
    c.stdout.on('data', (d) => { out += d.toString('latin1'); });
    c.on('close', () => {
      const i = out.lastIndexOf('\n');
      res({ code: out.slice(i + 1), body: out.slice(0, i).slice(0, 60).replace(/\s+/g, ' '), ms: Date.now() - t });
    });
  });
}

let exe;
if (['resolve', 'order', 'addrs', 'all'].includes(mode)) exe = buildProbe();
const run = (...a) => process.stdout.write(execFileSync(exe, a, { encoding: 'utf8' }));

if (on('resolve')) run('resolve', ...process.argv.slice(3));

if (on('order')) {
  // A: 127.0.0.1에만 열린 개발 서버(예: 127.0.0.1:3000) / B: ::1에만 열린 개발 서버(예: Vite 기본 'localhost'가 ::1에 열림)
  for (const host of ['127.0.0.1', '::1']) {
    let p;
    for (;;) { p = await freePort(host); if (await new Promise((r) => { const s = net.createServer().once('error', () => r(false)).listen(p, host === '::1' ? '127.0.0.1' : '::1', () => s.close(() => r(true))); })) break; }
    const d = await dest(host, p, 'X');
    console.log(`ORDER-CASE server only on ${host}:${p}`);
    run('order', String(p));
    d.s.close();
  }
}

if (on('addrs')) {
  // 0.0.0.0·:: 에 열린 서버(다른 프로그램 역할)에 "특수 주소"로 닿는지
  const p = await freePort();
  const d = await dest('::', p, 'ANY');
  console.log(`ADDRS server on [::]:${p} (dual-stack)`);
  run('addrs', String(p));
  d.s.close();
}

if (on('curlform')) {
  // curl이 absolute-form·CONNECT 대상으로 실제로 무엇을 보내는지(가짜 프록시가 첫 줄을 받는다)
  const fp = await freePort();
  const lines = [];
  const fake = net.createServer((k) => {
    k.on('error', () => {});
    let buf = '';
    k.on('data', (d) => { buf += d.toString('latin1'); if (buf.includes('\r\n\r\n')) { lines.push(buf.split('\r\n')[0]); k.end('HTTP/1.1 502 X\r\nContent-Length: 0\r\n\r\n'); } });
  });
  await new Promise((r) => fake.listen(fp, '127.0.0.1', r));
  const urls = ['http://0x7f000001:3000/', 'http://127.1:3000/', 'http://2130706433:3000/', 'http://0177.0.0.1:3000/', 'http://0:3000/',
    'http://LVH.ME:3000/', 'http://lvh.me.:3000/', 'http://localhost.:3000/', 'http://LOCALHOST:3000/', 'http://App.LocalHost:3000/',
    'http://ｌｖｈ.me:3000/', 'http://[::ffff:127.0.0.1]:3000/', 'http://[0:0:0:0:0:0:0:1]:3000/', 'http://[fe80::1%251]:3000/',
    'http://%6c%76%68.me:3000/'];
  for (const u of urls) {
    lines.length = 0;
    await curl(['-x', `http://127.0.0.1:${fp}`, u], 3);
    const a = lines[0] ?? '(보내지 않음)';
    lines.length = 0;
    await curl(['-p', '-x', `http://127.0.0.1:${fp}`, u], 3);
    const c = lines[0] ?? '(보내지 않음)';
    console.log(`CURLLINE ${JSON.stringify(u)}\n   absolute: ${JSON.stringify(a)}\n   connect : ${JSON.stringify(c)}`);
  }
  fake.close();
}

if (on('app')) {
  // 현재 앱(CORE-3까지)의 동작 기준선: 리바인딩 이름·*.localhost·숫자 이름
  const app = join(repo, 'target', 'debug', 'sumun.exe');
  if (!existsSync(app)) { console.log('APP 없음: ' + app); process.exit(0); }
  const P = await freePort();
  const D = await freePort();
  const d4 = await dest('127.0.0.1', D, 'DEST-V4');
  const child = spawn(app, ['--port', String(P)], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 100; i++) { const ok = await new Promise((r) => { const k = net.connect(P, '127.0.0.1', () => { k.destroy(); r(true); }); k.on('error', () => r(false)); }); if (ok) break; await sleep(100); }
    const px = `http://127.0.0.1:${P}`;
    const cases = [
      ['plain', `http://127.0.0.1:${D}/ip`], ['plain', `http://localhost:${D}/localhost`], ['plain', `http://LOCALHOST:${D}/LOCALHOST`],
      ['plain', `http://localhost.:${D}/localhost-dot`], ['plain', `http://[::1]:${D}/v6-closed`],
      ['plain', `http://lvh.me:${D}/lvh`], ['plain', `http://LVH.ME:${D}/LVH`], ['plain', `http://lvh.me.:${D}/lvh-dot`],
      ['plain', `http://localhost.lvh.me:${D}/localhost-lvh`], ['plain', `http://127.0.0.1.nip.io:${D}/nip`],
      ['plain', `http://app.localhost:${D}/app-localhost`], ['plain', `http://app.localhost.:${D}/app-localhost-dot`],
      ['plain', `http://0x7f000001:${D}/hex`], ['plain', `http://2130706433:${D}/dec`],
      ['connect', `http://lvh.me:${D}/c-lvh`], ['connect', `http://app.localhost:${D}/c-app`], ['connect', `http://localhost:${D}/c-localhost`],
      ['connect', `http://localhost.:${D}/c-localhost-dot`], ['connect', `http://0x7f000001:${D}/c-hex`],
    ];
    for (const [kind, u] of cases) {
      const before = d4.st.connections;
      const r = await curl([...(kind === 'connect' ? ['-p'] : []), '-x', px, u], 10);
      console.log(`APP ${kind.padEnd(7)} ${u.padEnd(44)} -> ${r.code} ${r.ms}ms dest+${d4.st.connections - before} body=${JSON.stringify(r.body)}`);
    }
  } finally {
    child.kill();
    d4.s.close();
  }
}

// raw: 원시 소켓으로 프록시에 그대로 보낸다(curl이 바꾸는 표기를 그대로 보내기 위해) — 현재 앱 기준선
function rawSend(port, text, wait = 12000) {
  const t = Date.now();
  return new Promise((res) => {
    const k = net.connect(port, '127.0.0.1');
    let buf = '';
    k.on('connect', () => k.write(Buffer.from(text, 'latin1')));
    k.on('data', (d) => { buf += d.toString('latin1'); });
    const done = () => res({ first: buf.split('\r\n')[0], ms: Date.now() - t });
    k.on('close', done);
    k.on('error', done);
    k.setTimeout(wait, () => k.destroy());
  });
}
if (on('raw')) {
  const app = join(repo, 'target', 'debug', 'sumun.exe');
  const P = await freePort();
  const D = await freePort();
  const d4 = await dest('127.0.0.1', D, 'DEST-V4');
  const child = spawn(app, ['--port', String(P)], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 100; i++) { const ok = await new Promise((r) => { const k = net.connect(P, '127.0.0.1', () => { k.destroy(); r(true); }); k.on('error', () => r(false)); }); if (ok) break; await sleep(100); }
    const reqs = [
      `GET http://0x7f000001:${D}/hex HTTP/1.1\r\nHost: x\r\n\r\n`,
      `GET http://2130706433:${D}/dec HTTP/1.1\r\nHost: x\r\n\r\n`,
      `GET http://0:${D}/zero HTTP/1.1\r\nHost: x\r\n\r\n`,
      `GET http://[::1]:${D}/v6 HTTP/1.1\r\nHost: x\r\n\r\n`,
      `GET http://[::ffff:127.0.0.1]:${D}/mapped HTTP/1.1\r\nHost: x\r\n\r\n`,
      `GET http://127.0.0.2:${D}/127-2 HTTP/1.1\r\nHost: x\r\n\r\n`,
      `GET http://[::1%251]:${D}/scope HTTP/1.1\r\nHost: x\r\n\r\n`,
      `GET http://::1:${D}/nobracket HTTP/1.1\r\nHost: x\r\n\r\n`,
      `GET http://${process.env.COMPUTERNAME}:${D}/computer HTTP/1.1\r\nHost: x\r\n\r\n`,
      `CONNECT 0x7f000001:${D} HTTP/1.1\r\nHost: x\r\n\r\n`,
      `CONNECT ${process.env.COMPUTERNAME}:${D} HTTP/1.1\r\nHost: x\r\n\r\n`,
      `CONNECT localhost.lvh.me:${D} HTTP/1.1\r\nHost: x\r\n\r\n`,
    ];
    for (const q of reqs) {
      const before = d4.st.connections;
      const r = await rawSend(P, q);
      console.log(`RAW ${JSON.stringify(q.split('\r\n')[0]).padEnd(56)} -> ${JSON.stringify(r.first)} ${r.ms}ms dest+${d4.st.connections - before}`);
    }
    // 느린 이름(숫자 이름 DNS) 10개를 동시에 보내는 동안 정상 요청 시간
    const slow = Array.from({ length: 10 }, (_, i) => rawSend(P, `GET http://${2130706433 + i}:${D}/slow${i} HTTP/1.1\r\nHost: x\r\n\r\n`));
    await sleep(100);
    const n = await rawSend(P, `GET http://127.0.0.1:${D}/normal HTTP/1.1\r\nHost: x\r\n\r\n`);
    const s = await Promise.all(slow);
    console.log(`RAW-CONCURRENT normal during 10 slow names -> ${JSON.stringify(n.first)} ${n.ms}ms; slow ms=${s.map((x) => x.ms).join(',')}`);
  } finally {
    child.kill();
    d4.s.close();
  }
}
