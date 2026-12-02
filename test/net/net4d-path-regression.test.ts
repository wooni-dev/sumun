// [NET-4d] 회귀(제품 코드는 NET-4·NET-4b에 있음 — 구현 전에도 통과해야 정상, red 대상 아님 O9): 릴리스 복사본의 시험 길·작업 폴더·짧은 이름·하드 링크.
// 사례 docs/ai/net4b-cases.md B6(복사본)·B25·B26, net4-cases A18·L1·L2·K4·K13.
// 기대 바꾼 것(progress.md [NET-4d] 계획 — O93): B6 HKCU 값 대신 정적 검사·대소문자 한 가지, B26 deps 하드 링크 대신 같은 볼륨 하드 링크 쌍·짧은 이름은 C: 임시 폴더.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, waitFor, sleep } from '../core/_app.mjs';
import { appExe, releaseExe, collectorExe, launch, cs, connsOf, replay, proc, tcp, IMG, pipeName, countingFake } from './_net4d.mjs';

const rm = (d) => rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });

test('q1 B6·A18: 릴리스 복사본에 시험 이름을 환경 변수(대소문자 바꿈)·인자·settings.json·옆 파일로 줘도 열지 않음(긍정 전제: 디버그 앱은 같은 환경 변수로 엶)', async () => {
  // 앱이 수집기 이름을 레지스트리에서 읽는 길 없음(정적 — HKCU 값 대신)
  for (const f of ['src/app.rs', 'src/core/net_client.rs', 'src/core/net_client_win.rs', 'src/core/net_link.rs']) {
    const s = readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(s.length > 1000, `긍정 전제: ${f}를 읽음`);
    assert.equal(/\bReg(Open|Get|Query)\w*/.test(s), false, `${f}에 레지스트리 읽기 0`);
  }
  const name = pipeName('relcopy');
  const fake = await countingFake(name, { hello: true });
  const copyDir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-relcopy-'));
  const lad = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-lad-'));
  let app;
  try {
    const rel = path.join(copyDir, 'sumun.exe');
    copyFileSync(releaseExe(), rel);
    writeFileSync(path.join(copyDir, 'sumun-collector.pipe'), name, 'utf8');
    mkdirSync(path.join(lad, 'sumun'), { recursive: true });
    writeFileSync(path.join(lad, 'sumun', 'settings.json'), JSON.stringify({ collector_pipe: name, pipe: name }), 'utf8');
    app = await launch(rel, { debug: false, dir: lad, env: { Sumun_Test_Collector_Pipe: name }, args: [`--collector=${name}`, `--pipe=${name}`] });
    await sleep(15000);
    assert.equal(app.exited(), null, '릴리스 복사본이 떠 있음(시작 거부·실패가 아님)');
    assert.equal(fake.accepted(), 0, '릴리스 복사본이 시험 이름을 연 횟수 0');
    await app.close();
    app = null;
    // 긍정 전제: 디버그 앱은 같은 (대소문자 바꾼) 환경 변수로 시험 이름을 엶
    app = await launch(appExe(), { env: { Sumun_Test_Collector_Pipe: name } });
    await waitFor(async () => fake.accepted() >= 1, 15000, '긍정 전제: 디버그 앱은 시험 이름을 엶');
  } finally {
    try { if (app) await app.close(); } finally { await fake.close(); rm(copyDir); rm(lad); }
  }
});

