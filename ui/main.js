// [CORE-1·CORE-3] 상태와 새·바뀐 기록을 300ms마다 받아 그린다.
// 기록은 textContent로만 넣는다 — innerHTML을 쓰지 않는다(W2). CSP가 인라인·eval·바깥 요청을 막는다(tauri.conf.json).
// [CORE-3] 기록은 나중에 바뀔 수 있다(터널: 시작 → 결과 → 끝날 때 크기·시간). 같은 id의 줄은 새로 붙이지 않고 글자를 바꾼다(K6).
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
const stateEl = document.querySelector('[data-proxy-state]');
const list = document.getElementById('flows');
const rows = new Map();
let after = 0;
// [CORE-5d] 창도 코어와 같은 10,000줄까지만 둔다 — 넘으면 id가 작은 줄부터 지운다(V11·S3).
// 코어가 크기(256MiB) 때문에 먼저 지운 줄은 여기서 알 수 없어 남을 수 있다(상세 화면을 만들 때 APP에서 맞춘다)
const MAX_ROWS = 10000;

function trimRows() {
  if (rows.size <= MAX_ROWS) return;
  const ids = [...rows.keys()].sort((a, b) => a - b);
  for (const id of ids.slice(0, rows.size - MAX_ROWS)) {
    rows.get(id).remove();
    rows.delete(id);
    flowsById.delete(id);
  }
}
// [CORE-5] 기록 멈춤 버튼(Q4 (나) — 기록만 멈추고 중계는 계속). 원하는 상태를 보낸다(N8 (가)).
// 버튼 글자는 코어가 돌려준 상태로만 바꾼다 — 화면과 실제가 어긋나지 않게(V4)
const pauseBtn = document.querySelector('button[data-action="pause"]');
let paused = false;

function drawPaused(p) {
  paused = p === true;
  pauseBtn.textContent = paused ? '기록 다시 시작' : '기록 멈춤';
}

pauseBtn.addEventListener('click', async () => {
  try {
    drawPaused(await invoke('set_paused', { paused: !paused }));
    stateEl.textContent = await invoke('proxy_state');
  } catch (e) {
    stateEl.textContent = '꺼짐(앱과 연결 안 됨)';
  }
});

// [CORE-4] 실제로 연결한 주소는 " → 주소", 리바인딩으로 막힌 주소는 " (주소)"로 붙인다(C10·L11)
function text(f) {
  const result = f.status != null ? String(f.status) : (f.error ?? '');
  const size = f.up != null ? ` ↑${f.up}B ↓${f.down}B ${f.ms}ms` : '';
  const addr = f.addr != null ? ` → ${f.addr}` : '';
  const blocked = f.blocked != null ? ` (${f.blocked})` : '';
  // [CORE-4b] 허용 목록 덕분에 통과한 줄(M14)
  const allowed = f.allowed ? ' 허용' : '';
  // [CORE-5c] 평문 본문 크기(R1 — 목록에는 크기만, 헤더·본문은 상세에서). chunked는 푼 데이터 기준
  const body = (f.req_size != null ? ` 요청 ${f.req_size}B` : '') + (f.resp_size != null ? ` 응답 ${f.resp_size}B` : '') + (f.req_cut || f.resp_cut ? ' (잘림)' : '');
  return `${f.method} ${f.url} ${result}${allowed}${blocked}${addr}${size}${body}`;
}

