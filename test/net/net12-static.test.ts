// [NET-12] 새 동작(정적): 이름 줄이 앱에 닿는 길(progress.md "[NET-12] 계획", net8-cases P36·P37·P8)
// - 읽기 고리가 Step::ProcName을 sink.proc_name으로 넘김, NetLink가 Sink::proc_name을 덮어씀(기본 구현은 아무것도 안 함)
// - 디버그 재생의 이름 줄은 proc_name_line을 거쳐 같은 꼴로(P37)
// - 창은 listed 칸으로 경로 문구·합계 열쇠를 정함 — 이름 글자 비교 0(P8)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => (existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), 'utf8') : '');
// fn 이름부터 다음 최상위 닫는 괄호(줄 첫 칸 또는 4칸 들여쓴 "}")까지
const body = (src, head) => {
  const i = src.indexOf(head);
  if (i < 0) return '';
  const rest = src.slice(i);
  const end = rest.search(/\n(?: {4})?\}\n/);
  return end < 0 ? rest : rest.slice(0, end);
};

test('P36: 읽기 고리가 이름 단계를 sink.proc_name으로, NetLink가 proc_name을 덮어씀', () => {
  const win = read('src/core/net_client_win.rs');
  assert.match(win, /Step::ProcName\s*\{\s*pid,\s*name\s*\}\s*=>\s*run\.sink\.proc_name\(pid,\s*name\)/, '읽기 고리: Step::ProcName → sink.proc_name');
  const link = read('src/core/net_link.rs');
  const sinkImpl = body(link, 'impl Sink for NetLink');
  assert.match(sinkImpl, /fn proc_name\(&self/, 'NetLink가 Sink::proc_name을 덮어씀');
  assert.match(sinkImpl, /fn event\(&self/, '긍정 전제: 같은 impl 안의 event');
});

test('P37: 디버그 재생의 이름 줄은 proc_name_line을 거침', () => {
  const col = read('src/core/collector.rs');
  const replay = body(col, 'impl Source for ReplaySource');
  assert.match(replay, /event_line\(&l\)/, '긍정 전제: 재생은 이벤트 줄을 event_line으로');
  assert.match(replay, /proc_name_line\(/, '재생의 이름 줄은 proc_name_line으로 다시 만듦');
});

test('P8·D-P3: 창은 listed로 경로 문구·합계 열쇠를 정함(이름 글자 비교 0)', () => {
  const js = read('ui/net.js');
  assert.match(js, /경로 모름 — 먼저 돌던 프로그램/, '목록 줄 경로 문구');
  assert.match(js, /\.listed/, 'listed 칸을 읽음');
  assert.match(js, /`l:\$\{/, '목록 합계 열쇠 l:');
  assert.equal(/prog\s*===?\s*['"]System['"]/.test(js) || /startsWith\(['"]\(pid/.test(js), false, '이름 글자로 구별하지 않음');
  assert.match(js, /시작 기록 없음/, '긍정 전제: 시작 기록 없음 문구는 남음');
});
