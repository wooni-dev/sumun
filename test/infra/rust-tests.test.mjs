// [INFRA-17] Rust 테스트 연결 — 새 동작 테스트. 사례: docs/ai/infra17-cases.md (R번호)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  KEYS,
  findRustTests,
  makeHarness,
  keyOf,
  scanSources,
  declaredTests,
  envProblems,
  cleanEnv,
  configCandidates,
  cargoProblems,
  rustApplicable,
  combineRun,
  redCheck,
  classifyFailure,
  parseNextestJunit,
  outcomeOf,
} from '../../scripts/rust-tests.mjs';

// --- 파일 찾기·이름 규칙 (R12·R13·R19·R28) ---
test('R28: test/<폴더>/<이름>.rs는 테스트, _로 시작하면 도우미', () => {
  const r = findRustTests(['test/core/proxy.rs', 'test/core/_util.rs', 'test/store/limits.rs']);
  assert.deepEqual(
    r.tests.map((t) => t.file),
    ['test/core/proxy.rs', 'test/store/limits.rs'],
  );
  assert.deepEqual(r.tests[0], { file: 'test/core/proxy.rs', dir: 'core', name: 'proxy' });
  assert.deepEqual(r.helpers.map((t) => t.file), ['test/core/_util.rs']);
  assert.deepEqual(r.problems, []);
});

test('R12·R13: 더 깊은 폴더, 대문자·하이픈·키워드 이름은 문제로 알린다', () => {
  for (const f of ['test/core/sub/x.rs', 'test/Core/x.rs', 'test/core/Proxy.rs', 'test/core-x/a.rs', 'test/core/mod.rs', 'test/x.rs']) {
    const r = findRustTests([f]);
    assert.equal(r.tests.length, 0, f);
    assert.equal(r.problems.length, 1, f);
    assert.match(r.problems[0], new RegExp(f.replaceAll('/', '\\/').replaceAll('.', '\\.')), f);
  }
});