function draw(f) {
  let li = rows.get(f.id);
  if (!li) {
    li = document.createElement('li');
    li.dataset.flow = String(f.id);
    li.addEventListener('click', () => select(f.id));
    rows.set(f.id, li);
    list.append(li);
  }
  // [APP-7] 숨은 문자는 ⟨U+XXXX⟩로, 호스트는 punycode·유니코드 꼬리표와 섞인 문자 경고(ui/text.js — X7·X8)
  const line = text(f) + hostNote(f.url);
  li.textContent = visible(line);
  const hidden = hiddenCount(line);
  if (hidden) li.dataset.hidden = String(hidden);
  else delete li.dataset.hidden;
  // [APP-5] 리바인딩으로 막힌 줄: 왜 막혔고 어떻게 허용하는지 고정 안내(X20, Z15 — 글자만, 링크·버튼 없음)
  if (f.error === 'rebind') li.append(el('span', REBIND_HINT, { class: 'hint', 'data-rebind-hint': '' }));
  // [APP-6] 다른 사이트에서 이 PC·내부망 주소로 보낸 요청: 고정 안내(Q8 — 출처 글자는 기록에도 화면에도 없음, 링크·버튼 없음)
  if (f.error === 'private-net') li.append(el('span', PRIVATE_NET_HINT, { class: 'hint', 'data-private-net-hint': '' }));
  flowsById.set(f.id, f);
}
const REBIND_HINT = ' — 이름이 내부 주소로 풀려 막음(DNS 리바인딩 방어). 믿는 이름이면 %LOCALAPPDATA%\\sumun\\settings.json의 allow에 넣고 앱을 다시 켜세요';
const PRIVATE_NET_HINT = ' — 다른 사이트에서 이 PC·내부망 주소로 보낸 요청이라 막음(사설망 보호). 믿는 사이트면 그 출처(스킴·호스트·포트)를 %LOCALAPPDATA%\\sumun\\settings.json의 crossSiteAllow에 넣고 앱을 다시 켜세요';

// ---------- [APP-1] 상세: 줄을 고르면 flow_detail(id)로 헤더·본문을 받아 글자로만 그린다(X1·X3) ----------
// 헤더 값·본문은 base64 바이트(Z19). UTF-8로 읽을 수 있으면 글자, 아니면 바이트를 \xNN(헤더) 또는 16진(본문)으로.
// 큰 본문은 앞부분만 먼저 그리고 "더 보기"(Z13 — 임의 바이트 1MiB를 글자로 그리면 5초 멈춤 [확인됨]).
// 고른 줄이 바뀌거나(rev) 아직 끝나지 않았으면 최대 1초에 1번 다시 받는다(Z17·X21).
const detailEl = document.querySelector('[data-detail]');
const flowsById = new Map();
const TEXT_FIRST = 64 * 1024;
const HEX_FIRST = 4 * 1024;
let selected = null;
// [APP-2] 고른 줄에서 풀어 보기를 누른 쪽(req·resp). 다른 줄을 고르면 비운다
const decodeSides = new Set();
let loadedRev = -1;
let lastLoad = 0;

// [APP-2] fromBase64가 있으면 그것으로 — atob + 글자마다 변환은 1MiB 두 개에 175ms [확인됨: scripts/probe/app2-real.mjs 진단],
// fromBase64는 1MiB에 약 1ms [확인됨: app-cases page]. 코어는 표준 base64만 보낸다
const bytesOf = (b64) => (Uint8Array.fromBase64 ? Uint8Array.fromBase64(b64) : Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
const utf8 = new TextDecoder('utf-8', { fatal: true });

function readable(bytes) {
  try {
    const s = utf8.decode(bytes);
    let ctrl = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 127) ctrl++;
    }
    return ctrl === 0 ? s : null;
  } catch {
    return null;
  }
}

