// [SEC-7] 켤 때(start)·끌 때(stop)·시작 실패(fail) 안내 묶음. 사례·결정: docs/ai/sec7-cases.md(Q1·Q2·Q8·Q10, W1·W17·W18).
//   start: 시스템 프록시(이 포트·빈 루프백 포트) + CA(사용자 Root·컴퓨터 Root)
//   stop:  시스템 프록시(이 포트) + CA(사용자 Root만 — 끌 때는 시간이 짧다)
//   fail:  시스템 프록시(이 포트)만 — 남이 이 포트를 쓰고 있는 순간이다
// --decrypt와 상관없이 본다(Q2). 두 확인은 따로 시간 제한을 받고, 실패하거나 끝나지 않은 쪽은 줄이 없다(Q10 — "안전"이라고 말하지 않는다).
import type { Run } from '../ca/winstore.ts';
import { caRegistration, caNotices, type CaStore } from './ca-state.ts';
import { readSystemProxy, proxyNotices, type Phase } from './sysproxy.ts';

async function within(p: Promise<string[]>, ms: number): Promise<string[]> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string[]>((r) => (timer = setTimeout(() => r([]), ms)));
  try {
    return await Promise.race([p.catch(() => []), late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function collectNotices(o: { run: Run; store: CaStore; caDir: string; port: number; phase: Phase; timeoutMs: number }): Promise<string[]> {
  const proxy = within(
    (async () => proxyNotices(await readSystemProxy(o.run), o.port, o.phase))(),
    o.timeoutMs,
  );
  const ca = o.phase === 'fail' ? Promise.resolve([]) : within((async () => caNotices(await caRegistration(o.store, o.caDir, { machine: o.phase === 'start' }), o.phase))(), o.timeoutMs);
  const [a, b] = await Promise.all([proxy, ca]);
  return [...a, ...b];
}
