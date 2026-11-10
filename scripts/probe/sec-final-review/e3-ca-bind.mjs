// SEC 최종 검토(독립 검토자) 실측 3
//  I. (뺌) SEC-3 ca install·uninstall 실행 — 검토 세션 권한 판정이 막음
//  J. SEC-2: LOCALAPPDATA가 저장소 안이면 --decrypt가 시작하지 않고 키 파일이 생기지 않음. LOCALAPPDATA가 없거나 상대 경로여도 거부
//  K. SEC-5: 다른 프로그램이 [::1]:P를 먼저 열어 두면 sumun이 P에서 시작하지 않음(프록시·대시보드 포트 직접 지정)
//  L. git이 *.pem·*.key를 무시하는지(check-ignore), 추적 파일에 키 모양 글자가 없는지
// 사용: node scripts/probe/sec-final-review/e3-ca-bind.mjs  — 인증서 저장소·레지스트리를 바꾸지 않는다(install·uninstall은 TTY 검사에서 멈춘다)
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TMP = path.join(os.tmpdir(), 'sumun-sec-final');
const LAD = path.join(TMP, 'localappdata-ca');
fs.mkdirSync(LAD, { recursive: true });
const say = (s) => console.log(s);
const node = (args, env, input = '') => spawnSync(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, input, encoding: 'utf8', timeout: 60_000 });

// I: ca install·uninstall 실행은 이 검토 세션의 권한 판정이 막아서 빼었다(코드 읽기와 기존 테스트로만 판정)
void LAD;

// J
const inRepo = path.join(ROOT, 'scripts', 'probe', 'sec-final-review', 'lad-in-repo');
const j1 = node(['src/index.ts', '--port', '47190', '--decrypt', '--no-dashboard'], { LOCALAPPDATA: inRepo });
say(`[J] LOCALAPPDATA=저장소 안 → 종료 ${j1.status}, ${j1.stderr.trim()}`);
say(`[J] 저장소 안 폴더 생김: ${fs.existsSync(inRepo)}`);
const j2 = node(['src/index.ts', '--port', '47190', '--decrypt', '--no-dashboard'], { LOCALAPPDATA: 'relative\\dir' });
say(`[J] LOCALAPPDATA=상대 경로 → 종료 ${j2.status}, ${j2.stderr.trim()}`);
const j3 = node(['src/index.ts', '--port', '47190', '--decrypt', '--no-dashboard'], { LOCALAPPDATA: '' });
say(`[J] LOCALAPPDATA=빈 값 → 종료 ${j3.status}, ${j3.stderr.trim()}`);

// K
for (const [label, args, P] of [
  ['프록시', ['--port', '47192', '--no-dashboard'], 47192],
  ['대시보드', ['--port', '47193', '--dashboard-port', '47194'], 47194],
]) {
  const squat = net.createServer((s) => s.end('HTTP/1.1 200 OK\r\ncontent-length: 4\r\n\r\nfake'));
  await new Promise((r) => squat.listen(P, '::1', r));
  const r = spawnSync(process.execPath, ['src/index.ts', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 20_000 });
  say(`[K] ${label}: 남이 [::1]:${P}를 먼저 엶 → sumun 종료 ${r.status}, ${r.stderr.trim()}`);
  await new Promise((r) => squat.close(r));
}

// L
const ig = spawnSync('git', ['check-ignore', '-v', 'x/ca-key.pem', 'x/a.key', 'x/a.cer', 'x/a.der'], { cwd: ROOT, encoding: 'utf8' });
say(`[L] git check-ignore:\n${ig.stdout.trim()}`);
const grep = spawnSync('git', ['grep', '-l', '-E', 'BEGIN (RSA |EC |ENCRYPTED )?PRIVATE KEY'], { cwd: ROOT, encoding: 'utf8' });
say(`[L] 추적 파일 중 개인키 PEM 머리 글자가 있는 파일: ${grep.stdout.trim().split('\n').filter(Boolean).join(', ') || '없음'}`);