test('R28·R9: 묶음은 폴더마다 모듈, 파일마다 절대 경로 #[path], 순서가 늘 같다', () => {
  const proj = path.join('C:', 'w', 'proj');
  const found = findRustTests(['test/store/limits.rs', 'test/core/proxy.rs', 'test/core/_util.rs']);
  const h = makeHarness(found.tests, found.helpers, proj);
  assert.match(h, /pub mod d_core \{/);
  assert.match(h, /pub mod d_store \{/);
  assert.ok(h.includes('#[path = "C:/w/proj/test/core/proxy.rs"] mod proxy;'), h);
  assert.ok(h.includes('#[path = "C:/w/proj/test/core/_util.rs"] pub mod _util;'), h);
  assert.ok(h.includes('#[path = "C:/w/proj/test/store/limits.rs"] mod limits;'), h);
  assert.ok(h.indexOf('d_core') < h.indexOf('d_store'));
  const again = findRustTests(['test/core/_util.rs', 'test/core/proxy.rs', 'test/store/limits.rs']);
  assert.equal(makeHarness(again.tests, again.helpers, proj), h);
});

test('R13: nextest 테스트 이름 → test/ 안 파일 경로 키', () => {
  assert.equal(keyOf('d_core::proxy::relays_get'), 'test/core/proxy.rs::relays_get');
  assert.equal(keyOf('d_core::proxy::inner::deep'), 'test/core/proxy.rs::inner::deep');
  assert.equal(keyOf('d_store::_util::x'), 'test/store/_util.rs::x');
  assert.equal(keyOf('other::proxy::x'), null);
  assert.equal(keyOf('d_core'), null);
});

// --- 실행 전 정적 검사 (R10·R11·R17·R20·R21·R25) ---
const rules = (entries) => scanSources(entries).map((p) => `${p.file}:${p.line}:${p.rule}`);

test('R17: test/ 밖 .rs의 #[test]·#[cfg(test)]·cfg!(test)·#[tokio::test]는 위반, scripts/probe/·target/은 제외', () => {
  const got = rules([
    { file: 'src/a.rs', text: 'fn x() {}\n#[cfg(test)]\nmod t {}\n' },
    { file: 'src/b.rs', text: '#[test]\nfn y() {}\n' },
    { file: 'src/c.rs', text: 'fn z() { if cfg!(test) { } }\n' },
    { file: 'crates/d/tests/e.rs', text: '#[tokio::test]\nasync fn w() {}\n' },
    { file: 'scripts/probe/x/src/lib.rs', text: '#[cfg(test)]\nmod t {}\n' },
    { file: 'target/sumun-tests/harness.rs', text: '#[test]\nfn h() {}\n' },
    { file: 'src/clean.rs', text: 'pub fn add(a: i32) -> i32 { a }\n' },
  ]);
  assert.deepEqual(got, ['src/a.rs:2:test-outside', 'src/b.rs:1:test-outside', 'src/c.rs:1:test-outside', 'crates/d/tests/e.rs:1:test-outside']);
});

test('R10·R11·R20: test/ 안의 #[path]·#[cfg…]·#[ignore]는 위반', () => {
  const got = rules([
    { file: 'test/core/a.rs', text: '#[path = "../../src/x.rs"]\nmod x;\n#[test]\n#[ignore]\nfn a() {}\n' },
    { file: 'test/core/b.rs', text: '#[cfg(windows)]\n#[test]\nfn b() {}\n#[cfg_attr(unix, ignore)]\n#[test]\nfn c() {}\n' },
  ]);
  assert.deepEqual(got, ['test/core/a.rs:1:path', 'test/core/a.rs:4:ignore', 'test/core/b.rs:1:cfg', 'test/core/b.rs:4:cfg']);
});

test('R20·R21: test/ 안에서 ..·절대 경로·글자 아닌 인자를 쓰는 include_*!는 위반, 같은 폴더 아래 글자 경로는 허용', () => {
  const got = rules([
    {
      file: 'test/core/a.rs',
      text: [
        'const A: &str = include_str!("../../fixtures/x.json");',
        'const B: &[u8] = include_bytes!("C:/x.bin");',
        'include!(concat!(env!("OUT_DIR"), "/x.rs"));',
        'const C: &str = include_str!("data/ok.json");',
      ].join('\n'),
    },
  ]);
  assert.deepEqual(got, ['test/core/a.rs:1:include', 'test/core/a.rs:2:include', 'test/core/a.rs:3:include']);
});

test('R25: expected 없는 #[should_panic]은 위반, expected가 있으면 허용', () => {
  const got = rules([
    { file: 'test/core/a.rs', text: '#[test]\n#[should_panic]\nfn a() {}\n#[test]\n#[should_panic(expected = "범위")]\nfn b() {}\n' },
  ]);
  assert.deepEqual(got, ['test/core/a.rs:2:should_panic']);
});

test('R10·R12: 파일에 선언된 #[test] 함수 이름(사이에 다른 속성이 있어도, async·tokio도)', () => {
  const text = [
    '#[test]',
    'fn first() {}',
    '#[test]',
    '#[should_panic(expected = "x")]',
    'fn second() {}',
    '#[tokio::test]',
    'async fn third() {}',
    'fn helper() {}',
    '// #[test] 주석 안 글자는 선언이 아니다',
    'fn fourth() {}',
  ].join('\n');
  assert.deepEqual(declaredTests(text), ['first', 'second', 'third']);
});

// --- 환경 변수·설정 파일 (R6·R7) ---
test('R6: nextest·cargo 동작을 바꾸는 환경 변수를 찾는다(대소문자 무시), 무해한 것은 둔다', () => {
  const env = {
    PATH: 'x',
    CARGO_HOME: 'h',
    RUSTUP_HOME: 'r',
    NEXTEST_RETRIES: '5',
    nextest_profile: 'x',
    CARGO_TARGET_DIR: 't',
    CARGO_BUILD_RUSTFLAGS: '--cfg x',
    RUSTFLAGS: '--cfg skip',
    CARGO_ENCODED_RUSTFLAGS: 'x',
    RUSTC_WRAPPER: 'w',
    RUSTDOCFLAGS: 'd',
    CARGO_PROFILE_DEV_OPT_LEVEL: '3',
    CARGO_ALIAS_T: 'build',
    CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUNNER: 'x',
  };
  assert.deepEqual(envProblems(env), [
    'CARGO_ALIAS_T',
    'CARGO_BUILD_RUSTFLAGS',
    'CARGO_ENCODED_RUSTFLAGS',
    'CARGO_PROFILE_DEV_OPT_LEVEL',
    'CARGO_TARGET_DIR',
    'CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUNNER',
    'NEXTEST_RETRIES',
    'RUSTC_WRAPPER',
    'RUSTDOCFLAGS',
    'RUSTFLAGS',
    'nextest_profile',
  ]);
  const cleaned = cleanEnv(env);
  assert.deepEqual(Object.keys(cleaned).sort(), ['CARGO_HOME', 'PATH', 'RUSTUP_HOME']);
});

test('R7: 설정 파일 후보 — 프로젝트와 조상 폴더의 .cargo/config(.toml), CARGO_HOME의 config(.toml), .config/nextest.toml', () => {
  const proj = path.join(path.parse(process.cwd()).root, 'a', 'b');
  const home = path.join(path.parse(process.cwd()).root, 'home', '.cargo');
  const c = configCandidates(proj, home).map((p) => path.normalize(p));
  for (const want of [
    path.join(proj, '.cargo', 'config.toml'),
    path.join(proj, '.cargo', 'config'),
    path.join(proj, '..', '.cargo', 'config.toml'),
    path.join(path.parse(proj).root, '.cargo', 'config.toml'),
    path.join(home, 'config.toml'),
    path.join(home, 'config'),
    path.join(proj, '.config', 'nextest.toml'),
  ]) {
    assert.ok(c.includes(path.normalize(want)), `${want} 없음: ${c.join(', ')}`);
  }
});

// --- Cargo 대상 목록 (R9·R18·R19·R29) ---
const proj = path.join('C:', 'w', 'p');
const target = (over) => ({ name: 'sumun_tests', kind: ['test'], src_path: path.join(proj, 'target', 'sumun-tests', 'harness.rs'), 'required-features': [], test: true, ...over });
const meta = (targets, more = []) => ({
  packages: [{ name: 'sumun', manifest_path: path.join(proj, 'Cargo.toml'), targets: [{ name: 'sumun', kind: ['lib'], src_path: path.join(proj, 'src', 'lib.rs'), 'required-features': [], test: true }, ...targets] }, ...more],
});

test('R9·R18·R29: 테스트 대상은 루트 패키지의 sumun_tests 하나뿐이어야 한다', () => {
  assert.deepEqual(cargoProblems(meta([target()]), proj), []);
  assert.equal(cargoProblems(meta([]), proj).length, 1, 'sumun_tests 없음');
  assert.equal(cargoProblems(meta([target(), target({ name: 'foo', src_path: path.join(proj, 'tests', 'foo.rs') })]), proj).length, 1, 'tests/ 자동 발견');
  assert.equal(cargoProblems(meta([target({ 'required-features': ['slow'] })]), proj).length, 1, 'required-features');
  assert.equal(cargoProblems(meta([target({ src_path: path.join(proj, 'test', 'core', 'main.rs') })]), proj).length, 1, '다른 경로');
  const other = { name: 'x', manifest_path: path.join(proj, 'crates', 'x', 'Cargo.toml'), targets: [{ name: 'it', kind: ['test'], src_path: path.join(proj, 'crates', 'x', 'tests', 'it.rs'), 'required-features': [] }] };
  assert.equal(cargoProblems(meta([target()], [other]), proj).length, 1, '다른 패키지의 테스트 대상');
  assert.equal(cargoProblems({ packages: [] }, proj).length, 1, '루트 패키지 없음');
});

// --- 해당 여부·합치기 (R3·R14·R13) ---
test('R3: Cargo.toml이나 test/ 아래 .rs가 하나라도 있으면 Rust가 해당된다', () => {
  assert.equal(rustApplicable({ hasCargoToml: false, rsFiles: [] }), false);
  assert.equal(rustApplicable({ hasCargoToml: true, rsFiles: [] }), true);
  assert.equal(rustApplicable({ hasCargoToml: false, rsFiles: ['test/a/b.rs'] }), true);
});

const ok = (key) => ({ key, failed: false });
const bad = (key) => ({ key, failed: true });

test('R14: 둘 중 하나라도 실패면 종료 코드 ≠ 0, 결과는 합친다', () => {
  const rust = { applicable: true, ran: true, exitCode: 100, results: [bad('test/a/b.rs::x')] };
  const r1 = combineRun({ nodeExit: 0, nodeResults: [ok('test/infra/a.test.mjs::t')], rust });
  assert.notEqual(r1.exitCode, 0);
  assert.deepEqual(r1.results.map((r) => r.key), ['test/infra/a.test.mjs::t', 'test/a/b.rs::x']);
  assert.deepEqual(r1.rust, { applicable: true, ran: true, total: 1, failed: 1, reason: undefined });
  const r2 = combineRun({ nodeExit: 1, nodeResults: [bad('n::x')], rust: { applicable: true, ran: true, exitCode: 0, results: [ok('test/a/b.rs::y')] } });
  assert.notEqual(r2.exitCode, 0);
  const r3 = combineRun({ nodeExit: 0, nodeResults: [ok('n::x')], rust: { applicable: false, ran: false, results: [] } });
  assert.equal(r3.exitCode, 0);
  assert.equal(r3.rust.applicable, false);
});

test('R3·R1: Rust가 해당되는데 돌지 못했으면 종료 코드 ≠ 0이고 이유가 남는다', () => {
  const r = combineRun({ nodeExit: 0, nodeResults: [ok('n::x')], rust: { applicable: true, ran: false, exitCode: null, results: [bad(KEYS.runner)], reason: 'cargo nextest 없음' } });
  assert.notEqual(r.exitCode, 0);
  assert.equal(r.rust.ran, false);
  assert.equal(r.rust.reason, 'cargo nextest 없음');
  assert.ok(r.results.some((x) => x.key === KEYS.runner && x.failed));
});

test('R13: 한 실행에 같은 키가 두 번 나오면 실패를 더한다', () => {
  const r = combineRun({ nodeExit: 0, nodeResults: [], rust: { applicable: true, ran: true, exitCode: 0, results: [ok('test/a/b.rs::x'), ok('test/a/b.rs::x')] } });
  assert.notEqual(r.exitCode, 0);
  assert.ok(r.results.some((x) => x.key === KEYS.results && x.failed));
});

// --- red (R2·R10·R12·R26) ---
const file = 'test/core/proxy.rs';
test('R2·R12: red는 지정한 .rs 파일마다 선언된 테스트가 모두 실행되고 모두 실패해야 성공', () => {
  const declared = { [file]: ['a', 'b'] };
  const run = (results, extra = {}) => redCheck({ rsFiles: [file], declared, rust: { ran: true, buildFailed: false, results, ...extra } });
  assert.equal(run([bad(`${file}::a`), bad(`${file}::b`)]).ok, true);
  assert.equal(run([bad(`${file}::a`), ok(`${file}::b`)]).ok, false, '하나 통과');
  assert.equal(run([bad(`${file}::a`)]).ok, false, 'b가 실행되지 않음(cfg로 사라짐 등)');
  assert.equal(run([bad(`${file}::a`), bad(`${file}::b`)], { buildFailed: true }).ok, false, '빌드 실패');
  assert.equal(run([], { ran: false }).ok, false, '실행 못 함');
  assert.equal(redCheck({ rsFiles: [file], declared: { [file]: [] }, rust: { ran: true, buildFailed: false, results: [] } }).ok, false, '선언 0개');
  const p = run([bad(`${file}::a`), ok(`${file}::b`)]).problems.join('\n');
  assert.match(p, /proxy\.rs::b/);
});

test('R26: 실패 메시지를 단언 실패와 그 밖 패닉으로 나눈다', () => {
  assert.equal(classifyFailure('assertion `left == right` failed: 일부러\n  left: 5\n right: 6'), 'assert');
  assert.equal(classifyFailure('assertion failed: x > 3'), 'assert');
  assert.equal(classifyFailure('not yet implemented'), 'other');
  assert.equal(classifyFailure('called `Option::unwrap()` on a `None` value'), 'other');
  assert.equal(classifyFailure(''), 'other');
});

// --- nextest 결과 읽기 (실측 2dc2878: scripts/probe/infra17-nextest.mjs) ---
const junit = (cases) => `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="nextest-run" tests="3" skipped="0" failures="1" errors="0">
    <testsuite name="sumun::sumun_tests" tests="3" skipped="0" errors="0" failures="1">
${cases}
    </testsuite>
</testsuites>`;
const FAIL_CASE = `        <testcase name="d_core::proxy::fails" classname="sumun::sumun_tests" time="0.031">
            <failure message="thread &apos;d_core::proxy::fails&apos; (960) panicked at C:\\p\\test\\core\\proxy.rs:2:22" type="test failure with exit code 101">thread &apos;d_core::proxy::fails&apos; (960) panicked at C:\\p\\test\\core\\proxy.rs:2:22:
assertion \`left == right\` failed: 일부러 실패
  left: 5
 right: 6
note: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace</failure>
            <system-out></system-out>
            <system-err></system-err>
        </testcase>`;

test('JUnit: testcase 이름 → test/ 키, <failure> 본문을 메시지로(단언 문구 포함)', () => {
  const r = parseNextestJunit(junit(`${FAIL_CASE}
        <testcase name="d_core::proxy::passes" classname="sumun::sumun_tests" time="0.04"/>`));
  assert.deepEqual(r.map((x) => [x.key, x.failed]), [
    ['test/core/proxy.rs::fails', true],
    ['test/core/proxy.rs::passes', false],
  ]);
  assert.match(r[0].message, /assertion `left == right` failed: 일부러 실패/);
  assert.equal(classifyFailure(r[0].message), 'assert');
});

test('R8: 재시도 끝에 통과해도 <flakyFailure>·<rerunFailure>가 있으면 실패', () => {
  const r = parseNextestJunit(junit(`        <testcase name="d_core::proxy::flaky" classname="sumun::sumun_tests">
            <flakyFailure type="test failure with exit code 101" message="m">첫 시도 실패
                <system-out></system-out>
            </flakyFailure>
        </testcase>
        <testcase name="d_core::proxy::rerun" classname="sumun::sumun_tests">
            <rerunFailure type="x" message="m">다시</rerunFailure>
            <failure type="x" message="m">끝</failure>
        </testcase>`));
  assert.deepEqual(r.map((x) => [x.key, x.failed]), [
    ['test/core/proxy.rs::flaky', true],
    ['test/core/proxy.rs::rerun', true],
  ]);
});

test('R16: 시간 초과(<failure type="test timeout"/>)와 <error>도 실패', () => {
  const r = parseNextestJunit(junit(`        <testcase name="d_core::proxy::slow" classname="sumun::sumun_tests" time="4.048">
            <failure type="test timeout"/>
        </testcase>
        <testcase name="d_core::proxy::err" classname="sumun::sumun_tests">
            <error type="x" message="m">오류</error>
        </testcase>`));
  assert.deepEqual(r.map((x) => [x.key, x.failed]), [
    ['test/core/proxy.rs::slow', true],
    ['test/core/proxy.rs::err', true],
  ]);
  assert.match(r[0].message, /timeout/);
});

test('R13: 묶음 밖 이름(d_ 아님)은 키를 만들지 않고 고정 키 실패로', () => {
  const r = parseNextestJunit(junit(`        <testcase name="tests::inline" classname="sumun::sumun"/>`));
  assert.deepEqual(r.map((x) => [x.key, x.failed]), [[KEYS.results, true]]);
  assert.match(r[0].message, /tests::inline/);
});

test('R1·R4·R15: nextest 종료 코드 → 0은 문제 없음, 100은 테스트 실패(결과로), 101 빌드 실패, 4 테스트 0개, 그 밖은 실행 실패', () => {
  assert.equal(outcomeOf(0), null);
  assert.equal(outcomeOf(100), null);
  assert.equal(outcomeOf(101), KEYS.build);
  assert.equal(outcomeOf(4), KEYS.results);
  assert.equal(outcomeOf(96), KEYS.runner);
  assert.equal(outcomeOf(null), KEYS.runner);
  assert.equal(outcomeOf(1), KEYS.runner);
});

test('R23(실측: process::exit(0)은 PASS로 기록됨): test/ 안의 process::exit는 위반', () => {
  const got = rules([{ file: 'test/core/a.rs', text: '#[test]\nfn a() { std::process::exit(0); }\n' }]);
  assert.deepEqual(got, ['test/core/a.rs:2:exit']);
});
