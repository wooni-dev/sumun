// [APP-8] 정적 검사: 화면 코드·제품 코드·테스트 소스에 숨은 문자(범주 Cc·Cf·Zl·Zp, 탭·LF·CR 제외)가 글자 그대로 없다.
// 근거: APP 보고서 결정 11 — 도구 입력의 \u 이스케이프가 실제 문자로 풀려 들어간 일(APP-2 6547cf3, app2-app.test.ts에 2개 남음).
// 숨은 문자가 필요하면 소스에는 \uXXXX 이스케이프나 String.fromCodePoint로 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const hidden = (text) => [...text.matchAll(RE)].map((m) => m[0].codePointAt(0)).filter((cp) => cp !== 9 && cp !== 10 && cp !== 13);

test('결정 11: ui/·src/·test/ 소스에 숨은 문자 0', () => {
  assert.deepEqual(hidden(`a${String.fromCodePoint(0x202e)}b${String.fromCodePoint(0x2062)}\tc`), [0x202e, 0x2062], '긍정 전제: 검사기가 잡음');
  const files = fs.globSync(['ui/**/*.{js,html,css}', 'src/**/*.rs', 'test/**/*.{ts,mjs,rs}'], { cwd: ROOT });
  assert.ok(files.length > 50, `긍정 전제: 파일 ${files.length}개`);
  const bad = [];
  for (const f of files) {
    const h = hidden(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    if (h.length) bad.push(`${f.replaceAll('\\', '/')}: ${h.map((cp) => `U+${cp.toString(16).toUpperCase()}`).join(' ')}`);
  }
  assert.deepEqual(bad, []);
});
