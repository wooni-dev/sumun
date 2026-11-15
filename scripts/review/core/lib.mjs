// [CORE 검토] 검토 에이전트용 도우미 — test/core/_app.mjs의 launchApp·build를 그대로 쓴다(고치지 않음).
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

export { build, launchApp, freePort, sleep, waitFor, curl, connectResult } from '../../../test/core/_app.mjs';

export const results = [];
export function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass === null ? 'INFO' : pass ? 'PASS' : 'FAIL'} ${name} :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
}

// 원시 바이트를 보내고 닫힐 때까지(또는 ms) 받은 것을 돌려준다
export function raw(port, buf, ms = 4000, host = '127.0.0.1') {
  return new Promise((res) => {
    const k = net.connect({ host, port });
    let out = '';
    let done = false;
    const fin = (why) => { if (done) return; done = true; k.destroy(); res({ out, why, first: out.split('\r\n')[0] }); };
    k.on('connect', () => k.write(buf));
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('close', () => fin('close'));
    k.on('error', (e) => fin(e.code));
    setTimeout(() => fin('timeout'), ms);
  });
}

// 응답 원문을 정하는 TCP 서버. respond(firstLine, sock) → 문자열이거나 null(직접 처리)
export async function server(port, respond, host = '127.0.0.1') {
  const s = { port, requests: [], connections: 0, server: null, sockets: [] };
  s.server = net.createServer((k) => {
    s.connections++;
    s.sockets.push(k);
    let buf = '';
    let answered = false;
    k.on('error', () => {});
    k.on('data', (d) => {
      buf += d.toString('latin1');
      const h = buf.indexOf('\r\n\r\n');
      if (h < 0 || answered) return;
      answered = true;
      const first = buf.slice(0, buf.indexOf('\r\n'));
      s.requests.push({ first, head: buf.slice(0, h) });
      const r = respond(first, k, buf);
      if (typeof r === 'string') k.end(r, 'latin1');
    });
  });
  await new Promise((r, j) => { s.server.once('error', j); s.server.listen({ host, port, exclusive: true }, r); });
  s.close = () => { for (const k of s.sockets) k.destroy(); return new Promise((r) => s.server.close(r)); };
  return s;
}

export const ok = (body, extra = '') => `HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body, 'latin1')}\r\n${extra}Connection: close\r\n\r\n${body}`;

// curl.exe 원시 호출(본문을 버리고 코드·받은 크기만)
export function curlStat(args) {
  return new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '60', '-o', 'NUL', '-w', '%{http_code} %{size_download}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => { const [code, size] = out.trim().split(' '); res({ code, size: Number(size) }); });
  });
}

export function listening(port) {
  const r = spawnSync('netstat', ['-ano'], { encoding: 'utf8' });
  return r.stdout.split('\n').map((l) => l.trim()).filter((l) => /LISTENING/.test(l) && new RegExp(`:${port}\\s`).test(l));
}

// 다른 프로그램 흉내: SO_REUSEADDR를 켜고 bind(python). 결과 "bound" 또는 오류 이름
export function pyBind(host, port, reuse) {
  const fam = host.includes(':') ? 'socket.AF_INET6' : 'socket.AF_INET';
  const src = `import socket\ns=socket.socket(${fam},socket.SOCK_STREAM)\n${reuse ? 's.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)\n' : ''}try:\n  s.bind(('${host}',${port}))\n  s.listen(1)\n  print('bound')\nexcept OSError as e:\n  print('err', e.errno)\n`;
  const r = spawnSync('python', ['-I', '-c', src], { encoding: 'utf8' });
  return (r.stdout || r.stderr).trim();
}

export function sumunMem() {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process sumun -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.PrivateMemorySize64) $($_.WorkingSet64)" }`], { encoding: 'utf8' });
  return r.stdout.trim();
}