function headerText(bytes) {
  const s = readable(bytes);
  if (s != null) return s;
  return [...bytes].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : `\\x${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
}

function hex(bytes, limit) {
  const out = [];
  for (let i = 0; i < Math.min(bytes.length, limit); i += 16) {
    const row = [...bytes.subarray(i, Math.min(i + 16, bytes.length))].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    out.push(`${i.toString(16).padStart(8, '0')}  ${row}`);
  }
  return out.join('\n');
}

function el(tag, txt, attrs = {}) {
  const e = document.createElement(tag);
  if (txt != null) e.textContent = txt;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

// ---------- [APP-2] 복사: 클릭할 때만 navigator.clipboard.writeText(Z6 — 새 권한 없음). 복사하는 글자는 원래 글자(Z5),
// 바이너리는 16진 글자. 숨은 문자(app-cases X7의 문자 집합)가 있으면 개수를 알린다. 링크·열기·명령줄 복사는 만들지 않는다(X14·Z18)
// [APP-7] 개수는 화면 표시와 같은 함수(ui/text.js hiddenCount — 탭·줄바꿈·CR은 셈에서 뺌)
let copyStateEl = null;

function copyButton(kind, getText) {
  const b = el('button', '복사', { type: 'button', 'data-action': 'copy', 'data-copy': kind });
  b.addEventListener('click', async () => {
    const t = getText();
    const hidden = hiddenCount(t, true);
    try {
      await navigator.clipboard.writeText(t);
      if (copyStateEl) copyStateEl.textContent = `복사함 (${t.length}자)` + (hidden ? ` · 숨은 문자 ${hidden}개 포함` : '');
    } catch (e) {
      if (copyStateEl) copyStateEl.textContent = '복사 못함';
    }
  });
  return b;
}

const bodyText = (bytes) => readable(bytes) ?? hex(bytes, bytes.length);

function headersBlock(title, side, hs) {
  const frag = document.createDocumentFragment();
  const h3 = el('h3', `${title} (${hs.length}개) `);
  h3.append(copyButton(`${side}-headers`, () => hs.map((h) => `${h.name}: ${headerText(bytesOf(h.value_b64))}`).join('\n')));
  frag.append(h3);
  const dl = el('dl');
  for (const h of hs) {
    dl.append(el('dt', visible(h.name)), el('dd', visible(headerText(bytesOf(h.value_b64)))));
  }
  frag.append(dl);
  return frag;
}

// 글자로 읽을 수 있으면 글자(앞 64KiB 먼저), 아니면 16진(앞 4KiB 먼저) + "더 보기"
function bytesPre(bytes, attrs) {
  const frag = document.createDocumentFragment();
  const s = readable(bytes);
  const mode = s != null ? 'text' : 'hex';
  const pre = el('pre', null, { ...attrs, 'data-mode': mode });
  // [APP-7] 글자 보기는 숨은 문자를 표시로(탭·줄바꿈은 그대로). 복사는 원래 글자(bodyText)
  const full = () => (mode === 'text' ? visible(s, true) : hex(bytes, bytes.length));
  pre.textContent = mode === 'text' ? visible(s.slice(0, TEXT_FIRST), true) : hex(bytes, HEX_FIRST);
  frag.append(pre);
  if ((mode === 'text' && s.length > TEXT_FIRST) || (mode === 'hex' && bytes.length > HEX_FIRST)) {
    const more = el('button', '더 보기', { type: 'button', 'data-action': 'more' });
    more.addEventListener('click', () => { pre.textContent = full(); more.remove(); });
    frag.append(more);
  }
  return frag;
}

// [APP-2] 푼 결과 문구(X12)
const DECODED_TEXT = {
  done: (n) => `풀었음 ${n}바이트`,
  limit: (n) => `1MiB에서 멈춤 (앞 ${n}바이트)`,
  truncated: (n) => `잘려서 끝까지 못 품 (앞 ${n}바이트)`,
  error: () => '풀지 못함(형식이 맞지 않음)',
  unsupported: () => '풀 수 없는 방식',
  none: () => '풀 것 없음',
};

const encoded = (hs) => hs.some((h) => h.name.toLowerCase() === 'content-encoding');

function bodyBlock(title, side, b, hs, dec) {
  const frag = document.createDocumentFragment();
  const bytes = bytesOf(b.b64);
  const flags = [`${b.total}바이트`];
  if (b.cut) flags.push('앞 1MiB만 보관');
  if (b.incomplete) flags.push('미완');
  if (b.unparsed) flags.push('chunked 해석 못함');
  const h3 = el('h3', `${title} `);
  if (bytes.length > 0) h3.append(copyButton(`${side}-body`, () => bodyText(bytes)));
  frag.append(h3, el('p', flags.join(' · '), { class: 'flags' }));
  if (bytes.length === 0) {
    frag.append(el('pre', '본문 없음', { 'data-detail-body': side, 'data-mode': 'none' }));
    return frag;
  }
  frag.append(bytesPre(bytes, { 'data-detail-body': side }));
  // [APP-2] Content-Encoding이 있으면 풀어 보기(원래 압축 바이트 보기는 위에 그대로)
  if (!encoded(hs)) return frag;
  if (dec && decodeSides.has(side)) {
    const out = bytesOf(dec.b64);
    const h4 = el('h4', '푼 본문 ');
    if (out.length > 0) h4.append(copyButton(`${side}-decoded`, () => bodyText(out)));
    frag.append(h4, el('p', (DECODED_TEXT[dec.outcome] ?? DECODED_TEXT.error)(dec.total), { class: 'flags', 'data-decoded-state': side }));
    if (out.length > 0) frag.append(bytesPre(out, { 'data-decoded': side }));
  } else {
    const btn = el('button', '풀어 보기', { type: 'button', 'data-action': 'decompress', 'data-side': side });
    btn.addEventListener('click', () => { decodeSides.add(side); loadDetail(); });
    frag.append(btn);
  }
  return frag;
}

async function loadDetail() {
  const id = selected;
  if (id == null) return;
  lastLoad = Date.now();
  loadedRev = flowsById.get(id)?.rev ?? -1;
  let v;
  try {
    // [APP-2] 풀어 보기를 누른 뒤에만 decode(1초마다 다시 받을 때 매번 풀지 않게)
    v = await invoke('flow_detail', { id, decode: decodeSides.size > 0 });
  } catch (e) {
    v = undefined;
  }
  if (id !== selected) return; // 늦게 온 응답이 새로 고른 줄을 덮지 않게(X11)
  detailEl.replaceChildren();
  const f = flowsById.get(id);
  if (f) {
    detailEl.append(el('p', visible(text(f) + hostNote(f.url)), { class: 'line' }));
    const urlLine = el('p', null, { class: 'tools' });
    urlLine.append(copyButton('url', () => f.url));
    detailEl.append(urlLine);
  }
  copyStateEl = el('p', '', { class: 'hint', 'data-copy-state': '' });
  detailEl.append(copyStateEl);
  if (v === undefined) {
    detailEl.append(el('p', '상세를 읽지 못함', { class: 'hint' }));
  } else if (v === null) {
    // [APP-4] 코어가 상한 때문에 지운 줄이면 그 이유를(X16)
    detailEl.append(el('p', id <= evictedUpTo ? EVICTED_TEXT : '상세 없음', { class: 'hint' }));
  } else {
    detailEl.append(
      headersBlock('요청 헤더', 'req', v.req_headers),
      bodyBlock('요청 본문', 'req', v.req, v.req_headers, v.req_decoded),
      headersBlock('응답 헤더', 'resp', v.resp_headers),
      bodyBlock('응답 본문', 'resp', v.resp, v.resp_headers, v.resp_decoded),
    );
  }
}

function select(id) {
  if (selected != null) rows.get(selected)?.classList.remove('selected');
  if (id !== selected) decodeSides.clear();
  selected = id;
  rows.get(id)?.classList.add('selected');
  loadDetail();
}

// 고른 줄이 바뀌었거나 아직 진행 중이면 다시 받는다(최대 1초에 1번)
function refreshDetail() {
  if (selected == null || Date.now() - lastLoad < 1000) return;
  const f = flowsById.get(selected);
  if (!f) return;
  const open = f.method !== 'CONNECT' && f.status != null && f.resp_size == null;
  if (f.rev !== loadedRev || open) loadDetail();
}

// ---------- [APP-3] 필터: 호스트·메서드·상태(X17·X18). 창이 정규화해 flows_since에 매 조회마다 보내고(Z10), 코어가 다시 검사한다.
// 저장하지 않는다(Z11). 문구에는 정규화한 값만 넣는다(ASCII — Unicode 이름은 punycode로 보여 비슷한 글자를 구별, Z8).
// 적용 = 새 필터로 처음부터 받아 성공하면 목록·선택을 비우고 다시 그림. 실패하면 이전 필터를 그대로 둔다.
// gen(세대): 필터를 바꾸기 전에 떠난 조회의 응답은 버린다(이전 줄 0·중복 0)
const filterIn = {
  host: document.querySelector('input[data-filter="host"]'),
  method: document.querySelector('input[data-filter="method"]'),
  status: document.querySelector('input[data-filter="status"]'),
};
const filterStateEl = document.querySelector('[data-filter-state]');
let filter = null; // 코어에 보내는 값. null = 전부
let gen = 0;
const ASCII_WS = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/g;
const TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,20}$/;
const MAX_LIST = 32;
const BAD_HOST = '호스트 모양이 잘못됨';

const nonAscii = (s) => [...s].some((c) => c.codePointAt(0) > 127);
// Unicode 이름에 섞이면 안 되는 글자: 공백·제어 문자와 주소의 다른 부분을 여는 글자
const badHostChar = (s) => [...s].some((c) => c.codePointAt(0) < 33 || c.codePointAt(0) === 127 || '/?#@\\%[]:'.includes(c));

function parseHost(raw) {
  let h = raw.replace(ASCII_WS, '');
  if (!h) return { host: '', port: false };
  let star = '';
  if (h.startsWith('*.')) {
    star = '*.';
    h = h.slice(2);
  }
  let port = false;
  if (h.startsWith('[')) {
    const m = h.match(/^(\[[^\]]*\])(?::([0-9]{1,5}))?$/);
    if (!m) return { error: BAD_HOST };
    port = m[2] != null;
    h = m[1];
  } else if (h.split(':').length === 2) {
    // 이름:포트 — 포트는 보지 않으므로 떼고 알린다(Z8)
    const [name, p] = h.split(':');
    if (!/^[0-9]{1,5}$/.test(p)) return { error: BAD_HOST };
    port = true;
    h = name;
  } else if (h.includes(':')) {
    h = `[${h}]`; // 괄호 없는 IPv6
  }
  if (h.startsWith('[') || nonAscii(h)) {
    // IPv6는 같은 값을 같은 글자로([::1] = 0:…:1), Unicode 이름은 punycode로 — URL API(Z8)
    if (!h.startsWith('[') && badHostChar(h)) return { error: BAD_HOST };
    try {
      // 앱 자신의 출처(tauri.localhost)를 기준으로 호스트만 해석한다 — 요청을 보내지 않는다
      h = new URL(`//${h}/`, location.origin).hostname;
    } catch {
      return { error: BAD_HOST };
    }
  } else {
    h = h.toLowerCase();
  }
  if (h.endsWith('.')) h = h.slice(0, -1);
  if (!h) return { error: BAD_HOST };
  return { host: star + h, port };
}

