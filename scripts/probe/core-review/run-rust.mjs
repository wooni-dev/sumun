// CORE 보안 검토: rprobe.rs 를 %TEMP%\sumun-core-review\rprobe 에 복사해 빌드하고 실행한다.
// 실행: node scripts/probe/core-review/run-rust.mjs [ip|resolve|parse|bind|all]
// 127.0.0.1·::1·0.0.0.0·:: 의 임시 포트만 쓴다. 시스템 설정은 바꾸지 않는다.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const crate = join(os.tmpdir(), 'sumun-core-review', 'rprobe');
const cargo = join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
mkdirSync(join(crate, 'src'), { recursive: true });
copyFileSync(join(here, 'rprobe.rs'), join(crate, 'src', 'main.rs'));
writeFileSync(join(crate, 'Cargo.toml'), '[package]\nname = "rprobe"\nversion = "0.0.0"\nedition = "2021"\n\n[dependencies]\nhttparse = "=1.10.1"\n');
execFileSync(cargo, ['build', '--offline', '-q'], { cwd: crate, stdio: 'inherit' });
const exe = join(crate, 'target', 'debug', 'rprobe.exe');
const mode = process.argv[2] ?? 'all';
const run = (...a) => process.stdout.write(execFileSync(exe, a, { encoding: 'utf8' }));

for (const m of ['ip', 'resolve', 'parse']) if (mode === m || mode === 'all') run(m);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  // 0 으로 열어 번호를 받고 닫은 뒤, 같은 번호를 쓴다(테스트용).
  return new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p + 7)); }); });
}
function rustBind(addr, tag, secs = 4) {
  const c = spawn(exe, ['bind', addr, String(secs), tag]);
  return new Promise((res) => c.stdout.once('data', (d) => res({ out: d.toString().trim(), c })));
}
function nodeListen(host, port, tag) {
  return new Promise((res) => {
    const s = net.createServer((k) => { k.on('error', () => {}); k.end(`I-AM-${tag}\n`); });
    s.once('error', (e) => res({ ok: false, err: e.code }));
    s.listen({ host, port }, () => res({ ok: true, s }));
  });
}
function who(host, port) {
  return new Promise((res) => {
    const k = net.connect({ host, port, timeout: 1500 });
    let buf = '';
    k.on('connect', () => k.write('x'));
    k.on('data', (d) => { buf += d; });
    k.on('end', () => res(buf.trim() || 'empty'));
    k.on('close', () => res(buf.trim() || 'closed'));
    k.on('timeout', () => { k.destroy(); res('timeout'); });
    k.on('error', (e) => res(e.code));
  });
}
async function probeAll(P) {
  return { v4: await who('127.0.0.1', P), v6: await who('::1', P), localhost: await who('localhost', P) };
}

if (mode === 'bind' || mode === 'all') {
  // S1: 우리(Rust)가 127.0.0.1:P 를 먼저 연 뒤 다른 프로그램(Node)이 같은 포트의 다른 주소를 열 수 있나
  for (const other of ['0.0.0.0', '::', '::1']) {
    const P = await freePort();
    const r = await rustBind(`127.0.0.1:${P}`, 'RUST');
    const n = await nodeListen(other, P, `OTHER(${other})`);
    console.log(`BIND-S1 rust 127.0.0.1:${P} ${r.out} | other ${other}:${P} ok=${n.ok}${n.err ? ' ' + n.err : ''} | who=${JSON.stringify(await probeAll(P))}`);
    n.s?.close(); r.c.kill(); await sleep(100);
  }
  // S2: 다른 프로그램(Node)이 먼저 0.0.0.0 / :: / ::1 을 연 뒤 우리(Rust)가 127.0.0.1:P 를 열 수 있나
  for (const other of ['0.0.0.0', '::', '::1']) {
    const P = await freePort();
    const n = await nodeListen(other, P, `OTHER(${other})`);
    const r = await rustBind(`127.0.0.1:${P}`, 'RUST');
    console.log(`BIND-S2 other ${other}:${P} ok=${n.ok} | rust 127.0.0.1:${P} ${r.out} | who=${JSON.stringify(await probeAll(P))}`);
    n.s?.close(); r.c.kill(); await sleep(100);
  }
  // S3: 다른 Rust 프로그램이 먼저 0.0.0.0 / [::] 를 연 뒤 Rust 가 127.0.0.1:P 를 열 수 있나(Node 옵션 영향 제거)
  for (const other of ['0.0.0.0', '[::]']) {
    const P = await freePort();
    const o = await rustBind(`${other}:${P}`, `OTHER-RUST(${other})`);
    const r = await rustBind(`127.0.0.1:${P}`, 'RUST');
    console.log(`BIND-S3 other-rust ${other}:${P} ${o.out} | rust 127.0.0.1:${P} ${r.out} | who=${JSON.stringify(await probeAll(P))}`);
    o.c.kill(); r.c.kill(); await sleep(100);
  }
  // S4: 우리가 127.0.0.1 과 ::1 을 모두 열면 다른 프로그램이 ::1·:: 를 열 수 있나
  {
    const P = await freePort();
    const a = await rustBind(`127.0.0.1:${P}`, 'RUST-V4');
    const b = await rustBind(`[::1]:${P}`, 'RUST-V6');
    const n1 = await nodeListen('::1', P, 'OTHER');
    const n2 = await nodeListen('::', P, 'OTHER-ANY');
    const n3 = await nodeListen('0.0.0.0', P, 'OTHER-ANY4');
    console.log(`BIND-S4 rust v4 ${a.out} v6 ${b.out} | other ::1 ok=${n1.ok} :: ok=${n2.ok} 0.0.0.0 ok=${n3.ok} | who=${JSON.stringify(await probeAll(P))}`);
    [n1, n2, n3].forEach((n) => n.s?.close()); a.c.kill(); b.c.kill();
  }
}
