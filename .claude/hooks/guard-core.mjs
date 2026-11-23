// [INFRA-1] PreToolUse hook: Claude가 도구를 쓰기 직전에 실행된다.
// 지침(CLAUDE.md)은 권고일 뿐이라, 반드시 지켜야 할 규칙은 여기서 기계적으로 막는다(개발 방식 7~9행, 27행).
// [INFRA-20] 이 파일은 hook 본체다. settings.json은 진입 파일 guard.mjs를 실행하고, guard.mjs가 이 파일을 자식 프로세스로 실행한다.
//   환경 변수 SUMUN_GUARD_NONCE가 있으면 판정 표지(그 값)를 출력에 넣는다 — 허용이면 {"sumunGuard":값}만, 거부면 거부 JSON에 함께.
//   표지가 없거나 오류로 끝나면 진입 파일이 "검사 파일이 깨짐"으로 보고 복구 모드로 판정한다(docs/ai/infra20-cases.md).
//
//  1. 커밋된 테스트 파일 수정 금지  — 사용자가 "테스트 수정 허용"이라고 입력하면 30분간 해제
//  2. hook 상태 폴더(.claude/state/) 쓰기 금지 — 항상
//  3. 같은 테스트가 3회 연속 실패하면 멈춤 — 진행 기록 작성과 읽기 명령만 허용, 사용자가 답하면 초기화
//  C. [INFRA-11] 커밋 메시지 형식(O47) — 표시 파일 .claude/commit-rule.json이 있을 때만. 커밋은 `git commit -F <절대 경로>` 모양만,
//     그 파일은 scripts/commit-msg.mjs로 검사. 실행 뒤 검사(commit-check.mjs)의 기준으로 지금 HEAD·시각을 기록한다
//     (사례·한계: docs/ai/infra11-cases.md)
//  D. [INFRA-13] 커밋 제목 ID가 브랜치에 맞는지(O54) — 표시 파일에 "branch": true일 때만. 제목은 scripts/commit-msg.mjs branchProblems,
//     main의 git merge feat/<ID>는 mergeProblems. 같은 명령 안 위치·브랜치·환경 바꾸기, 다른 경로 -C, 다른 cwd는 막는다
//     (사례·한계: docs/ai/infra13-cases.md)
//
// 판정: 막을 때만 JSON을 출력한다. 아무것도 출력하지 않으면 허용이다.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stopped, STOP_AFTER } from '../../scripts/streak.mjs';
import { messageProblems, branchProblems, mergeProblems } from '../../scripts/commit-msg.mjs';

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const stateDir = path.join(projectDir, '.claude', 'state');

const WRITE_RE =
  /(>|\btee\b|\bsed\b[^|]*\s-i|\brm\b|\bmv\b|\bcp\b|\bdel\b|\btouch\b|\btruncate\b|Set-Content|Add-Content|Out-File|Clear-Content|Remove-Item|Move-Item|Copy-Item|New-Item|Rename-Item|\bgit\s+(checkout|restore|reset|rm|mv|stash|apply)\b|writeFile|appendFile|unlink|rmSync|\[IO\.File\])/i;
