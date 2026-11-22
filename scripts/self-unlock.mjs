// [INFRA-30] 자가 허용 실행기 — 사용자 결정(2026-11-22) "①②③ 자동, ④⑤ 유지": 테스트 수정·멈춤 해제를 커밋된 기록으로 Claude가 스스로 연다.
// 사례·배정: docs/ai/infra30-cases.md. 사용법: node scripts/self-unlock.mjs docs/ai/self-unlock/<이름>.md
//
//  - 저장소는 이 파일의 위치로 정한다(환경 변수 무시 — W5). 아무것도 내보내지 않는다(W4). 장치 파일(guard-core가 보호 — W6).
//  - 기록은 HEAD에 있고 작업 트리와 같아야 한다(W12). 쓴 기록 경로는 다시 못 쓴다(W3). 기록 커밋 해시를 남긴다(W12·W35).
//  - 노드 = 지금 브랜치 feat/<ID>, 목적 나무에 [ID]가 있어야 한다(W23·W25).
//  - 테스트 수정: 파일은 HEAD에 그대로 있는 test/ 아래 개별 파일(W18·W19), _로 시작하는 도우미·test/sec/ 안 됨(W20·W27),
//    보안 단언 변경 "아님"·판정 "승인"만(W27), 노드당 2번(기록 줄 수와 커밋된 기록 수 중 큰 쪽 — W13·W26).
//    → .claude/state/tests-self-unlocked.json(사용자 허용 파일과 따로 — W23·W38) 30분, guard는 Edit/Write로 목록 파일만 연다.
//  - 멈춤 해제: 지금 3회 이상인 열쇠 하나만 지운다(W33), 같은 열쇠는 노드당 한 번(W36), 노드당 3번(W32), 진단·다음 접근 20자 이상(W35).
//  - 한계: 기록을 누가 썼는지·검토가 독립적이었는지는 확인하지 못한다(L-A), 상태 폴더는 셸로 위조될 수 있다(L1).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..');
const stateDir = path.join(repo, '.claude', 'state');
const SELF_PATH = path.join(stateDir, 'tests-self-unlocked.json');
const STREAK_PATH = path.join(stateDir, 'test-streak.json');
const LOG_PATH = path.join(stateDir, 'tests-unlock-log.jsonl');
const WINDOW_MS = 30 * 60_000;
const MAX_TEST_FIX = 2;
const MAX_STOP = 3;
const STOP_AFTER = 3;
const MIN_TEXT = 20;
const RECORD_RE = /^docs\/ai\/self-unlock\/[A-Za-z0-9._-]+\.md$/;
const TEST_FILE_RE = /^test\/[A-Za-z0-9._/-]+$/;

function git(...a) {
  return execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}
