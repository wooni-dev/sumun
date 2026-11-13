// [CORE-1 검토] 실측 실행기: bind/ 크레이트를 %TEMP%\sumun-core1-review\bind 로 복사해 cargo run 한다.
// 실행: node scripts/probe/core1-review/run-bind.mjs [all|hijack|zero|half|parse]
import { cpSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORK = path.join(os.tmpdir(), 'sumun-core1-review', 'bind');
mkdirSync(WORK, { recursive: true });
cpSync(path.join(HERE, 'bind'), WORK, { recursive: true });
const cargo = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
const r = spawnSync(cargo, ['run', '--offline', '-q', '--', process.argv[2] ?? 'all'], { cwd: WORK, encoding: 'utf8', timeout: 300000 });
process.stdout.write(r.stdout ?? '');
if (r.status !== 0) process.stderr.write(r.stderr ?? '');
