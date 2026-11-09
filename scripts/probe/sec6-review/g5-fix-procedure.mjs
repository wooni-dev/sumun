// [SEC-6 검토] 사용자용 "권한 고치기" 절차를 임시 폴더에서 그대로 해 본다(실제 저장소·D: 드라이브는 건드리지 않는다).
//   준비: D:\와 같은 모양(Authenticated Users M, Users RX 상속)의 바깥 폴더 → 그 안에 sumun 흉내 폴더와 파일
//   절차: ① 상속 끊기(복사) ② 본인 전체 권한 추가 ③ Authenticated Users·Users 제거 ④ 하위 /reset ⑤ 확인 ⑥ 되돌리기(/reset)
//   잘못한 순서(본인 추가 없이 제거)도 따로 해 보고, 본인이 여전히 열 수 있는지 본다.
// 실행: node scripts/probe/sec6-review/g5-fix-procedure.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SYS = 'C:\\Windows\\System32';
const icacls = (...a) => {
  try {
    return execFileSync(`${SYS}\\icacls.exe`, a, { encoding: 'latin1' });
  } catch (e) {
    return `(종료 코드 ${e.status})`;
  }
};
const sddl = (p) => {
  const out = path.join(os.tmpdir(), `sumun-sec6-save-${process.pid}-${Math.random().toString(16).slice(2)}.txt`);
  icacls(p, '/save', out);
  const t = fs.readFileSync(out).toString('utf16le').split(/\r?\n/)[1];
  fs.rmSync(out);
  return t;
};
const me = execFileSync(`${SYS}\\whoami.exe`, ['/user', '/fo', 'csv', '/nh'], { encoding: 'latin1' }).trim().split(',').pop().replace(/"/g, '');
const canWrite = (p) => {
  try {
    fs.writeFileSync(path.join(p, `w-${Date.now()}.txt`), 'x');
    return true;
  } catch (e) {
    return e.code;
  }
};
const base = path.join(os.tmpdir(), 'sumun-sec6-review');
fs.mkdirSync(base, { recursive: true });
const root = fs.mkdtempSync(path.join(base, 'g5-'));
try {
  // "D:\" 흉내: 상속 끊고 D:\와 같은 4개 항목만
  const drive = path.join(root, 'drive');
  fs.mkdirSync(drive);
  icacls(drive, '/inheritance:r', '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F', '*S-1-5-11:(OI)(CI)M', '*S-1-5-32-545:(OI)(CI)RX');
  const sec = path.join(drive, 'secretary');
  const repo = path.join(sec, 'sumun');
  fs.mkdirSync(path.join(repo, 'src', 'ca'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'ca', 'ca.ts'), 'x');
  // 하위에 명시 ACE가 하나 붙어 있는 경우(개발 도구가 만든 권한 흉내)
  fs.mkdirSync(path.join(repo, 'node_modules'));
  icacls(path.join(repo, 'node_modules'), '/grant', '*S-1-1-0:(OI)(CI)M');
  console.log('준비 sumun SDDL :', sddl(repo));
  console.log('준비 node_modules:', sddl(path.join(repo, 'node_modules')));

  // 잘못한 순서: 본인을 넣지 않고 상속 끊기(복사 없이 제거 /inheritance:r) + SYSTEM·Administrators만
  const wrong = path.join(drive, 'wrong');
  fs.mkdirSync(wrong);
  console.log('E9 잘못한 순서 icacls:', icacls(wrong, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F').trim().split(/\r?\n/).pop());
  console.log('E9 그 뒤 본인 쓰기:', canWrite(wrong), '/ 읽기:', (() => { try { fs.readdirSync(wrong); return true; } catch (e) { return e.code; } })());
  console.log('E9 본인이 소유자라 되돌릴 수 있나(/reset):', icacls(wrong, '/reset').trim().split(/\r?\n/).pop(), '→ 쓰기', canWrite(wrong));

  // 올바른 순서
  console.log('① 상속 끊기(복사):', icacls(sec, '/inheritance:d').trim().split(/\r?\n/).pop());
  console.log('② 본인 추가     :', icacls(sec, '/grant:r', `*${me}:(OI)(CI)F`).trim().split(/\r?\n/).pop());
  console.log('③ AU·Users 제거 :', icacls(sec, '/remove:g', '*S-1-5-11', '*S-1-5-32-545').trim().split(/\r?\n/).pop());
  console.log('   secretary    :', sddl(sec));
  console.log('   sumun(자동 전파):', sddl(repo));
  console.log('   node_modules(명시 ACE 남음?):', sddl(path.join(repo, 'node_modules')));
  console.log('④ 하위 /reset   :', icacls(path.join(sec, '*'), '/reset', '/T', '/C', '/Q').trim().split(/\r?\n/).pop());
  console.log('   node_modules :', sddl(path.join(repo, 'node_modules')));
  console.log('⑤ 본인 쓰기     :', canWrite(path.join(repo, 'src', 'ca')));
  // 상위(drive)에 남은 AU:M으로 secretary를 지우거나 이름을 바꿀 권한이 생기는가? — SDDL로만 확인(다른 계정 실행 금지)
  console.log('   drive(D:\\ 흉내):', sddl(drive));
  // ⑥ 되돌리기
  console.log('⑥ 되돌리기 /reset:', icacls(sec, '/reset', '/T', '/C', '/Q').trim().split(/\r?\n/).pop());
  console.log('   secretary    :', sddl(sec));
} finally {
  icacls(root, '/reset', '/T', '/C', '/Q');
  fs.rmSync(root, { recursive: true, force: true });
  console.log('정리: 지움', root, fs.existsSync(root) ? '(남음!)' : '');
}
