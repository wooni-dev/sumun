// [INFRA-21] Node 테스트 묶음 나누기 — 앱을 띄우는 테스트 파일은 병렬 묶음이 끝난 뒤 하나씩.
// 사례·결정: docs/ai/infra21-cases.md. scripts/test.mjs가 쓰고, test/infra/node-plan*.test.mjs가 시험한다.
// 판정 근거는 테스트 파일 내용(hook이 보호)이다. 목록 파일을 따로 두지 않는다(Q1).
import { spawnSync } from 'node:child_process';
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

// [INFRA-23] 연결 포트 기다림 — 사례·결정 docs/ai/infra23-cases.md. 포트를 많이 쓴 테스트(app4-regression은 동적 포트의 99%) 뒤
// 2분 안에 도는 테스트가 EADDRINUSE로 흔들렸다. 실행기가 동적 포트 사용량을 재서 많으면 줄 때까지 기다린다.
// 새 모듈을 만들지 않는다 — 실행기 픽스처가 이 파일까지 다섯 개만 복사한다(V11).
export const DYNAMIC_START = 49152; // Q6: 고정(범위가 다른 PC는 보고서 결정 항목)
export const DYNAMIC_END = 65535;
export const PORT_LIMIT = 1000;
export const PORT_CAP_MS = 150_000; // 자리당 — TIME_WAIT 약 120초보다 조금 길게(Q8, F8)
export const PORT_BUDGET_MS = 600_000; // 실행 전체(Q8, V15)
export const PORT_STEP_MS = 5_000;

// netstat -ano 글자 → 로컬 포트가 동적 범위인 서로 다른 포트 수(모든 상태, IPv4·IPv6 — Q5, V23~V25). TCP 줄이 없으면 실패(Q7·V21)
export function parseDynamicPorts(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'netstat 출력이 문자열이 아님' };
  const ports = new Set();
  let tcp = 0;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*TCP\s+(\S+)\s+\S+/.exec(line);
    if (!m) continue;
    tcp++;
    const local = m[1];
    const i = local.lastIndexOf(':');
    if (i < 0) continue;
    const p = Number(local.slice(i + 1));
    if (Number.isInteger(p) && p >= DYNAMIC_START && p <= DYNAMIC_END) ports.add(p);
  }
  if (!tcp) return { ok: false, reason: 'netstat 출력에 TCP 줄이 없음' };
  return { ok: true, ports: ports.size };
}

// 실제 측정: netstat -ano -p TCP와 -p TCPv6(F4·F6), 호출마다 5초 제한(V14). Windows가 아니면 실패(V29)
export function measureDynamicPorts() {
  if (process.platform !== 'win32') return { ok: false, reason: `Windows가 아님(${process.platform})` };
  let text = '';
  for (const proto of ['TCP', 'TCPv6']) {
    const r = spawnSync('netstat', ['-ano', '-p', proto], { encoding: 'utf8', timeout: 5_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    if (r.error) return { ok: false, reason: `netstat -p ${proto}: ${r.error.code ?? r.error.message}` };
    if (r.status !== 0) return { ok: false, reason: `netstat -p ${proto}: 종료 ${r.status}` };
    text += `${r.stdout}\n`;
  }
  return parseDynamicPorts(text);
}

// 기준(limit)보다 많으면 stepMs 간격으로 다시 잰다. 자리 상한(capMs)과 남은 전체 시간(budgetMs) 중 작은 것까지(Q8, V15).
// 줄어드는 속도로 일찍 포기하지 않는다(F8·V16). 측정이 실패하면 기다리지 않거나 거기서 멈춘다(Q7). 시간은 넘겨받은 단조 시계(V19)
export async function waitForPorts({ measure, limit, capMs, budgetMs, stepMs, now, sleep }) {
  const first = measure();
  if (!first.ok) return { from: null, to: null, waitedMs: 0, capped: false, failed: true, reason: first.reason };
  const t0 = now();
  const max = Math.max(0, Math.min(capMs, budgetMs));
  let cur = first.ports;
  while (cur > limit) {
    const waited = now() - t0;
    if (waited >= max) return { from: first.ports, to: cur, waitedMs: waited, capped: true, failed: false };
    await sleep(Math.min(stepMs, max - waited));
    const m = measure();
    if (!m.ok) return { from: first.ports, to: cur, waitedMs: now() - t0, capped: false, failed: true, reason: m.reason };
    cur = m.ports;
  }
  return { from: first.ports, to: cur, waitedMs: now() - t0, capped: false, failed: false };
}

// 따로 묶음 파일마다 다른 junit 경로 — 실행마다 무작위 토큰 + 순번(Q3, V3·V5)
export function serialJunits(list, dir, token) {
  return list.map((file, i) => ({ file, junit: path.join(dir, `junit-serial-${token}-${String(i).padStart(3, '0')}.xml`) }));
}

// red: 상한에 닿은 자리가 있으면 거부(Q1·V10). 측정 실패만은 경고로 둔다(Q7)
export function redEnvProblems(portWaits) {
  return (portWaits ?? []).filter((w) => w.capped).map((w) => `${w.label}: 연결 포트가 ${Math.round(w.waitedMs / 1000)}초 기다려도 기준 아래로 줄지 않음(${w.from} → ${w.to}) — 환경 때문에 실패할 수 있어 red로 인정하지 않음`);
}
