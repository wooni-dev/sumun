// [NET-12] 실측: test/net/net12-static.test.ts의 도우미 body()가 impl 블록을 어디서 자르는지(허용 요청 근거 — O87).
// 같은 정규식으로 src/core/net_link.rs의 'impl Sink for NetLink'를 잘라, 잘린 글자에 든 fn 이름과 impl 안의 모든 fn 이름을 비교한다.
// 실행: node scripts/probe/net12-body.mjs
import { readFileSync } from 'node:fs';

const src = readFileSync('src/core/net_link.rs', 'utf8');
const head = 'impl Sink for NetLink';
const i = src.indexOf(head);
const rest = src.slice(i);
// 테스트의 body()와 같은 끝 찾기(줄 첫 칸 또는 4칸 들여쓴 "}")
const cut4 = rest.search(/\n(?: {4})?\}\n/);
// 최상위 "}"만
const cut0 = rest.search(/\n\}\n/);
const fns = (s) => [...s.matchAll(/fn (\w+)\(/g)].map((m) => m[1]);
console.log('테스트 body()로 자른 글자의 fn:', JSON.stringify(fns(rest.slice(0, cut4))));
console.log('최상위 닫는 괄호까지의 fn:', JSON.stringify(fns(rest.slice(0, cut0))));