function gitOk(...a) {
  try {
    execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
function refuse(why) {
  process.stderr.write(`[self-unlock] 거부: ${why}\n`);
  process.exit(1);
}
const blobInHead = (p) => {
  try {
    return git('ls-tree', 'HEAD', '--', p).split('\n').some((l) => /^\d+ blob [0-9a-f]+\t(.*)$/.exec(l)?.[1] === p);
  } catch {
    return false;
  }
};
function parse(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^- ([^:]+):[ \t]*(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1].trim();
    if (k in out) refuse(`기록의 항목 "${k}"가 두 번 있습니다`);
    out[k] = m[2].trim();
  }
  return out;
}
function readLog() {
  if (!fs.existsSync(LOG_PATH)) return [];
  return fs
    .readFileSync(LOG_PATH, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

const rec = process.argv[2] ?? '';
if (!RECORD_RE.test(rec) || rec.split('/').includes('..')) refuse(`기록 경로는 docs/ai/self-unlock/<이름>.md 모양이어야 합니다: ${rec || '(없음)'}`);
if (!blobInHead(rec)) refuse(`기록이 커밋돼 있지 않습니다(HEAD에 없음): ${rec}`);
if (!gitOk('diff', '--quiet', 'HEAD', '--', rec)) refuse(`기록이 커밋 뒤 바뀌었습니다(작업 트리·staged가 HEAD와 다름): ${rec}`);
const recordCommit = git('log', '-1', '--format=%H', 'HEAD', '--', rec).trim();
const f = parse(git('show', `HEAD:${rec}`));

let branch = '';
try {
  branch = git('symbolic-ref', '--short', 'HEAD').trim();
} catch {
  refuse('브랜치가 없습니다(detached HEAD)');
}
const id = /^feat\/([A-Za-z0-9][A-Za-z0-9-]*)$/.exec(branch)?.[1];
if (!id) refuse(`지금 브랜치가 feat/<노드ID>가 아닙니다: ${branch}`);
if (f['노드'] !== id) refuse(`기록의 노드(${f['노드'] ?? '없음'})가 지금 브랜치 노드(${id})와 다릅니다`);
let tree = '';
try {
  tree = git('show', 'HEAD:docs/ai/purpose-tree.md');
} catch {}
if (!tree.includes(`[${id}]`)) refuse(`목적 나무(docs/ai/purpose-tree.md)에 [${id}]가 없습니다`);

const log = readLog();
if (log.some((e) => e.record === rec)) refuse(`이미 쓴 기록입니다: ${rec}`);
const now = Date.now();
const writeLog = (entry) => {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.appendFileSync(LOG_PATH, `${JSON.stringify({ ...entry, at: now, node: id, record: rec, recordCommit })}\n`);
};

if (f['종류'] === '테스트 수정') {
  for (const k of ['원래 기대', '바꿀 기대', '검토 에이전트 근거']) if (!f[k]) refuse(`"${k}"가 비었습니다`);
  if (f['보안 단언 변경'] !== '아님')
    refuse('보안 단언을 바꾸는(또는 "아님"이라고 적지 않은) 테스트 수정은 사용자만 열 수 있습니다 — 사용자에게 채팅으로 "테스트 수정 허용"을 부탁하세요');
  if (f['검토 에이전트 판정'] !== '승인') refuse(`검토 에이전트 판정이 "승인"이 아닙니다: ${f['검토 에이전트 판정'] ?? '없음'}`);
  const files = [...new Set((f['테스트 파일'] ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (!files.length) refuse('"테스트 파일"이 비었습니다');
  for (const p of files) {
    if (!TEST_FILE_RE.test(p) || p.split('/').some((s) => s === '' || s === '.' || s === '..')) refuse(`테스트 파일은 test/ 아래 개별 파일 경로만 됩니다: ${p}`);
    if (p.startsWith('test/sec/')) refuse(`test/sec/의 보안 테스트는 사용자만 열 수 있습니다: ${p}`);
    if (path.posix.basename(p).startsWith('_')) refuse(`여러 테스트가 쓰는 도우미(_로 시작)는 자가 허용 대상이 아닙니다: ${p}`);
    if (!blobInHead(p)) refuse(`HEAD에 그대로 있는 파일이 아닙니다(대소문자 포함): ${p}`);
  }
  const used = log.filter((e) => e.kind === 'self-unlock' && e.node === id).length;
  let committed = 0;
  try {
    for (const p of git('ls-tree', '--name-only', 'HEAD', 'docs/ai/self-unlock/').split('\n').filter((x) => x && x !== rec && x.endsWith('.md'))) {
      const o = parse(git('show', `HEAD:${p}`));
      if (o['종류'] === '테스트 수정' && o['노드'] === id) committed++;
    }
  } catch {}
  if (Math.max(used, committed) >= MAX_TEST_FIX)
    refuse(`노드 ${id}의 테스트 수정 자가 허용은 ${MAX_TEST_FIX}번까지입니다(기록 ${used}번, 커밋된 다른 기록 ${committed}개) — 사용자에게 부탁하세요`);
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(SELF_PATH, JSON.stringify({ until: now + WINDOW_MS, at: now, node: id, files, record: rec, recordCommit }));
  writeLog({ kind: 'self-unlock', files });
  process.stdout.write(
    `[self-unlock] 테스트 수정 자가 허용 30분: ${files.join(', ')} (Edit/Write 도구로만, 셸 쓰기는 안 됨)\n` +
      `커밋 제목은 "[${id}] 테스트 수정(자가 허용): …", progress.md 한 줄에 그 커밋 해시와 "자가 허용"과 ${rec}.\n`,
  );
} else if (f['종류'] === '멈춤 해제') {
  for (const k of ['원인 진단', '다음 접근']) if ([...(f[k] ?? '')].length < MIN_TEXT) refuse(`"${k}"는 ${MIN_TEXT}자 이상 적어야 합니다`);
  const key = f['멈춘 테스트'] ?? '';
  let streak = {};
  try {
    streak = JSON.parse(fs.readFileSync(STREAK_PATH, 'utf8'));
  } catch {}
  const counts = streak.counts ?? {};
  if (!key || !Object.hasOwn(counts, key) || counts[key] < STOP_AFTER) refuse(`"멈춘 테스트"는 지금 ${STOP_AFTER}회 이상 연속 실패한 열쇠 하나여야 합니다: ${key || '(없음)'}`);
  const mine = log.filter((e) => e.kind === 'self-streak' && e.node === id);
  if (mine.some((e) => e.key === key)) refuse(`같은 테스트(${key})는 노드 ${id}에서 이미 한 번 스스로 풀었습니다 — 그 단위를 보류하고 기록하거나 사용자 답을 받으세요`);
  if (mine.length >= MAX_STOP) refuse(`노드 ${id}의 멈춤 자가 해제는 ${MAX_STOP}번까지입니다 — 사용자 답을 받으세요`);
  const next = { ...counts };
  delete next[key];
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(STREAK_PATH, JSON.stringify({ ...streak, counts: next }, null, 2));
  writeLog({ kind: 'self-streak', key });
  process.stdout.write(`[self-unlock] 멈춤 자가 해제: ${key} (노드 ${id}에서 이 테스트는 다시 스스로 풀 수 없음)\n`);
} else {
  refuse(`"종류"는 "테스트 수정" 또는 "멈춤 해제"여야 합니다: ${f['종류'] ?? '없음'}`);
}
