// [SEC-6 검토] 실제 저장소를 **읽기만** 해서 본다: 명시(상속 아님) ACE가 있는 항목 수, 소유자가 본인이 아닌 항목, 링크·정션,
// 저장소 밖을 가리키는 것, 상위 폴더 ACL, 걸린 시간. 권한은 바꾸지 않는다. icacls /save 결과는 %TEMP%\sumun-sec6-review에 두고 지운다.
// 실행: node scripts/probe/sec6-review/g6-repo-scan.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SYS = 'C:\\Windows\\System32';
const repo = path.resolve(import.meta.dirname, '..', '..', '..');
const base = path.join(os.tmpdir(), 'sumun-sec6-review');
fs.mkdirSync(base, { recursive: true });
const out = path.join(base, `g6-save-${process.pid}.txt`);
try {
  let t0 = Date.now();
  try {
    execFileSync(`${SYS}\\icacls.exe`, [repo, '/save', out, '/T', '/C', '/Q'], { encoding: 'latin1' });
  } catch (e) {
    console.log('icacls 종료 코드', e.status);
  }
  const ms = Date.now() - t0;
  const lines = fs.readFileSync(out).toString('utf16le').split(/\r?\n/);
  const items = [];
  for (let i = 0; i + 1 < lines.length; i += 2) if (lines[i]) items.push({ name: lines[i], sddl: lines[i + 1] });
  const explicit = items.filter((x) => /\((?:A|D|XA|XD);(?![^;]*ID)[^)]*\)/.test(x.sddl.slice(x.sddl.indexOf('D:'))));
  const prot = items.filter((x) => /D:P/.test(x.sddl));
  const sids = new Map();
  for (const x of items) for (const m of x.sddl.matchAll(/\((A|D|XA|XD);([^;]*);([^;]*);[^;]*;[^;]*;([^;)]*)/g)) sids.set(`${m[1]} ${m[4]} ${m[3]}`, (sids.get(`${m[1]} ${m[4]} ${m[3]}`) ?? 0) + 1);
  console.log(`E10 icacls /save /T: 항목 ${items.length}개, ${ms}ms`);
  console.log(`E10 명시 ACE가 있는 항목: ${explicit.length}개`, explicit.slice(0, 5).map((x) => x.name));
  console.log(`E10 상속 끊긴(D:P) 항목: ${prot.length}개`);
  console.log('E10 (종류 SID 권한) 빈도:', JSON.stringify([...sids.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)));
  // 소유자: icacls /save는 소유자를 쓰지 않는다 → PowerShell Get-Acl(읽기만). 많으면 느리니 src·node_modules·.git 상위와 몇 개만
  const ps = `${SYS}\\WindowsPowerShell\\v1.0\\powershell.exe`;
  t0 = Date.now();
  const owners = execFileSync(
    ps,
    ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-ChildItem -LiteralPath '${repo}' -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { (Get-Acl -LiteralPath $_.FullName).Owner } | Group-Object | ForEach-Object { "$($_.Count) $($_.Name)" }; "ROOT " + (Get-Acl -LiteralPath '${repo}').Owner; "PARENT " + (Get-Acl -LiteralPath '${path.dirname(repo)}').Owner; "DRIVE " + (Get-Acl -LiteralPath '${path.parse(repo).root}').Owner`],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  console.log(`E11 소유자 분포(${Date.now() - t0}ms):\n${owners.trim()}`);
  // 링크·정션: lstat로 찾고 실제 경로가 저장소 밖인지
  const links = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) links.push({ p: path.relative(repo, p), real: (() => { try { return fs.realpathSync.native(p); } catch { return '(깨짐)'; } })() });
      else if (st.isDirectory()) walk(p);
    }
  };
  walk(repo);
  console.log(`E12 링크·정션 ${links.length}개`, JSON.stringify(links.slice(0, 5)));
  const hooks = fs.readdirSync(path.join(repo, '.git', 'hooks')).filter((n) => !n.endsWith('.sample'));
  console.log('E13 .git/hooks의 .sample 아닌 파일:', JSON.stringify(hooks));
  console.log('E13 저장소 루트의 추가 실행 후보(.npmrc, node.*, npm.*):', JSON.stringify(fs.readdirSync(repo).filter((n) => /^(\.npmrc|node\.(exe|cmd|bat)|npm\.(cmd|bat))$/i.test(n))));
} finally {
  fs.rmSync(out, { force: true });
}
