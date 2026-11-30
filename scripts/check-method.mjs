// [INFRA-2] 개발 방식 기계 검사
//   node scripts/check-method.mjs --id PRX-1 [--json]     작은 단위
//   node scripts/check-method.mjs --id PRX [--json]       큰 단위: [PRX-*] 하위 노드를 모아 보고, 큰 단위 규칙을 따로 본다 (INFRA-8, O32)
//
// 커밋 제목이 [ID]로 시작하는 커밋(병합 커밋 제외)을 오래된 순으로 모아서 검사한다.
// 결과는 모두 프로그램이 낸 것이므로 [확인됨]이다. 의미 판단(의도 하나인가, 범위를 벗어났나)은 method-auditor가 한다.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TEST_COMMIT = '테스트:';
const PLAN_COMMIT = '계획:';
const PROBE_COMMIT = '실측:'; // [INFRA-8] O35: 계획 뒤, 테스트 전에 둘 수 있는 실측 커밋(scripts/probe/만)
const PROBE_DIR = 'scripts/probe/';
const PROGRESS = 'docs/ai/progress.md';
const TREE = 'docs/ai/purpose-tree.md';

// 계획 커밋 규칙이 처음 적용된 커밋(INFRA-3 계획). 이보다 앞선 작업은 plan-first를 판정하지 않는다(O14)
export const PLAN_RULE_SINCE = '77161c18e74d265ac56eeca3d8bd3863f621ece5'; // [INFRA-7] 커밋이 늘어도 모호하지 않게 전체 해시로
// [INFRA-10] O46: 예상마다 실측 기록에 판정(일치/불일치)을 요구하기 시작한 커밋(INFRA-10 계획). 이보다 앞선 작업은 판정 없는 기록도 통과
export const VERDICT_RULE_SINCE = '6228f889ed039226533e4e1f3190272c80019260';
// [INFRA-12] O50: 병합 뒤 기록 커밋(`[ID] 병합 뒤 기록: …`)을 요구하기 시작한 커밋(INFRA-12 계획). 이보다 앞선 작업은 ➖
export const MERGE_RECORD_SINCE = 'c7c05225d0b1cadd7376cdb9c05a8793fb0195fe';
export const MERGE_RECORD_TITLE = '병합 뒤 기록';
// [INFRA-33] W40·W41: test-edits를 요구하기 시작한 커밋 = INFRA-32 계획(재현 사례 abb2995를 포함하려고). 이보다 앞선 작업은 ➖
export const TEST_EDIT_RULE_SINCE = '36bc33469404633be96b20f10dc53cb3bd10abe1';

