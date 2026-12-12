// [NET-5e 실측] 릴리스 실행 파일 셋(cargo tauri build가 만든 target/release)의 시험 길 글자 수를 센다(net5-cases I30).
// 실행: node scripts/probe/net5e/release-strings.mjs
import { readFileSync } from 'node:fs';
const words = ['--etw', '--replay', '--panic-test', 'sumun-collector-dbg', 'SUMUN_TEST_COLLECTOR_PIPE', 'SUMUN_TEST_SYSPROXY', 'StartServiceCtrlDispatcherW', 'CreateServiceW', 'StartServiceW', 'ControlService', 'ChangeServiceConfigW'];
const count = (buf, w) => {
  let n = 0;
  for (const enc of ['latin1', 'utf16le']) {
    const pat = Buffer.from(w, enc);
    for (let i = buf.indexOf(pat); i >= 0; i = buf.indexOf(pat, i + 1)) n++;
  }
  return n;
};
for (const f of ['sumun.exe', 'sumun-collector.exe', 'sumun-svc.exe']) {
  const buf = readFileSync(`target/release/${f}`);
  console.log(f, JSON.stringify(Object.fromEntries(words.map((w) => [w, count(buf, w)]))));
}
