// [APP 검토] ui/text.js를 Node vm에서 읽어, 숨은 문자 표시(visible)·호스트 꼬리표(hostNote)가 목록에 없는 문자를 어떻게 다루는지 본다.
// 실행: node scripts/review/app/text-gaps.mjs
// 제품 코드는 고치지 않는다. 결과는 표로 출력만 한다.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ctx = vm.createContext({ URL });
vm.runInContext(readFileSync(path.join(ROOT, 'ui', 'text.js'), 'utf8'), ctx);
const { visible, hiddenCount, hostNote, punyDecode } = ctx;

// 화면에서 보이지 않거나 줄·방향을 바꿀 수 있는 문자 후보
const cands = [
  [0x202e, 'RLO (목록에 있음, 대조용)'],
  [0x200b, 'ZWSP (목록에 있음, 대조용)'],
  [0x2028, 'LINE SEPARATOR'],
  [0x2029, 'PARAGRAPH SEPARATOR'],
  [0x0085, 'NEL (C1)'],
  [0x2061, 'FUNCTION APPLICATION (보이지 않음)'],
  [0x2062, 'INVISIBLE TIMES'],
  [0x2063, 'INVISIBLE SEPARATOR'],
  [0x2064, 'INVISIBLE PLUS'],
  [0x180e, 'MONGOLIAN VOWEL SEPARATOR'],
  [0x034f, 'COMBINING GRAPHEME JOINER'],
  [0xfe0f, 'VARIATION SELECTOR-16'],
  [0xfe00, 'VARIATION SELECTOR-1'],
  [0xfff9, 'INTERLINEAR ANNOTATION ANCHOR'],
  [0x1d173, 'MUSICAL SYMBOL BEGIN BEAM (형식 문자)'],
  [0x061c, 'ARABIC LETTER MARK (목록에 있음)'],
  [0x200e, 'LRM (목록에 있음)'],
  [0x2800, 'BRAILLE BLANK (보이는 빈칸)'],
  [0x3000, 'IDEOGRAPHIC SPACE'],
];
console.log('문자\t이름\t\tvisible이 바꿈?\thiddenCount');
for (const [cp, name] of cands) {
  const s = `a${String.fromCodePoint(cp)}b`;
  const v = visible(s);
  console.log(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}\t${name}\t${v !== s ? '예 → ' + v : '아니오(그대로)'}\t${hiddenCount(s)}`);
}

// 일반 범주 Cf(형식 문자) 전체 중 visible이 그대로 두는 것
const missed = [];
for (let cp = 0; cp <= 0x10ffff; cp++) {
  if (cp >= 0xd800 && cp <= 0xdfff) continue;
  const c = String.fromCodePoint(cp);
  if (!/\p{Cf}|\p{Zl}|\p{Zp}/u.test(c)) continue;
  if (visible(`a${c}b`) === `a${c}b`) missed.push(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);
}
console.log(`\nCf·Zl·Zp 범주 중 visible이 그대로 두는 문자 ${missed.length}개: ${missed.join(' ')}`);

// 호스트 꼬리표 사례
const hosts = [
  'http://xn--pple-43d.com/',          // 키릴 а + pple (섞임)
  'http://xn--80ak6aa92e.com/',        // 전부 키릴 apple (섞이지 않음 — 경고 못 함, 문서에 적힌 한계)
  'http://user@xn--pple-43d.com/',     // userinfo 뒤 호스트
  'http://a.com/@xn--pple-43d.com',    // 경로의 @ — 호스트로 보면 안 됨
  'xn--pple-43d.com:443',              // CONNECT 대상
  'http://[::1]:80/',                  // IPv6
  'http://аpple.com/',                 // 원문 유니코드(키릴 а)
  'http://xn--a.com/',                 // 틀린 punycode
];
console.log('\n호스트 꼬리표');
for (const h of hosts) console.log(`${h}\t→ ${JSON.stringify(hostNote(h))}`);

// 큰 입력에서 punycode 해독 시간
const long = 'xn--' + 'a'.repeat(5000) + '-' + '9'.repeat(5000);
let t = performance.now();
const r = hostNote(`http://${long}.com/`);
console.log(`\n10,000자 xn-- 꼬리표 hostNote: ${(performance.now() - t).toFixed(1)}ms, 결과 길이 ${r.length}`);
t = performance.now();
punyDecode('a'.repeat(60000));
console.log(`punyDecode 60,000자: ${(performance.now() - t).toFixed(1)}ms`);
