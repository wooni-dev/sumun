// [WID-2 실측 보조] 트레이 오른쪽 클릭 뒤 화면 최상위 창(UIA 루트 자식)의 클래스·이름을 나열해 팝업 메뉴가 어디에 뜨는지 본다.
// 실행: node scripts/probe/wid2/menu-debug.mjs   (다른 sumun이 켜져 있지 않을 때, 실제 마우스를 씀)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, freePort, sleep, waitFor } from '../../../test/core/_app.mjs';

const PS1 = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tray.ps1');
const LIST = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $T = [System.Windows.Automation.TreeScope]
foreach ($w in $A::RootElement.FindAll($T::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
  $kids = @($w.FindAll($T::Children, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.ControlType.ProgrammaticName + ':' + $_.Current.Name })
  '{0} | {1} | pid {2} | {3}' -f $w.Current.ClassName, $w.Current.Name, $w.Current.ProcessId, ($kids -join ' ; ')
}`;
const exe = build();
const port = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid2-menu-'));
const child = spawn(exe, [`--port=${port}`], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: 'ignore' });
const lf = path.join(dir, '..', `${path.basename(dir)}-list.ps1`);
writeFileSync(lf, LIST, 'utf8');
try {
  await sleep(6000);
  const run = (...a) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ...a], { encoding: 'utf8' }).stdout.trim();
  console.log('read', run(PS1, '-Do', 'read'));
  console.log('click', run(PS1, '-Do', 'click', '-Button', 'right'));
  await sleep(800);
  console.log(`sumun pid ${child.pid}`);
  console.log(run(lf).split(/\r?\n/).filter((l) => /#32768|Menu|sumun|pid \d+ \| .*MenuItem/i.test(l) || l.includes(`pid ${child.pid}`)).join('\n'));
} finally {
  spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(1500);
  rmSync(lf, { force: true });
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
