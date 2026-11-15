// [CORE-4b 검토] 설정 파일 실험 실행기. 실제 %LOCALAPPDATA%\sumun\은 건드리지 않는다 — 모든 파일은 %TEMP%\sumun-core4b-review\ 아래.
// 사용: node scripts/probe/core4b-review/run.mjs <paths|json|read|pipe|lock|link|acl>
// 전제: %TEMP%\sumun-core4b-review\r4bprobe 에서 cargo build --offline (사본 r4bprobe.rs, Cargo.toml.txt)
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const BASE = path.join(process.env.TEMP, 'sumun-core4b-review');
const EXE = path.join(BASE, 'r4bprobe', 'target', 'debug', 'r4bprobe.exe');
const F = path.join(BASE, 'files');
fs.mkdirSync(F, { recursive: true });

const run = (args, env = {}) => {
  const r = spawnSync(EXE, args, { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 20000 });
  return `${(r.stdout ?? '').trim()}${r.stderr ? ` | ${r.stderr.trim()}` : ''}${r.status !== 0 ? ` [exit ${r.status ?? r.error?.code}]` : ''}`;
};
const runAsync = (args, env = {}) => new Promise((res) => {
  const c = spawn(EXE, args, { env: { ...process.env, ...env } });
  let out = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { out += ` | ${d}`; });
  c.on('close', (code) => res(`${out.trim()} [exit ${code}]`));
});

const mode = process.argv[2];

if (mode === 'paths') {
  const cases = {
    '그대로': {},
    '임시 폴더': { LOCALAPPDATA: path.join(BASE, 'lad') },
    '빈 값': { LOCALAPPDATA: '' },
    '상대 경로': { LOCALAPPDATA: 'rel-lad' },
    'UNC': { LOCALAPPDATA: '\\\\127.0.0.1\\nosuchshare' },
    '파이프 장치': { LOCALAPPDATA: '\\\\.\\pipe' },
    'USERPROFILE 바꿈': { USERPROFILE: path.join(BASE, 'up') },
  };
  for (const [k, env] of Object.entries(cases)) console.log(`## ${k} ${JSON.stringify(env)}\n${run(['paths'], env)}`);
  // 빈 값: env에서 아예 지운 경우
  const env2 = { ...process.env };
  delete env2.LOCALAPPDATA;
  const r = spawnSync(EXE, ['paths'], { env: env2, encoding: 'utf8' });
  console.log(`## 변수 없음\n${r.stdout.trim()}`);
}

if (mode === 'json') {
  const enc = (s, e = 'utf8') => Buffer.from(s, e);
  const deep = (n) => '{"allow":' + '['.repeat(n) + ']'.repeat(n) + '}';
  const cases = {
    'ok': enc('{"allow":["myapp.test","*.nip.io"]}'),
    'BOM UTF-8': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), enc('{"allow":["myapp.test"]}')]),
    'UTF-16LE + BOM (PowerShell 5.1 > 기본)': Buffer.concat([Buffer.from([0xff, 0xfe]), enc('{"allow":["myapp.test"]}', 'utf16le')]),
    '주석 //': enc('{\n// 내 개발 이름\n"allow":["myapp.test"]}'),
    '끝 쉼표': enc('{"allow":["myapp.test",]}'),
    '같은 키 두 번': enc('{"allow":["first.test"],"allow":["second.test"]}'),
    '모르는 키': enc('{"allow":["myapp.test"],"alow":["typo.test"]}'),
    '키 대소문자': enc('{"Allow":["myapp.test"]}'),
    'allow 문자열': enc('{"allow":"myapp.test"}'),
    'allow null': enc('{"allow":null}'),
    'allow 숫자 섞임': enc('{"allow":["myapp.test",1]}'),
    'allow 객체': enc('{"allow":{"myapp.test":true}}'),
    '최상위 배열': enc('["myapp.test"]'),
    '빈 파일': enc(''),
    '공백만': enc('  \r\n'),
    '빈 객체': enc('{}'),
    '빈 목록': enc('{"allow":[]}'),
    '잘린 JSON': enc('{"allow":["myapp.te'),
    '뒤에 쓰레기': enc('{"allow":["myapp.test"]} x'),
    '두 문서': enc('{"allow":["a.test"]}{"allow":["b.test"]}'),
    '깊은 중첩 127': enc(deep(127)),
    '깊은 중첩 100000': enc(deep(100000)),
    '외톨이 서로게이트 \\ud800': enc('{"allow":["a\\ud800.test"]}'),
    'NUL 이스케이프': enc('{"allow":["myapp.test\\u0000.evil.com"]}'),
    '잘못된 UTF-8 바이트': Buffer.concat([enc('{"allow":["my'), Buffer.from([0xff]), enc('app.test"]}')]),
    '이스케이프 글자 \\u002e': enc('{"allow":["myapp\\u002etest"]}'),
    '한글 이름': enc('{"allow":["카페.test"]}'),
    '공백 섞인 이름': enc('{"allow":[" myapp.test "]}'),
    '큰 숫자': enc('{"allow":[], "n": 1e999999}'),
    'NaN': enc('{"allow":[NaN]}'),
  };
  for (const [k, b] of Object.entries(cases)) {
    const p = path.join(F, 'settings.json');
    fs.writeFileSync(p, b);
    console.log(`## ${k} (${b.length}B)\n${run(['json', p])}`);
  }
  // 큰 파일: 이름 100만 개(약 17MB)
  const many = '{"allow":[' + Array.from({ length: 1_000_000 }, (_, i) => `"n${i}.test"`).join(',') + ']}';
  fs.writeFileSync(path.join(F, 'many.json'), many);
  console.log(`## 이름 100만 개 (${many.length}B)\n${run(['json', path.join(F, 'many.json')])}`);
  const longName = '{"allow":["' + 'a'.repeat(50_000_000) + '.test"]}';
  fs.writeFileSync(path.join(F, 'long.json'), longName);
  console.log(`## 이름 하나 50MB\n${run(['json', path.join(F, 'long.json')])}`);
}

