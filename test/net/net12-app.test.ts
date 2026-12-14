// [NET-12] 새 동작(실제 디버그 앱 + 기록 재생 수집기, CDP — O31): 먼저 돌던 프로그램의 이름 줄(progress.md "[NET-12] 계획" D-P3, net8-cases P8·P10)
// 화면 계약: 목록 이름 줄은 li[data-conn]에 data-listed="1", [data-col=path] "경로 모름 — 먼저 돌던 프로그램".
// 진짜 시작 기록 줄은 data-listed 없음. 합계 목록에서 목록 이름 System과 진짜 System 줄은 다른 항목(data-listed로 구별).
// 시험 주소는 TEST-NET(192.0.2.x)만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, pipeName, proc, tcp, IMG } from './_net4d.mjs';

const LISTED = '경로 모름 — 먼저 돌던 프로그램';
const RLO = String.fromCharCode(0x202e);
const name = (pid, n) => ({ proc_name: { pid, name: n } });

const rowsOf = (m) => m.ev(`[...document.querySelectorAll('[data-conn]')].map((e) => ({ pid: e.dataset.pid, prog: e.dataset.prog,
  listed: e.dataset.listed ?? null, path: e.querySelector('[data-col=path]')?.textContent ?? null }))`);
const sumsOf = (m) => m.ev(`[...document.querySelectorAll('[data-net-progs] [data-prog-sum]')].map((e) => ({ prog: e.dataset.prog,
  listed: e.dataset.listed ?? null, conns: e.dataset.conns, path: e.querySelector('[data-col=path]')?.textContent ?? null }))`);

test('NET-12 이름 줄: 목록 줄은 data-listed·경로 문구, 숨은 문자 표시, 진짜 System과 합계가 따로', async () => {
  const pipe = pipeName('n12');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    col = await replay(collectorExe(), pipe, [
      name(7600, 'System'),
      name(7601, `a${RLO}gnp.exe`),
      proc(7602, IMG('real.exe')),
      tcp(7600, '192.0.2.60', 80),
      tcp(7601, '192.0.2.61', 80),
      tcp(7602, '192.0.2.62', 80),
      tcp(4, '192.0.2.63', 80),
    ]);
    const rows = await waitFor(async () => { const r = (await rowsOf(m)) ?? []; return ['7600', '7601', '7602', '4'].every((p) => r.some((x) => x.pid === p)) ? r : null; }, 30000, '긍정 전제: 네 줄');
    const by = (pid) => rows.find((x) => x.pid === pid);
    assert.deepEqual([by('7600').prog, by('7600').listed, by('7600').path], ['System', '1', LISTED], `목록 이름 System 줄: ${JSON.stringify(by('7600'))}`);
    assert.deepEqual([by('7601').prog, by('7601').listed, by('7601').path], ['a⟨U+202E⟩gnp.exe', '1', LISTED], `숨은 문자 표시: ${JSON.stringify(by('7601'))}`);
    assert.equal(by('7601').prog.includes(RLO), false, '원래 U+202E 0');
    assert.deepEqual([by('7602').prog, by('7602').listed], ['real.exe', null], `진짜 시작 기록 줄은 data-listed 없음: ${JSON.stringify(by('7602'))}`);
    assert.equal(String(by('7602').path).endsWith('real.exe'), true, `진짜 줄 경로: ${by('7602').path}`);
    assert.deepEqual([by('4').prog, by('4').listed, by('4').path], ['System', null, '시작 기록 없음'], `진짜 System 줄: ${JSON.stringify(by('4'))}`);
    const sums = await waitFor(async () => { const s = (await sumsOf(m)) ?? []; return s.filter((x) => x.prog === 'System').length >= 2 ? s : null; }, 10000, '합계 System 두 항목');
    const sys = sums.filter((x) => x.prog === 'System');
    assert.deepEqual(sys.map((x) => [x.listed, x.conns, x.path]).sort(), [['1', '1', LISTED], [null, '1', '시작 기록 없음']].sort(), `System 합계 둘이 따로: ${JSON.stringify(sys)}`);
  } finally {
    try { if (col) await col.close(); } finally { await app.close(); }
  }
});
