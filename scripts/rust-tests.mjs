// [INFRA-17] Rust 테스트를 멈춤 장치·red·last-run에 연결한다. 사례: docs/ai/infra17-cases.md (R번호)
//
// 규칙(CLAUDE.md "Rust 테스트"): Cargo 프로젝트는 저장소 루트, 테스트는 test/<폴더>/<이름>.rs에만.
// 실행할 때마다 test/ 아래 파일로 묶음(target/sumun-tests/harness.rs)을 새로 만들고, 고정 설정으로 cargo nextest를 돌려
// JUnit을 읽는다. 키는 test/ 안 파일 경로 + 테스트 경로라서 test/ 밖 설정을 바꿔도 변하지 않는다(R13).
// nextest의 JUnit·종료 코드는 실측 2dc2878(scripts/probe/infra17-nextest.mjs)에 맞췄다.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 실행 자체가 잘못됐을 때 쓰는 고정 키. 실패로 세어 연속 실패가 늘게 한다(R1·R3·R4·R15)
export const KEYS = { runner: 'rust::runner', build: 'rust::build', results: 'rust::results', scan: 'rust::scan', config: 'rust::config', cargo: 'rust::cargo' };

const HARNESS_REL = 'target/sumun-tests/harness.rs';
const TOOL_CONFIG_REL = 'target/sumun-tests/nextest.toml';
const JUNIT_REL = 'target/nextest/sumun/junit.xml';

const RUST_KEYWORDS = new Set(
  'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self static struct super trait true type unsafe use where while abstract become box do final macro override priv typeof unsized virtual yield try gen'.split(' '),
);
const DIR_RE = /^[a-z][a-z0-9_]*$/;
const FILE_RE = /^_?[a-z][a-z0-9_]*$/;

// test/ 아래 .rs 목록 → 테스트 파일·도우미(_로 시작)·문제 (R12·R13·R19·R28)
export function findRustTests(files) {
  const tests = [];
  const helpers = [];
  const problems = [];
  for (const file of [...files].sort()) {
    const m = file.match(/^test\/([^/]+)\/([^/]+)\.rs$/);
    if (!m) {
      problems.push(`${file}: Rust 테스트는 test/<폴더>/<이름>.rs 모양이어야 합니다(더 깊은 폴더 불가)`);
      continue;
    }
    const [, dir, name] = m;
    if (!DIR_RE.test(dir) || !FILE_RE.test(name) || RUST_KEYWORDS.has(name.replace(/^_/, ''))) {
      problems.push(`${file}: 폴더·파일 이름은 소문자·숫자·_만(Rust 키워드 불가)`);
      continue;
    }
    (name.startsWith('_') ? helpers : tests).push({ file, dir, name });
  }
  return { tests, helpers, problems };
}

// 실행마다 새로 쓰는 묶음. 폴더마다 모듈 d_<폴더>, 파일마다 절대 경로 #[path] (R9·R28)
export function makeHarness(tests, helpers, projectDir) {
  const abs = (f) => path.resolve(projectDir, f).replaceAll('\\', '/');
  const byDir = new Map();
  for (const t of [...tests, ...helpers]) {
    if (!byDir.has(t.dir)) byDir.set(t.dir, []);
    byDir.get(t.dir).push(t);
  }
  const out = ['// [INFRA-17] scripts/test.mjs가 실행할 때마다 test/ 아래 파일로 새로 만든다. 고치지 않는다.'];
  for (const dir of [...byDir.keys()].sort()) {
    out.push(`pub mod d_${dir} {`);
    for (const t of byDir.get(dir).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      out.push(`  #[path = "${abs(t.file)}"] ${t.name.startsWith('_') ? 'pub ' : ''}mod ${t.name};`);
    }
    out.push('}');
  }
  return `${out.join('\n')}\n`;
}

