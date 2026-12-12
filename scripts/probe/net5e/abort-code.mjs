// [NET-5e 실측] abort-code.nsi를 Tauri가 받아 둔 makensis로 만들어 돌린다. 임시 폴더만 쓴다.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const makensis = path.join(process.env.LOCALAPPDATA, 'tauri', 'NSIS', 'makensis.exe');
const T = mkdtempSync(path.join(os.tmpdir(), 'sumun-net5e-probe-'));
const nsi = path.resolve('scripts/probe/net5e/abort-code.nsi');
const run = (defs) => {
  const exe = path.join(T, `p${Math.random().toString(16).slice(2)}.exe`);
  const c = spawnSync(makensis, ['/V2', `/DOUT=${exe}`, ...Object.entries(defs).map(([k, v]) => `/D${k}=${v}`), nsi], { encoding: 'utf8' });
  if (c.status !== 0) return `compile ${c.status} ${(c.stdout + c.stderr).slice(-400)}`;
  return spawnSync(exe, ['/S'], { timeout: 20000 }).status;
};
try {
  for (const code of [0, 1, 2, 3010]) console.log('abort', code, '->', run({ MODE: 'abort', CODE: code }));
  mkdirSync(path.join(T, 'a b'));
  for (const p of [path.join(T, 'a b'), path.join(T, 'a b', '..', 'a b'), 'C:\\PROGRA~1', '\\\\?\\C:\\Program Files', path.join(T, 'none')]) {
    const log = path.join(T, 'log.txt');
    run({ MODE: 'final', P: p, LOG: log });
    console.log('final', JSON.stringify(p.replace(T, '<T>')), '->', JSON.stringify(readFileSync(log, 'utf8').replaceAll(T, '<T>')));
  }
} finally { rmSync(T, { recursive: true, force: true }); }