if (mode === 'read') {
  const big = path.join(F, 'big.bin');
  const fd = fs.openSync(big, 'w');
  const chunk = Buffer.alloc(1024 * 1024, 0x20);
  for (let i = 0; i < 300; i++) fs.writeSync(fd, chunk);
  fs.closeSync(fd);
  console.log(`## 300MiB 전체 읽기\n${run(['read', big])}`);
  console.log(`## 300MiB, 1024KiB 상한으로 읽기\n${run(['read', big, '1024'])}`);
  fs.mkdirSync(path.join(F, 'dir.json'), { recursive: true });
  console.log(`## 폴더를 파일처럼\n${run(['read', path.join(F, 'dir.json')])}`);
  console.log(`## 없는 파일\n${run(['read', path.join(F, 'nope', 'settings.json')])}`);
  console.log(`## CON 장치 (폴더\\CON)\n${run(['read', path.join(F, 'CON')])}`);
  console.log(`## settings.json 뒤 장치 이름(NUL)\n${run(['read', path.join(F, 'NUL')])}`);
  console.log(`## UNC 없는 공유(127.0.0.1)\n${run(['read', '\\\\127.0.0.1\\nosuchshare\\sumun\\settings.json'])}`);
}

if (mode === 'pipe') {
  // 같은 사용자의 다른 프로그램 역할: \\.\pipe\sumun\settings.json 이름의 파이프를 열고
  // ① 아무것도 보내지 않음 ② 끝없이 보냄
  for (const kind of ['silent', 'flood']) {
    const name = '\\\\.\\pipe\\sumun\\settings.json';
    const srv = net.createServer((k) => {
      k.on('error', () => {});
      if (kind === 'flood') {
        const b = Buffer.alloc(64 * 1024, 0x20);
        const pump = () => { while (k.write(b)) { /* */ } };
        k.on('drain', pump);
        pump();
      }
    });
    await new Promise((r) => srv.listen(name, r));
    console.log(`## 파이프 ${kind}: LOCALAPPDATA=\\\\.\\pipe → 경로 그대로 열기`);
    console.log(await runAsync(['read', name]));
    console.log(`## 파이프 ${kind}: 1024KiB 상한`);
    console.log(await runAsync(['read', name, '1024']));
    srv.close();
  }
}

if (mode === 'lock') {
  const p = path.join(F, 'locked.json');
  fs.writeFileSync(p, '{"allow":["myapp.test"]}');
  // PowerShell이 FileShare None으로 잡고 있는 동안 읽기
  const ps = spawn('powershell.exe', ['-NoProfile', '-Command',
    `$f=[System.IO.File]::Open('${p}','Open','ReadWrite','None'); Write-Output locked; Start-Sleep -Seconds 6; $f.Close()`]);
  await new Promise((r) => ps.stdout.once('data', r));
  console.log(`## 다른 프로그램이 FileShare None으로 잠금\n${run(['read', p])}`);
  ps.kill();
}

if (mode === 'link') {
  const target = path.join(F, 'elsewhere');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'settings.json'), '{"allow":["junction.test"]}');
  const lad = path.join(BASE, 'lad-j');
  fs.mkdirSync(lad, { recursive: true });
  const j = path.join(lad, 'sumun');
  spawnSync('cmd.exe', ['/c', 'rmdir', j]);
  console.log(`## mklink /J\n${spawnSync('cmd.exe', ['/c', 'mklink', '/J', j, target], { encoding: 'utf8' }).stdout.trim()}`);
  console.log(run(['paths'], { LOCALAPPDATA: lad }));
  console.log(run(['json', path.join(j, 'settings.json')]));
  const s = path.join(F, 'sym.json');
  try { fs.unlinkSync(s); } catch {}
  const r = spawnSync('cmd.exe', ['/c', 'mklink', s, path.join(target, 'settings.json')], { encoding: 'utf8' });
  console.log(`## mklink(파일 심볼릭 링크, 관리자 없음)\n${(r.stdout + r.stderr).trim()}`);
  const h = path.join(F, 'hard.json');
  try { fs.unlinkSync(h); } catch {}
  const r2 = spawnSync('cmd.exe', ['/c', 'mklink', '/H', h, path.join(target, 'settings.json')], { encoding: 'utf8' });
  console.log(`## mklink /H(하드 링크)\n${(r2.stdout + r2.stderr).trim()}\n${run(['json', h])}`);
}

if (mode === 'acl') {
  const p = path.join(F, 'denied.json');
  try { spawnSync('icacls', [p, '/remove:d', process.env.USERNAME]); fs.unlinkSync(p); } catch {}
  fs.writeFileSync(p, '{"allow":["myapp.test"]}');
  const r = spawnSync('icacls', [p, '/deny', `${process.env.USERNAME}:(R)`], { encoding: 'utf8' });
  console.log(`## icacls /deny 읽기\n${r.stdout.trim().split('\n')[0]}\n${run(['read', p])}`);
  spawnSync('icacls', [p, '/remove:d', process.env.USERNAME]);
  fs.unlinkSync(p);
}
