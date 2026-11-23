// [INFRA-36] 새 동작(테스트 도우미): launchApp이 앱을 사용자의 실제 %LOCALAPPDATA% 대신 임시 폴더로 켠다(PKG 보고서 결정 12 (가)).
// 켠 앱의 웹뷰 저장소가 app.dataDir\sumun\webview에 생기면 앱이 그 LOCALAPPDATA를 물려받았다는 뜻이다(src/app.rs webview_dir — <LOCALAPPDATA>\sumun\webview).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, waitFor } from './_app.mjs';

test('결정 12: launchApp으로 켠 앱은 임시 LOCALAPPDATA(app.dataDir — 사용자 폴더 아님)에 웹뷰 폴더를 만든다', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  let dataDir: string | undefined;
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 15000, '[data-proxy-state] 켜짐');
    dataDir = (app as { dataDir?: string }).dataDir;
    const real = process.env.LOCALAPPDATA ?? '';
    const inTemp = typeof dataDir === 'string' && path.resolve(dataDir).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase());
    const webview = typeof dataDir === 'string' && fs.existsSync(path.join(dataDir, 'sumun', 'webview'));
    assert.deepEqual([inTemp, webview, typeof dataDir === 'string' && path.resolve(dataDir) !== path.resolve(real)], [true, true, true], `dataDir: ${dataDir}`);
  } finally {
    await app.close();
  }
});