// nextest 테스트 이름 d_<폴더>::<파일>::<경로> → test/<폴더>/<파일>.rs::<경로> (R13)
export function keyOf(name) {
  const m = String(name).match(/^d_([a-z][a-z0-9_]*)::(_?[a-z][a-z0-9_]*)::(.+)$/);
  return m ? `test/${m[1]}/${m[2]}.rs::${m[3]}` : null;
}

// 실행 전 정적 검사 (R10·R11·R17·R20·R21·R23·R25). 한 줄에 위반 하나(먼저 맞는 규칙)
const OUTSIDE_RULES = [['test-outside', /#\[\s*(?:tokio::)?test\b|#\[\s*cfg\s*\(\s*test\s*\)|cfg!\s*\(\s*test\s*\)/]];
const INCLUDE_RE = /\binclude(?:_str|_bytes)?!\s*\(/;
const INCLUDE_LIT_RE = /\binclude(?:_str|_bytes)?!\s*\(\s*"((?:[^"\\]|\\.)*)"\s*\)/;
function badInclude(line) {
  if (!INCLUDE_RE.test(line)) return false;
  const lit = line.match(INCLUDE_LIT_RE)?.[1];
  if (lit === undefined) return true; // 글자가 아닌 인자(concat!·env! 등)
  return lit.split(/[\\/]/).includes('..') || /^([\\/]|[A-Za-z]:)/.test(lit);
}
const INSIDE_RULES = [
  ['path', (l) => /#\[\s*path\b/.test(l)],
  ['cfg', (l) => /#\[\s*cfg(?:_attr)?\b/.test(l)],
  ['ignore', (l) => /#\[\s*ignore\b/.test(l)],
  ['include', badInclude],
  ['should_panic', (l) => /#\[\s*should_panic\b(?!\s*\(\s*expected\b)/.test(l)],
  ['exit', (l) => /\bprocess::exit\b/.test(l)],
];
export function scanSources(entries) {
  const problems = [];
  for (const { file, text } of entries) {
    if (file.startsWith('scripts/probe/') || file.startsWith('target/')) continue;
    const inside = file.startsWith('test/');
    String(text)
      .split(/\r?\n/)
      .forEach((line, i) => {
        const rule = inside ? INSIDE_RULES.find(([, f]) => f(line))?.[0] : OUTSIDE_RULES.find(([, re]) => re.test(line))?.[0];
        if (rule) problems.push({ file, line: i + 1, rule });
      });
  }
  return problems;
}

// 파일에 선언된 #[test] 함수 이름 (red의 "선언 = 실행", R10·R12)
export function declaredTests(text) {
  const names = [];
  let pending = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('//')) continue;
    if (/^#\[\s*(?:tokio::)?test\b/.test(line)) pending = true;
    const fn = pending && line.match(/^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/);
    if (fn) {
      names.push(fn[1]);
      pending = false;
    }
  }
  return names;
}

// cargo·nextest 동작을 바꾸는 환경 변수 (R6). Windows 환경 변수는 대소문자를 가리지 않는다
const KEEP_CARGO = new Set(['CARGO_HOME']);
const badEnvName = (k) => {
  const u = k.toUpperCase();
  return u.startsWith('NEXTEST_') || (u.startsWith('CARGO_') && !KEEP_CARGO.has(u)) || u === 'RUSTFLAGS' || u === 'RUSTDOCFLAGS' || u.startsWith('RUSTC');
};
export function envProblems(env) {
  return Object.keys(env).filter(badEnvName).sort();
}
export function cleanEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !badEnvName(k)));
}

// cargo·nextest가 읽는 설정 파일 후보 (R7). 하나라도 있으면 실행하지 않는다
export function configCandidates(projectDir, cargoHome) {
  const out = [];
  let dir = path.resolve(projectDir);
  for (;;) {
    out.push(path.join(dir, '.cargo', 'config.toml'), path.join(dir, '.cargo', 'config'));
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  out.push(path.join(cargoHome, 'config.toml'), path.join(cargoHome, 'config'), path.join(projectDir, '.config', 'nextest.toml'));
  return out;
}

// cargo metadata --no-deps → 테스트 대상은 루트 패키지의 sumun_tests 하나뿐 (R9·R18·R19·R29)
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
export function cargoProblems(metadata, projectDir) {
  const pkgs = metadata?.packages ?? [];
  const root = pkgs.find((p) => samePath(p.manifest_path, path.join(projectDir, 'Cargo.toml')));
  if (!root) return ['저장소 루트 Cargo.toml의 패키지가 없습니다'];
  const problems = [];
  let found = false;
  for (const pkg of pkgs) {
    for (const t of pkg.targets ?? []) {
      if (!(t.kind ?? []).includes('test')) continue;
      if (pkg === root && t.name === 'sumun_tests') {
        found = true;
        if (!samePath(t.src_path, path.join(projectDir, HARNESS_REL))) problems.push(`sumun_tests의 path가 ${HARNESS_REL}가 아닙니다: ${t.src_path}`);
        if ((t['required-features'] ?? []).length) problems.push(`sumun_tests에 required-features가 있습니다: ${t['required-features'].join(', ')}`);
      } else {
        problems.push(`허용하지 않는 테스트 대상: ${pkg.name}/${t.name} (${t.src_path}) — Rust 테스트는 test/에만`);
      }
    }
  }
  if (!found) problems.push(`루트 패키지에 [[test]] name = "sumun_tests", path = "${HARNESS_REL}"가 없습니다`);
  return problems;
}

// nextest JUnit → [{ key, failed, message }] (R8·R13·R16)
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#10': '\n', '#13': '\r' };
const decode = (s) => String(s).replace(/&(amp|lt|gt|quot|apos|#10|#13);/g, (_, e) => ENT[e]);
const attrsOf = (s) => Object.fromEntries([...String(s).matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, k, v]) => [k, decode(v)]));
const FAIL_TAG = /<(failure|error|flakyFailure|rerunFailure)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/;
export function parseNextestJunit(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const { name = '' } = attrsOf(m[1]);
    const body = m[2] ?? '';
    const f = body.match(FAIL_TAG);
    const message = f ? decode((f[3] ?? '').replace(/<system-(out|err)>[\s\S]*?<\/system-\1>/g, '').trim()) || attrsOf(f[2]).message || attrsOf(f[2]).type || f[1] : undefined;
    const key = keyOf(name);
    if (!key) out.push({ key: KEYS.results, failed: true, message: `묶음 밖 테스트 이름: ${name}` });
    else out.push(message === undefined ? { key, failed: false } : { key, failed: true, message });
  }
  return out;
}

// nextest 종료 코드 [실측 2dc2878]: 0 통과, 100 테스트 실패(결과로 셈), 101 빌드 실패, 4 테스트 0개, 그 밖(96 설정 등)은 실행 실패
export function outcomeOf(code) {
  if (code === 0 || code === 100) return null;
  if (code === 101) return KEYS.build;
  if (code === 4) return KEYS.results;
  return KEYS.runner;
}

export function rustApplicable({ hasCargoToml, rsFiles }) {
  return !!hasCargoToml || rsFiles.length > 0;
}

// Node 결과와 Rust 결과 합치기 (R3·R13·R14)
export function combineRun({ nodeExit, nodeResults, rust }) {
  const results = [...nodeResults, ...rust.results];
  const seen = new Set();
  const dups = [];
  for (const r of results) {
    if (r.key.startsWith('rust::')) continue;
    if (seen.has(r.key)) dups.push(r.key);
    seen.add(r.key);
  }
  if (dups.length) results.push({ key: KEYS.results, failed: true, message: `한 실행에 같은 키가 두 번: ${dups.join(', ')}` });
  const rustFailed = rust.applicable && (!rust.ran || rust.exitCode !== 0 || rust.results.some((r) => r.failed));
  const exitCode = nodeExit !== 0 ? nodeExit ?? 1 : rustFailed || dups.length ? 1 : 0;
  return {
    results,
    exitCode,
    rust: { applicable: !!rust.applicable, ran: !!rust.ran, total: rust.results.length, failed: rust.results.filter((r) => r.failed).length, reason: rust.reason },
  };
}

// red: 지정한 .rs 파일마다 선언된 테스트가 모두 실행되고 모두 실패해야 성공 (R2·R10·R12)
export function redCheck({ rsFiles, declared, rust }) {
  const problems = [];
  if (!rust.ran) problems.push(`Rust 테스트를 실행하지 못함${rust.reason ? `: ${rust.reason}` : ''}`);
  if (rust.buildFailed) problems.push('빌드 실패 — 실행된 테스트가 실패한 것이 아니므로 red가 아닙니다(stub을 먼저 두세요, O2)');
  for (const f of rsFiles) {
    const names = declared[f] ?? [];
    if (!names.length) problems.push(`${f}: 선언된 #[test]가 없습니다`);
    const got = new Map(rust.results.filter((r) => r.key.startsWith(`${f}::`)).map((r) => [r.key.slice(f.length + 2), r]));
    for (const n of names) {
      const r = got.get(n);
      if (!r) problems.push(`${f}::${n}: 실행되지 않음(cfg·ignore·mod 문제)`);
      else if (!r.failed) problems.push(`${f}::${n}: 구현 전인데 통과함`);
    }
    for (const n of got.keys()) if (!names.includes(n)) problems.push(`${f}::${n}: 선언 목록에 없는 테스트가 실행됨`);
  }
  return { ok: problems.length === 0, problems };
}

// red 출력용: 단언 실패와 그 밖 패닉(todo!·unwrap 등) 구분 (R26)
export function classifyFailure(message) {
  return /assertion(?: `[^`]*`)? failed/.test(String(message ?? '')) ? 'assert' : 'other';
}

// ---------------------------------------------------------------------------
// 실제 실행 (scripts/test.mjs가 부른다). 결과: { applicable, ran, exitCode, buildFailed, results, reason, declared }

function listRs(projectDir) {
  const out = [];
  const walk = (rel) => {
    let ents;
    try {
      ents = fs.readdirSync(path.join(projectDir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (['.git', 'node_modules', 'target'].includes(e.name) || r === 'scripts/probe' || r === '.claude/state') continue;
        walk(r);
      } else if (e.name.endsWith('.rs')) out.push(r);
    }
  };
  walk('');
  return out.sort();
}

const TOOL_CONFIG = `# [INFRA-17] scripts/test.mjs가 실행마다 쓰는 고정 설정(R7·R8·R16). 고치지 않는다.
[profile.sumun]
retries = 0
fail-fast = false
slow-timeout = { period = "30s", terminate-after = 4 }
[profile.sumun.junit]
path = "junit.xml"
`;

export function runRust({ projectDir, only = null, env = process.env, spawn = spawnSync, log = (s) => console.log(s) }) {
  const all = listRs(projectDir);
  const rsFiles = all.filter((f) => f.startsWith('test/'));
  const hasCargoToml = fs.existsSync(path.join(projectDir, 'Cargo.toml'));
  if (!rustApplicable({ hasCargoToml, rsFiles })) return { applicable: false, ran: false, results: [] };
  const fail = (key, reason) => {
    log(`\n⛔ [Rust] ${reason}`);
    return { applicable: true, ran: false, exitCode: null, results: [{ key, failed: true, message: reason }], reason };
  };
  if (!hasCargoToml) return fail(KEYS.cargo, 'test/ 아래 .rs 테스트가 있는데 저장소 루트에 Cargo.toml이 없습니다');
  const found = findRustTests(rsFiles);
  if (found.problems.length) return fail(KEYS.scan, found.problems.join(' / '));
  const scan = scanSources(all.map((file) => ({ file, text: fs.readFileSync(path.join(projectDir, file), 'utf8') })));
  if (scan.length) return fail(KEYS.scan, `실행 전 검사 위반: ${scan.map((p) => `${p.file}:${p.line} ${p.rule}`).join(', ')}`);
  const badEnv = envProblems(env);
  if (badEnv.length) return fail(KEYS.config, `cargo·nextest 동작을 바꾸는 환경 변수가 있습니다: ${badEnv.join(', ')}`);
  const cargoHome = env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const cfg = configCandidates(projectDir, cargoHome).filter((p) => fs.existsSync(p));
  if (cfg.length) return fail(KEYS.config, `cargo·nextest 설정 파일이 있습니다: ${cfg.join(', ')}`);
  const cenv = cleanEnv(env);
  const pathKey = Object.keys(cenv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  cenv[pathKey] = `${path.join(cargoHome, 'bin')}${path.delimiter}${cenv[pathKey] ?? ''}`;

  const meta = spawn('cargo', ['metadata', '--no-deps', '--format-version', '1'], { cwd: projectDir, env: cenv, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (meta.error || meta.status !== 0) return fail(KEYS.runner, `cargo metadata 실패(${meta.error?.code ?? `종료 코드 ${meta.status}`})`);
  let metadata;
  try {
    metadata = JSON.parse(meta.stdout);
  } catch {
    return fail(KEYS.runner, 'cargo metadata 출력을 읽지 못했습니다');
  }
  const cp = cargoProblems(metadata, projectDir);
  if (cp.length) return fail(KEYS.cargo, cp.join(' / '));
  const rootName = metadata.packages.find((p) => samePath(p.manifest_path, path.join(projectDir, 'Cargo.toml'))).name;

  fs.mkdirSync(path.join(projectDir, path.dirname(HARNESS_REL)), { recursive: true });
  fs.writeFileSync(path.join(projectDir, HARNESS_REL), makeHarness(found.tests, found.helpers, projectDir));
  const toolConfig = path.join(projectDir, TOOL_CONFIG_REL);
  fs.writeFileSync(toolConfig, TOOL_CONFIG);
  const junit = path.join(projectDir, JUNIT_REL);
  fs.rmSync(junit, { force: true });
  const started = Date.now();

  const args = ['nextest', 'run', '-p', rootName, '--test', 'sumun_tests', '--tool-config-file', `sumun:${toolConfig}`, '--profile', 'sumun', '--no-fail-fast', '--retries', '0'];
  if (only) {
    const mods = only.map((f) => findRustTests([f]).tests[0]).filter(Boolean);
    args.push('-E', mods.length ? mods.map((t) => `test(/^d_${t.dir}::${t.name}::/)`).join(' | ') : 'none()');
  }
  const r = spawn('cargo', args, { cwd: projectDir, env: cenv, stdio: 'inherit' });
  const declared = Object.fromEntries((only ?? []).map((f) => [f, fs.existsSync(path.join(projectDir, f)) ? declaredTests(fs.readFileSync(path.join(projectDir, f), 'utf8')) : []]));
  if (r.error) return { ...fail(KEYS.runner, `cargo nextest를 실행하지 못했습니다(${r.error.code}) — cargo install cargo-nextest --locked`), declared };
  const fixed = outcomeOf(r.status);
  if (fixed === KEYS.build) return { applicable: true, ran: false, buildFailed: true, exitCode: r.status, results: [{ key: KEYS.build, failed: true, message: '빌드 실패' }], reason: '빌드 실패', declared };
  let fresh = false;
  try {
    fresh = fs.statSync(junit).mtimeMs >= started - 1000;
  } catch {}
  if (!fresh) return { ...fail(KEYS.results, `이번 실행의 결과 파일이 없습니다(nextest 종료 코드 ${r.status})`), declared };
  const results = parseNextestJunit(fs.readFileSync(junit, 'utf8'));
  if (fixed) results.push({ key: fixed, failed: true, message: `nextest 종료 코드 ${r.status}` });
  return { applicable: true, ran: true, exitCode: r.status, results, declared };
}
