// [INFRA-21 검토] 읽기 전용: 마지막 junit.xml에서 파일별 테스트 시간 합계와 실패 줄을 보인다.
// 실행: node scripts/probe/infra21-review/junit-times.mjs
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../../..');
const x = fs.readFileSync(path.join(root, '.claude', 'state', 'junit.xml'), 'utf8');
const tags = [...x.matchAll(/<testcase((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g)];
const by = {};
const fails = [];
for (const t of tags) {
  const a = Object.fromEntries([...t[1].matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
  const f = a.file ? path.relative(root, a.file).replaceAll('\\', '/') : '?';
  by[f] ??= { n: 0, t: 0 };
  by[f].n++;
  by[f].t += +a.time || 0;
  const end = x.indexOf('</testcase>', t.index);
  const next = x.indexOf('<testcase', t.index + 1);
  if (end > 0 && (next < 0 || end < next) && x.slice(t.index, end).includes('<failure')) fails.push(`${f}::${a.name}`);
}
console.log('testcase 수', tags.length);
for (const [k, v] of Object.entries(by).sort((a, b) => b[1].t - a[1].t).slice(0, 22)) console.log(v.t.toFixed(1).padStart(7), String(v.n).padStart(3), k);
console.log('실패:', fails);
console.log('file 없는 testcase:', tags.filter((t) => !/\sfile="/.test(t[1])).map((t) => t[1].slice(0, 120)));