function parseMethods(raw) {
  const out = [];
  for (const piece of raw.split(',')) {
    const m = piece.replace(ASCII_WS, '');
    if (!m) continue;
    if (!TOKEN.test(m)) return { error: '메서드는 GET·POST 같은 글자를 쉼표로 구분' };
    const u = m.toUpperCase();
    if (!out.includes(u)) out.push(u);
  }
  if (out.length > MAX_LIST) return { error: `메서드는 ${MAX_LIST}개까지` };
  return { list: out };
}

// 상태는 100~599 세 자리 숫자만 — 200.5·2xx·1e2·0x1F4·전각 숫자가 다른 값으로 바뀌지 않게(Z9)
function parseStatuses(raw) {
  const out = [];
  for (const piece of raw.split(',')) {
    const s = piece.replace(ASCII_WS, '');
    if (!s) continue;
    const n = /^[0-9]{3}$/.test(s) ? Number(s) : 0;
    if (n < 100 || n > 599) return { error: '상태는 100~599 세 자리 숫자를 쉼표로 구분' };
    if (!out.includes(n)) out.push(n);
  }
  if (out.length > MAX_LIST) return { error: `상태는 ${MAX_LIST}개까지` };
  return { list: out };
}

function parseFilter(hostRaw, methodRaw, statusRaw) {
  const h = parseHost(hostRaw);
  const m = parseMethods(methodRaw);
  const s = parseStatuses(statusRaw);
  const error = h.error ?? m.error ?? s.error;
  if (error) return { error };
  const parts = [];
  if (h.host) parts.push(`호스트 ${h.host}${h.port ? ' (포트는 보지 않아 뗌)' : ''}`);
  if (m.list.length) parts.push(`메서드 ${m.list.join('·')}`);
  if (s.list.length) parts.push(`상태 ${s.list.join('·')}`);
  if (!parts.length) return { filter: null, label: '필터 없음' };
  return { filter: { host: h.host, methods: m.list, statuses: s.list }, label: `필터: ${parts.join(' · ')}` };
}

