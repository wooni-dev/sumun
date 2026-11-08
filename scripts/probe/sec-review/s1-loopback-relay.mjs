// [SEC 마무리 검토] S1: 실제 진입점(node src/index.ts)이 같은 PC의 다른 루프백 서비스로 요청을 중계하는지, 목적지가 받는 헤더(Via 등)는 무엇인지.
// 127.0.0.1·::1에만 바인딩한다. 외부 네트워크로 나가지 않는다(대상은 모두 루프백).
// 실행: node scripts/probe/sec-review/s1-loopback-relay.mjs
import http from 'node:http';
import net from 'node:net';
import { startApp, log, sleep } from '../ui-final-review/_env.mjs';

// "로컬 서비스" 흉내: Host를 검사하지 않고 비밀을 돌려주며, 받은 요청 헤더를 되돌린다
function service(host) {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ secret: `LOCAL-SECRET@${host}`, url: req.url, host: req.headers.host, via: req.headers.via ?? null, xff: req.headers['x-forwarded-for'] ?? null, remote: req.socket.remoteAddress }));
  });
  return new Promise((r) => srv.listen(0, host, () => r({ port: srv.address().port, close: () => new Promise((z) => (srv.closeAllConnections(), srv.close(() => z()))) })));
}

const send = (port, text) =>
  new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(text));
    let out = '';
    s.on('data', (d) => (out += d));
    s.on('close', () => resolve(out));
    s.on('error', () => resolve(out));
    s.setTimeout(4000, () => s.destroy());
  });

const v4 = await service('127.0.0.1');
const v6 = await service('::1');
const app = await startApp();
try {
  log('ports', { proxy: app.proxyPort, dashboard: app.dashPort, svc4: v4.port, svc6: v6.port });
  // 1) 평문 absolute-form으로 루프백 서비스(프록시·대시보드가 아닌 포트)
  for (const [h, p] of [['127.0.0.1', v4.port], ['localhost', v4.port], ['0.0.0.0', v4.port], ['127.0.0.2', v4.port], ['[::1]', v6.port], ['localhost', v6.port]]) {
    const out = await send(app.proxyPort, `GET http://${h}:${p}/admin HTTP/1.1\r\nHost: ${h}:${p}\r\nConnection: close\r\n\r\n`);
    const body = out.split('\r\n\r\n').slice(1).join('');
    log('plain', { target: `${h}:${p}`, status: out.split('\r\n')[0], leaked: body.includes('LOCAL-SECRET'), body: body.slice(0, 200) });
  }
  // 2) CONNECT 터널로 루프백 서비스(복호화 꺼짐 = 불투명 터널) — 터널 안 평문 HTTP는 Host 아무거나
  {
    const out = await new Promise((resolve) => {
      const s = net.connect(app.proxyPort, '127.0.0.1', () => s.write(`CONNECT localhost:${v4.port} HTTP/1.1\r\nHost: localhost:${v4.port}\r\n\r\n`));
      let buf = '';
      let sent = false;
      s.on('data', (d) => {
        buf += d;
        if (!sent && buf.includes('\r\n\r\n')) {
          sent = true;
          s.write(`GET /inside HTTP/1.1\r\nHost: attacker.example\r\nConnection: close\r\n\r\n`);
        }
      });
      s.on('close', () => resolve(buf));
      s.on('error', () => resolve(buf));
      s.setTimeout(4000, () => s.destroy());
    });
    log('connect-tunnel', { first: out.split('\r\n')[0], leaked: out.includes('LOCAL-SECRET'), body: out.slice(out.lastIndexOf('{'), out.lastIndexOf('}') + 1) });
  }
  // 3) 목적지가 받는 헤더: Via(프록시 사용 사실), X-Forwarded-For
  {
    const out = await send(app.proxyPort, `GET http://127.0.0.1:${v4.port}/hdr HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    log('upstream-headers', { body: out.split('\r\n\r\n').slice(1).join('').slice(0, 300), responseVia: /\r\nvia: ([^\r]*)/i.exec(out)?.[1] ?? null });
  }
  log('stdout-first-line-has-token', /#t=[A-Za-z0-9_-]{43}/.test(app.stdout()));
} finally {
  await app.stop();
  await v4.close();
  await v6.close();
  await sleep(200);
}
