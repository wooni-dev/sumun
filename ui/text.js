// [APP-7] 기록 글자를 화면에 그리기 전에 쓰는 함수(일반 스크립트 — main.js보다 먼저 읽힌다. 전역 함수로 쓴다).
// 숨은 문자(app-cases X7): 방향 바꿈·폭 없음·제어 문자 등은 보이는 표시 ⟨U+XXXX⟩로 바꿔 그린다(Z4 (가)) — 줄이 뒤집히거나 글자가 감춰지지 않게.
//   복사는 원래 글자 그대로(Z5 — main.js copyButton). 예외: 이모지 사이의 U+200D(결합 이모지 — Y1)는 그대로.
// 호스트(X8): xn-- 꼬리표는 유니코드형을, 유니코드 이름은 punycode를 함께 보이고(Z7 (가)), 한 꼬리표에 라틴·키릴·그리스·아르메니아 문자가
//   섞이면 경고. 해독기는 직접(RFC 3492), punycode로 바꾸기는 URL API(바깥 요청 없음). 한계: 한 문자 체계만으로 만든 가짜(전부 키릴)는 경고 못 함.

// [APP-8] 목록 대신 유니코드 범주: 제어(Cc)·형식(Cf — 방향 바꿈·폭 없음·태그·보이지 않는 연산자 등)·줄/문단 구분(Zl·Zp).
// 범주가 Lo라 따로 두는 것: 한글 채움 문자 U+115F·1160·3164·FFA0(빈칸처럼 보임). 예외: keepLines의 탭·LF·CR, 이모지 사이 ZWJ(scanHidden)
var HIDDEN_CAT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
function hiddenCp(cp, keepLines) {
  if (keepLines && (cp === 9 || cp === 10 || cp === 13)) return false;
  if (cp === 0x115f || cp === 0x1160 || cp === 0x3164 || cp === 0xffa0) return true;
  return HIDDEN_CAT.test(String.fromCodePoint(cp));
}

var EMOJI = /\p{Extended_Pictographic}/u;

// 이모지 사이의 ZWJ인가(앞: 이모지·VS16·피부색, 뒤: 이모지)
function emojiJoiner(chars, i) {
  if (i === 0 || i === chars.length - 1) return false;
  const prev = chars[i - 1].codePointAt(0);
  const okPrev = EMOJI.test(chars[i - 1]) || prev === 0xfe0f || (prev >= 0x1f3fb && prev <= 0x1f3ff);
  return okPrev && EMOJI.test(chars[i + 1]);
}

function scanHidden(s, keepLines, onHidden) {
  const chars = Array.from(String(s));
  let n = 0;
  const out = chars.map((c, i) => {
    const cp = c.codePointAt(0);
    if (!hiddenCp(cp, keepLines) || (cp === 0x200d && emojiJoiner(chars, i))) return c;
    n++;
    return `⟨U+${cp.toString(16).toUpperCase().padStart(4, '0')}⟩`;
  });
  return onHidden ? n : out.join('');
}

// 숨은 문자를 ⟨U+XXXX⟩로. keepLines면 탭·줄바꿈·CR은 그대로(본문)
function visible(s, keepLines) {
  return scanHidden(s, keepLines, false);
}

function hiddenCount(s, keepLines) {
  return scanHidden(s, keepLines, true);
}

// ---------- punycode(RFC 3492) ----------
var PUNY = { base: 36, tmin: 1, tmax: 26, skew: 38, damp: 700, bias: 72, n: 128 };

function punyAdapt(delta, numPoints, first) {
  let d = first ? Math.floor(delta / PUNY.damp) : Math.floor(delta / 2);
  d += Math.floor(d / numPoints);
  let k = 0;
  while (d > Math.floor(((PUNY.base - PUNY.tmin) * PUNY.tmax) / 2)) {
    d = Math.floor(d / (PUNY.base - PUNY.tmin));
    k += PUNY.base;
  }
  return k + Math.floor(((PUNY.base - PUNY.tmin + 1) * d) / (d + PUNY.skew));
}

function punyDigit(c) {
  if (c >= 48 && c <= 57) return c - 22; // 0-9 → 26-35
  if (c >= 65 && c <= 90) return c - 65;
  if (c >= 97 && c <= 122) return c - 97;
  return PUNY.base;
}

