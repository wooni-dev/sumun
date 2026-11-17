// [WID-1] 정적 회귀(구현 전에도 통과해야 정상 — red 대상 아님): 창 이동 처리기·설정으로 만든 창·CSP·원격 출처 권한·화면의 바깥 주소
// 사례: wid-cases WD3(창 만들기 수 = on_navigation 수, tauri.conf app.windows = []), WD5(CSP 그대로, ui/ 파일에 http(s):// 없음 — ipc 제외), WD7(capability에 remote 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const code = (t) => t.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const count = (t, re) => [...code(t).matchAll(re)].length;
const BUILDERS = /\b(?:WebviewWindowBuilder|WebviewBuilder)::new\s*\(/g;
const NAV = /\.on_navigation\s*\(/g;
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src ipc: http://ipc.localhost";

test('WD3: src/의 창 만들기 수 = on_navigation 수, tauri.conf app.windows = []', () => {
  assert.equal(count('WebviewWindowBuilder::new(a)\n  .on_navigation(own)\n// .on_navigation(x)', NAV), 1, '긍정 전제: 처리기를 셈(주석 제외)');
  const s = fs.globSync('src/**/*.rs', { cwd: ROOT }).map(read).join('\n');
  const builders = count(s, BUILDERS);
  assert.ok(builders >= 1, `긍정 전제: 창 만들기 ${builders}개`);
  assert.equal(count(s, NAV), builders);
  const conf = JSON.parse(read('tauri.conf.json'));
  assert.ok(conf.app && 'windows' in conf.app, '긍정 전제: app.windows 칸이 있음');
  assert.deepEqual(conf.app.windows, []);
});

test('WD5: tauri.conf CSP가 지금 값 그대로, ui/ 파일에 바깥 http(s):// 주소 없음', () => {
  assert.equal(JSON.parse(read('tauri.conf.json')).app.security.csp, CSP);
  const URL_RE = /https?:\/\/(?!ipc\.localhost\b)[^\s'"`)]+/gi;
  assert.equal([...'a http://127.0.0.1:1/x b http://ipc.localhost c'.matchAll(URL_RE)].length, 1, '긍정 전제: 바깥 주소를 잡고 ipc는 뺌');
  const files = fs.globSync('ui/**/*.{js,html,css}', { cwd: ROOT });
  assert.ok(files.length >= 3, `긍정 전제: ui 파일 ${files.length}개`);
  const bad = files.flatMap((f) => [...read(f).matchAll(URL_RE)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(bad, []);
});

test('WD7: capabilities에 원격 출처(remote) 권한 없음', () => {
  const files = fs.globSync('capabilities/**/*.json', { cwd: ROOT });
  assert.ok(files.length >= 1, `긍정 전제: capability 파일 ${files.length}개`);
  const remote = files.filter((f) => 'remote' in JSON.parse(read(f)));
  assert.deepEqual(remote, []);
});
