// [APP-5] 실측 E537: tauri-driver로 켠 앱(웹뷰 인자에 --remote-debugging-port=0 [확인됨: app-review/driver-args.mjs])의 상태 글자에도
// 원격 디버깅 경고가 붙는지 — 드라이버가 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS로 인자를 넘기는가.
// 실행: node scripts/probe/app5-driver.mjs
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const exe = build();
const port = await freePort();
const app = await launchApp(exe, String(port));
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  console.log('드라이버로 켠 앱의 상태 글자:', await app.state());
  console.log('경고 있음:', String(await app.state()).includes('원격 디버깅이 켜져 있음'));
} finally {
  await app.close();
}
