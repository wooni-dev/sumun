// [SEC-8 검토] E3b: (1) https.Agent를 쓰면(keepAlive 꺼도) 새 연결이 세션을 재개해 인증서가 비는가
//                  (2) keep-alive 소켓 재사용 때 두 번째 요청에서 'secureConnect'가 다시 오지 않는가
//                  (3) getPeerX509Certificate()가 새 연결·재개 연결에서 무엇을 돌려주나
// 실행: node scripts/probe/sec8-review/e3b-agent.mjs
import https from 'node:https';
import { makeCA, makeLeaf } from './lib.mjs';

const ca = makeCA();
const leaf = makeLeaf(ca, [{ name: 'commonName', value: 'localhost' }]);
const srv = https.createServer({ cert: leaf.certPem, key: leaf.keyPem }, (_q, r) => r.end('ok'));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;

const desc = (s) => {
  const p = s.getPeerCertificate();
  const x = s.getPeerX509Certificate();
  return `legacy=${p && p.fingerprint256 ? p.fingerprint256.slice(0, 11) : JSON.stringify(p)} x509=${x ? x.fingerprint256.slice(0, 11) : String(x)} reused=${s.isSessionReused()}`;
};

function get(agent, label) {
  return new Promise((resolve) => {
    const req = https.get({ host: '127.0.0.1', port, servername: 'localhost', ca: [ca.certPem], rejectUnauthorized: true, agent, path: '/' }, (res) => {
      const secure = req.socket.listenerCount('secureConnect');
      console.log(`${label}: response ${desc(res.socket)} (소켓 이름 ${res.socket.localPort}, secureConnect 리스너 ${secure})`);
      res.resume();
      res.on('end', resolve);
    });
    req.on('socket', (s) => s.once('secureConnect', () => console.log(`${label}: secureConnect 옴`)));
  });
}

const a1 = new https.Agent({ keepAlive: false });
await get(a1, '(1) Agent keepAlive:false 1번째');
await get(a1, '(1) Agent keepAlive:false 2번째(새 TCP)');
const a2 = new https.Agent({ keepAlive: true, maxSockets: 1 });
await get(a2, '(2) keepAlive 1번째');
await get(a2, '(2) keepAlive 2번째(같은 소켓?)');
await get(false, '(3) agent:false');
a1.destroy();
a2.destroy();
srv.close();
