// [SEC-7 검토] 시스템 프록시가 저장되는 곳을 읽기만 한다(reg query, netsh show). 아무것도 바꾸지 않는다.
//   node scripts/probe/sec7-review/r1-where.mjs
// 개인 정보: 값 원문은 찍지 않는다. 있음/없음, 길이, 루프백 모양인지, 플래그만.
import { execFile } from 'node:child_process';
const SYS = 'C:\\Windows\\System32';
const run = (exe, args) =>
  new Promise((r) => {
    const t = process.hrtime.bigint();
    execFile(`${SYS}\\${exe}`, args, { encoding: 'latin1', windowsHide: true, timeout: 10000 }, (err, out) =>
      r({ code: err ? (err.code ?? 'ERR') : 0, out: String(out ?? ''), ms: Number(process.hrtime.bigint() - t) / 1e6 }),
    );
  });
const shape = (v) =>
  v === undefined
    ? '(없음)'
    : `len=${v.length} loopbackLike=${/127\.|localhost|::1/i.test(v)} hasScheme=${/:\/\//.test(v)} perProto=${/=/.test(v)} nonAscii=${/[^\x20-\x7e]/.test(v)}`;
function vals(out) {
  const m = {};
  for (const l of out.split(/\r?\n/)) {
    const x = l.match(/^\s{4}(\S+)\s{4}(REG_\w+)\s{4}(.*)$/);
    if (x) m[x[1]] = { type: x[2], v: x[3] };
  }
  return m;
}
const IS = 'Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const keys = [
  ['HKCU IS', `HKCU\\${IS}`],
  ['HKLM IS', `HKLM\\${IS}`],
  ['HKCU 정책 IS', 'HKCU\\Software\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
  ['HKLM 정책 IS', 'HKLM\\Software\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
  ['HKCU Chrome 정책', 'HKCU\\Software\\Policies\\Google\\Chrome'],
  ['HKLM Chrome 정책', 'HKLM\\Software\\Policies\\Google\\Chrome'],
  ['HKLM Edge 정책', 'HKLM\\Software\\Policies\\Microsoft\\Edge'],
  ['HKCU 환경 변수', 'HKCU\\Environment'],
  ['HKLM 환경 변수', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'],
];
for (const [name, k] of keys) {
  const r = await run('reg.exe', ['query', k]);
  const m = vals(r.out);
  const pick = Object.keys(m).filter((n) => /proxy|autoconfig|autodetect|perUser|^http_proxy$|^https_proxy$|^all_proxy$|^no_proxy$/i.test(n));
  console.log(`${name}: 종료 ${r.code}, ${r.ms.toFixed(0)}ms, 관련 값 ${pick.length}개`);
  for (const n of pick) console.log(`   ${n} ${m[n].type} ${/^REG_DWORD$/.test(m[n].type) ? m[n].v : shape(m[n].v)}`);
}
// Connections: 연결별 이진 값. 오프셋 8의 DWORD = 플래그(1 직접, 2 프록시, 4 PAC, 8 자동 감지) [추측: 알려진 형식]
const c = await run('reg.exe', ['query', `HKCU\\${IS}\\Connections`]);
console.log(`HKCU Connections: 종료 ${c.code}, ${c.ms.toFixed(0)}ms`);
for (const [n, x] of Object.entries(vals(c.out))) {
  if (x.type !== 'REG_BINARY') {
    console.log(`   (값) ${x.type}`);
    continue;
  }
  const b = Buffer.from(x.v, 'hex');
  let o = 12;
  const str = () => {
    const L = b.readUInt32LE(o);
    const s = b.subarray(o + 4, o + 4 + L).toString('latin1');
    o += 4 + L;
    return s;
  };
  try {
    const flags = b.readUInt32LE(8);
    const server = str();
    str();
    const pac = str();
    const label = /^DefaultConnectionSettings$|^SavedLegacySettings$/.test(n) ? n : '(다른 연결 이름)';
    console.log(`   ${label} bytes=${b.length} flags=0x${flags.toString(16)} server ${shape(server || undefined)} pac ${pac ? 'len=' + pac.length : '(없음)'}`);
  } catch {
    console.log(`   bytes=${b.length} 해석 실패`);
  }
}
const w = await run('reg.exe', ['query', `HKLM\\${IS}\\Connections`, '/v', 'WinHttpSettings']);
console.log(`HKLM WinHttpSettings: 종료 ${w.code}, ${w.ms.toFixed(0)}ms, 있음=${/WinHttpSettings/.test(w.out)}`);
if (/WinHttpSettings/.test(w.out)) {
  const hex = w.out.match(/REG_BINARY\s+([0-9A-F]+)/i)?.[1] ?? '';
  const b = Buffer.from(hex, 'hex');
  console.log(`   bytes=${b.length} flags=0x${b.length >= 12 ? b.readUInt32LE(8).toString(16) : '?'}`);
}
const n = await run('netsh.exe', ['winhttp', 'show', 'proxy']);
console.log(`netsh winhttp show proxy: 종료 ${n.code}, ${n.ms.toFixed(0)}ms, ASCII 밖 바이트 ${[...n.out].filter((ch) => ch.charCodeAt(0) > 0x7e).length}개(언어별 문구)`);
console.log(`이 프로세스 환경 변수: ${['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].filter((k) => process.env[k] !== undefined).join(',') || '없음'}`);
