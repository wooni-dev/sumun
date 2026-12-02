// [NET-4d] 회귀(제품 코드는 NET-4·NET-4b에 있음 — 구현 전에도 통과해야 정상, red 대상 아님 O9): 자식 프로세스·시작 늦춤·두 번째 실행·릴리스 거부·자리 반납·자리 채우기.
// 사례 docs/ai/net4b-cases.md B5(프로세스)·B14·B17(정적)·B23·B24·B31, net4-cases A15·A17.
// 기대 바꾼 것(progress.md [NET-4d] 계획 — O93): B17·B23 종료 시간은 정적 검사로, B23 트레이 클릭 대신 강제 종료 뒤 자리 반납, B24 열기 횟수는 세지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, waitFor, sleep, connectResult } from '../core/_app.mjs';
import {
  appExe, releaseExe, collectorExe, launch, cs, replay, proc, tcp, IMG, pipeName, countingFake, busyFake,
  pipeListed, serviceMissing, RELEASE_PIPE,
} from './_net4d.mjs';

// 60초 동안 2초마다 프로세스 표: 뿌리마다 자손 이름, 새 consent.exe 수
function sampleDescendants(roots, seconds) {
  const ps = `
$roots = @(${roots.join(',')})
$seen = @{}; Get-CimInstance Win32_Process -Filter "Name='consent.exe'" | ForEach-Object { $seen[$_.ProcessId] = 1 }
$end = (Get-Date).AddSeconds(${seconds})
while ((Get-Date) -lt $end) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CreationDate
  $kids = @{}; foreach ($p in $all) { if (-not $kids.ContainsKey($p.ParentProcessId)) { $kids[$p.ParentProcessId] = @() }; $kids[$p.ParentProcessId] += $p }
  $row = @{}
  foreach ($r in $roots) {
    # Win32_Process의 PID는 UInt32 — 해시표 키 형을 맞춘다(실측 net4d-proc webview)
    $names = @(); $q = New-Object System.Collections.Queue; $q.Enqueue([uint32]$r)
    while ($q.Count -gt 0) { $x = $q.Dequeue(); if ($kids.ContainsKey($x)) { foreach ($c in $kids[$x]) { if ($c.ProcessId -ne $x) { $names += $c.Name; $q.Enqueue($c.ProcessId) } } } }
    $row["$r"] = $names
  }
  $row['consentNew'] = @($all | Where-Object { $_.Name -eq 'consent.exe' -and -not $seen.ContainsKey($_.ProcessId) }).Count
  [Console]::Out.WriteLine(($row | ConvertTo-Json -Compress))
  Start-Sleep -Seconds 2
}`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: (seconds + 60) * 1000, maxBuffer: 64 * 1024 * 1024 });
  return (r.stdout ?? '').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
}
const names = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String);

test('p1 B5·A17: 수집기 없음 60초 동안 새 consent.exe 0, 앱 자손 중 WebView2가 아닌 프로세스 0', async () => {
  const exe = appExe();
  const app = await launch(exe);
  const helper = spawn('cmd.exe', ['/c', 'ping -n 75 127.0.0.1 >nul'], { stdio: 'ignore' });
  try {
    const m = await app.page('main');
    await waitFor(async () => (await cs(m)).startsWith('수집기 없음 ·'), 10000, '수집기 없음');
    const rows = sampleDescendants([app.pid, helper.pid], 60);
    assert.ok(rows.length >= 15, `표본 수: ${rows.length}`);
    const appKids = rows.flatMap((r) => names(r[String(app.pid)]));
    const helperKids = rows.flatMap((r) => names(r[String(helper.pid)]));
    const other = [...new Set(appKids.filter((n) => n.toLowerCase() !== 'msedgewebview2.exe'))];
    console.log(`[p1] 표본 ${rows.length}, 앱 자손 이름 ${[...new Set(appKids)].join(',')}, 시험 도우미 자손 ${[...new Set(helperKids)].join(',')}, 새 consent ${rows.reduce((a, r) => a + r.consentNew, 0)}`);
    assert.ok(appKids.some((n) => n.toLowerCase() === 'msedgewebview2.exe'), '긍정 전제 ⓐ: 같은 세기가 WebView2 자손을 봄');
    assert.ok(helperKids.some((n) => n.toUpperCase() === 'PING.EXE'), '긍정 전제 ⓒ: 시험이 띄운 cmd의 자손 PING.EXE를 같은 세기가 잡음');
    assert.deepEqual(other, [], 'WebView2가 아닌 앱 자손 0(sc.exe·설치기·runas 등)');
    assert.equal(rows.reduce((a, r) => a + r.consentNew, 0), 0, '새 consent.exe(UAC 창) 0');
    assert.ok((await cs(m)).startsWith('수집기 없음 ·'), '60초 뒤에도 수집기 없음');
  } finally {
    spawnSync('taskkill.exe', ['/PID', String(helper.pid), '/T', '/F'], { stdio: 'ignore' });
    await app.close();
  }
});