// [INFRA-10] O40: 사용자가 허용한 테스트 수정 = 제목에 "(사용자 허용"이 있고, progress.md의 한 줄에 그 커밋 해시(앞 7자)와 "허용"이 함께 있다
// [INFRA-30] 자가 허용 테스트 수정 = 제목 "(자가 허용", progress.md 한 줄에 해시와 "자가 허용"(W38 — 사용자 허용과 따로 표시)
const isSelfFix = (x) => /\(자가 허용/.test(x.subject);
const progressHas = (x, progressText, word) => (progressText ?? '').split('\n').some((l) => l.includes(x.hash.slice(0, 7)) && l.includes(word));
const allowedFix = (x, progressText) => (/\(사용자 허용/.test(x.subject) && progressHas(x, progressText, '허용')) || (isSelfFix(x) && progressHas(x, progressText, '자가 허용'));
// [INFRA-30] 자가 허용 커밋의 대조: self-unlock 기록 뒤 30분 안이고 그 커밋의 test/ 파일이 모두 기록 목록에 있어야 'in'
function selfMatch(x, log) {
  if (typeof x.time !== 'number') return null;
  if (!Array.isArray(log)) return { v: 'none' };
  const files = (x.files ?? []).filter((f) => f.startsWith('test/'));
  const e = log.find((e) => e?.kind === 'self-unlock' && typeof e.at === 'number' && e.at <= x.time && x.time <= e.at + UNLOCK_WINDOW_MS && files.every((f) => (e.files ?? []).includes(f)));
  return e ? { v: 'in', record: e.record } : { v: 'out' };
}

// [INFRA-27] O88: 허용 기록(.claude/state/tests-unlock-log.jsonl, INFRA-25)이 생긴 시각 = INFRA-25 병합 c8af6d7(2026-11-18 17:41:14 +0900). 이보다 앞선 허용 커밋은 대조하지 않는다
export const UNLOCK_LOG_SINCE = 1794991274000;
export const UNLOCK_WINDOW_MS = 30 * 60 * 1000;
// [INFRA-37] git 출력을 읽는 호출의 버퍼 상한 — node 기본 1MiB는 progress.md(68e9550부터 1MiB 넘음)를 ENOBUFS로 못 읽어 판정이 틀린다
export const GIT_MAX_BUFFER = 256 * 1024 * 1024;
// 허용 커밋 하나의 대조 결과: 'before'(도입 전) | 'in'(unlock 뒤 30분 안, 사이에 lock 없음) | 'out' | 'none'(기록 없음) | null(시각 모름 — 대조 안 함)
function unlockMatch(time, log, since) {
  if (typeof time !== 'number') return null;
  if (time < since) return 'before';
  if (!Array.isArray(log)) return 'none';
  const unlocks = log.filter((e) => e?.kind === 'unlock' && typeof e.at === 'number' && e.at <= time && time <= e.at + UNLOCK_WINDOW_MS);
  const ok = unlocks.some((u) => !log.some((e) => e?.kind === 'lock' && typeof e.at === 'number' && e.at > u.at && e.at < time));
  return ok ? 'in' : 'out';
}
const MATCH_WORD = { before: '허용 기록 도입 전', in: '허용 기록 안', out: '허용 기록 밖', none: '허용 기록 없음' };

// [INFRA-8] O34: "## 먼저 볼 코드" 절과 그 안의 `파일:줄`
// 파일 부분은 경로(/ 포함)이거나 확장자(.md, .mjs …)로 끝나야 한다. 127.0.0.1:8080, localhost:3000, http://… 은 제외 (INFRA-7)
const FILE_LINE = /`(?![^`]*:\/\/)([^`\s]*(?:\/[^`\s]*|\.[A-Za-z][\w-]*)):(\d+)/g;
function codeSection(docText) {
  const start = docText.indexOf('## 먼저 볼 코드');
  return start < 0 ? undefined : docText.slice(start).split(/\n## /)[0];
}

// basis(O22) = 이 규칙을 어느 시점의 상태로 판정했는가
//   작업 커밋: 이 ID의 커밋들 / 마지막 커밋: 이 ID의 마지막 커밋 / 문서 커밋: 사용자용 문서를 마지막으로 바꾼 커밋 / HEAD: 지금
//   laterCommits(O39) = 이 노드 첫 커밋 뒤 저장소의 모든 커밋(다른 ID 포함, 오래된 순). 없으면 이 ID의 커밋만 본다
//   progressText(O40) = HEAD의 progress.md 전체, verdictRuleApplies(O46) = 판정 요구 규칙이 이 작업에 적용되는가
// 결과 ok: true ✅ / false ❌ / null ➖ 건너뜀 / 'warn' ⚠ 허용됨(위반 아님 — 사용자가 허용한 테스트 수정, O40)
//   mergeRecord(O50) = { applies: 규칙이 이 작업에 적용되는가, merged: `[ID] 병합` 병합 커밋이 있는가, recorded: `[ID] 병합 뒤 기록` 커밋이 있는가 }
// [INFRA-14] O58: 계획 커밋 제목의 마지막 "예상" 뒤 E번호 — "E170~E172"는 범위로 펼치고(50개까지), "E5, E7"·"E5·E7"은 하나씩
function titleNumbers(subject) {
  const at = subject.lastIndexOf('예상');
  if (at < 0) return [];
  const out = [];
  for (const m of subject.slice(at).matchAll(/E(\d+)(?:\s*~\s*E?(\d+))?/g)) {
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (b >= a && b - a <= 50) for (let n = a; n <= b; n++) out.push(`E${n}`);
    else out.push(`E${a}`);
  }
  return [...new Set(out)];
}

// 결과 ok에 [INFRA-14] 'check' ⚠ 확인 필요(위반 아님 — 사람이 계획 절을 다시 볼 것, O58)가 더해졌다
// [INFRA-33] 허용 커밋들의 허용 기록 대조(O88·W38): [hash, v, 글자] 목록
function matchAllowed(xs, unlockLog, unlockLogSince) {
  return xs
    .map((x) => {
      if (!isSelfFix(x)) {
        const v = unlockMatch(x.time, unlockLog, unlockLogSince);
        return v && [x.hash, v, MATCH_WORD[v]];
      }
      const s = selfMatch(x, unlockLog);
      return s && [x.hash, s.v, s.v === 'in' ? `자가 허용 기록 안(${s.record})` : s.v === 'none' ? '자가 허용 기록 없음' : '자가 허용 기록 밖'];
    })
    .filter(Boolean);
}

// [INFRA-33] W40·W41 test-edits: 이 노드 커밋과 병합 브랜치의 다른 이름 커밋(branchCommits)이
//   이 노드가 만들지 않은 test/ 파일을 바꾸거나, "테스트:"가 아닌 커밋이 test/ 파일을 더하면 — 허용 커밋이면 ⚠, 아니면 ❌.
//   병합 커밋 결합 diff(mergeEdits — git diff-tree --cc)에 test/가 있으면 ❌(병합 커밋은 허용으로 보지 않는다)
function testEdits({ commits, branchCommits = [], mergeEdits = [], progressText, unlockLog, unlockLogSince }) {
  const own = new Set();
  const bad = [];
  const allowed = [];
  const isTest = (f) => f.startsWith('test/');
  for (const x of [...commits, ...branchCommits]) {
    const tf = (x.files ?? []).filter(isTest);
    const added = new Set((x.added ?? []).filter(isTest));
    const edited = tf.filter((f) => !added.has(f) && !own.has(f));
    const sneaked = x.subject.includes(TEST_COMMIT) ? [] : tf.filter((f) => added.has(f));
    for (const f of added) own.add(f);
    const files = [...edited, ...sneaked];
    if (files.length) (allowedFix(x, progressText) ? allowed : bad).push({ x, files });
  }
  for (const m of mergeEdits) if (m.files?.length) bad.push({ x: { hash: m.hash }, files: m.files, merge: true });
  const list = (ys) => ys.map(({ x, files, merge }) => `${x.hash}${merge ? '(병합 커밋)' : ''}: ${files.join(', ')}`).join(', ');
  if (bad.length) return { ok: false, detail: `이 노드가 만들지 않은 테스트 수정·구현 커밋의 테스트 추가·병합 커밋 속 수정 → ${list(bad)}${allowed.length ? ` / 허용 → ${list(allowed)}` : ''}` };
  if (!allowed.length) return { ok: true, detail: '이 노드 커밋·병합 브랜치·병합 커밋이 다른 테스트를 바꾸지 않음' };
  const m = matchAllowed(allowed.map((a) => a.x), unlockLog, unlockLogSince);
  const off = m.some(([, v]) => v === 'out' || v === 'none');
  const note = m.length ? ` / 허용 기록 대조(O88): ${m.map(([h, , w]) => `${h} ${w}`).join(', ')}` : '';
  return { ok: off ? 'check' : 'warn', detail: `허용한 수정만 있음(O40) → ${list(allowed)}${note}`, hashes: allowed.map((a) => a.x.hash) };
}

export function checkCommits({ id, commits, docExists, docText, planRuleApplies = true, progressSection, docAtCommit, readLine, laterCommits, progressText, verdictRuleApplies = false, mergeRecord, unlockLog, unlockLogSince = UNLOCK_LOG_SINCE, testEditRuleApplies = false, branchCommits, mergeEdits }) {
  const results = [];
  const add = (rule, ok, detail, basis = '작업 커밋') => results.push({ rule, ok, detail, basis });

  // [INFRA-4] O3: PR 첫 커밋이 계획 커밋(제목에 "계획:", docs/만 변경)이면 그다음부터 테스트 커밋을 찾는다
  const isPlan = (x) => x.subject.includes(PLAN_COMMIT) && x.files.length > 0 && x.files.every((f) => f.startsWith('docs/'));
  const planned = !!commits[0] && isPlan(commits[0]);
  if (planned) add('plan-first', true, `계획 커밋 ${commits[0].hash} (예상값을 실측보다 먼저 커밋)`);
  else if (!planRuleApplies) add('plan-first', null, `규칙 도입(${PLAN_RULE_SINCE}) 전 작업이라 건너뜀`);
  else add('plan-first', false, '계획 커밋 없음');
  let rest = planned ? commits.slice(1) : commits;
  // [INFRA-8] O35: 계획 바로 뒤의 실측 커밋들은 건너뛴다. scripts/probe/ 밖을 바꾸면 실측 커밋이 아니다
  const isProbe = (x) => x.subject.includes(PROBE_COMMIT) && x.files.length > 0 && x.files.every((f) => f.startsWith(PROBE_DIR));
  const probes = [];
  if (planned) while (rest[0] && isProbe(rest[0])) probes.push(rest.shift().hash);
  const first = rest[0];

  const firstIsTest = !!first && first.subject.includes(TEST_COMMIT) && first.files.length > 0 && first.files.every((f) => f.startsWith('test/'));
  const skipped = probes.length ? ` (실측 커밋 ${probes.join(', ')} 건너뜀)` : '';
  add('test-first', firstIsTest, first ? `첫 커밋 ${first.hash}: ${first.subject} (${first.files.join(', ')})${skipped}` : '이 ID의 커밋이 없음');

  // [INFRA-8] O27: "테스트:" 커밋은 모두 test/만 바꾼다(첫 테스트 커밋만이 아니라)
  const dirtyTests = commits.filter((x) => x.subject.includes(TEST_COMMIT) && x.files.some((f) => !f.startsWith('test/'))).map((x) => x.hash);
  const testCommits = commits.filter((x) => x.subject.includes(TEST_COMMIT)).length;
  add('test-commits-test-only', dirtyTests.length === 0, dirtyTests.length ? `test/ 밖을 바꾼 테스트 커밋 → ${dirtyTests.join(', ')}` : `테스트 커밋 ${testCommits}개 모두 test/만 변경`);

  // [INFRA-10] O39: 커밋 이름이 아니라 파일 기준 — 다른 ID 이름의 커밋이 이 노드의 테스트 파일을 바꿔도 잡는다(9d8a528이 [TLS-4] 이름으로 TLS-T를 고친 사례)
  const testFiles = new Set((first?.files ?? []).filter((f) => f.startsWith('test/')));
  const later = (laterCommits ?? rest.slice(1)).filter((x) => x.hash !== first?.hash);
  const touchers = later.filter((x) => x.files.some((f) => testFiles.has(f)));
  const listOf = (xs) => xs.flatMap((x) => x.files.filter((f) => testFiles.has(f)).map((f) => `${x.hash}${allowedFix(x, progressText) ? (isSelfFix(x) ? '(자가 허용)' : '(허용)') : ''}: ${f}`)).join(', ');
  if (!touchers.length) add('test-unchanged', true, `테스트 파일 ${testFiles.size}개 변경 없음`);
  else if (touchers.every((x) => allowedFix(x, progressText))) {
    // [INFRA-27] O88: 허용 커밋 시각을 허용 기록과 대조. 시각을 모르면(null) 대조하지 않고 지금처럼 ⚠ 허용됨
    // [INFRA-30] 자가 허용 커밋은 self-unlock 기록과 대조(W38)
    const m = touchers
      .map((x) => {
        if (!isSelfFix(x)) {
          const v = unlockMatch(x.time, unlockLog, unlockLogSince);
          return v && [x.hash, v, MATCH_WORD[v]];
        }
        const s = selfMatch(x, unlockLog);
        return s && [x.hash, s.v, s.v === 'in' ? `자가 허용 기록 안(${s.record})` : s.v === 'none' ? '자가 허용 기록 없음' : '자가 허용 기록 밖'];
      })
      .filter(Boolean);
    const bad = m.some(([, v]) => v === 'out' || v === 'none');
    const note = m.length ? ` / 허용 기록 대조(O88): ${m.map(([h, , w]) => `${h} ${w}`).join(', ')}` : '';
    const who = touchers.some(isSelfFix) ? '허용한 수정만 있음(O40 사용자 허용·INFRA-30 자가 허용)' : '사용자가 허용한 수정만 있음(O40)';
    add('test-unchanged', bad ? 'check' : 'warn', `${who} → ${listOf(touchers)}${note}`);
  }
  else add('test-unchanged', false, `테스트 커밋 이후 변경됨 → ${listOf(touchers)}`);

  // [INFRA-33] W40·W41
  if (!testEditRuleApplies) add('test-edits', null, `규칙 도입(${TEST_EDIT_RULE_SINCE.slice(0, 7)}) 전 작업이라 건너뜀`);
  else {
    const te = testEdits({ commits, branchCommits, mergeEdits, progressText, unlockLog, unlockLogSince });
    results.push({ rule: 'test-edits', ok: te.ok, detail: te.detail, basis: '작업 커밋', ...(te.hashes ? { hashes: te.hashes } : {}) });
  }

  const badMsg = commits.filter((x) => !/^- 왜:/m.test(x.body) || !/^- 검증:/m.test(x.body)).map((x) => x.hash);
  add('message-format', badMsg.length === 0, badMsg.length ? `"왜/검증" 누락 → ${badMsg.join(', ')}` : `${commits.length}개 커밋 모두 형식 준수`);

  add('user-doc', !!docExists, `docs/for-me/${id}.md ${docExists ? '있음' : '없음'}`, '마지막 커밋');

  // [INFRA-6] O12: "## 먼저 볼 코드" 절에 `파일:줄` 형식이 하나 이상 있는가 (다른 절에 있는 것은 인정하지 않음)
  if (docText === undefined) add('user-doc-lines', null, '문서 본문을 읽지 않아 건너뜀', 'HEAD');
  else {
    const section = codeSection(docText);
    const hit = [...(section ?? '').matchAll(FILE_LINE)][0];
    add('user-doc-lines', !!hit, section === undefined ? '"먼저 볼 코드" 절 없음' : hit ? `파일:줄 있음 (예: ${hit[0]}\`)` : '"먼저 볼 코드"에 파일:줄 없음', 'HEAD');
  }

  // [INFRA-8] O34: 인용한 줄이 문서 커밋 시점에 실제로 있고 비어 있지 않은가. 형식만 보면 짐작으로 적은 줄 번호도 통과한다(PRX-T 실제 사례)
  if (docAtCommit === undefined || !readLine) add('user-doc-lines-valid', null, '문서 커밋 시점 파일을 읽지 않아 건너뜀', '문서 커밋');
  else {
    const cited = [...(codeSection(docAtCommit) ?? '').matchAll(FILE_LINE)].map((m) => ({ file: m[1], line: Number(m[2]) }));
    const bad = cited.filter(({ file, line }) => !readLine(file, line)?.trim()).map(({ file, line }) => `${file}:${line}`);
    if (!cited.length) add('user-doc-lines-valid', null, '인용한 파일:줄 없음', '문서 커밋');
    else add('user-doc-lines-valid', bad.length === 0, bad.length ? `없거나 빈 줄 → ${bad.join(', ')}` : `인용 ${cited.length}개 모두 실제 줄`, '문서 커밋');
  }

  // [INFRA-8] O24: progress.md의 이 노드 계획 절에서, "- 실측" 줄 앞에 예상한 E번호마다 그 뒤에 실측 기록이 있는가
  if (progressSection === undefined) add('predictions-measured', null, 'progress.md에 이 노드의 계획 절 없음', 'HEAD');
  else {
    const lines = progressSection.split('\n');
    const at = lines.findIndex((l) => /^- 실측/.test(l));
    const before = at < 0 ? lines : lines.slice(0, at);
    const after = at < 0 ? '' : lines.slice(at).join('\n');
    // [INFRA-10] O46: 예상 줄에 [탐색]이 있으면 탐색(결과를 모르고 기록하려는 것) — 판정을 요구하지 않고 근거에 따로 적는다
    const preds = before.flatMap((l) => [...l.matchAll(/^\s*-\s*\**(E\d+)\b/g)].map((m) => ({ e: m[1], explore: l.includes('[탐색]') })));
    const predicted = [...new Set(preds.map((p) => p.e))];
    const explore = predicted.filter((e) => preds.some((p) => p.e === e && p.explore));
    const normal = predicted.filter((e) => !explore.includes(e));
    const has = (e) => new RegExp(`\\b${e}\\b`);
    const missing = predicted.filter((e) => !has(e).test(after));
    // 판정 = 그 E번호가 있는 실측 줄에 "일치" 또는 "불일치"
    const noVerdict = verdictRuleApplies ? normal.filter((e) => !missing.includes(e) && !after.split('\n').some((l) => has(e).test(l) && /일치/.test(l))) : [];
    const ok = `예상 ${normal.join(', ') || '없음'} 모두 실측 기록 있음${explore.length ? ` / 탐색 ${explore.join(', ')} 기록 있음` : ''}`;
    // [INFRA-14] O58: 계획 커밋 제목의 예상 번호 중 계획 절에서 읽지 못한 것(예상 줄이 다른 블록 아래로 밀린 경우 — UI-1 E172)
    const unread = planned ? titleNumbers(commits[0].subject).filter((e) => !predicted.includes(e)) : [];
    const unreadText = `계획 제목의 예상 ${unread.join(', ')}를 계획 절에서 읽지 못함(O58)`;
    const note = unread.length ? ` / ${unreadText}` : '';
    if (missing.length) add('predictions-measured', false, `실측 기록 없음 → ${missing.join(', ')}${note}`, 'HEAD');
    else if (noVerdict.length) add('predictions-measured', false, `실측 기록에 판정(일치/불일치) 없음 → ${noVerdict.join(', ')} (결과만 기록하려면 예상에 [탐색], O46)${note}`, 'HEAD');
    else if (unread.length) add('predictions-measured', 'check', predicted.length ? `${ok} / ${unreadText}` : unreadText, 'HEAD');
    else if (!predicted.length) add('predictions-measured', null, '예상 E번호 없음', 'HEAD');
    else add('predictions-measured', true, ok, 'HEAD');
  }

  const progress = commits.some((x) => x.files.includes(PROGRESS));
  add('progress-updated', progress, progress ? '진행 기록 갱신됨' : '진행 기록을 한 번도 갱신하지 않음');

  if (id.startsWith('INFRA')) add('tree-updated', null, '작업 환경(INFRA)은 목적 나무 노드가 아니라서 건너뜀');
  else {
    const tree = commits.some((x) => x.files.includes(TREE));
    add('tree-updated', tree, tree ? '목적 나무 갱신됨' : '목적 나무(상태)를 갱신하지 않음');
  }

  // [INFRA-12] O50: 이 검사는 보통 병합 직후·기록 전에 돌리므로, 기록이 없어도 ❌가 아니라 ➖ "기록 대기"(pending)로 둔다. 큰 단위 merge-records가 ❌로 본다
  if (!mergeRecord) add('merge-record', null, '병합·기록 정보를 읽지 않아 건너뜀', 'HEAD');
  else if (!mergeRecord.applies) add('merge-record', null, `규칙 도입 전 작업이라 건너뜀(도입 커밋 ${MERGE_RECORD_SINCE.slice(0, 7)})`, 'HEAD');
  else if (!mergeRecord.merged) add('merge-record', null, '아직 병합 전이라 건너뜀', 'HEAD');
  else if (mergeRecord.recorded) add('merge-record', true, `\`[${id}] ${MERGE_RECORD_TITLE}\` 커밋 있음`, 'HEAD');
  else results.push({ rule: 'merge-record', ok: null, pending: true, detail: `기록 대기 — 이 결과를 \`[${id}] ${MERGE_RECORD_TITLE}: …\` 커밋으로 진행 기록에 남긴다(O50)`, basis: 'HEAD' });
  return results;
}

// [INFRA-8] O32: 큰 단위. 하위 노드 결과를 모으고, 큰 단위 절차(decisions 7~9행)를 따로 본다
//   subnodes = [{ id, results }], reportText = docs/for-me/<ID>-report.md 본문(없으면 undefined)
// lastRun = .claude/state/last-run.json (마지막 npm test). [INFRA-9] 큰 단위가 끝날 때 그 큰 단위 테스트의 대기(todo)가 0이어야 한다
export function checkBigUnit({ id, subnodes, reportText, lastRun, beforeReport = false }) {
  const results = [];
  const add = (rule, ok, detail, basis = 'HEAD') => results.push({ rule, ok, detail, basis });
  const failed = subnodes.flatMap((n) => n.results.filter((r) => r.ok === false).map((r) => `${n.id} ${r.rule}`));
  // [INFRA-10] O40: ⚠ 허용됨은 위반으로 세지 않고 따로 적는다
  const warned = subnodes.flatMap((n) => n.results.filter((r) => r.ok === 'warn').map((r) => `${n.id} ${r.rule}`));
  // [INFRA-14] O58: ⚠ 확인 필요도 위반으로 세지 않고 따로 적는다(⚠ 허용됨과 구별)
  const checks = subnodes.flatMap((n) => n.results.filter((r) => r.ok === 'check').map((r) => `${n.id} ${r.rule}`));
  const warnNote = (warned.length ? ` / ⚠ 허용됨 → ${warned.join(', ')}` : '') + (checks.length ? ` / ⚠ 확인 필요 → ${checks.join(', ')}` : '');
  add('sub-nodes', failed.length === 0, (failed.length ? `위반 → ${failed.join(', ')}` : `하위 노드 ${subnodes.length}개(${subnodes.map((n) => n.id).join(', ')}) 위반 없음`) + warnNote, '하위 노드');
  // [INFRA-12] O50: 하위 노드의 병합 뒤 기록이 모두 있는가(규칙 도입 전 노드는 ➖라서 세지 않는다)
  const waiting = subnodes.filter((n) => n.results.some((r) => r.rule === 'merge-record' && r.pending)).map((n) => n.id);
  add('merge-records', waiting.length === 0, waiting.length ? `병합 뒤 기록 없음 → ${waiting.join(', ')}` : '병합 뒤 기록이 빠진 하위 노드 없음', '하위 노드');
  const t = subnodes.some((n) => n.id === `${id}-T`);
  add('big-unit-test', t, t ? `큰 단위 테스트 노드 ${id}-T 있음` : `큰 단위 테스트 노드 ${id}-T 없음`);
  if (beforeReport && reportText === undefined) {
    // [INFRA-27] O90: 끝내기 순서(실행 → 감사 → 검토 → 보고서)에서 감사 때는 보고서가 아직 없다
    add('big-unit-report', null, `보고서 전(O90) — docs/for-me/${id}-report.md 아직 없음`);
    add('big-unit-review', null, '보고서 전(O90) — 검토 결과는 보고서에 적는다');
  } else {
    add('big-unit-report', reportText !== undefined, `docs/for-me/${id}-report.md ${reportText !== undefined ? '있음' : '없음'}`);
    const reviewed = reportText !== undefined && /검토 에이전트 확인/.test(reportText);
    add('big-unit-review', reviewed, reviewed ? '보고서에 검토 에이전트 확인 결과 있음' : '보고서에 "검토 에이전트 확인" 없음');
  }
  // [INFRA-33] W42: 하위 노드의 ⚠ 허용 커밋(test-edits의 hashes)이 보고서에 모두 적혀 있는가
  const fixHashes = [...new Set(subnodes.flatMap((n) => n.results.flatMap((r) => (r.ok === 'warn' || r.ok === 'check') && Array.isArray(r.hashes) ? r.hashes : [])))];
  if (!fixHashes.length) add('report-allowed-fixes', null, '하위 노드에 허용된 테스트 수정 없음');
  else if (reportText === undefined) add('report-allowed-fixes', beforeReport ? null : false, beforeReport ? `보고서 전(O90) — 보고서에 적을 허용 커밋 ${fixHashes.join(', ')}` : `보고서 없음 — 허용 커밋 ${fixHashes.join(', ')}`);
  else {
    const miss = fixHashes.filter((h) => !reportText.includes(h.slice(0, 7)));
    add('report-allowed-fixes', miss.length === 0, miss.length ? `보고서에 없는 허용 커밋 → ${miss.join(', ')}` : `허용 커밋 ${fixHashes.length}개 모두 보고서에 있음`);
  }
  // 사례 23~26: 일부만 실행한 기록, 실패가 남은 기록, 기록 없음으로는 통과하지 않는다. 판정 근거는 실행기가 쓴 기록이다(문구가 아니라)
  const wait = lastRun?.bigTodo?.[id]?.todo ?? 0;
  const todoOk = !!lastRun && lastRun.full === true && lastRun.failed === 0 && wait === 0;
  // [INFRA-24] O64: 기록 시각을 보여 보고서의 실행·감사자 실행과 같은 기록인지 대조하게 한다(판정은 그대로)
  const at = lastRun?.at ? `기록 시각 ${lastRun.at}` : '기록 시각 없음';
  add(
    'big-unit-todo',
    todoOk,
    !lastRun ? '마지막 실행 기록(.claude/state/last-run.json) 없음' : `마지막 npm test: 전체 실행 ${lastRun.full === true ? '예' : '아니오'}, 실패 ${lastRun.failed}, ${id} 대기 ${wait}개, ${at}`,
    '마지막 npm test',
  );
  return results;
}

function loadCommits(id, cwd) {
  const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER });
  const esc = id.replace(/[.*[\]\\^$]/g, '\\$&');
  const raw = git('log', '--all', '--no-merges', '--reverse', `--grep=^\\[${esc}\\]`, '--format=%h%x1f%s%x1f%ct%x1f%b%x1e');
  return raw
    .split('\x1e')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((rec) => {
      const [hash, subject, ct, body = ''] = rec.split('\x1f');
      // [INFRA-33] 더한 파일·커밋 시각(test-edits)
      return { hash, subject, body, time: Number(ct) * 1000, ...filesOf(cwd, hash) };
    })
    .filter((x) => x.subject.startsWith(`[${id}]`));
}