test('q2 B25·L1: 작업 폴더에 가짜 sumun-collector.exe가 있어도 "수집기 확인 실패"·연결 0(긍정 전제: 같은 작업 폴더에서 앱 옆 진짜 수집기는 연결됨)', async () => {
  const name = pipeName('cwd');
  const work = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-cwd-'));
  const fakeExe = path.join(work, 'sumun-collector.exe');
  copyFileSync(process.execPath, fakeExe);
  const line = JSON.stringify(proc(9300, IMG('cwd-fake-mark.exe'))) + '\\n' + JSON.stringify(tcp(9300, '192.0.2.80', 80)) + '\\n';
  writeFileSync(path.join(work, 'fake.js'), `require('net').createServer((s) => { s.on('error', () => {}); s.write('{"sumun_collector":1}\\n' + ${JSON.stringify(line)}); }).listen(process.argv[2]);`, 'utf8');
  const fake = spawn(fakeExe, [path.join(work, 'fake.js'), name], { cwd: work, stdio: 'ignore' });
  let col;
  const app = await launch(appExe(), { pipe: name, cwd: work });
  try {
    const m = await app.page('main');
    const s = await waitFor(async () => { const v = await cs(m); return v.startsWith('수집기 확인 실패 ·') ? v : null; }, 15000, '작업 폴더의 가짜 → 수집기 확인 실패');
    assert.equal(connsOf(s), 0, `가짜 줄 0: ${s}`);
    spawnSync('taskkill.exe', ['/PID', String(fake.pid), '/T', '/F'], { stdio: 'ignore' });
    await sleep(1000);
    col = await replay(collectorExe(), name, [proc(9301, IMG('cwd-real.exe')), tcp(9301, '192.0.2.81', 80)], { cwd: work });
    await waitFor(async () => (await cs(m)).startsWith('연결됨 ·'), 30000, '긍정 전제: 같은 작업 폴더에서 앱 옆 진짜 수집기 → 연결됨');
  } finally {
    spawnSync('taskkill.exe', ['/PID', String(fake.pid), '/T', '/F'], { stdio: 'ignore' });
    try { if (col) await col.close(); } finally { await app.close(); rm(work); }
  }
});

// 경로의 8.3 짧은 표기(없으면 같은 글자)
function shortPath(p) {
  const r = spawnSync('cmd.exe', ['/d', '/c', `for %I in ("${p}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true });
  return (r.stdout ?? '').trim();
}

test('q3 B26·L2·K4·K13: 짧은 이름 경로·하드 링크로 띄운 디버그 앱도 앱 옆 진짜 수집기에 30초 안 "연결됨"(거짓 거부 0)', async (t) => {
  // ① 짧은 이름: C: 임시 폴더(긴 이름)에 두 실행 파일 복사, 앱만 짧은 경로로 띄움
  const longDir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-longfoldername-'));
  try {
    const app1 = path.join(longDir, 'sumun.exe');
    const col1 = path.join(longDir, 'sumun-collector.exe');
    copyFileSync(appExe(), app1);
    copyFileSync(collectorExe(), col1);
    const sp = shortPath(app1);
    console.log(`[q3] 짧은 경로: ${sp}`);
    if (!sp || sp.toLowerCase() === app1.toLowerCase()) {
      t.diagnostic('짧은 이름 부분 건너뜀: 이 볼륨에 8.3 이름이 없음');
    } else {
      assert.notEqual(path.dirname(sp).toLowerCase(), longDir.toLowerCase(), '긍정 전제: 앱 경로 글자가 긴 경로와 다름');
      const name = pipeName('short');
      const col = await replay(col1, name, [proc(9400, IMG('short.exe')), tcp(9400, '192.0.2.90', 80)]);
      const app = await launch(sp, { pipe: name });
      try {
        const m = await app.page('main');
        await waitFor(async () => (await cs(m)).startsWith('연결됨 ·'), 30000, '짧은 경로로 띄운 앱 → 연결됨');
      } finally { try { await col.close(); } finally { await app.close(); } }
    }
  } finally { rm(longDir); }
  // ② 하드 링크: 같은 볼륨(target 아래) 임시 폴더에 두 실행 파일의 하드 링크, 수집기는 원래(target\debug) 쪽으로 띄움
  const linkDir = mkdtempSync(path.join(ROOT, 'target', 'net4d-link-'));
  try {
    const app2 = path.join(linkDir, 'sumun.exe');
    linkSync(appExe(), app2);
    linkSync(collectorExe(), path.join(linkDir, 'sumun-collector.exe'));
    const name = pipeName('link');
    const col = await replay(collectorExe(), name, [proc(9500, IMG('link.exe')), tcp(9500, '192.0.2.91', 80)]);
    const app = await launch(app2, { pipe: name });
    try {
      const m = await app.page('main');
      await waitFor(async () => (await cs(m)).startsWith('연결됨 ·'), 30000, '하드 링크로 띄운 앱 + 원래 경로 수집기 → 연결됨(같은 파일 번호)');
    } finally { try { await col.close(); } finally { await app.close(); } }
  } finally { rm(linkDir); }
});