// 띄운 뒤 프록시 포트가 받기 시작한 때와 main 페이지 대상이 생긴 때(ms)
async function startTimes(app) {
  let port = null;
  let page = null;
  const end = Date.now() + 60000;
  while ((port === null || page === null) && Date.now() < end) {
    if (port === null && (await connectResult('127.0.0.1', app.port, 200)) === 'connected') port = Date.now() - app.t0;
    if (page === null && (await app.pages()).some((p) => p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html'))) page = Date.now() - app.t0;
    await sleep(20);
  }
  assert.ok(port !== null && page !== null, `시작 시각 잼: 포트 ${port}, 페이지 ${page}`);
  return { port, page };
}

test('p2 B14 ①·A15: 바쁜(231) 가짜가 있어도 프록시 듣기·main 페이지 시각 ≤ 기준선 + 300ms(두 번 중 작은 값)', async () => {
  const exe = appExe();
  const base = [];
  const busy = [];
  for (let i = 0; i < 2; i++) {
    {
      const app = await launch(exe);
      try { base.push(await startTimes(app)); } finally { await app.close(); }
    }
    {
      const name = pipeName('busy');
      const fake = await busyFake(name);
      const app = await launch(exe, { pipe: name });
      try {
        assert.notEqual(fake.probe, 'opened', `긍정 전제: 가짜가 바쁨(${fake.probe})`);
        busy.push(await startTimes(app));
        const m = await app.page('main');
        await waitFor(async () => (await cs(m)).startsWith('수집기 바쁨 ·'), 10000, '긍정 전제: 앱이 바쁨을 봄');
      } finally { await app.close(); await fake.close(); }
    }
  }
  const min = (a, k) => Math.min(...a.map((x) => x[k]));
  console.log(`[p2] 기준선 ${JSON.stringify(base)}, 바쁨 ${JSON.stringify(busy)}`);
  assert.ok(min(busy, 'port') <= min(base, 'port') + 300, `프록시 듣기: 바쁨 ${min(busy, 'port')} ≤ 기준선 ${min(base, 'port')} + 300`);
  assert.ok(min(busy, 'page') <= min(base, 'page') + 300, `main 페이지: 바쁨 ${min(busy, 'page')} ≤ 기준선 ${min(base, 'page')} + 300`);
});

test('p3 B14 ②·L12: 같은 포트 두 번째 실행은 수집기 이름을 열지 않고 끝남(긍정 전제: 다른 포트의 실행은 엶)', async () => {
  const exe = appExe();
  const name = pipeName('second');
  const fake = await countingFake(name);
  const first = await launch(exe);
  let third;
  try {
    await first.page('main');
    const second = await launch(exe, { port: first.port, pipe: name });
    try {
      await waitFor(async () => second.exited() !== null, 20000, '두 번째 실행이 끝남');
      assert.equal(second.exited(), 0, `두 번째는 첫 실행에 알리고 0으로 끝남(app_single::notify_first): ${second.exited()}`);
      await sleep(1500);
      assert.equal(fake.accepted(), 0, '두 번째 실행이 수집기 이름을 연 횟수 0');
    } finally { await second.close({ portWait: false }); }
    third = await launch(exe, { pipe: name });
    await waitFor(async () => fake.accepted() >= 1, 15000, '긍정 전제: 다른 포트의 실행은 같은 이름을 엶');
  } finally {
    try { if (third) await third.close(); } finally { await first.close(); await fake.close(); }
  }
});

test('p4 B14 ③·B31: 시작을 거부하는 릴리스 앱은 릴리스 이름을 열지 않음(긍정 전제: 거부 조건 없으면 엶), 끝에 이름이 남지 않음', async (t) => {
  if (!serviceMissing()) { t.skip('건너뜀: 이 PC에 sumun-collector 서비스가 있음(진짜 이름을 건드리지 않음)'); return; }
  assert.equal(pipeListed(RELEASE_PIPE), 0, '전제: 릴리스 이름 파이프가 미리 없음');
  const rel = releaseExe();
  const fake = await countingFake(RELEASE_PIPE);
  try {
    assert.equal(pipeListed(RELEASE_PIPE), 1, '긍정 전제(B31): 시험 도중 릴리스 이름이 목록에 있음');
    const refused = await launch(rel, { debug: false, env: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9' } });
    try {
      await sleep(5000);
      assert.equal(refused.exited(), null, '거부 안내 창이 떠 있는 동안(15초 전) 프로세스는 있음 — 시작 거부 경로');
      assert.equal((await connectResult('127.0.0.1', refused.port)), 'ECONNREFUSED', '거부한 앱은 프록시 포트를 열지 않음');
      assert.equal(fake.accepted(), 0, '시작을 거부한 릴리스 앱이 릴리스 이름을 연 횟수 0');
    } finally { await refused.close({ force: true }); }
    const ok = await launch(rel, { debug: false });
    try {
      await waitFor(async () => fake.accepted() >= 1, 30000, '긍정 전제: 거부 조건 없는 릴리스 앱은 릴리스 이름을 엶');
    } finally { await ok.close(); }
  } finally {
    await fake.close();
    assert.equal(pipeListed(RELEASE_PIPE), 0, '시험 뒤 릴리스 이름이 남지 않음(B31)');
  }
});

test('p5 B23·B17: 연결된 앱이 끝나도 수집기는 살고 새 앱이 30초 안 붙음(자리 반납), 앱은 실행 스레드를 기다리지 않음(정적)', async () => {
  const src = readFileSync(path.join(ROOT, 'src', 'app.rs'), 'utf8');
  assert.match(src, /let _client = net_client_win::spawn\(/, '긍정 전제: 앱이 수집기 클라이언트를 띄우는 줄을 찾음');
  assert.equal(/_client\s*\.\s*stop\s*\(/.test(src) || /\.join\s*\(\s*\)/.test(src), false, '앱 종료가 실행 스레드를 기다리지 않음(stop·join 0)');
  const exe = appExe();
  const name = pipeName('slot');
  const col = await replay(collectorExe(), name, [proc(9100, IMG('slot.exe')), tcp(9100, '192.0.2.60', 80)]);
  try {
    const a1 = await launch(exe, { pipe: name });
    try {
      const m = await a1.page('main');
      await waitFor(async () => (await cs(m)).startsWith('연결됨 ·'), 30000, '긍정 전제: 첫 앱 연결됨');
    } finally { await a1.close({ force: true }); }
    await sleep(1000);
    assert.equal(col.exited(), null, '앱이 끝나도 디버그 수집기는 살아 있음');
    const a2 = await launch(exe, { pipe: name });
    try {
      const m = await a2.page('main');
      await waitFor(async () => (await cs(m)).startsWith('연결됨 ·'), 30000, '새 앱이 30초 안 연결됨(자리 반납)');
    } finally { await a2.close(); }
  } finally {
    await col.close();
  }
});

test('p6 B24·L7: 같은 사용자 시험 클라이언트 4개가 자리를 채우면 앱은 "수집기 바쁨"(없음·연결됨 아님), 닫으면 30초 안 연결됨', async () => {
  const exe = appExe();
  const name = pipeName('fill');
  const col = await replay(collectorExe(), name, [proc(9200, IMG('fill.exe')), tcp(9200, '192.0.2.70', 80)]);
  const clients = [];
  // 같은 사용자 신원 있는(식별 수준) 클라이언트 — Node net.connect는 계정 자리를 차지하지 않는다(실측 net4d-proc fill-node)
  const short = name.replace(/^\\\\\.\\pipe\\/, '');
  try {
    for (let i = 0; i < 4; i++) {
      const ps = spawn('powershell.exe', ['-NoProfile', '-Command',
        `$c = New-Object System.IO.Pipes.NamedPipeClientStream('.', '${short}', [System.IO.Pipes.PipeDirection]::In, [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification); $c.Connect(5000); $b = New-Object byte[] 64; $n = $c.Read($b, 0, 64); [Console]::Out.WriteLine('read ' + [Text.Encoding]::ASCII.GetString($b, 0, $n).Trim()); Start-Sleep -Seconds 300`], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      ps.stdout.on('data', (b) => { out += b; });
      ps.stderr.on('data', (b) => { out += b; });
      clients.push({ destroy: () => spawnSync('taskkill.exe', ['/PID', String(ps.pid), '/T', '/F'], { stdio: 'ignore' }) });
      await waitFor(async () => out.includes('read') || out.includes('Exception'), 15000, `시험 클라이언트 ${i + 1}`);
      assert.match(out, /read .*"sumun_collector"/, `긍정 전제: 시험 클라이언트 ${i + 1}이 판 줄을 받음: ${out.trim()}`);
    }
    const app = await launch(exe, { pipe: name });
    try {
      const m = await app.page('main');
      const seen = [];
      const s = await waitFor(async () => { const v = await cs(m); seen.push(v); return v.startsWith('수집기 바쁨 ·') ? v : null; }, 10000, '자리 없음 → 수집기 바쁨');
      await sleep(3000);
      seen.push(await cs(m));
      assert.equal(seen.some((v) => v.startsWith('연결됨') || v.startsWith('수집기 없음')), false, `채워진 동안 연결됨·수집기 없음 0: ${[...new Set(seen)].join(' | ')} (${s})`);
      for (const c of clients) c.destroy();
      clients.length = 0;
      await waitFor(async () => (await cs(m)).startsWith('연결됨 ·'), 30000, '긍정 전제: 자리가 비면 같은 앱이 연결됨');
    } finally { await app.close(); }
  } finally {
    for (const c of clients) c.destroy();
    await col.close();
  }
});
