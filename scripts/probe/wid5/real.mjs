// [WID-5 실측] 실제 curl·원시 TCP로 경로·쿼리가 보일 수 있는 모양의 요청을 보내고, 실제 sumun 위젯 화면에 표식이 없는지 본다(E616 — O31).
// 실행: node scripts/probe/wid5/real.mjs   (다른 sumun이 켜져 있지 않아도 됨 — 빈 포트로 켬, 마우스·키 입력 없음)
// ① curl로 프록시 주소에 바로 /login?password=WID5MARK1 (origin-form) ② curl --request-target //h.example/p?password=WID5MARK2
// ③ 원시 TCP GET http://user:pa?ss@h.example/WID5MARK3 ④ 원시 TCP CONNECT h.example/p?secret=WID5MARK4:443
// → 위젯 줄 4개 이상(긍정 전제), 위젯 문서 전체(글자·속성)에 WID5MARK·password·secret 0. 앱은 직접 켠다(임시 웹뷰 폴더, 원격 디버깅).
import net from 'node:net';
import { build, freePort, waitFor, curl } from '../../../test/core/_app.mjs';
import { attach } from '../../../test/wid/_nav.mjs';
import { start, killAll, state } from '../../../test/wid/_single.mjs';

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'OK ' : 'NG '} ${name}\t${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };
const raw = (port, text) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => s.write(text, 'latin1'));
  let out = '';
  s.on('data', (d) => { out += d.toString('latin1'); });
  s.on('error', () => resolve(out));
  s.on('close', () => resolve(out));
  setTimeout(() => { s.destroy(); resolve(out); }, 3000);
});

const exe = build();
const port = await freePort();
try {
  const app = await start(exe, [`--port=${port}`]);
  const m = await app.main();
  await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, '켜짐');
  const t = await waitFor(async () => (await app.pages()).find((p) => p.url.includes('/widget.html')), 20000, '위젯 page');
  const w = await attach(t);
  app.attached.push(w);
  const r1 = await curl([`http://127.0.0.1:${port}/login?password=WID5MARK1`]);
  const r2 = await curl(['--request-target', '//h.example/p?password=WID5MARK2', `http://127.0.0.1:${port}/`]);
  const r3 = await raw(port, 'GET http://user:pa?ss@h.example/WID5MARK3 HTTP/1.1\r\nHost: h.example\r\nConnection: close\r\n\r\n');
  const r4 = await raw(port, 'CONNECT h.example/p?secret=WID5MARK4:443 HTTP/1.1\r\nHost: h.example\r\n\r\n');
  console.log(`응답: ① curl ${r1.code} ② curl ${r2.code} ③ ${JSON.stringify(r3.split('\r\n')[0])} ④ ${JSON.stringify(r4.split('\r\n')[0])}`);
  let rows = [];
  try {
    await waitFor(async () => { rows = await w.ev('[...document.querySelectorAll("[data-widget-flow]")].map((e) => e.textContent)'); return rows.length >= 4; }, 5000, '위젯 줄 4');
  } catch {}
  check('긍정 전제: 위젯 줄 4개 이상', rows.length >= 4, rows);
  const html = await w.ev('document.documentElement.outerHTML');
  const found = ['WID5MARK', 'password', 'secret'].filter((k) => String(html).includes(k));
  check('위젯 문서 전체(글자·속성)에 WID5MARK·password·secret 0', found.length === 0, found);
} finally {
  await killAll();
}
const bad = results.filter((r) => !r.ok);
console.log(bad.length ? `결과: ${bad.length}개 NG` : '결과: 모두 OK');
process.exit(bad.length ? 1 : 0);
