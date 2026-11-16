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
  li.textContent = text(f);
  flowsById.set(f.id, f);
}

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
const HIDDEN = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C\u200B-\u200D\u2060\uFEFF\u00AD\u3164\u115F\u1160\uFFA0\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]|\uDB40[\uDC00-\uDC7F]/g;
let copyStateEl = null;

function copyButton(kind, getText) {
  const b = el('button', '복사', { type: 'button', 'data-action': 'copy', 'data-copy': kind });
  b.addEventListener('click', async () => {
    const t = getText();
    const hidden = (t.match(HIDDEN) ?? []).length;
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
    dl.append(el('dt', h.name), el('dd', headerText(bytesOf(h.value_b64))));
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
  const full = () => (mode === 'text' ? s : hex(bytes, bytes.length));
  pre.textContent = mode === 'text' ? s.slice(0, TEXT_FIRST) : hex(bytes, HEX_FIRST);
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
    detailEl.append(el('p', text(f)));
    const urlLine = el('p', null, { class: 'tools' });
    urlLine.append(copyButton('url', () => f.url));
    detailEl.append(urlLine);
  }
  copyStateEl = el('p', '', { class: 'hint', 'data-copy-state': '' });
  detailEl.append(copyStateEl);
  if (v === undefined) {
    detailEl.append(el('p', '상세를 읽지 못함', { class: 'hint' }));
  } else if (v === null) {
    detailEl.append(el('p', '상세 없음', { class: 'hint' }));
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

async function tick() {
  try {
    stateEl.textContent = await invoke('proxy_state');
    drawPaused(await invoke('paused'));
    const flows = await invoke('flows_since', { after });
    for (const f of flows) {
      draw(f);
      if (f.rev > after) after = f.rev;
    }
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
