// [INFRA-19 검토] 대기 경로 P를 ui/로 넓힐 때 Windows 경로 특성과 현재 함수 동작을 본다. 저장소 파일은 바꾸지 않는다(임시 폴더만 씀).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bigUnitExempt, bigTodoSummary } from '../../streak.mjs';

const out = (k, v) => console.log(`${k}\t${JSON.stringify(v)}`);

// 1) 현재 WAIT 정규식에 ui/ 이유를 넣으면?
const ctx = { bigUnits: new Set(['APP']), exists: () => false, readFile: () => "import { test } from 'node:test';\n" };
const R = (todo) => ({ key: 'test/app/APP-T.test.ts::a', failed: true, todo });
out('현재 ui/text.js 예외', bigUnitExempt(R('대기: ui/text.js'), ctx));
out('현재 요약(예외 아니어도 셈)', bigTodoSummary([R('대기: ui/text.js'), R('아무 이유')], ctx));

// 2) 제안 정규식 후보(src|ui)에서 통과하는 경로들
const W = /^대기: ((?:src|ui)\/(?:[\w.-]+\/)*[\w-]+(?:\.[\w-]+)+)$/;
for (const p of ['ui/text.js', 'ui/./text.js', 'ui/.../text.js', 'ui/.hidden/x.js', 'ui/node_modules/x.js', 'ui/dist/x.js', 'ui/target/x.js', 'ui/nul.js', 'ui/con.js', 'ui/a.d/x.js', 'UI/text.js', 'ui/text', 'ui/', 'ui/text.js.', 'src/target/x.rs'])
  out(`정규식 ${p}`, W.test(`대기: ${p}`));

// 3) Windows 경로 특성: 임시 폴더에서 existsSync 동작
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'infra19-'));
fs.mkdirSync(path.join(d, 'ui'));
fs.writeFileSync(path.join(d, 'ui', 'text.js'), '');
for (const p of ['ui/text.js', 'ui/./text.js', 'ui/.../text.js', 'ui/Text.JS', 'UI/text.js', 'ui/nul.js', 'ui/con.js', 'ui/aux.js', 'ui/nope.js'])
  out(`exists ${p}`, fs.existsSync(path.join(d, p)));
out('path.join ui/.../text.js', path.join(d, 'ui/.../text.js').slice(d.length));
// 디렉터리를 P로
fs.mkdirSync(path.join(d, 'ui', 'dir.js'));
out('exists 디렉터리 ui/dir.js', fs.existsSync(path.join(d, 'ui/dir.js')));
// 끊긴 심볼릭 링크(권한 없으면 실패)
try {
  fs.symlinkSync(path.join(d, 'nowhere.js'), path.join(d, 'ui', 'link.js'), 'file');
  out('끊긴 링크 existsSync', fs.existsSync(path.join(d, 'ui/link.js')));
  out('끊긴 링크 lstat 있음', !!fs.lstatSync(path.join(d, 'ui/link.js')));
} catch (e) { out('심볼릭 링크 만들기', e.code); }
// 정션(관리자 권한 없이 가능): ui/j -> 저장소 밖 폴더
try {
  fs.mkdirSync(path.join(d, 'outside'));
  fs.symlinkSync(path.join(d, 'outside'), path.join(d, 'ui', 'j'), 'junction');
  out('정션 경유 ui/j/x.js 없음', fs.existsSync(path.join(d, 'ui/j/x.js')));
  fs.writeFileSync(path.join(d, 'outside', 'x.js'), '');
  out('정션 경유 ui/j/x.js 저장소 밖에 만든 뒤', fs.existsSync(path.join(d, 'ui/j/x.js')));
} catch (e) { out('정션 만들기', e.code); }
fs.rmSync(d, { recursive: true, force: true });
