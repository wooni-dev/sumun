// CORE-3 보안 검토: tprobe.rs 를 %TEMP%\sumun-core3-review\tprobe 에 복사해 빌드하고 실행한다.
// 실행: node scripts/probe/core3-review/run.mjs [parse|refused|backlog|coalesce|halfclose|rst|threads|all]
// 127.0.0.1·::1 의 임시 포트만 쓴다. 시스템 설정은 바꾸지 않는다. cargo build --offline 만 쓴다.
import { execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const crate = join(os.tmpdir(), 'sumun-core3-review', 'tprobe');
const cargo = join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
mkdirSync(join(crate, 'src'), { recursive: true });
copyFileSync(join(here, 'tprobe.rs'), join(crate, 'src', 'main.rs'));
writeFileSync(join(crate, 'Cargo.toml'), '[package]\nname = "tprobe"\nversion = "0.0.0"\nedition = "2021"\n\n[dependencies]\nhttparse = "=1.10.1"\n');
execFileSync(cargo, ['build', '--offline', '-q'], { cwd: crate, stdio: 'inherit' });
const exe = join(crate, 'target', 'debug', 'tprobe.exe');
const mode = process.argv[2] ?? 'all';
const modes = ['parse', 'refused', 'backlog', 'coalesce', 'halfclose', 'rst', 'threads'];
for (const m of modes) {
  if (mode !== m && mode !== 'all') continue;
  const extra = m === 'threads' ? [process.argv[3] ?? '1000'] : [];
  process.stdout.write(execFileSync(exe, [m, ...extra], { encoding: 'utf8', timeout: 120000 }));
}
