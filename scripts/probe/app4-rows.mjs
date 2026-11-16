// [APP-4] 실측 E533: 지금 빌드에서 줄이 많을 때 창 — 긴 작업(longtask) 최대 ms, [data-flow] 수, 고른 줄 유지,
// 위쪽을 읽는 중 새 줄 500개 뒤 화면 위치 변화(px). 요청은 닫힌 포트 1로(프록시가 502로 바로 답하고 먼저 닫음).
// 실행: node scripts/probe/app4-rows.mjs
import net from 'node:net';
import { build, launchApp, freePort, waitFor, sleep } from '../../test/core/_app.mjs';

export function sendMany(port, from, count, conc = 32) {
  let next = from;
  const end = from + count;
  const one = (i) => new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    k.on('data', () => {});
    k.on('error', () => res());
    k.on('end', () => { k.destroy(); res(); });
    k.on('close', () => res());
    k.on('connect', () => k.write(`GET http://127.0.0.1:1/r-${i} HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n`));
  });
  const worker = async () => { while (next < end) await one(next++); };
  return Promise.all(Array.from({ length: conc }, worker));
}

if (import.meta.url === `file:///${process.argv[1].replaceAll('\\', '/')}`) {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const count = () => app.script('return document.querySelectorAll("[data-flow]").length');
  const maxId = () => app.script('return Math.max(0, ...[...document.querySelectorAll("[data-flow]")].map((e) => Number(e.dataset.flow)))');
  const lt = (reset) => app.script(`const m = Math.max(0, ...window.__lt); ${reset ? 'window.__lt = [];' : ''} return m;`);
  // 읽는 중인 줄: 목록 위에서 k번째 줄을 맨 위에 두고, 새 줄 뒤 그 줄의 위치(px) 변화
  const anchor = (k) => app.script(`const l = document.getElementById('flows'); const e = l.querySelectorAll('[data-flow]')[${k}];
    l.scrollTop = e.offsetTop - l.offsetTop; window.__anchor = e; return [e.dataset.flow, e.getBoundingClientRect().top];`);
  const anchorNow = () => app.script('const e = window.__anchor; return [e.isConnected, e.getBoundingClientRect().top, e.getBoundingClientRect().height];');
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    await app.script(`window.__lt = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(e.duration); }).observe({ type: 'longtask', buffered: true }); return true;`);
    await sleep(2000);
    console.log('기준선 longtask 최대(ms, 2초 쉼):', await lt(true));
    const fill = async (to, from) => {
      const t = Date.now();
      await sendMany(port, from, to - from);
      await waitFor(async () => (await maxId()) >= to, 60000, `${to}줄`);
      console.log(`${from}→${to}줄: 보내고 그리기까지 ${Date.now() - t}ms, longtask 최대 ${await lt(true)}ms, [data-flow] ${await count()}`);
    };
    await fill(5000, 0);
    const a1 = await anchor(1000);
    await fill(5500, 5000);
    console.log('5,000줄 중 1000번째를 읽는 중 +500:', JSON.stringify(a1), '→', JSON.stringify(await anchorNow()));
    await fill(10000, 5500);
    await app.script('const e = [...document.querySelectorAll("[data-flow]")].at(-1); e.click(); window.__sel = e.dataset.flow; return true;');
    const a2 = await anchor(3000);
    await fill(10500, 10000);
    console.log('10,000줄 중 3000번째를 읽는 중 +500:', JSON.stringify(a2), '→', JSON.stringify(await anchorNow()));
    console.log('고른 줄 유지:', await app.script('const e = document.querySelector(`[data-flow="${window.__sel}"]`); return [window.__sel, !!e && e.classList.contains("selected")];'));
    await fill(20000, 10500);
    console.log('상태:', await app.state());
  } finally {
    await app.close();
  }
}
