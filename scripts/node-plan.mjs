// [INFRA-21] Node 테스트 묶음 나누기 — 앱을 띄우는 테스트 파일은 병렬 묶음이 끝난 뒤 하나씩.
// 사례·결정: docs/ai/infra21-cases.md. scripts/test.mjs가 쓰고, test/infra/node-plan*.test.mjs가 시험한다.
// 판정 근거는 테스트 파일 내용(hook이 보호)이다. 목록 파일을 따로 두지 않는다(Q1).
import path from 'node:path';

// 실행기가 펼치는 Node 테스트 파일 집합(기존 glob과 같음)
export const NODE_GLOBS = ['test/**/*.test.ts', 'test/**/*.test.mjs'];

// 앱 도우미(test/core/_app.mjs — WebDriver 앱, test/app/_direct.mjs — 직접 켠 앱)를 import하면 앱을 띄우는 파일(Q1·Q2)
const APP_HELPER = /\bimport\b[^;]*?['"][^'"]*\/_(?:app|direct)\.mjs['"]/;
export function isSerial(text) {
  return APP_HELPER.test(String(text ?? ''));
}

const GLOB_CHARS = /[*?[\]{}]/;

// 인자 하나를 저장소 기준 '/' 경로로. 저장소 밖이면 null
function normalize(arg, root) {
  let p = arg;
  if (path.isAbsolute(arg)) {
    const r = path.relative(root, arg);
    if (!r || r.startsWith('..') || path.isAbsolute(r)) return null;
    p = r;
  }
  p = path.posix.normalize(p.replaceAll('\\', '/'));
  if (p === '..' || p.startsWith('../') || p.startsWith('/')) return null;
  return p;
}

// args: .rs가 아닌 대상 인자(없으면 all 전체), all: NODE_GLOBS로 펼친 파일(정렬), read(f): 파일 내용
// → { parallel, serial, problems } — 파일은 all의 표기로, 한 번씩, all 순서(V4·V9·V13·V14·V15·Q7)
export function planNodeRuns({ args, all, read, root }) {
  const byLower = new Map(all.map((f) => [f.toLowerCase(), f]));
  const chosen = new Set();
  const problems = [];
  if (!args.length) for (const f of all) chosen.add(f);
  for (const a of args) {
    if (a.startsWith('-')) {
      problems.push(`대상 ${a}: 모르는 옵션(실행기는 --red만 받는다)`);
      continue;
    }
    const rel = normalize(a, root);
    if (rel === null) {
      problems.push(`대상 ${a}: 저장소 밖`);
      continue;
    }
    const low = rel.toLowerCase();
    const hits = GLOB_CHARS.test(rel) ? all.filter((f) => path.posix.matchesGlob(f.toLowerCase(), low)) : byLower.has(low) ? [byLower.get(low)] : [];
    if (!hits.length) {
      problems.push(`대상 ${a}: test/ 아래 *.test.ts·*.test.mjs 파일이 아니거나 없음`);
      continue;
    }
    for (const h of hits) chosen.add(h);
  }
  const parallel = [];
  const serial = [];
  for (const f of all) {
    if (!chosen.has(f)) continue;
    let text = '';
    try {
      text = read(f);
    } catch {}
    (isSerial(text) ? serial : parallel).push(f);
  }
  return { parallel, serial, problems };
}

// 대상 문제·junit 없는 묶음 → 고정 키 실패(V7·Q5 — Rust의 rust::runner와 같은 방식)
export function runnerFailures({ problems, missing }) {
  const out = [];
  if (problems.length) out.push({ key: 'node::targets', failed: true, message: problems.join('\n') });
  for (const m of missing) out.push({ key: `node::runner::${m}`, failed: true, message: `${m} 묶음의 junit 결과가 없음 — node --test 자체가 실패` });
  return out;
}

// red: 결과가 하나도 없는 지정 파일(V8). 로드 실패도 '파일::파일' 키로 결과가 있다
export function redMissing(files, results) {
  return files.filter((f) => !results.some((r) => r.key.startsWith(`${f}::`)));
}

// 실행한 묶음(undefined가 아닌 것) 중 하나라도 0이 아니면(null 포함) 1(V6)
export function mergeStatus(statuses) {
  return statuses.filter((s) => s !== undefined).some((s) => s !== 0) ? 1 : 0;
}

// full = 대상 인자 없이 전체를, 문제·빠진 묶음 없이, Rust가 해당되면 실제로 돌렸을 때만(V5)
export function isFull({ argsGiven, problems, missing, rust }) {
  return !argsGiven && problems.length === 0 && missing.length === 0 && (!rust.applicable || !!rust.ran);
}
