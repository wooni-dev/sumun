// [INFRA-19] 큰 단위 대기 파일 P를 ui/까지 인정하되 우회는 막는다 — 새 동작. 사례 docs/ai/infra19-cases.md(V1~V5, Y1·Y3·Y4, Q1~Q5).
// 판정은 실행기(scripts/streak.mjs)가 한다. 기존 INFRA-9 테스트(streak-bigunit*.test.mjs)는 그대로 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as streak from '../../scripts/streak.mjs';

const TREE = [
  ' ├ [CORE] 코어   ✅',
  ' │   ├ [CORE-5d] 보관 상한   ✅  대기 파일 src/core/retention.rs',
  ' ├ [APP] 앱 창   🔨',
  ' │   ├ [APP-1] 상세   ✅',
  ' │   └ [APP-7] 숨은 문자   ⬜  (X7·X8)  대기 파일 ui/text.js',
  ' ├ [WID] 위젯   ⬜',
  ' └ [PKG] 설치   ⬜',
  '',
].join('\n');

const waitFiles = () => streak.waitFilesFromTree(TREE);
const ctx = (over = {}) => ({
  bigUnits: new Set(['CORE', 'APP', 'WID', 'PKG']),
  exists: () => false,
  readFile: () => "import { test } from 'node:test';\n",
  ignored: () => false,
  waitFiles: waitFiles(),
  ...over,
});
const R = (over = {}) => ({ key: 'test/app/APP-T.test.ts::흐름', failed: true, todo: '대기: ui/text.js', ...over });
const CORE = (todo) => R({ key: 'test/core/CORE-T.test.ts::흐름', todo });

test('waitFilesFromTree: 큰 단위마다 그 아래 줄의 "대기 파일 P"를 모은다', () => {
  const m = waitFiles();
  assert.deepEqual([...(m.get('APP') ?? [])], ['ui/text.js']);
  assert.deepEqual([...(m.get('CORE') ?? [])], ['src/core/retention.rs']);
  assert.equal(m.get('WID')?.size ?? 0, 0, 'WID에는 없음');
});

test('Y1: APP-T의 대기 파일 ui/text.js(목적 나무에 적힘, 없음, git 무시 아님)는 예외', () => {
  assert.deepEqual(streak.bigUnitCheck(R(), ctx()), { exempt: true, reason: null });
  assert.equal(streak.bigUnitExempt(R(), ctx()), true);
});

test('V3: 점으로 시작하는 경로 조각(src/·ui/ 모두)은 예외 아님 — bad-reason', () => {
  for (const p of ['src/core/.../retention.rs', 'src/.hidden/retention.rs', 'ui/./text.js', 'ui/.../text.js', 'ui/.hidden/text.js']) {
    const tree = `${TREE} │   └ [CORE-9] x  대기 파일 ${p}\n │   └ [APP-9] x  대기 파일 ${p}\n`;
    const c = ctx({ waitFiles: streak.waitFilesFromTree(tree) });
    const r = p.startsWith('src') ? CORE(`대기: ${p}`) : R({ todo: `대기: ${p}` });
    assert.deepEqual(streak.bigUnitCheck(r, c), { exempt: false, reason: 'bad-reason' }, p);
  }
});

test('V4: git이 무시하는 P는 예외 아님 — ignored', () => {
  const c = ctx({ ignored: (p) => p === 'src/core/retention.rs' });
  assert.deepEqual(streak.bigUnitCheck(CORE('대기: src/core/retention.rs'), c), { exempt: false, reason: 'ignored' });
});

test('V5·V6: 목적 나무의 그 큰 단위에 적힌 대기 파일이 아니면 예외 아님 — not-in-tree', () => {
  assert.deepEqual(streak.bigUnitCheck(CORE('대기: src/core/zzz.rs'), ctx()), { exempt: false, reason: 'not-in-tree' }, '적히지 않은 이름');
  assert.deepEqual(streak.bigUnitCheck(CORE('대기: ui/text.js'), ctx()), { exempt: false, reason: 'not-in-tree' }, '다른 큰 단위(APP)의 대기 파일');
});

test('V2·Y4: 예외가 안 되는 이유를 코드로 돌려준다', () => {
  const cases = [
    [R({ key: 'test/app/APP-t.test.ts::흐름' }), ctx(), 'bad-file'],
    [R({ key: 'test/app/FOO-T.test.ts::흐름' }), ctx(), 'not-big-unit'],
    [R({ todo: '대기: test/x.ts' }), ctx(), 'bad-reason'],
    [R({ todo: '대기: capabilities/x.json' }), ctx(), 'bad-reason'],
    [R(), ctx({ exists: (p) => p === 'ui/text.js' }), 'exists'],
    [R(), ctx({ readFile: () => 'export const x = 1;\n' }), 'has-export'],
    [R(), ctx({ readFile: () => { throw new Error('없음'); } }), 'unreadable'],
  ];
  for (const [r, c, reason] of cases) assert.deepEqual(streak.bigUnitCheck(r, c), { exempt: false, reason }, reason);
  assert.equal(streak.bigUnitCheck({ key: 'test/a.test.ts::x', failed: true }, ctx()), null, '-T todo가 아니면 판정 대상 아님(null)');
});

test('V1·Q5: 요약은 인정된 대기만 세고, 인정 안 된 -T todo는 이유와 함께 따로', () => {
  const rs = [
    R(),
    R({ key: 'test/app/APP-T.test.ts::둘', failed: false }),
    CORE('대기: src/core/zzz.rs'),
    { key: 'test/a.test.ts::보통', failed: true },
  ];
  assert.deepEqual(streak.bigTodoSummary(rs, ctx()), { APP: { todo: 2, failed: 1 } });
  assert.deepEqual(streak.bigTodoRejected(rs, ctx()), [{ key: 'test/core/CORE-T.test.ts::흐름', reason: 'not-in-tree', failed: true }]);
});

test('Q1: 인정 안 된 -T todo가 실패했으면 종료 코드 1(원래 0이어도), 통과했거나 없으면 원래 값', () => {
  assert.equal(streak.exitWithRejected(0, [{ key: 'k', reason: 'not-in-tree', failed: true }]), 1);
  assert.equal(streak.exitWithRejected(0, [{ key: 'k', reason: 'not-in-tree', failed: false }]), 0);
  assert.equal(streak.exitWithRejected(0, []), 0);
  assert.equal(streak.exitWithRejected(3, []), 3, '원래 실패 코드는 그대로');
});
