// [SEC-7 검토] reg query /s /v Blob이 인증서 12개(HKLM Root)에 1.2초 걸린 원인을 좁힌다(읽기만).
//   node scripts/probe/sec7-review/r3-reg-slow.mjs
// 사용자 Root에 인증서가 여러 개 있는 PC(사내 CA·mkcert·Fiddler 등)에서 종료 때 winstore.userRoot()가 2초 제한을 넘길 수 있는지 본다.
import { execFile } from 'node:child_process';
const REG = 'C:\\Windows\\System32\\reg.exe';
const K = 'HKLM\\Software\\Microsoft\\SystemCertificates\\Root\\Certificates';
const time = (args) =>
  new Promise((r) => {
    const t = process.hrtime.bigint();
    execFile(REG, args, { encoding: 'latin1', windowsHide: true, timeout: 20000, maxBuffer: 64 * 1024 * 1024 }, (err, out) =>
      r({ ms: Number(process.hrtime.bigint() - t) / 1e6, code: err ? err.code : 0, bytes: String(out ?? '').length, out: String(out ?? '') }),
    );
  });
const variants = [
  ['/s /v Blob (winstore.userRoot와 같은 인자)', ['query', K, '/s', '/v', 'Blob']],
  ['/s (값 이름 필터 없음)', ['query', K, '/s']],
  ['키 목록만(/s 없이)', ['query', K]],
];
for (const [name, args] of variants) {
  const xs = [];
  let last;
  for (let i = 0; i < 3; i++) xs.push((last = await time(args)).ms);
  xs.sort((a, b) => a - b);
  console.log(`${name}: 종료 ${last.code}, 출력 ${last.bytes}B, ms ${xs.map((x) => x.toFixed(0)).join('/')}`);
}
// 하위 키 하나만 /v Blob으로 읽을 때
const list = (await time(['query', K])).out.split(/\r?\n/).filter((l) => /\\[0-9A-F]{40}$/i.test(l));
const one = await time(['query', list[0], '/v', 'Blob']);
console.log(`하위 키 1개 /v Blob: 종료 ${one.code}, ${one.ms.toFixed(0)}ms (키 ${list.length}개 → 순서대로 읽으면 약 ${(one.ms * list.length).toFixed(0)}ms)`);
