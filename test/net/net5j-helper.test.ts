// [NET-5j] 도우미 실패 종료 코드의 소스 자리(사례 docs/ai/net5g-cases.md G11·G12·G14·G21·G22, 결정 D-G4 (가)·D-K2·D-K4·D-K6).
// 종료 코드 길만 쓰고(새 출력 자리 0), 소스의 모든 실패 단계가 STEPS 표에 있으며, SCM 열기 실패도 단계 코드인지 본다. 긍정 전제 함께(O30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

/** `head`로 시작하는 함수 몸(같은 들여쓰기의 닫는 중괄호까지) */
function body(src, head, indent) {
  const i = src.indexOf(head);
  assert.ok(i >= 0, `함수 찾기: ${head}`);
  const end = src.indexOf(`\n${indent}}\n`, i);
  assert.ok(end > i, `함수 끝 찾기: ${head}`);
  return src.slice(i, end);
}

/** `pub const STEPS: &[&str] = &[ … ];`의 글자들 */
function steps() {
  const src = read('src/core/svc_install.rs');
  const m = src.match(/pub const STEPS: &\[&str\] = &\[([\s\S]*?)\];/);
  assert.ok(m, 'STEPS 표 찾기');
  return [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
}

test('h1 G21·D-K4: svc_main 윈도 길은 결과와 SCM 열기 실패를 모두 verb_exit_code로(실패 = 1 고정 0)', () => {
  const src = read('src/svc_main.rs');
  const f = body(src, '#[cfg(windows)]\nfn setup(verb: Verb) -> i32 {', '');
  assert.match(f, /verb_exit_code\(verb, &r\)/, '결과를 동사와 함께 종료 코드로');
  assert.match(f, /WinSetup::open\(\)[\s\S]{0,120}Fail\("SCM 열기", e\)/, 'SCM 열기 실패를 오류 번호와 함께 단계로(관리자 아님 5)');
  assert.equal(/return EXIT_FAIL/.test(f), false, '윈도 길에 "실패 = 1" 반환 0');
  assert.equal(/\bexit_code\(&r\)/.test(f), false, '동사 없는 옛 exit_code 0');
  assert.match(f, /return EXIT_PLACE/, '긍정 전제: 자리 3은 그대로(G21)');
});

test('h2 G11·D-K2: 소스의 모든 실패 단계 글자(Fail·맞춰 보기 15칸·image_path·SCM 열기)가 STEPS 표에 있음', () => {
  const table = steps();
  const inst = read('src/core/svc_install.rs');
  const fails = [...new Set([...inst.matchAll(/Fail\("([^"]+)"/g)].map((x) => x[1]))];
  assert.ok(fails.length >= 25, `긍정 전제: svc_install의 Fail 글자 ${fails.length}개`);
  const m = body(inst, 'pub fn matches(', '');
  const cells = [...m.matchAll(/, "([^"]+)"\),/g)].map((x) => `맞춰 보기: ${x[1]}`);
  assert.equal(cells.length, 15, '긍정 전제: 맞춰 보기 15칸');
  const ip = body(read('src/core/svc_plan.rs'), 'pub fn image_path(', '');
  const ipErr = [...ip.matchAll(/Err\("([^"]+)"\)/g)].map((x) => x[1]);
  assert.equal(ipErr.length, 3, '긍정 전제: image_path 오류 3');
  const need = [...fails, ...cells, ...ipErr, 'SCM 열기'];
  for (const s of need) assert.ok(table.includes(s), `STEPS에 있음: ${s}`);
  assert.equal(new Set(table).size, table.length, 'STEPS 글자가 서로 다름');
  assert.ok(table.length <= 255, `단계 번호 8비트 안: ${table.length}`);
});

test('h3 G12·G14·G22: 도우미는 종료 코드 밖에 이유를 남기지 않고(파일·키·로그·출력·창 0) decode_exit를 부르지 않음', () => {
  const main = read('src/svc_main.rs');
  const inst = read('src/core/svc_install.rs');
  assert.ok((main.match(/verb_exit_code\(/g) ?? []).length >= 1, '긍정 전제: 도우미가 verb_exit_code를 부름');
  for (const [name, src] of [['svc_main', main], ['svc_install', inst]]) {
    for (const w of ['std::fs', 'File::', 'println!', 'eprintln!', 'print!', 'RegSetValue', 'RegCreateKey', 'ReportEvent', 'RegisterEventSource', 'MessageBox', 'OutputDebugString', 'WinHttp', 'TcpStream']) {
      assert.equal(src.includes(w), false, `${name}에 이유 출력 글자 0: ${w}`);
    }
  }
  assert.equal(main.includes('decode_exit'), false, '도우미 진입점이 decode_exit를 부르지 않음(G14 — 이유를 입력으로 읽지 않음)');
  const defs = (inst.match(/fn decode_exit\(/g) ?? []).length;
  assert.equal(defs, 1, '긍정 전제: decode_exit 정의 1');
  assert.equal((inst.match(/decode_exit\(/g) ?? []).length, defs, 'svc_install 안에서 decode_exit 부름 0(정의만)');
});
