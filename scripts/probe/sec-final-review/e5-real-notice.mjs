// SEC 최종 검토 실측 5: 실제 LOCALAPPDATA(읽기만 — --decrypt 없이 실행하므로 CA를 만들거나 쓰지 않는다)로 npm start 진입점을 띄워
// 켤 때 안내(SEC-7)가 실제 레지스트리·인증서 저장소 상태로 무엇을 찍는지 본다. 끝낼 때는 프로세스를 끝낸다(Windows에서는 SIGINT 처리기가 불리지 않음).
// 사용: node scripts/probe/sec-final-review/e5-real-notice.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const child = spawn(process.execPath, ['src/index.ts', '--port', '47186', '--no-dashboard'], { cwd: ROOT });
let out = '';
child.stdout.on('data', (d) => (out += d));
child.stderr.on('data', (d) => (out += d));
await new Promise((r) => setTimeout(r, 5000));
child.kill();
console.log(out.replace(/\n$/, ''));
