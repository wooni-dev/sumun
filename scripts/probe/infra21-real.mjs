// [INFRA-21] 실측(E543): 마지막 전체 npm test의 junit 두 개(병렬·따로)를 읽어 파일 집합을 확인한다. 읽기만 한다.
// 실행: node scripts/probe/infra21-real.mjs  (전체 npm test 직후)
//  ① 두 junit의 파일 집합 합 = fs.globSync(NODE_GLOBS) ② 겹침 0 ③ 따로 묶음 = isSerial로 고른 파일 ④ last-run 요약
import fs from 'node:fs';
import path from 'node:path';
import { parseJunit } from '../streak.mjs';
import { NODE_GLOBS, isSerial } from '../node-plan.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const state = path.join(root, '.claude', 'state');
const filesOf = (f) => {
  const p = path.join(state, f);
  if (!fs.existsSync(p)) return null;
  return new Set(parseJunit(fs.readFileSync(p, 'utf8'), root).map((r) => r.key.split('::')[0]));
};
const par = filesOf('junit.xml');
const ser = filesOf('junit-serial.xml');
const all = fs.globSync(NODE_GLOBS, { cwd: root }).map((f) => f.replaceAll('\\', '/')).sort();
const expSerial = all.filter((f) => isSerial(fs.readFileSync(path.join(root, f), 'utf8')));
let ok = true;
const say = (cond, msg) => {
  console.log(`${cond ? 'OK ' : 'NG '} ${msg}`);
  ok &&= cond;
};
say(par && ser, `junit 두 개 있음 (병렬 ${par?.size ?? '없음'}개 파일, 따로 ${ser?.size ?? '없음'}개 파일)`);
if (par && ser) {
  const union = new Set([...par, ...ser]);
  const both = [...par].filter((f) => ser.has(f));
  const lost = all.filter((f) => !union.has(f));
  const extra = [...union].filter((f) => !all.includes(f));
  say(lost.length === 0 && extra.length === 0, `합 = glob ${all.length}개 (빠짐 ${JSON.stringify(lost)}, 더함 ${JSON.stringify(extra)})`);
  say(both.length === 0, `겹침 ${both.length}개 ${JSON.stringify(both)}`);
  const serList = [...ser].sort();
  say(JSON.stringify(serList) === JSON.stringify(expSerial), `따로 묶음 = isSerial ${expSerial.length}개: ${serList.join(', ')}`);
}
const lr = JSON.parse(fs.readFileSync(path.join(state, 'last-run.json'), 'utf8'));
console.log(`last-run: full ${lr.full}, exitCode ${lr.exitCode}, total ${lr.total}, failed ${lr.failed}, serial ${lr.serial}, phaseMs ${JSON.stringify(lr.phaseMs)}, rust ${JSON.stringify(lr.rust)}`);
console.log(ok ? '결과: 모두 OK' : '결과: NG 있음');
process.exit(ok ? 0 : 1);
