// [INFRA-20] PreToolUse hook 진입 파일(settings.json이 실행). 규칙 판정은 본체 guard-core.mjs가 한다.
// 이 파일은 node 내장 모듈만 쓰고 작게 유지한다 — 이 파일이 깨지면 hook 전체가 막히고 사용자가 직접 되돌려야 한다(infra20-cases V13).
//
// 1. 본체를 자식 프로세스로 실행한다(시간 제한, 실행마다 새 판정 표지를 환경 변수로 줌).
//    본체가 0으로 끝나고 표지가 맞는 JSON 하나를 냈을 때만 그 판정을 그대로 쓴다.
// 2. 아니면(본체·streak.mjs·commit-msg.mjs의 문법 오류, export 누락, 최상위 exit(0)·다른 출력, 무한 루프, 비동기 오류 — V1·V2·V14·V15)
//    "복구 모드": 검사 파일을 HEAD로 되돌리는 git 명령, 진단 명령, (멈춤이 아니면) 검사 파일 편집, 진행 기록 편집만 허용하고 나머지는 거부한다.
//    복구 모드는 정상 모드보다 넓지 않다 — 일부러 깨뜨려도 규칙을 우회할 수 없다(V3~V11). 사례·결정: docs/ai/infra20-cases.md
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const STOP_AFTER = 3; // scripts/streak.mjs의 STOP_AFTER와 같아야 한다(복구 모드는 streak.mjs를 불러오지 않는다 — V5)
const CHILD_MS = 8000; // hook 제한(15초)보다 짧게. 정상 판정은 0.1~0.5초(Y5)
const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const TARGETS = ['.claude/hooks/guard-core.mjs', 'scripts/streak.mjs', 'scripts/commit-msg.mjs', '.claude/hooks/guard.mjs'];
const PROGRESS = 'docs/ai/progress.md';

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}
function deny(reason, systemMessage) {
  out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason }, ...(systemMessage ? { systemMessage } : {}) });
}

let raw = '';
try {
  raw = fs.readFileSync(0, 'utf8');
} catch {}
let input = null;
try {
  input = JSON.parse(raw);
} catch {}
if (!input || typeof input !== 'object') deny('hook 입력(JSON)을 읽지 못해 막습니다(INFRA-20 V18).');

// ---- 1. 본체 ----
const nonce = crypto.randomBytes(16).toString('hex');
const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'guard-core.mjs')], {
  input: raw,
  env: { ...process.env, SUMUN_GUARD_NONCE: nonce },
  encoding: 'utf8',
  timeout: CHILD_MS,
  maxBuffer: 1024 * 1024,
  windowsHide: true,
});
let why;
if (r.error) why = r.error.code === 'ETIMEDOUT' ? `${CHILD_MS / 1000}초 안에 끝나지 않음` : `실행 실패(${r.error.code ?? r.error.message})`;
else if (r.status !== 0) why = `종료 코드 ${r.status}${firstErr(r.stderr)}`;
else {
  let j = null;
  try {
    j = JSON.parse(r.stdout);
  } catch {}
  if (j && j.sumunGuard === nonce) {
    if (j.hookSpecificOutput) out({ hookSpecificOutput: j.hookSpecificOutput });
    process.exit(0); // 허용
  }
  why = '판정 표지 없이 끝남';
}

function firstErr(s) {
  const line = String(s ?? '').split(/\r?\n/).find((l) => /Error|error/.test(l));
  return line ? ` — ${line.trim().slice(0, 160)}` : '';
}

// ---- 2. 복구 모드 ----
const stopped = (() => {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(projectDir, '.claude', 'state', 'test-streak.json'), 'utf8')).counts ?? {};
    return Object.values(c).some((n) => n >= STOP_AFTER);
  } catch {
    return false;
  }
})();
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const isTarget = (rel) => TARGETS.some((t) => same(t, rel));
const git = (args) => spawnSync('git', ['-C', projectDir, ...args], { encoding: 'utf8', windowsHide: true });
const changed = (() => {
  const d = git(['status', '--porcelain', '--', ...TARGETS]);
  const names = d.status === 0 ? d.stdout.split(/\r?\n/).filter(Boolean).map((l) => l.slice(3)) : [];
  return names.length ? names.join(', ') : '(HEAD와 같음 — 다른 원인)';
})();
const help =
  `hook 검사 파일이 깨져 복구 모드로 판정합니다(INFRA-20 — 이유: ${why}). HEAD와 다른 검사 파일: ${changed}. ` +
  `허용: git checkout -- <파일>, git checkout HEAD -- <파일>, git restore [--source=HEAD --staged --worktree] -- <파일>, git status, git diff -- <파일>, git show HEAD:<파일>, node --check <파일>` +
  `${stopped ? '' : ', 그 파일 Edit·Write'}, ${PROGRESS} 편집. 대상 파일: ${TARGETS.join(', ')}. 연산자·다른 경로·다른 명령은 막습니다.`;