async function applyFilter() {
  const p = parseFilter(filterIn.host.value, filterIn.method.value, filterIn.status.value);
  if (p.error) {
    filterStateEl.textContent = `필터 적용 안 됨: ${p.error} — 이전 필터 그대로`;
    return;
  }
  const my = ++gen;
  let flows;
  try {
    flows = await invoke('flows_since', { after: 0, filter: p.filter });
  } catch (e) {
    // 코어의 거절 문구는 고정이지만 그대로 붙이지 않는다
    if (my === gen) filterStateEl.textContent = `필터 적용 안 됨: ${BAD_HOST} — 이전 필터 그대로`;
    return;
  }
  if (my !== gen) return;
  filter = p.filter;
  after = 0;
  list.replaceChildren();
  rows.clear();
  flowsById.clear();
  selected = null;
  decodeSides.clear();
  detailEl.replaceChildren(el('p', '줄을 고르면 헤더와 본문을 봅니다', { class: 'hint' }));
  for (const f of flows) {
    draw(f);
    if (f.rev > after) after = f.rev;
  }
  trimRows();
  filterStateEl.textContent = p.label;
}

document.querySelector('button[data-action="filter"]').addEventListener('click', applyFilter);
for (const i of Object.values(filterIn)) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyFilter(); });

// ---------- [APP-4] 코어가 지운 줄을 창에서도 지운다(X16, Z14) ----------
// 코어는 저장할 때만 id를 1씩 늘리고(멈춘 동안은 늘지 않음), 보관 상한(10,000건·256MiB)을 넘으면 가장 오래된 줄부터 지운다
// (src/core/flow.rs push_with·trim). 그래서 상태 문구의 "지운 기록 N건"이면 지워진 줄은 id 1..N이다 — 새 명령 없이 맞춘다.
const EVICTED_TEXT = '상세 없음(오래돼서 지움)';
let evictedUpTo = 0;