// 원래 해독(검사 없음). 틀린 입력이면 null
function punyRaw(input) {
  const out = [];
  const b = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(b, 0); j++) {
    const c = input.charCodeAt(j);
    if (c >= 128) return null;
    out.push(c);
  }
  let n = PUNY.n;
  let i = 0;
  let bias = PUNY.bias;
  for (let p = b >= 0 ? b + 1 : 0; p < input.length;) {
    const oldi = i;
    let w = 1;
    for (let k = PUNY.base; ; k += PUNY.base) {
      if (p >= input.length) return null;
      const digit = punyDigit(input.charCodeAt(p++));
      if (digit >= PUNY.base) return null;
      i += digit * w;
      if (i > 0x7fffffff) return null;
      const t = k <= bias ? PUNY.tmin : k >= bias + PUNY.tmax ? PUNY.tmax : k - bias;
      if (digit < t) break;
      w *= PUNY.base - t;
      if (w > 0x7fffffff) return null;
    }
    bias = punyAdapt(i - oldi, out.length + 1, oldi === 0);
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    if (n > 0x10ffff) return null;
    out.splice(i, 0, n);
    i++;
  }
  return String.fromCodePoint(...out);
}

// 이름을 URL API로 punycode(ASCII)로. 받아들이지 않는 이름이면 null
function asciiHost(host) {
  try {
    const u = new URL('http:h.invalid');
    u.hostname = host;
    if (u.hostname === 'h.invalid' && host.toLowerCase() !== 'h.invalid') return null;
    return u.hostname;
  } catch {
    return null;
  }
}

// xn-- 뒤의 글자를 해독. ASCII가 아닌 글자가 있고, 다시 바꾸면 같은 xn--가 될 때만 — 아니면 null(원문 그대로 둔다)
function punyDecode(label) {
  // [APP-8] DNS 꼬리표는 63자까지 — "xn--"를 뺀 59자를 넘으면 해독하지 않는다(긴 입력의 해독 비용, 검토 에이전트 puny-cost)
  if (String(label).length > 59) return null;
  const s = punyRaw(String(label));
  if (s == null || !Array.from(s).some((c) => c.codePointAt(0) > 127)) return null;
  return asciiHost(s) === `xn--${String(label).toLowerCase()}` ? s : null;
}

// ---------- 호스트 꼬리표 ----------
var SCRIPTS = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Armenian}/u];

function mixedLabel(label) {
  const seen = new Set();
  for (const c of label) SCRIPTS.forEach((re, k) => { if (re.test(c)) seen.add(k); });
  return seen.size > 1;
}

// URL(스킴://호스트…) 또는 CONNECT 대상(호스트:포트)에서 호스트만
function hostOf(target) {
  let s = String(target ?? '');
  const m = /^[a-z][a-z0-9+.-]*:\/\//i.exec(s);
  if (m) s = s.slice(m[0].length).split(/[/?#]/)[0];
  s = s.slice(s.lastIndexOf('@') + 1);
  if (s.startsWith('[')) return '';
  return s.replace(/:\d*$/, '');
}

// 줄 끝에 붙이는 꼬리표: ' [유니코드 …]' 또는 ' [punycode …]', 섞였으면 ' ⚠ 섞인 문자'. 해당 없으면 ''
function hostNote(target) {
  const host = hostOf(target);
  if (!host) return '';
  const labels = host.split('.');
  // [APP-8] DNS 길이 제한(꼬리표 63자·이름 253자)을 넘는 이름은 해독하지 않고 경고만(코어는 길이를 제한하지 않는다)
  if (host.length > 253 || labels.some((l) => l.length > 63)) return ' ⚠ 이름이 DNS 길이 제한을 넘음';
  let note = '';
  let unicode = labels;
  if (Array.from(host).some((c) => c.codePointAt(0) > 127)) {
    const a = asciiHost(host);
    if (a && a !== host.toLowerCase()) note = ` [punycode ${a}]`;
  } else if (labels.some((l) => /^xn--/i.test(l))) {
    unicode = labels.map((l) => (/^xn--/i.test(l) ? punyDecode(l.slice(4)) ?? l : l));
    if (unicode.join('.') !== host) note = ` [유니코드 ${unicode.join('.')}]`;
  }
  if (note && unicode.some(mixedLabel)) note += ' ⚠ 섞인 문자';
  return note;
}
