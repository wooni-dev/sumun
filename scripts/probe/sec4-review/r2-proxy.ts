// [SEC-4 검토] 지금 프록시(규칙 넣기 전)의 동작 실험. 127.0.0.1·::1만, DNS는 주입 lookup.
// 실행: node scripts/probe/sec4-review/r2-proxy.ts
// A) 평문 경로: lookup이 [닿지 않는 주소, 127.0.0.1]을 주면 둘째 주소로 넘어가는가(Happy Eyeballs) — 첫 주소만 보면 우회
// B) CONNECT 경로: 같은 목록이면 둘째로 넘어가는가(V11 재확인)
// C) lookup이 범위 ID 주소(fe80::1%1)를 주고 포트가 자기 포트일 때 — 기존 isSelfAddress 예외가 프로세스를 죽이는가(자식 프로세스로)
// D) 평문 이름 대소문자·끝 점: lookup이 받는 글자
import http from 'node:http';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { startProxy } from '../../../src/proxy/server.ts';

if (process.argv[2] === 'child') {
  // C) 자식: 자기 포트로 가는 이름이 범위 ID 주소로 풀린다
  const p = await startProxy({ port: 0, tunnel: true, lookup: async () => [{ address: 'fe80::1%1', family: 6 }] });
  process.on('exit', (c) => console.log(`child exit code=${c}`));
  const s = net.connect(p.port, '127.0.0.1', () => s.write(`CONNECT mypc.test:${p.port} HTTP/1.1\r\nHost: x\r\n\r\n`));
  s.on('data', (d) => console.log('child got:', String(d).split('\r\n')[0]));
  s.on('error', () => {});
  setTimeout(() => (console.log('child alive after 1s'), p.close().then(() => process.exit(0))), 1000);
} else {
  const seen: string[] = [];
  const target = http.createServer((q, r) => r.end('LOCAL-SECRET'));
  await new Promise<void>((r) => target.listen(0, '127.0.0.1', () => r()));
  const T = (target.address() as net.AddressInfo).port;
  const proxy = await startProxy({
    port: 0,
    tunnel: true,
    lookup: async (h) => {
      seen.push(h);
      // 127.0.0.2:T는 닫힘(ECONNREFUSED) — "공개 주소인데 공격자가 RST로 거절" 흉내. 바깥으로 패킷을 보내지 않는다
      return [{ address: '127.0.0.2', family: 4 }, { address: '127.0.0.1', family: 4 }];
    },
  });
  const raw = (req: string) =>
    new Promise<string>((resolve) => {
      const s = net.connect(proxy.port, '127.0.0.1', () => s.write(req));
      let b = '';
      s.on('data', (d) => {
        b += d;
        if (req.startsWith('CONNECT') && b.includes('\r\n\r\n') && !b.includes('LOCAL')) s.write(`GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      });
      s.on('close', () => resolve(b));
      s.on('error', () => resolve(b));
      s.setTimeout(3000, () => s.destroy());
    });
  const a = await raw(`GET http://Multi.Example.:${T}/ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
  console.log('A 평문 [127.0.0.2(닫힘), 127.0.0.1] →', a.split('\r\n')[0], a.includes('LOCAL-SECRET') ? '본문 LOCAL-SECRET' : '');
  const b = await raw(`CONNECT Multi.Example.:${T} HTTP/1.1\r\nHost: x\r\n\r\n`);
  console.log('B CONNECT 같은 목록 →', b.split('\r\n')[0], b.includes('LOCAL-SECRET') ? '터널 안 LOCAL-SECRET' : '');
  console.log('D lookup이 받은 이름:', JSON.stringify(seen));
  await proxy.close();
  target.close();
  const c = spawnSync(process.execPath, [new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'child'], { encoding: 'utf8', timeout: 10000 });
  console.log('C 자식 출력:', JSON.stringify((c.stdout + c.stderr).split('\n').filter((l) => /child|Error|Unhandled|TypeError/.test(l)).slice(0, 6)), 'status', c.status);
}
