// [APP 검토 에이전트] WebDriver(tauri-driver → msedgedriver)로 켠 앱의 웹뷰가 어떤 원격 디버깅 인자로 뜨는지 본다(C13과 테스트 도구의 관계).
// 사용: node scripts/probe/app-review/driver-args.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { launchApp, freePort, waitFor, ROOT } from '../../../test/core/_app.mjs';

const EXE = path.join(ROOT, 'target', 'debug', 'sumun.exe');
const P = await freePort();
if (P < 20000 || P > 39999) throw new Error('포트 범위 밖');
const app = await launchApp(EXE, P);
try {
  await waitFor(async () => String(await app.state()).startsWith('켜짐'), 15000, '켜짐');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ? { $_.CommandLine -match '--type=' -eq $false } | % { $_.CommandLine }"], { encoding: 'utf8' });
  for (const l of r.stdout.split(/\r?\n/).filter(Boolean)) {
    const flags = l.match(/--(remote-debugging[^\s"]*|user-data-dir=[^\s"]*|enable-automation|embedded-browser-webview[^\s"]*)/g);
    console.log(`[driver] 웹뷰 브라우저 프로세스 인자: ${JSON.stringify(flags)}`);
  }
} finally {
  await app.close();
}
