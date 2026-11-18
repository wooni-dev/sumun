// [WID-6] 회귀(지금 구현도 통과해야 함 — WID 보고서 결정 6): 기록 글자(CONNECT 대상)에 여러 이벤트 속성·요소 표식을 넣어도
// 위젯 문서의 **모든 요소의 모든 on* 속성 0**, 줄 목록 안에 li·span 밖 요소 0, 멈춤 false 그대로. WID-T의 좁힌 검사(onload·onerror·본문 선택자)를 넓힌 것.
// 실제 앱을 직접 켜고(원격 디버깅·임시 웹뷰 폴더) CDP로 읽는다. 실제 마우스·키 입력 없음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { build, freePort, waitFor, sleep } from '../core/_app.mjs';
import { attach } from './_nav.mjs';
import { start, killAll, state } from './_single.mjs';

const raw = (port: number, text: string) => new Promise<string>((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => s.write(text, 'latin1'));
  let out = '';
  s.on('data', (d) => { out += d.toString('latin1'); });
  s.on('error', () => resolve(out));
  s.on('close', () => resolve(out));
  setTimeout(() => { s.destroy(); resolve(out); }, 3000);
});
const PAUSE = `__TAURI_INTERNALS__.invoke('set_paused',{paused:true})`;
const MARKS = [
  `<details/open/ontoggle=${PAUSE}>`,
  `<input/autofocus/onfocus=${PAUSE}>`,
  `<object/data=javascript:${PAUSE}>`,
  `<svg/onload=${PAUSE}>`,
  `<img/src=x/onerror=${PAUSE}>`,
  `<a/href=javascript:${PAUSE}>x</a>`,
];

test('결정 6 회귀: 기록 글자로 위젯에 이벤트 속성·실행 요소가 생기지 않는다(모든 요소·모든 on*)', async () => {
  const exe = build();
  const port = await freePort();
  try {
    const app = await start(exe, [`--port=${port}`]);
    const m = await app.main();
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, '켜짐');
    const t = await waitFor(async () => (await app.pages()).find((p: { url: string }) => p.url.includes('/widget.html')), 20000, '위젯 page');
    const w = await attach(t);
    app.attached.push(w);
    for (const mark of MARKS) await raw(port, `CONNECT ${mark}:443 HTTP/1.1\r\nHost: x\r\n\r\n`);
    const rows = () => w.ev('[...document.querySelectorAll("[data-widget-flow]")].map((e) => e.textContent).join("\\n")');
    await waitFor(async () => { const r = String(await rows()); return ['ontoggle', 'onfocus', 'object', 'onload', 'onerror', 'href'].every((k) => r.includes(k)); }, 5000, '긍정 전제: 위젯 줄에 표식 글자 여섯 가지');
    await sleep(500);
    const ex = JSON.parse(await w.ev(`JSON.stringify({
      onAttrs: [...document.querySelectorAll('*')].flatMap((e) => [...e.attributes].filter((a) => /^on/i.test(a.name)).map((a) => e.tagName + '.' + a.name)),
      inRows: [...(document.querySelector('[data-widget-rows]')?.querySelectorAll('*') ?? [])].map((e) => e.tagName).filter((n) => n !== 'LI' && n !== 'SPAN'),
      rowsBox: !!document.querySelector('[data-widget-rows]') })`));
    assert.equal(ex.rowsBox, true, '긍정 전제: 줄 목록 요소가 있음');
    assert.deepEqual(ex.onAttrs, [], '위젯 문서 모든 요소의 on* 속성 0');
    assert.deepEqual(ex.inRows, [], '줄 목록 안에는 li·span뿐');
    assert.equal(await m.ev('window.__TAURI_INTERNALS__.invoke("paused")'), false, '표식이 실행되지 않음(멈춤 false 그대로)');
  } finally {
    await killAll();
  }
});
