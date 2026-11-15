// [CORE-4b 검토] 정션이 파이프·UNC를 가리킬 수 있는가 — "드라이브 문자 경로만" 검사가 충분한지 보기 위해.
// 사용: node scripts/probe/core4b-review/junction.mjs   (모두 %TEMP%\sumun-core4b-review 아래, 끝나면 정션 지움)
import { spawnSync, spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

const BASE = path.join(process.env.TEMP, 'sumun-core4b-review');
const EXE = path.join(BASE, 'r4bprobe', 'target', 'debug', 'r4bprobe.exe');
const sh = (args) => {
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', ...args], { encoding: 'latin1', windowsVerbatimArguments: false });
  return `exit ${r.status}`;
};
const pipeName = '\\\\.\\pipe\\sumun-j\\settings.json';
const srv = net.createServer((k) => k.on('error', () => {}));
await new Promise((r) => srv.listen(pipeName, r));
for (const [name, target] of [['jpipe2', '\\\\.\\pipe\\sumun-j'], ['junc2', '\\\\127.0.0.1\\c$'], ['jglobal', '\\\\?\\GLOBALROOT\\Device\\NamedPipe\\sumun-j']]) {
  const j = path.join(BASE, name);
  spawnSync('cmd.exe', ['/c', 'rmdir', j]);
  const r = spawnSync('cmd.exe', ['/c', 'mklink', '/J', j, target], { encoding: 'latin1' });
  console.log(`## mklink /J ${name} -> ${target}: exit ${r.status}`);
  if (r.status === 0) {
    const out = await new Promise((res) => {
      const c = spawn(EXE, ['read', path.join(j, 'settings.json'), '1024']);
      let o = '';
      c.stdout.on('data', (d) => { o += d; });
      c.stderr.on('data', (d) => { o += ` | ${d}`; });
      c.on('close', (code) => res(`${o.trim()} [exit ${code}]`));
    });
    console.log(out);
    spawnSync('cmd.exe', ['/c', 'rmdir', j]);
  }
}
srv.close();
void sh;