// [INFRA-33] 커밋이 바꾼 파일과 그중 새로 더한 파일
function filesOf(cwd, hash) {
  const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER });
  const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', '--root', hash).split('\n').filter(Boolean);
  const added = git('diff-tree', '--no-commit-id', '--name-only', '-r', '--root', '--diff-filter=A', hash).split('\n').filter(Boolean);
  return { files, added };
}

function docExistsAt(cwd, hash, file) {
  try {
    execFileSync('git', ['cat-file', '-e', `${hash}:${file}`], { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// 직접 실행했을 때만 동작한다(테스트에서 import할 때는 실행하지 않음)
if (process.argv[1]?.endsWith('check-method.mjs')) {
  const args = process.argv.slice(2);
  const id = args[args.indexOf('--id') + 1];
  if (!args.includes('--id') || !id) {
    console.error('사용법: node scripts/check-method.mjs --id <노드ID> [--json] [--before-report]');
    process.exit(2);
  }
  const cwd = path.resolve(import.meta.dirname, '..');
  // [INFRA-27] O88: 허용 기록(INFRA-25 on-prompt.mjs가 씀). 없으면 undefined → 도입 뒤 허용 커밋은 "허용 기록 없음"
  let unlockLog;
  try {
    unlockLog = fs
      .readFileSync(path.join(cwd, '.claude', 'state', 'tests-unlock-log.jsonl'), 'utf8')
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {}
  const show = (spec) => {
    try {
      return execFileSync('git', ['show', spec], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_MAX_BUFFER });
    } catch {
      return undefined;
    }
  };
  const progressHead = show(`HEAD:${PROGRESS}`) ?? '';
  const git = (a) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER });

  const checkNode = (nodeId) => {
    const commits = loadCommits(nodeId, cwd);
    const last = commits.at(-1);
    const docPath = `docs/for-me/${nodeId}.md`;
    // 문서 형식(O12)은 HEAD 기준으로 본다. 나중 PR에서 문서를 보충해도 반영되게 하기 위해서다.
    const docText = show(`HEAD:${docPath}`) ?? '';
    // [INFRA-8] O34: 문서를 마지막으로 바꾼 커밋 시점의 문서와 코드로 인용 줄을 확인한다
    const docCommit = [...commits].reverse().find((x) => x.files.includes(docPath));
    const cache = new Map();
    const readLine = (file, n) => {
      if (!cache.has(file)) cache.set(file, show(`${docCommit.hash}:${file}`)?.split(/\r?\n/));
      return cache.get(file)?.[n - 1];
    };
    // [INFRA-8] O24: 이 노드의 계획 절(### [ID] 계획 ~ 다음 ### 또는 ##)
    const head = progressHead.indexOf(`### [${nodeId}] 계획`);
    const progressSection = head < 0 ? undefined : progressHead.slice(head).split(/\n(?=##+ )/).slice(0, 1)[0];
    // 규칙 도입 커밋이 이 작업 첫 커밋의 조상(또는 같은 커밋)이면 규칙이 적용된다
    const since = (rule) => {
      try {
        if (!commits[0]) return false;
        execFileSync('git', ['merge-base', '--is-ancestor', rule, commits[0].hash], { cwd, stdio: 'ignore' }); // 조상이 아니면 예외
        return true;
      } catch {
        return false;
      }
    };
    const planRuleApplies = since(PLAN_RULE_SINCE);
    // [INFRA-10] O39: 이 노드 첫 커밋 뒤 HEAD까지, test/를 바꾼 모든 커밋(병합 제외, 다른 ID 포함)
    const laterCommits = commits[0]
      ? git(['log', '--no-merges', '--reverse', '--format=%h%x1f%s%x1f%ct', `${commits[0].hash}..HEAD`, '--', 'test/'])
          .split('\n')
          .filter(Boolean)
          .map((l) => {
            const [hash, subject, ct] = l.split('\x1f');
            // [INFRA-27] O88: 커밋 시각(ms) — 허용 기록과 대조
            return { hash, subject, time: Number(ct) * 1000, files: git(['diff-tree', '--no-commit-id', '--name-only', '-r', hash]).split('\n').filter(Boolean) };
          })
      : [];
    // [INFRA-33] W41: 이 노드의 병합 커밋들 — 결합 diff의 test/, 병합된 브랜치(^1..^2)의 다른 이름 커밋 중 test/를 바꾼 것
    const merges = git(['log', '--all', '--merges', '--format=%h%x1f%s'])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\x1f'))
      .filter(([, s]) => s.startsWith(`[${nodeId}] 병합`) && !s.startsWith(`[${nodeId}] ${MERGE_RECORD_TITLE}`))
      .map(([h]) => h);
    const mergeEdits = merges.map((h) => ({ hash: h, files: git(['diff-tree', '--cc', '--no-commit-id', '--name-only', h, '--', 'test/']).split('\n').filter(Boolean) }));
    const ownHashes = new Set(commits.map((x) => x.hash));
    const branchCommits = merges.flatMap((h) =>
      git(['log', '--no-merges', '--reverse', '--format=%h%x1f%s%x1f%ct', `${h}^1..${h}^2`, '--', 'test/'])
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split('\x1f'))
        .filter(([hash, s]) => !ownHashes.has(hash) && !s.startsWith(`[${nodeId}]`))
        .map(([hash, subject, ct]) => ({ hash, subject, time: Number(ct) * 1000, ...filesOf(cwd, hash) })),
    );
    const results = checkCommits({
      id: nodeId,
      testEditRuleApplies: since(TEST_EDIT_RULE_SINCE),
      branchCommits,
      mergeEdits,
      unlockLog,
      commits,
      docExists: last ? docExistsAt(cwd, last.hash, docPath) : false,
      docText,
      planRuleApplies,
      progressSection,
      docAtCommit: docCommit ? show(`${docCommit.hash}:${docPath}`) : undefined,
      readLine: docCommit ? readLine : undefined,
      laterCommits,
      progressText: progressHead,
      verdictRuleApplies: since(VERDICT_RULE_SINCE),
      // [INFRA-12] O50: 병합 = 제목이 "[ID] 병합"으로 시작하는 병합 커밋, 기록 = 제목이 "[ID] 병합 뒤 기록"으로 시작하는 커밋
      mergeRecord: {
        applies: since(MERGE_RECORD_SINCE),
        merged: git(['log', '--all', '--merges', '--format=%s']).split('\n').some((s) => s.startsWith(`[${nodeId}] 병합`)),
        recorded: commits.some((x) => x.subject.startsWith(`[${nodeId}] ${MERGE_RECORD_TITLE}`)),
      },
    });
    return { id: nodeId, commits, results };
  };

  const mark = (r) => (r.ok === null ? '➖ 건너뜀' : r.ok === 'warn' ? '⚠ 허용됨' : r.ok === 'check' ? '⚠ 확인 필요' : r.ok ? '✅' : '❌');
  const table = (results) => {
    console.log('| 규칙 | 결과 | 기준 | 근거 |\n|---|---|---|---|');
    for (const r of results) console.log(`| ${r.rule} | ${mark(r)} | ${r.basis} | ${r.detail} |`);
  };

  // [INFRA-8] O32: [ID] 커밋이 없고 [ID-…] 커밋이 있으면 큰 단위로 본다
  const own = loadCommits(id, cwd);
  const esc = id.replace(/[.*[\]\\^$]/g, '\\$&');
  const subIds = own.length
    ? []
    : [...new Set(execFileSync('git', ['log', '--all', '--no-merges', '--reverse', `--grep=^\\[${esc}-`, '--format=%s'], { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER })
        .split('\n')
        .map((l) => l.match(new RegExp(`^\\[(${esc}-[A-Za-z0-9]+)\\]`))?.[1])
        .filter(Boolean))];

  if (subIds.length) {
    const subnodes = subIds.map(checkNode);
    let lastRun;
    try {
      lastRun = JSON.parse(fs.readFileSync(path.join(cwd, '.claude', 'state', 'last-run.json'), 'utf8'));
    } catch {}
    const results = checkBigUnit({ id, subnodes, reportText: show(`HEAD:docs/for-me/${id}-report.md`), lastRun, beforeReport: args.includes('--before-report') });
    if (args.includes('--json')) console.log(JSON.stringify({ id, bigUnit: true, subnodes, results }, null, 2));
    else {
      console.log(`## [${id}] 큰 단위 기계 검사 [확인됨: scripts/check-method.mjs]\n`);
      table(results);
      console.log(`\n### 하위 노드 (${subnodes.length}개)\n| 노드 | ${subnodes[0].results.map((r) => r.rule).join(' | ')} |\n|---|${subnodes[0].results.map(() => '---').join('|')}|`);
      for (const n of subnodes) console.log(`| ${n.id} | ${n.results.map(mark).join(' | ')} |`);
    }
  } else {
    const { commits, results } = checkNode(id);
    if (args.includes('--json')) console.log(JSON.stringify({ id, commits, results }, null, 2));
    else {
      console.log(`## [${id}] 기계 검사 [확인됨: scripts/check-method.mjs]\n`);
      table(results);
      console.log(`\n### 커밋 (${commits.length}개, 오래된 순)`);
      for (const x of commits) console.log(`- ${x.hash} ${x.subject}  — 파일 ${x.files.length}개: ${x.files.join(', ')}`);
    }
  }
}