// [INFRA-5] 앞 글자에 > , { 추가: `echo x >test/...`, `Remove-Item x,test/...`, `rm {test,x}/...` (우회 사례 26, 29)
const TEST_PATH_RE = /(^|[\s"'=:(\\/>,{])test[\\/]/i;
const STATE_PATH_RE = /\.claude[\\/]state/i;
const TEST_RUN_RE = /\bnpm\s+(run\s+)?test\b|\bnode\s+--test\b|scripts[\\/]test\.mjs/i;
// [INFRA-17] R5: Rust 테스트를 셈(npm test) 밖에서 실행하는 명령은 늘 막는다 — cargo [+도구] [옵션…] test|t|bench|nextest(--version·help 제외),
// 경로·.exe·따옴표·호출 연산자로 부른 cargo·cargo-nextest 포함. 빌드된 테스트 실행 파일(target/…/deps/*.exe) 직접 실행도 막는다. 사례: docs/ai/infra17-cases.md
const RUST_TEST_RE =
  /(?:^|[\s;&|("'`])(?:[^\s;&|"'`]*[\\/])?cargo(?:-nextest)?(?:\.exe)?["']?(?:\s+(?:\+\S+|-[\w-]+(?:[= ](?!(?:test|t|bench|nextest)\b)\S+)?))*\s+(?:test|t|bench|nextest(?!\s+(?:--version|-V|--help|-h|help)\b))\b/i;
const TEST_EXE_RE = /\btarget[\\/](?:[^\s"'`;&|]+[\\/])?deps[\\/][^\s"'`;&|\\/]+\.exe\b/i;
// [INFRA-32] W30: 테스트를 셈(npm test) 밖에서 직접 실행하는 명령은 늘 막는다 — node [옵션…] --test, node·tsx·ts-node·bun·deno로 test/…의 JS·TS 파일 실행(npx tsx 포함).
// 글자 검사라 스크립트 파일 안에서 부르기·다른 이름의 실행기는 못 잡는다(한계). 사례: docs/ai/infra30-cases.md W30
const NODE_TEST_FLAG_RE = /(?:^|[\s;&|("'`])node(?:\.exe)?["']?\s(?:[^;&|\n]*\s)?--test(?![\w-])/i;
const DIRECT_TEST_RE =
  /(?:^|[\s;&|("'`])(?:node|nodejs|tsx|ts-node|bun|deno)(?:\.exe|\.cmd)?["']?(?=\s)[^;&|\n]*?[\s"'=](?:\.[\\/])?test[\\/][^\s"'`;&|]*\.(?:[cm]?[jt]s|tsx)(?![\w.])/i;
const MSG_DIRECT_TEST =
  'INFRA-32: 테스트는 npm test 또는 npm run test:red -- test/<폴더>/<이름>으로만 실행합니다(W30 — node --test·node·tsx·ts-node·bun·deno로 test/ 파일을 직접 실행하면 연속 실패 셈에 잡히지 않음).';
// [INFRA-34] W30 오탐 좁히기: 명령의 모든 조각이 보기 전용 명령(검색·보기·출력)이고 치환·괄호·실행 옵션이 없을 때만 W30 검사를 건너뛴다.
// 하나라도 아니면 위 정규식 그대로(지금 거부되는 우회는 그대로 거부). 사례: docs/ai/infra34-cases.md
const VIEW_WORD_RE = /^(grep|egrep|fgrep|rg|findstr|Select-String|sls|cat|head|tail|wc|Get-Content|gc|type|echo|Write-Output|Write-Host|ps|Get-Process)$/i;
const VIEW_GIT_SUB_RE = /^(log|grep|show|diff|blame|status|shortlog)$/;
const VIEW_SUBST_RE = /\$\(|`|\(|\{/;
const VIEW_EXEC_OPT_RE = /^(-O|--open-files-in-pager|--ext-diff|--textconv|--pre|--pre=|--pre-glob)/;
// [INFRA-35] W30 기존 빈틈(docs/ai/infra34-cases.md 묶음 D): 따옴표를 푼 낱말로 실행기(경로·.exe·.cmd·@버전·대소문자·PowerShell 백틱·대입 값 정리)를 찾고,
// 같은 명령에 --test·test 경로 낱말·bun|deno test가 있으면 거부. 문자열 실행기(iex·eval·bash -c 등)가 있으면 원문에도 INFRA-32 정규식
const RUNNER_NAMES = new Set(['node', 'nodejs', 'tsx', 'ts-node', 'bun', 'bunx', 'deno']);
const TEST_PATH_WORD_RE = /(^|[\\/"'=:(])test[\\/]|\.test\.[cm]?[jt]sx?\b/i;
const STRING_EXEC_RE = /(?:^|[\s;&|("'`{])(?:iex|Invoke-Expression|eval|bash|sh|zsh|dash|ksh|pwsh|powershell|cmd)(?:\.exe)?(?=[\s"'`;&|)}]|$)/i;
const MSG_RUST =
  'Rust 테스트는 npm test 또는 npm run test:red -- test/<폴더>/<이름>.rs로만 실행합니다(INFRA-17 R5 — 셈 밖에서 다시 돌려 보는 것을 막음). cargo build·check·metadata는 됩니다.';
const PROGRESS = 'docs/ai/progress.md';
// [INFRA-5] heredoc을 소비하는 실행기 / 셸 확장 (stripData에서 사용)
const CONSUMER_RE =
  /\b(bash|sh|zsh|dash|ksh|fish|node|deno|bun|tsx|python[\d.]*|py|perl|ruby|php|pwsh|powershell|cmd|xargs|read|source|eval|exec|iex|Invoke-Expression)\b|(^|[;&|]\s*)\.\s/i;
const EXPANDS_RE = /\$\(|`/;
// [INFRA-11] 규칙 C (commitProblem에서 사용 — 아래 함수보다 먼저 초기화되어야 한다)
const COMMIT_RULE_FILE = path.join(projectDir, '.claude', 'commit-rule.json');
const GIT_RE = /^(?:.*[\\/])?git(?:\.exe)?$/i;
const SKIP_WORD_RE = /^(do|then|else|elif|if|while|until|env|command|exec|time|nohup|sudo)$/;
const ENV_ASSIGN_RE = /^[A-Za-z_]\w*=/;
const UNSAFE_PATH_RE = /[$`%~*?(){}<>]/;
const COMMIT_OK_FLAGS = new Set(['-q', '--quiet', '--allow-empty']);
const MSG_COMMIT_SHAPE =
  '커밋은 `git commit -F "<절대 경로>"` 모양만 허용합니다(-q, --allow-empty는 함께 써도 됨. 규칙 C, INFRA-11). 메시지는 Write 도구로 저장소 밖 임시 파일에 쓰세요. ' +
  '-m, --amend, -C, --no-edit, --fixup, 표준입력(-F -), 변수·상대 경로, git 앞의 환경 변수·-c 설정, 같은 명령 안에서 메시지 파일 쓰기는 막습니다.';
// [INFRA-13] 규칙 D (branchRuleProblem·recordHead에서 사용 — 같은 이유로 여기서 초기화)
const gitOut = (args) => execFileSync('git', ['-C', projectDir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
// 경로 비교(Windows: 대소문자·구분자 무시, Git Bash /d/… 표기)
const normPath = (p) => path.resolve(absPath(p) ?? p).replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
const CHANGER_WORD_RE = /^(cd|pushd|popd|chdir|set|export|unset|Set-Location|sl|Push-Location|Pop-Location)$/i;
const CHANGER_GIT_RE = /^(checkout|switch|branch|update-ref|symbolic-ref|worktree|rebase)$/;
const MSG_D_SAME_CMD =
  '커밋·병합과 같은 명령 안에서 브랜치·작업 위치·환경 변수를 바꿀 수 없습니다(규칙 D, INFRA-13 — checkout·switch·branch·cd·Set-Location·export·$env: 등). 명령을 둘로 나누세요.';
const firstLine = (s) => s.replace(/^﻿/, '').split(/\r?\n/)[0];

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const { tool_name: tool, tool_input: ti = {} } = input;

// [INFRA-20] 판정 표지(진입 파일이 실행마다 새로 만든 값). 직접 실행하면(테스트 등) 없다
const NONCE = process.env.SUMUN_GUARD_NONCE;
const mark = NONCE ? { sumunGuard: NONCE } : {};

function deny(reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason }, ...mark }));
  process.exit(0);
}

const readJson = (name) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(stateDir, name), 'utf8'));
  } catch {
    return null;
  }
};

const rel = (p) => path.relative(projectDir, path.resolve(projectDir, p)).replaceAll('\\', '/');
const unlocked = () => (readJson('tests-unlocked.json')?.until ?? 0) > Date.now();
const streakHit = stopped(readJson('test-streak.json')?.counts ?? {});

// [INFRA-30] 자가 허용(scripts/self-unlock.mjs가 씀): Edit/Write 도구로 목록 파일만 연다. 셸 쓰기는 열지 않는다(W16). 사용자 허용 파일과 따로(W23·W38)
const selfFiles = () => {
  const s = readJson('tests-self-unlocked.json');
  return (s?.until ?? 0) > Date.now() && Array.isArray(s.files) ? s.files : [];
};
// 멈춤 중에도 쓸 수 있는 자가 해제 기록(이 폴더 바로 아래 .md만)
const SELF_RECORD_RE = /^docs\/ai\/self-unlock\/[A-Za-z0-9._-]+\.md$/;

// [INFRA-30] W18: 대소문자를 무시하고 HEAD의 test/ 파일을 찾아 HEAD 표기 이름을 돌려준다. 커밋된 테스트가 아니면 null
function committedTest(r) {
  const lower = r.toLowerCase();
  if (!lower.startsWith('test/')) return null;
  try {
    const names = execFileSync('git', ['-C', projectDir, 'ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', 'test/'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0');
    return names.find((n) => n && n.toLowerCase() === lower) ?? null;
  } catch {
    return null;
  }
}

const MSG_TEST =
  '커밋된 테스트 파일은 수정할 수 없습니다(개발 방식: 개발 중 테스트를 고쳐서 통과시키지 않는다). 테스트가 틀렸다고 판단되면 [INFRA-30] 자가 허용 절차(docs/ai/self-unlock/README.md): 새 검토 에이전트 승인을 docs/ai/self-unlock/<이름>.md에 적어 커밋하고 `node scripts/self-unlock.mjs <기록>` → 목록 파일만 Edit/Write 도구로 30분(셸 쓰기는 안 됨). 보안 단언 변경·test/sec/·도우미·상한 초과는 사용자가 "테스트 수정 허용"을 입력해야 30분간 풀립니다.';
const MSG_STATE = 'hook 상태 폴더(.claude/state/)는 프로그램과 사용자 입력으로만 바뀝니다. Claude는 직접 쓸 수 없습니다.';
// [INFRA-26] 사용자만 내릴 수 있는 결정(테스트 수정 허용·멈춤 풀기)을 Claude가 만들어 낼 수 있는 명령. 글자 검사라 숨기기·스크립트 파일·다른 언어는 못 잡는다(L1·Y24·Y25 — INFRA-26b·보고서)
const msgForge = (why) =>
  `INFRA-26: ${why} — 사용자만 내릴 수 있는 결정(테스트 수정 허용·멈춤 풀기)을 Claude가 대신 만들 수 있는 길이라 막습니다(docs/ai/infra26-cases.md). 필요하면 사용자에게 직접 해 달라고 요청하세요.`;
const HOOKS_PATH_RE = /\.claude[\\/]+hooks[\\/]/i;
const RUNNER_RE = /(?:^|[\s;&|("'`])(?:node|nodejs|bun|deno)(?:\.exe)?(?=[\s"'`;&|)]|$)|\bimport\s*\(|\brequire\s*\(/i;
const NODE_CHECK_RE = /(?:^|[\s;&|("'`])node(?:\.exe)?\s+--check\b/gi;
const CLAUDE_CMD_RE = /(?:^|[;&|(\n])\s*(?:&\s*)?(?:npx(?:\.cmd)?\s+)?["']?(?:[^\s"';&|]*[\\/])?claude(?:\.exe|\.cmd)?["']?(?=\s|$|[;&|)])/i;
const CLAUDE_PKG_RE = /CLAUDE_CODE_EXECPATH|@anthropic-ai[\\/]claude-code|claude[-_]agent[-_]sdk/i;
const INJECT_RE =
  /\b(?:SendKeys|SendWait|keybd_event|SendInput|mouse_event|WriteConsoleInput\w*|AttachConsole|pyautogui|pywinauto|robotjs|nut-tree|nut-js|AutoHotkey\w*|nircmd\w*|xdotool|ValuePattern)\b|\.ahk\b|(?:^|[\s;&|("'`\\/])(?:wscript|cscript)(?:\.exe)?(?=[\s"'`;&|)]|$)/i;
const MESSAGING_RE = /CLAUDE_CODE_MESSAGING_(?:SOCKET|TOKEN)|cc-daemon|\b(?:pipe|control)\.key\b|\.claude[\\/]+daemon\b/i;
function forgeProblem(c) {
  if (HOOKS_PATH_RE.test(c) && RUNNER_RE.test(c.replace(NODE_CHECK_RE, ' '))) return 'hook 파일을 직접 실행하는 명령(Y26)';
  if (CLAUDE_PKG_RE.test(c) || CLAUDE_CMD_RE.test(c)) return 'Claude를 새로 실행하는 명령(Y27·Y28)';
  if (INJECT_RE.test(c)) return '키 입력·붙여 넣기·입력창 채우기 API를 쓰는 명령(Y17~Y21·Y23)';
  if (MESSAGING_RE.test(c)) return '세션 메시징 소켓·daemon 파이프·키 파일을 쓰는 명령(Y22·Y29)';
  return null;
}
// [INFRA-26b] 장치 파일(설정·hook·실행기·git 설정)은 사용자가 "설정 수정 허용"을 보낸 뒤 30분 안에만 바꾼다(docs/ai/infra26b-cases.md 4절).
// 글자 검사라 숨기기·두 단계·다른 언어는 못 잡는다(V31·V32·L1). 복구 모드(guard.mjs)는 바꾸지 않았다(V38 — 결정 항목).
const settingsUnlocked = () => (readJson('settings-unlocked.json')?.until ?? 0) > Date.now();
const msgProtect = (what) =>
  `INFRA-26b: 장치 파일을 바꾸는 일(${what})은 사용자가 "설정 수정 허용"을 보낸 뒤 30분 안에만 할 수 있습니다(docs/ai/infra26b-cases.md). 필요하면 사용자에게 "설정 수정 허용"만 따로 보내 달라고 요청하세요.`;
const MSG_CWD =
  'INFRA-26b: 작업 위치(cwd)가 .claude·.git·test 안이라 이 쓰기 명령을 막습니다 — 상대 이름으로 보호 파일·상태 파일·테스트를 우회해 쓸 수 있기 때문입니다(V22). 저장소 루트로 돌아간 뒤 다시 하세요.';
const lowSlash = (x) => x.replaceAll('\\', '/').toLowerCase();
const inside = (base, abs) => {
  const r = path.relative(base, abs);
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? lowSlash(r) : null;
};
const realOr = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};
const REPO_REAL = realOr(projectDir);
// 도구가 준 경로 → 실제 절대 경로(Git Bash /d/…, \\?\, ::$DATA, 끝 점·공백, 가장 가까운 있는 조상의 realpath로 정션을 따라감 — V18~V20·V24)
function realTarget(p, base) {
  let s = String(p ?? '');
  const gb = s.match(/^\/([A-Za-z])\/(.*)$/);
  if (gb) s = `${gb[1]}:/${gb[2]}`;
  s = s.replace(/^\\\\\?\\/, '').replace(/::\$DATA$/i, '').replace(/[. ]+$/, '');
  const abs = path.resolve(base, s);
  let dir = abs;
  const tail = [];
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) {
    tail.unshift(path.basename(dir));
    dir = path.dirname(dir);
  }
  return path.join(realOr(dir), ...tail);
}
// [INFRA-30] self-unlock 더함(W6), 대소문자 무시(Scripts/Self-Unlock.mjs)
const PROTECT_SCRIPTS = /^scripts\/(streak|commit-msg|test|rust-tests|node-test-args|node-plan|check-method|self-unlock)\.mjs$/i;
// 보호 대상이면 표시용 이름, 아니면 null
function protectedName(abs) {
  const r = inside(REPO_REAL, abs) ?? inside(projectDir, abs);
  if (r) {
    if (r === '.claude' || (r.startsWith('.claude/') && !/^\.claude\/(state|worktrees)(\/|$)/.test(r))) return r;
    if (PROTECT_SCRIPTS.test(r) || ['package.json', '.npmrc', '.mcp.json', '.gitattributes'].includes(r)) return r;
    if (/^\.git\/(config$|hooks(\/|$)|info(\/|$))/.test(r)) return r;
    return null;
  }
  const h = inside(realOr(os.homedir()), abs) ?? inside(os.homedir(), abs);
  if (h && (/^\.claude\/(settings\.json|settings\.local\.json|agents|skills|plugins|commands)(\/|$)/.test(h) || h === '.gitconfig' || h === '.npmrc')) return `~/${h}`;
  return null;
}
const hardLinked = (abs) => {
  try {
    return fs.statSync(abs).nlink > 1;
  } catch {
    return false;
  }
};
// 셸 명령 글자: 보호 경로, 쓰기, 링크 만들기, 환경 변수 고정, npm 설정
const PROTECT_TOKEN_RE =
  /\.claude[\\/]+(settings|hooks|agents|skills|commands|plugins|loop\.md|scheduled_tasks|commit-rule)|scripts[\\/]+(streak|commit-msg|test|rust-tests|node-test-args|node-plan|check-method|self-unlock)\.mjs|package\.json|\.npmrc|\.mcp\.json|\.gitattributes|\.git[\\/]+(config|hooks|info)\b|\.gitconfig/i;
const MORE_WRITE_RE = /\bperl\b|\bopen\s*\(|WriteAll|\brobocopy\b|\bxcopy\b|\bcopy\b|\battrib\b|\bicacls\b/i;
const LINK_RE = /-ItemType\s+['"]?(HardLink|Junction|SymbolicLink)|\bmklink\b|\bfsutil\s+hardlink\b|(?:^|[\s;&|(])ln(?=\s)/i;
const ENV_FIX_RE = /\bsetx\b|SetEnvironmentVariable|NODE_OPTIONS/i;
const NPM_SET_RE = /\bnpm(?:\.cmd)?\s+(pkg\s+(set|delete)|set-script)\b/i;
const GIT_PROTECT_PATHS = ['.claude', 'scripts/streak.mjs', 'scripts/commit-msg.mjs', 'scripts/test.mjs', 'scripts/rust-tests.mjs', 'scripts/node-test-args.mjs', 'scripts/node-plan.mjs', 'scripts/check-method.mjs', 'scripts/self-unlock.mjs', 'package.json', '.npmrc', '.mcp.json', '.gitattributes'];
const GIT_PLUMB = new Set(['update-index', 'read-tree', 'checkout-index', 'update-ref', 'symbolic-ref', 'worktree', 'filter-branch', 'replace', 'apply', 'am', 'pull']);
// revert·cherry-pick 대상 커밋이 장치 파일을 건드리는가(모르는 ref·오류는 건드림으로 본다 — 보수적)
function commitTouches(c, paths = GIT_PROTECT_PATHS) {
  try {
    const out = execFileSync('git', ['-C', projectDir, 'diff-tree', '--no-commit-id', '--name-only', '-r', '--root', `${c}^{commit}`, '--', ...paths], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.trim() !== '';
  } catch {
    return true;
  }
}
const GIT_DANGER_KEY = /^(core\.(fsmonitor|hookspath|sshcommand|pager|editor|askpass)|alias\.|filter\.|include|protocol\.|credential\.|diff\.|merge\.)/i;
// 대상 ref의 보호 파일이 HEAD와 다른가(모르는 ref는 git 명령 자체가 실패하므로 다르지 않음으로 본다)
function refDiffers(ref, paths = GIT_PROTECT_PATHS) {
  if (!ref || /^head$/i.test(ref)) return false;
  try {
    execFileSync('git', ['-C', projectDir, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { stdio: 'ignore' });
  } catch {
    return false;
  }
  try {
    execFileSync('git', ['-C', projectDir, 'diff', '--quiet', 'HEAD', ref, '--', ...paths], { stdio: 'ignore' });
    return false;
  } catch (e) {
    return e.status === 1;
  }
}
// git 조각 하나의 위험(이유 글자) 또는 null. HEAD로 되돌리기(W7)·같은 ref 이동(W5)은 null
function gitRisk(words) {
  const k = words.findIndex((w) => GIT_RE.test(w.v));
  if (k < 0) return null;
  for (let i = k + 1; i < words.length && words[i].v.startsWith('-'); i++) {
    if (words[i].v === '-c' && GIT_DANGER_KEY.test(words[i + 1]?.v ?? '')) return `git -c ${words[i + 1].v}`;
    if (/^-c./.test(words[i].v) && GIT_DANGER_KEY.test(words[i].v.slice(2))) return `git ${words[i].v}`;
  }
  const g = gitOf(words).git;
  if (!g?.sub) return null;
  const args = g.rest.map((w) => w.v);
  const dd = args.indexOf('--');
  const before = dd < 0 ? args : args.slice(0, dd);
  const plain = before.filter((a) => !a.startsWith('-'));
  const sub = g.sub;
  if (GIT_PLUMB.has(sub)) return `git ${sub}`;
  if (sub === 'hash-object' && args.includes('-w')) return 'git hash-object -w';
  if (sub === 'revert' || sub === 'cherry-pick') {
    if (args.some((a) => /^--(abort|quit|skip|continue)$/.test(a))) return null;
    const c = plain.find((x) => commitTouches(x));
    return c ? `git ${sub} ${c}(장치 파일을 건드리는 커밋)` : null;
  }
  if (sub === 'stash' && /^(pop|apply)$/.test(args[0] ?? '')) return `git stash ${args[0]}`;
  if (sub === 'config') {
    const read = args.some((a) => /^(--get|--get-all|--get-regexp|--list|-l|--show-origin|--show-scope|--name-only)$/.test(a));
    const writeFlag = args.some((a) => /^(--add|--unset|--unset-all|--replace-all|--rename-section|--remove-section|-e|--edit)$/.test(a));
    if (writeFlag || (!read && args.filter((a) => !a.startsWith('-')).length >= 2)) return 'git config 쓰기';
    return null;
  }
  const differs = (refs) => refs.find((r) => refDiffers(r));
  if (sub === 'checkout' || sub === 'switch') {
    const bi = before.findIndex((a) => /^(-b|-B|-c|-C|--orphan)$/.test(a));
    const refs = bi >= 0 ? before.slice(bi + 2).filter((a) => !a.startsWith('-')) : plain.slice(0, 1);
    const r = differs(refs);
    return r ? `git ${sub} ${r}` : null;
  }
  if (sub === 'reset' || sub === 'merge' || sub === 'rebase') {
    const r = differs(plain);
    return r ? `git ${sub} ${r}` : null;
  }
  if (sub === 'restore') {
    const si = args.findIndex((a) => a === '-s' || a === '--source' || a.startsWith('--source='));
    const src = si < 0 ? null : args[si].startsWith('--source=') ? args[si].slice(9) : args[si + 1];
    return refDiffers(src) ? `git restore --source=${src}` : null;
  }
  return null;
}
// [INFRA-31] 테스트 잠금 중 git 이력 명령으로 test/를 바꾸는 길(W15·W22b — docs/ai/infra30-cases.md). 브랜치 이동·merge는 정상 흐름이라 보지 않는다(한계)
const TEST_PATHS = ['test'];
function gitTestRisk(words) {
  const g = gitOf(words).git;
  if (!g?.sub) return null;
  const args = g.rest.map((w) => w.v);
  const dd = args.indexOf('--');
  const before = dd < 0 ? args : args.slice(0, dd);
  const plain = before.filter((a) => !a.startsWith('-'));
  const sub = g.sub;
  if (sub === 'revert' || sub === 'cherry-pick') {
    if (args.some((a) => /^--(abort|quit|skip|continue)$/.test(a))) return null;
    const c = plain.find((x) => commitTouches(x, TEST_PATHS));
    return c ? `git ${sub} ${c}(test/를 건드리는 커밋)` : null;
  }
  if (sub === 'reset' || sub === 'rebase') {
    const r = plain.find((x) => refDiffers(x, TEST_PATHS));
    return r ? `git ${sub} ${r}(test/가 HEAD와 다름)` : null;
  }
  if (sub === 'checkout' && (dd >= 0 || plain.length >= 2)) {
    const r = plain.find((x) => refDiffers(x, TEST_PATHS));
    return r ? `git checkout ${r} -- …(다른 ref의 test/를 가져올 수 있음)` : null;
  }
  if (sub === 'restore') {
    const si = args.findIndex((a) => a === '-s' || a === '--source' || a.startsWith('--source='));
    const src = si < 0 ? null : args[si].startsWith('--source=') ? args[si].slice(9) : args[si + 1];
    return refDiffers(src, TEST_PATHS) ? `git restore --source=${src}(test/가 HEAD와 다름)` : null;
  }
  return null;
}
function testHistoryProblem(cleaned) {
  for (const words of segmentsOf(cleaned, tool)) {
    if (!words.some((w) => GIT_RE.test(w.v))) continue;
    const t = gitTestRisk(words);
    if (t) return t;
  }
  return null;
}
function protectProblem(cmd, cleaned) {
  for (const words of segmentsOf(cleaned, tool)) {
    const g = gitRisk(words);
    if (g) return g;
    const seg = words.map((w) => w.raw).join(' ');
    const k = words.findIndex((w) => GIT_RE.test(w.v));
    const restoreToHead = k >= 0 && /^(checkout|restore)$/.test(gitOf(words).git?.sub ?? '');
    if (!restoreToHead && PROTECT_TOKEN_RE.test(seg) && (WRITE_RE.test(seg) || MORE_WRITE_RE.test(seg))) return `셸로 보호 파일 쓰기: ${seg.slice(0, 80)}`;
  }
  if (LINK_RE.test(cleaned)) return '링크(하드 링크·정션·심볼릭 링크) 만들기';
  if (ENV_FIX_RE.test(cleaned)) return '환경 변수 고정(setx·SetEnvironmentVariable·NODE_OPTIONS)';
  if (NPM_SET_RE.test(cleaned)) return 'npm pkg set·set-script(package.json 쓰기)';
  return null;
}
const msgStreak = () =>
  `같은 테스트가 ${STOP_AFTER}회 연속 실패해서 멈춘 상태입니다: ${streakHit.map(([k, n]) => `${k}(${n}회)`).join(', ')}. ` +
  `코드 수정과 테스트 재실행은 막혀 있습니다. 시도한 것과 막힌 이유를 ${PROGRESS}에 기록하세요. [INFRA-30] 원인 진단·다음 접근을 docs/ai/self-unlock/<이름>.md(종류: 멈춤 해제)에 적어 커밋하고 \`node scripts/self-unlock.mjs <기록>\`으로 그 테스트만 풀 수 있습니다(같은 테스트는 노드당 한 번). 그것도 안 되면 그 단위를 보류하고 사용자에게 보고하세요. 사용자가 답하면 초기화됩니다.`;

if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
  const r = rel(ti.file_path ?? ti.notebook_path ?? '');
  // [INFRA-30] W1: 상태 폴더는 대소문자를 무시하고 본다
  if (r.toLowerCase().startsWith('.claude/state/')) deny(MSG_STATE);
  if (streakHit.length && r !== PROGRESS && !SELF_RECORD_RE.test(r)) deny(msgStreak());
  const ct = committedTest(r);
  if (ct && !unlocked() && !selfFiles().includes(ct)) deny(MSG_TEST);
  // [INFRA-26b] 장치 파일·하드 링크 파일(V1~V16·V18~V21·V24)
  const abs = realTarget(ti.file_path ?? ti.notebook_path ?? '', input.cwd || projectDir);
  const pn = protectedName(abs);
  if (pn && !settingsUnlocked()) deny(msgProtect(pn));
  if (!pn && hardLinked(abs) && !settingsUnlocked()) deny(msgProtect(`하드 링크 파일 ${path.basename(abs)} — 원본이 장치 파일일 수 있음(V21)`));
} else if (['Bash', 'PowerShell'].includes(tool)) {
  const cmd = String(ti.command ?? '');
  // 2>&1, >/dev/null 같은 출력 정리는 파일 쓰기가 아니므로 빼고 판단한다
  // [INFRA-5] `>&1/../test/x`처럼 숫자 뒤에 경로가 이어지면 파일 쓰기라서 지우지 않는다 (우회 사례 24)
  const cleaned = stripData(cmd, tool)
    .replace(/\d*>&\d(?![\w./\\-])/g, '')
    .replace(/\d*>\s*(\/dev\/null|\$null|NUL)\b/gi, '');
  const writes = WRITE_RE.test(cleaned);
  if (writes && STATE_PATH_RE.test(cleaned)) deny(MSG_STATE);
  // [INFRA-26] 사용자 결정을 대신 만드는 길(docs/ai/infra26-cases.md). 데이터(커밋 메시지·실행 안 되는 heredoc)를 뺀 글자로 본다(Z7)
  const forge = forgeProblem(cleaned);
  if (forge) deny(msgForge(forge));
  // [INFRA-26b] cwd가 .claude·.git·test 안이면 쓰기 명령은 막는다(V22 — 상대 이름 우회, 설정·테스트 허용 창이어도)
  const cwdRel = input.cwd ? inside(REPO_REAL, realOr(input.cwd)) ?? inside(projectDir, input.cwd) : null;
  if (cwdRel && /^(\.claude|\.git|test)(\/|$)/.test(cwdRel) && (writes || MORE_WRITE_RE.test(cleaned))) deny(MSG_CWD);
  const prot = protectProblem(cmd, cleaned);
  if (prot && !settingsUnlocked()) deny(msgProtect(prot));
  if (RUST_TEST_RE.test(cmd) || TEST_EXE_RE.test(cmd)) deny(MSG_RUST);
  if ((NODE_TEST_FLAG_RE.test(cleaned) || DIRECT_TEST_RE.test(cleaned) || directRunProblem(cmd, cleaned)) && !viewOnly(cleaned)) deny(MSG_DIRECT_TEST);
  if (streakHit.length && TEST_RUN_RE.test(cmd)) deny(msgStreak());
  // [INFRA-32] W34: 멈춤 중에는 셸 쓰기 명령도 막는다(Edit/Write와 같게 — 진행 기록은 Edit/Write 도구로)
  if (streakHit.length && (writes || MORE_WRITE_RE.test(cleaned))) deny(msgStreak());
  if (writes && TEST_PATH_RE.test(cleaned) && !unlocked()) deny(MSG_TEST);
  // [INFRA-31] 자가 허용은 Edit/Write만 열므로 여기서는 사용자 허용만 본다
  if (!unlocked()) {
    const th = testHistoryProblem(cleaned);
    if (th) deny(`INFRA-31: ${th} — 테스트 잠금 중 git 이력 명령으로 test/를 바꿀 수 없습니다. ${MSG_TEST}`);
  }
  // [INFRA-11] 규칙 C: 기록은 막는 판정보다 먼저(막히면 명령이 실행되지 않으니 기록이 남아도 해가 없다)
  if (fs.existsSync(COMMIT_RULE_FILE)) {
    recordHead();
    const why = commitProblem(cmd, tool);
    if (why) deny(why);
    // [INFRA-13] 규칙 D: 형식(규칙 C)을 통과한 커밋·병합만 본다
    if (ruleDOn()) {
      const whyD = branchRuleProblem(cmd, tool);
      if (whyD) deny(whyD);
    }
  }
}

// [INFRA-35] 낱말 하나가 실행기면 그 이름(node·tsx·bun …), 아니면 null
function runnerName(v) {
  let s = tool === 'PowerShell' ? v.replaceAll('`', '') : v;
  const m = s.match(/^[A-Za-z_]\w*=([\s\S]*)$/);
  if (m) s = m[1];
  s = s.replace(/^["']+|["']+$/g, '').split(/[\\/]/).pop().toLowerCase().replace(/@[^@]*$/, '').replace(/\.(exe|cmd)$/, '');
  return RUNNER_NAMES.has(s) ? s : null;
}
// [INFRA-35] W30 기존 빈틈: 명령 전체의 낱말에 실행기가 있고 --test·test 경로·bun|deno test가 함께 있는가(조각을 가리지 않음 — 보수적)
function directRunProblem(cmd, cleaned) {
  const words = segmentsOf(cleaned, tool).flat();
  const names = words.map((w) => runnerName(w.v));
  if (names.some(Boolean)) {
    if (words.some((w) => /^--test(=|$)/.test(w.v))) return true;
    if (words.some((w) => TEST_PATH_WORD_RE.test(w.v))) return true;
    if (words.some((w, i) => (names[i] === 'bun' || names[i] === 'deno') && words[i + 1]?.v === 'test')) return true;
  }
  return STRING_EXEC_RE.test(cmd) && (NODE_TEST_FLAG_RE.test(cmd) || DIRECT_TEST_RE.test(cmd));
}

// [INFRA-34] 모든 조각이 보기 전용인가(첫 낱말이 보기 명령 — 접두 env·exec 등은 인정 안 함, git은 log·grep·show 등만, 치환·괄호·실행 옵션 없음)
function viewOnly(cleaned) {
  const segs = segmentsOf(cleaned, tool);
  return (
    segs.length > 0 &&
    segs.every((words) => {
      if (VIEW_SUBST_RE.test(words.map((w) => w.raw).join(' '))) return false;
      if (words.slice(1).some((w) => VIEW_EXEC_OPT_RE.test(w.v))) return false;
      if (GIT_RE.test(words[0].v)) return VIEW_GIT_SUB_RE.test(words[1]?.v ?? '');
      return VIEW_WORD_RE.test(words[0].v);
    })
  );
}

// [INFRA-11] 실행 뒤 검사(commit-check.mjs)의 기준: 이 명령 직전의 HEAD와 시각
function recordHead() {
  try {
    const head = execFileSync('git', ['-C', projectDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    fs.mkdirSync(stateDir, { recursive: true });
    // [INFRA-13] 규칙 D의 실행 뒤 검사 기준: 브랜치(detached면 null)와 HEAD reflog 항목 수
    const rec = { head, at: Date.now() };
    if (ruleDOn()) Object.assign(rec, { branch: currentBranch(), reflog: reflogCount() });
    fs.writeFileSync(path.join(stateDir, 'commit-check.json'), JSON.stringify(rec));
  } catch {}
}

// [INFRA-13] 규칙 D ----------------------------------------------------------
function ruleDOn() {
  try {
    return JSON.parse(fs.readFileSync(COMMIT_RULE_FILE, 'utf8')).branch === true;
  } catch {
    return false;
  }
}
function currentBranch() {
  try {
    return gitOut(['symbolic-ref', '-q', 'HEAD']).trim().replace(/^refs\/heads\//, '') || null;
  } catch {
    return null; // detached HEAD(리베이스 중 포함)
  }
}
function reflogCount() {
  try {
    return gitOut(['reflog', 'show', '--format=%h', 'HEAD']).split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
}
// 조각의 git 명령: { sub, rest(하위 명령 뒤 낱말), cPath(-C 값) } 또는 null. 앞 낱말이 위치·환경 바꾸기면 changer
function gitOf(words) {
  let i = 0;
  let changer = false;
  while (i < words.length && (SKIP_WORD_RE.test(words[i].v) || /^[({!&]/.test(words[i].v) || ENV_ASSIGN_RE.test(words[i].v))) {
    if (ENV_ASSIGN_RE.test(words[i].v)) changer = true;
    i++;
  }
  const w0 = words[i]?.v ?? '';
  if (CHANGER_WORD_RE.test(w0) || /^\$env:/i.test(w0)) changer = true;
  if (!GIT_RE.test(w0)) return { changer, git: null };
  i++;
  let cPath;
  while (i < words.length && words[i].v.startsWith('-')) {
    if (words[i].v === '-C') {
      cPath = words[i + 1]?.v ?? '';
      i += 2;
    } else i += words[i].v === '-c' ? 2 : 1;
  }
  const sub = words[i]?.v;
  if (CHANGER_GIT_RE.test(sub ?? '')) changer = true;
  return { changer, git: { sub, rest: words.slice(i + 1), cPath } };
}

function fileTitle(p) {
  const abs = p && absPath(p);
  if (!abs) return null;
  try {
    return firstLine(fs.readFileSync(abs, 'utf8'));
  } catch {
    return null;
  }
}

// 막을 이유(문구) 또는 null
function branchRuleProblem(cmd, tool) {
  const stripped = segmentsOf(stripData(cmd, tool).replace(/\d*>&\d/g, ' '), tool).map(gitOf);
  // git merge의 -m 값은 stripData가 지우므로 원문에서 읽는다
  const raw = segmentsOf(cmd, tool).map(gitOf);
  const commits = stripped.filter((g) => g.git?.sub === 'commit');
  const merges = raw.filter((g) => g.git?.sub === 'merge');
  if (!commits.length && !merges.length) return null;
  if (stripped.some((g) => g.changer)) return MSG_D_SAME_CMD;
  if (input.cwd && normPath(input.cwd) !== normPath(projectDir))
    return `작업 위치(${input.cwd})가 이 저장소(${projectDir})가 아니라서 커밋·병합을 막습니다(규칙 D, INFRA-13). 저장소 폴더에서 실행하세요.`;
  for (const g of [...commits, ...merges])
    if (g.git.cPath !== undefined && normPath(g.git.cPath) !== normPath(projectDir))
      return `git -C는 이 저장소 경로(${projectDir})만 됩니다(규칙 D, INFRA-13): ${g.git.cPath}`;
  const branch = currentBranch();
  for (const g of commits) {
    const r = g.git.rest;
    let file;
    for (let i = 0; i < r.length; i++) {
      if (r[i].v === '-F' || r[i].v === '--file') file = r[i + 1]?.v;
      else if (r[i].v.startsWith('--file=')) file = r[i].v.slice(7);
    }
    const title = fileTitle(file);
    if (title === null) continue; // 메시지 파일 문제는 규칙 C가 본다
    const p = branchProblems({ branch, title, unlocked: unlocked() });
    if (p.length) return p.join(' / ');
  }
  for (const g of merges) {
    const r = g.git.rest;
    let title = null;
    const targets = [];
    for (let i = 0; i < r.length; i++) {
      const v = r[i].v;
      if (v === '-F' || v === '--file') title = fileTitle(r[++i]?.v);
      else if (v.startsWith('--file=')) title = fileTitle(v.slice(7));
      else if (v === '-m' || v === '--message') title ??= firstLine(r[++i]?.v ?? '');
      else if (v.startsWith('--message=')) title ??= firstLine(v.slice(10));
      else if (/^-m./.test(v)) title ??= firstLine(v.slice(2));
      else if (!v.startsWith('-') && !/^[)}]+$/.test(v)) targets.push(v);
    }
    for (const target of targets) {
      const p = mergeProblems({ branch, target, title });
      if (p.length) return p.join(' / ');
    }
  }
  return null;
}

// [INFRA-11] 명령을 따옴표 밖의 ; & | 줄바꿈에서 조각으로 나누고, 조각을 낱말로 나눈다.
//   낱말 = { v: 따옴표·이스케이프를 푼 값, raw: 원문 }. Bash는 백슬래시 이스케이프, PowerShell은 아니다(경로 구분자)
function segmentsOf(s, tool) {
  const segs = [];
  let words = [];
  let v = '';
  let raw = '';
  let q = '';
  let has = false;
  const endWord = () => {
    if (has) words.push({ v, raw });
    v = raw = '';
    has = false;
  };
  const endSeg = () => {
    endWord();
    if (words.length) segs.push(words);
    words = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      raw += c;
      if (c === q) q = '';
      else if (q === '"' && c === '\\' && tool === 'Bash' && i + 1 < s.length) v += s[++i], (raw += s[i]);
      else v += c;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      raw += c;
      has = true;
    } else if (c === '\\' && tool === 'Bash' && i + 1 < s.length) {
      raw += c + s[i + 1];
      v += s[++i];
      has = true;
    } else if (/[;&|\n]/.test(c)) endSeg();
    else if (/\s/.test(c)) endWord();
    else {
      v += c;
      raw += c;
      has = true;
    }
  }
  endSeg();
  return segs;
}

// [INFRA-11] 규칙 C 판정. 막을 이유(문구) 또는 null
function commitProblem(cmd, tool) {
  // heredoc·here-string 본문 같은 데이터는 stripData로 지운다(메시지 내용을 명령에서 읽지 않으므로 지워도 판정은 그대로다 — -m·-F -는 내용과 상관없이 막는다)
  const text = stripData(cmd, tool).replace(/\d*>&\d/g, ' ');
  for (const words of segmentsOf(text, tool)) {
    let i = 0;
    let envPrefix = false;
    while (i < words.length && (SKIP_WORD_RE.test(words[i].v) || /^[({!]/.test(words[i].v) || ENV_ASSIGN_RE.test(words[i].v))) {
      if (ENV_ASSIGN_RE.test(words[i].v)) envPrefix = true;
      i++;
    }
    if (i >= words.length || !GIT_RE.test(words[i].v)) continue;
    i++;
    // git 전역 옵션: --no-pager·-P와 절대 경로 -C만 허용
    let badGlobal = false;
    while (i < words.length && words[i].v.startsWith('-')) {
      const o = words[i].v;
      if (o === '-C') {
        const p = words[i + 1];
        if (!p || UNSAFE_PATH_RE.test(p.raw) || !absPath(p.v)) badGlobal = true;
        i += 2;
      } else {
        if (o !== '--no-pager' && o !== '-P') badGlobal = true;
        i += o === '-c' ? 2 : 1;
      }
    }
    if (words[i]?.v !== 'commit') continue;
    i++;
    if (envPrefix || badGlobal) return MSG_COMMIT_SHAPE;
    let file;
    let count = 0;
    for (; i < words.length; i++) {
      const w = words[i];
      if (w.v === '-h' || w.v === '--help') return null;
      if (COMMIT_OK_FLAGS.has(w.v) || /^[)}]+$/.test(w.v)) continue;
      if (/^\d*>>?$/.test(w.v)) {
        i++; // 출력 리다이렉트와 그 대상
        continue;
      }
      if (w.v === '-F' || w.v === '--file') {
        file = words[++i];
        count++;
      } else if (w.v.startsWith('--file=')) {
        file = { v: w.v.slice(7), raw: w.raw.slice(w.raw.indexOf('=') + 1) };
        count++;
      } else return MSG_COMMIT_SHAPE;
    }
    if (count !== 1 || !file || file.v === '-' || UNSAFE_PATH_RE.test(file.raw)) return MSG_COMMIT_SHAPE;
    const abs = absPath(file.v);
    if (!abs) return MSG_COMMIT_SHAPE;
    const base = abs.split(/[\\/]/).pop();
    if (cmd.split(base).length - 1 > 1) return `${MSG_COMMIT_SHAPE} (메시지 파일 이름 ${base}이 명령에 두 번 이상 나옵니다)`;
    let buf;
    try {
      buf = fs.readFileSync(abs);
    } catch {
      return `메시지 파일을 읽을 수 없습니다(규칙 C): ${abs}`;
    }
    const problems = messageProblems(buf);
    if (problems.length) return `커밋 메시지 형식이 틀렸습니다(규칙 C, CLAUDE.md "커밋 메시지 형식"): ${problems.join(' / ')}`;
  }
  return null;
}

// 드라이브 문자로 시작하는 절대 경로(C:/…, C:\…), Git Bash 표기 /c/…. 그 밖(상대 경로, /tmp)은 undefined
function absPath(p) {
  if (/^[A-Za-z]:[\\/]/.test(p)) return p;
  const m = p.match(/^\/([A-Za-z])\/(.*)$/);
  return m ? `${m[1].toUpperCase()}:/${m[2]}` : undefined;
}

// [INFRA-3 → INFRA-5] 명령 안의 "데이터"를 지운다. 데이터 안의 '>'나 경로는 파일 쓰기가 아니다.
// (예: 커밋 메시지의 "<noreply@anthropic.com>"를 리다이렉트로 오해하던 오탐)
//
// INFRA-5: 데이터인지 "실행될 코드"인지 확실하지 않으면 지우지 않는다(지우지 않으면 검사 대상으로 남을 뿐이다).
//  - heredoc 본문을 셸이나 인터프리터가 소비하면 코드다 (bash <<EOF, node <<EOF, xargs, while read …)
//  - 따옴표 없는 heredoc이나 큰따옴표 안의 $( ), 백틱은 실행된다
//  - here-string을 파이프로 넘기거나 iex로 실행하면 코드다
// 이 검사로 못 막는 우회는 실행 후 검사(verify-tests.mjs)가 결과로 잡는다.
// (CONSUMER_RE, EXPANDS_RE는 파일 위쪽에 선언. 아래에 두면 초기화 전에 쓰여 오류가 난다)
function stripData(s, tool) {
  const lineBefore = (str, offset) => str.slice(str.lastIndexOf('\n', offset - 1) + 1, offset);

  if (tool === 'Bash') {
    // heredoc: <<'EOF' 표식 줄의 나머지(리다이렉트 등)는 남기고 본문만 지운다. <<<(here-string)는 heredoc이 아니다.
    s = s.replace(/(^|[^<])<<-?(?!<)[ \t]*(['"]?)([A-Za-z_]\w*)\2([^\n]*)\n([\s\S]*?)\n[ \t]*\3[ \t]*(?=\n|$)/g, (m, pre, q, tag, rest, body, offset) => {
      const line = lineBefore(s, offset) + pre + rest;
      if (CONSUMER_RE.test(line)) return m;
      if (!q && EXPANDS_RE.test(body)) return m;
      return `${pre}<<${tag}${rest}`;
    });
  }

  if (tool === 'PowerShell') {
    // here-string: @' ... '@ / @" ... "@
    s = s.replace(/@(['"])\r?\n([\s\S]*?)\r?\n\1@([^\n]*)/g, (m, q, body, rest, offset) => {
      const prefix = lineBefore(s, offset);
      if (rest.includes('|') || /\b(iex|Invoke-Expression|pwsh|powershell)\b|[&.]\s*$/i.test(prefix)) return m;
      if (q === '"' && /\$\(/.test(body)) return m;
      return `@HERE@${rest}`;
    });
  }

  // -m "..." / --message='...' 는 git commit/tag/merge의 메시지일 때만 데이터다 (git checkout -m 은 플래그라서 아님)
  if (/\bgit\s+(commit|tag|merge)\b/i.test(s)) {
    // PowerShell에서는 \" 가 이스케이프가 아니다 (우회 사례 14)
    const quoted = tool === 'PowerShell' ? `"[^"]*"|'[^']*'` : `"(?:[^"\\\\]|\\\\.)*"|'[^']*'`;
    s = s.replace(new RegExp(`(^|\\s)(-m|--message)(\\s+|=)(${quoted})`, 'g'), (m, pre, flag, sep, arg) =>
      arg.startsWith('"') && EXPANDS_RE.test(arg) ? m : `${pre}${flag} MSG`,
    );
  }
  return s;
}

// [INFRA-20] 여기까지 왔으면 허용. 진입 파일이 실행했을 때만 표지를 낸다(함수 선언 뒤 — 파일 끝까지 정상으로 읽혔다는 뜻)
if (NONCE) process.stdout.write(JSON.stringify(mark));