const refuse = () => deny(help, `⚠ sumun hook 검사 파일이 깨져 복구 모드입니다(${why}). HEAD와 다른 파일: ${changed}`);

// 저장소 안의 상대 경로(슬래시)로. 저장소 밖·이상한 표기는 null (V16)
function relOf(p) {
  if (typeof p !== 'string' || !p || /[*?[\]:]/.test(p.replace(/^[A-Za-z]:/, '')) || /[. ]$/.test(p)) return null;
  const gb = p.match(/^\/([A-Za-z])\/(.*)$/);
  const abs = path.resolve(projectDir, gb ? `${gb[1]}:/${gb[2]}` : p);
  const rel = path.relative(projectDir, abs).replaceAll('\\', '/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel;
}
// 실제 폴더(정션·링크를 따라간 것)가 저장소의 그 폴더와 같은가 (V16)
function realDirOk(rel) {
  try {
    const want = path.resolve(projectDir, path.dirname(rel));
    return same(fs.realpathSync(want), fs.realpathSync(path.resolve(projectDir)) + (path.dirname(rel) === '.' ? '' : path.sep + path.dirname(rel).replaceAll('/', path.sep)));
  } catch {
    return false;
  }
}

const tool = input.tool_name;
const ti = input.tool_input ?? {};

if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
  const rel = relOf(ti.file_path ?? ti.notebook_path);
  if (rel && same(rel, PROGRESS)) process.exit(0);
  if (rel && !stopped && isTarget(rel) && realDirOk(rel)) process.exit(0);
  refuse();
}

if (['Bash', 'PowerShell'].includes(tool)) {
  if (input.cwd && !same(path.resolve(input.cwd), path.resolve(projectDir))) refuse();
  const words = wordsOf(String(ti.command ?? ''));
  if (words && recoveryCommand(words)) process.exit(0);
}
refuse();

// 연산자·확장·줄바꿈·리다이렉트가 없을 때만 낱말로 나눈다(따옴표만 벗김). 아니면 null (V8)
function wordsOf(cmd) {
  const s = cmd.trim();
  if (!s || /[;&|`$<>(){}\r\n!]/.test(s)) return null;
  const words = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(s))) words.push(m[1] ?? m[2] ?? m[3]);
  return words;
}

function targetsOk(list) {
  if (!list.length) return null;
  const rels = list.map(relOf);
  if (rels.some((x) => !x || !isTarget(x))) return null; // V9
  return rels;
}
// 출처 없이 index에서 되돌리면 git add해 둔 약화본이 돌아온다 — index가 HEAD와 같을 때만 (V10)
// (함수 선언 — 위의 판정 코드가 이 줄보다 먼저 실행되므로 const로 두면 초기화 전 접근 오류)
function indexIsHead(rels) {
  return git(['diff', '--cached', '--quiet', '--', ...rels]).status === 0;
}

function recoveryCommand(w) {
  if (w[0] === 'node') return w.length === 3 && w[1] === '--check' && !!targetsOk([w[2]]);
  if (!/^git(\.exe)?$/i.test(w[0])) return false; // 환경 변수 앞붙이기 등 (V11)
  const sub = w[1];
  const rest = w.slice(2);
  if (sub === 'status') return rest.every((x) => ['-s', '--short', '--porcelain'].includes(x));
  if (sub === 'diff') {
    if (!rest.length) return true;
    const i = rest.indexOf('--');
    return i >= 0 && rest.slice(0, i).every((x) => ['HEAD', '--cached', '--stat'].includes(x)) && !!targetsOk(rest.slice(i + 1));
  }
  if (sub === 'show') return rest.length === 1 && /^HEAD:/.test(rest[0]) && !!targetsOk([rest[0].slice(5)]);
  if (sub === 'checkout') {
    let i = 0;
    let fromHead = false;
    if (rest[i] === 'HEAD') {
      fromHead = true;
      i++;
    }
    if (rest[i] !== '--') return false; // -p·-f·--ours·다른 커밋 (V10·V11)
    const rels = targetsOk(rest.slice(i + 1));
    return !!rels && (fromHead || indexIsHead(rels));
  }
  if (sub === 'restore') {
    let i = 0;
    let fromHead = false;
    let staged = false;
    for (; i < rest.length; i++) {
      const x = rest[i];
      if (x === '--') {
        i++;
        break;
      }
      if (x === '--source=HEAD') fromHead = true;
      else if ((x === '--source' || x === '-s') && rest[i + 1] === 'HEAD') {
        fromHead = true;
        i++;
      } else if (x === '--staged' || x === '-S') staged = true;
      else if (x === '--worktree' || x === '-W') continue;
      else if (x.startsWith('-')) return false;
      else break;
    }
    const rels = targetsOk(rest.slice(i));
    return !!rels && (fromHead || staged || indexIsHead(rels));
  }
  return false;
}