function dropEvicted(stateText) {
  const n = Number(/ · 지운 기록 (\d+)건/.exec(stateText)?.[1] ?? 0);
  if (!(n > evictedUpTo)) return;
  // 새로 지운 id 범위만 본다 — 창의 줄 전체(최대 10,000)를 매번 훑지 않게(전체 실행에서 긴 작업 52ms, progress.md APP-4 결함 기록)
  for (let id = evictedUpTo + 1; id <= n; id++) {
    const li = rows.get(id);
    if (!li) continue;
    li.remove();
    rows.delete(id);
    flowsById.delete(id);
  }
  evictedUpTo = n;
  // 고르고 있던 줄이 지워졌으면 상세를 그 이유로 바꾼다
  if (selected != null && selected <= n) {
    selected = null;
    decodeSides.clear();
    detailEl.replaceChildren(el('p', EVICTED_TEXT, { class: 'hint' }));
  }
}

async function tick() {
  try {
    const st = await invoke('proxy_state');
    stateEl.textContent = st;
    drawPaused(await invoke('paused'));
    const my = gen;
    const flows = await invoke('flows_since', { after, filter });
    // [APP-3] 그 사이 필터가 바뀌었으면 옛 필터의 응답은 버린다
    if (my !== gen) return setTimeout(tick, 0);
    for (const f of flows) {
      if (f.id > evictedUpTo) draw(f);
      if (f.rev > after) after = f.rev;
    }
    dropEvicted(st);
    trimRows();
    refreshDetail();
    // [CORE-5b] 한 번에 500줄까지만 온다(N15) — 꽉 차서 왔으면 남은 것을 바로 이어 받는다
    if (flows.length >= 500) return setTimeout(tick, 0);
  } catch (e) {
    stateEl.textContent = '꺼짐(앱과 연결 안 됨)';
  }
  setTimeout(tick, 300);
}

tick();
