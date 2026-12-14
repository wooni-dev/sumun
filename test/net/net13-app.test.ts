// [NET-13] 새 동작(실제 디버그 앱 + 기록 재생 수집기, CDP — O31): 줄이 생긴 뒤 온 같은 PID의 DNS 답으로 빈 이름 채우기
// (progress.md "[NET-13] 계획", net8-cases P23·P33). 시험 주소는 TEST-NET(192.0.2.x)만.
// 끝 표지 줄(7709)이 화면에 나타나면 그 앞 이벤트는 모두 반영된 것으로 본다(앱은 이벤트를 차례대로 반영하고, 창은 rev 차례로 받는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, pipeName, proc, tcp, IMG } from './_net4d.mjs';

const RLO = String.fromCharCode(0x202e);
const XSS = '<img src=x onerror=alert(1)>.example';
const dns = (pid, name, results) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: results } });
const rowsOf = (m) => m.ev(`[...document.querySelectorAll('[data-conn]')].map((e) => ({ pid: e.dataset.pid, peer: e.dataset.peer,
  text: e.querySelector('[data-col=peer]')?.textContent ?? null }))`);

test('NET-13 나중 답: 같은 PID 답은 줄 이름을 채움, 다른 PID 답은 그대로, 채운 이름도 글자 그대로·숨은 문자 표시', async () => {
  const pipe = pipeName('n13');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    col = await replay(collectorExe(), pipe, [
      proc(7700, IMG('late.exe')),
      tcp(7700, '192.0.2.70', 80),
      dns(7700, 'late.example', '192.0.2.70;'),
      proc(7701, IMG('other.exe')),
      tcp(7701, '192.0.2.71', 80),
      dns(7799, 'evil.example', '192.0.2.71;'),
      proc(7702, IMG('x.exe')),
      tcp(7702, '192.0.2.72', 80),
      dns(7702, XSS, '192.0.2.72;'),
      proc(7703, IMG('r.exe')),
      tcp(7703, '192.0.2.73', 80),
      dns(7703, `a${RLO}b.example`, '192.0.2.73;'),
      proc(7709, IMG('end.exe')),
      tcp(7709, '192.0.2.79', 80),
    ]);
    const rows = await waitFor(async () => { const r = (await rowsOf(m)) ?? []; return ['7700', '7701', '7702', '7703', '7709'].every((p) => r.some((x) => x.pid === p)) ? r : null; }, 30000, '긍정 전제: 다섯 줄(끝 표지 포함)');
    const by = (pid) => rows.find((x) => x.pid === pid);
    assert.equal(by('7700').peer, 'late.example:80', `같은 PID 답 → 이름 채움: ${JSON.stringify(by('7700'))}`);
    assert.equal(by('7701').peer, '192.0.2.71:80', `다른 PID 답 → 그대로: ${JSON.stringify(by('7701'))}`);
    assert.equal(by('7702').peer, `${XSS.toLowerCase()}:80`, `채운 이름 글자 그대로: ${JSON.stringify(by('7702'))}`);
    assert.equal(String(by('7702').text).startsWith(`${XSS.toLowerCase()}:80`), true, `칸 글자 그대로: ${JSON.stringify(by('7702'))}`);
    assert.equal(by('7703').peer, 'a⟨U+202E⟩b.example:80', `숨은 문자 표시: ${JSON.stringify(by('7703'))}`);
    const tags = await m.ev(`document.querySelectorAll('[data-conn] img, [data-conn] script').length`);
    assert.equal(tags, 0, '[data-conn] 안 img·script 0');
  } finally {
    try { if (col) await col.close(); } finally { await app.close(); }
  }
});
