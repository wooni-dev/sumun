// [SEC-6 검토] icacls /save의 SDDL 모양과, ca.ts daclOf와 같은 정규식이 무엇을 놓치는지 본다.
// 실행: node scripts/probe/sec6-review/g1-sddl-parse.mjs
// %TEMP%\sumun-sec6-review\g1-* 아래 새 폴더만 쓰고 끝나면 지운다. 저장소·드라이브 권한은 건드리지 않는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SYS = 'C:\\Windows\\System32';
const icacls = (...a) => execFileSync(`${SYS}\\icacls.exe`, a, { encoding: 'latin1' });
const ps = (cmd) => execFileSync(`${SYS}\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8' });
const base = path.join(os.tmpdir(), 'sumun-sec6-review');
fs.mkdirSync(base, { recursive: true });
const root = fs.mkdtempSync(path.join(base, 'g1-'));
const save = (p, ...extra) => {
  const out = path.join(root, `save-${Math.random().toString(16).slice(2)}.txt`);
  icacls(p, '/save', out, ...extra);
  const t = fs.readFileSync(out).toString('utf16le');
  fs.rmSync(out);
  return t;
};
// ca.ts daclOf와 같은 해석
const parse = (sddlLine) => {
  const dacl = sddlLine.slice(Math.max(0, sddlLine.indexOf('D:')));
  return [...dacl.matchAll(/\(([^;]*);[^;]*;[^;]*;[^;]*;[^;]*;([^)]*)\)/g)].map((m) => ({ type: m[1], sid: m[2] }));
};
try {
  const d = path.join(root, 'dir');
  fs.mkdirSync(path.join(d, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(d, 'sub', 'f.txt'), 'x');
  // D: 드라이브와 같은 모양을 흉내: Authenticated Users에 M(상속), Users에 RX
  icacls(d, '/grant', '*S-1-5-11:(OI)(CI)M', '*S-1-5-32-545:(OI)(CI)RX');
  const one = save(d);
  const all = save(d, '/T');
  console.log('E1 /save (폴더 하나) 줄 수:', one.split(/\r?\n/).filter(Boolean).length, '/T 줄 수:', all.split(/\r?\n/).filter(Boolean).length);
  console.log('E1 SDDL(폴더):', one.split(/\r?\n/)[1]);
  console.log('E1 해석(daclOf 방식):', JSON.stringify(parse(one.split(/\r?\n/)[1])));

  // 조건부 허용 ACE(XA): Everyone에게 모든 권한, 조건은 로컬에서 참이 되는 Member_of
  const f = path.join(d, 'cond.txt');
  fs.writeFileSync(f, 'x');
  const cur = ps(`(Get-Acl -LiteralPath '${f}').Sddl`).trim();
  const withXA = cur.replace(/D:(P|AI|AR|PAI)*/, (m) => `${m}(XA;;FA;;;WD;(Member_of {SID(WD)}))`);
  let setOk = true;
  try {
    ps(`$a = Get-Acl -LiteralPath '${f}'; $a.SetSecurityDescriptorSddlForm('${withXA}'); Set-Acl -LiteralPath '${f}' -AclObject $a`);
  } catch (e) {
    setOk = false;
    console.log('E2 조건부 ACE 설정 실패:', String(e.stderr ?? e.message).slice(0, 200));
  }
  if (setOk) {
    const s = save(f).split(/\r?\n/)[1];
    console.log('E2 조건부 ACE 저장된 SDDL:', s);
    const parsed = parse(s);
    console.log('E2 daclOf 방식 해석:', JSON.stringify(parsed));
    console.log('E2 type==="A"이고 SID가 WD인 항목이 보이는가:', parsed.some((a) => a.type === 'A' && (a.sid === 'WD' || a.sid === 'S-1-1-0')));
    console.log('E2 icacls 표시:', icacls(f).split(/\r?\n/).slice(0, 6).join(' | '));
  }

  // 거부 ACE + 상속 전용 ACE의 모양
  icacls(d, '/deny', '*S-1-5-32-545:(OI)(CI)(W)');
  console.log('E3 거부 ACE 포함 SDDL:', save(d).split(/\r?\n/)[1]);
} finally {
  // 거부 ACE가 본인(Users 구성원)의 삭제도 막으므로 먼저 상속 상태로 되돌린다(첫 실행에서 EPERM)
  try {
    icacls(root, '/reset', '/T', '/C', '/Q');
  } catch {}
  fs.rmSync(root, { recursive: true, force: true });
  console.log('정리: 지움', root, fs.existsSync(root) ? '(남음!)' : '');
}
