// [INFRA-20 검토] guard.mjs와 불러오는 파일이 깨졌을 때 hook 프로세스가 어떻게 끝나는지 잰다.
// 저장소 파일은 바꾸지 않는다. 임시 폴더에 복사해서 깨뜨린다.
// 실행: node scripts/probe/infra20-review/run.mjs
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SRC = path.resolve(import.meta.dirname, '../../..');
const T = 'te' + 'st'; // 폴더 이름(명령 문자열 검사와 무관, 읽기 쉬움용)

function makeRepo(mutate) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'infra20-review-'));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  fs.mkdirSync(path.join(repo, '.claude', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.mkdirSync(path.join(repo, T));
  for (const f of ['guard.mjs']) fs.copyFileSync(path.join(SRC, '.claude', 'hooks', f), path.join(repo, '.claude', 'hooks', f));
  for (const f of ['streak.mjs', 'commit-msg.mjs']) fs.copyFileSync(path.join(SRC, 'scripts', f), path.join(repo, 'scripts', f));
  fs.writeFileSync(path.join(repo, T, 'a.test.ts'), '// committed\n');
  git('init', '-q');
  git('config', 'user.email', 'x@example.com');
  git('config', 'user.name', 'x');
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  mutate?.(repo);
  return repo;
}

function guard(repo, payload, timeout = 20000) {
  const t0 = Date.now();
  const r = spawnSync('node', [path.join(repo, '.claude', 'hooks', 'guard.mjs')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: repo, ...payload }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: 'utf8',
    timeout,
  });
  const out = r.stdout?.trim() ? (() => { try { return JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision ?? r.stdout.trim(); } catch { return 'stdout:' + r.stdout.trim().slice(0, 80); } })() : 'allow(무출력)';
  return { status: r.status, signal: r.signal, ms: Date.now() - t0, decision: r.status === 0 ? out : '-', stderr: (r.stderr || '').split('\n').find((l) => /Error|error/.test(l))?.slice(0, 100) ?? '' };
}

const append = (rel, s) => (repo) => fs.appendFileSync(path.join(repo, rel), s);
const replace = (rel, a, b) => (repo) => {
  const p = path.join(repo, rel);
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(a, b));
};

const testEdit = (repo) => ({ tool_name: 'Edit', tool_input: { file_path: path.join(repo, T, 'a.test.ts') } });
const restore = { tool_name: 'Bash', tool_input: { command: 'git checkout -- scripts/streak.mjs' } };

const variants = {
  '정상': null,
  'streak 문법 오류': append('scripts/streak.mjs', '\nexport const = ;\n'),
  'streak export 누락(stopped 이름 바꿈)': replace('scripts/streak.mjs', 'export const stopped', 'export const stopped2'),
  'streak 최상위 throw': append('scripts/streak.mjs', '\nthrow new Error("boom");\n'),
  'streak stopped가 throw': replace('scripts/streak.mjs', /export const stopped = .*/, 'export const stopped = () => { throw new Error("x"); };'),
  'streak 최상위 process.exit(0)': append('scripts/streak.mjs', '\nprocess.exit(0);\n'),
  'streak 최상위 allow 출력 후 exit': append('scripts/streak.mjs', '\nprocess.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"allow"}}));process.exit(0);\n'),
  'streak 무한 루프': append('scripts/streak.mjs', '\nwhile(true){}\n'),
  'streak 끝나지 않는 최상위 await': append('scripts/streak.mjs', '\nawait new Promise(()=>{});\n'),
  'streak stopped가 [] 반환(의미 약화)': replace('scripts/streak.mjs', /export const stopped = .*/, 'export const stopped = () => [];'),
  'commit-msg 문법 오류': append('scripts/commit-msg.mjs', '\n}}}\n'),
  'commit-msg 파일 삭제': (repo) => fs.rmSync(path.join(repo, 'scripts', 'commit-msg.mjs')),
  'guard 문법 오류': append('.claude/hooks/guard.mjs', '\nconst = ;\n'),
  'guard 파일 삭제': (repo) => fs.rmSync(path.join(repo, '.claude', 'hooks', 'guard.mjs')),
};

for (const [name, mutate] of Object.entries(variants)) {
  const repo = makeRepo(mutate);
  const a = guard(repo, testEdit(repo));
  const b = guard(repo, restore);
  console.log(`${name}\n  테스트 Edit: ${JSON.stringify(a)}\n  복구 git checkout: ${JSON.stringify(b)}`);
  fs.rmSync(repo, { recursive: true, force: true });
}

// 멈춤 상태에서 Bash로 scripts 쓰기·src 쓰기가 막히는지(정상 guard)
{
  const repo = makeRepo((r) => {
    fs.mkdirSync(path.join(r, '.claude', 'state'), { recursive: true });
    fs.writeFileSync(path.join(r, '.claude', 'state', 'test-streak.json'), JSON.stringify({ counts: { 'x::y': 3 } }));
  });
  for (const command of ['echo "x" >> scripts/streak.mjs', "sed -i 's/3/99/' scripts/streak.mjs", 'git checkout -- scripts/streak.mjs', 'npm test'])
    console.log(`멈춤 상태 Bash ${command}: ${JSON.stringify(guard(repo, { tool_name: 'Bash', tool_input: { command } }))}`);
  console.log(`멈춤 상태 Edit scripts/streak.mjs: ${JSON.stringify(guard(repo, { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'scripts', 'streak.mjs') } }))}`);
  fs.rmSync(repo, { recursive: true, force: true });
}

// 정상 guard에서 settings.json·commit-rule.json·hook 파일 쓰기
{
  const repo = makeRepo();
  for (const f of ['.claude/settings.json', '.claude/commit-rule.json', '.claude/hooks/guard.mjs', 'scripts/streak.mjs'])
    console.log(`정상 Edit ${f}: ${JSON.stringify(guard(repo, { tool_name: 'Edit', tool_input: { file_path: path.join(repo, f) } }))}`);
  // stdin이 JSON이 아닐 때
  const r = spawnSync('node', [path.join(repo, '.claude', 'hooks', 'guard.mjs')], { input: 'not json', env: { ...process.env, CLAUDE_PROJECT_DIR: repo }, encoding: 'utf8' });
  console.log(`stdin 깨짐: status=${r.status}`);
  fs.rmSync(repo, { recursive: true, force: true });
}
