// [INFRA-1] UserPromptSubmit hook: 사용자가 메시지를 보낼 때 실행된다.
// Claude의 도구로는 이 hook을 실행시킬 수 없다. 그래서 "사용자만 할 수 있는 결정"을 여기에 둔다.
//
//  - "테스트 수정 허용" → 커밋된 테스트 수정을 30분간 허용
//  - "테스트 잠금"      → 즉시 다시 잠금
//  - 무엇이든 입력      → 연속 실패 카운터 초기화 (사용자가 보고를 받고 답했다는 뜻)
//
// [INFRA-22] 이 hook은 사람이 친 메시지뿐 아니라 작업 완료 알림·하위 에이전트 보고 같은 자동 턴에도 실행된다
// (입력에 출처 필드가 없다 — docs/ai/infra22-cases.md W1~W4). 자동 턴의 내용은 Claude가 정할 수 있으므로
// 자동 턴에서는 위 결정을 하나도 하지 않는다.
//  - 자동 턴 = prompt가 문자열이 아님, 또는 어느 줄이든 (앞 공백·폭 없는 문자를 뗀 뒤) <task-notification / <agent-message 로 시작
//    (대소문자 무시). 사람 글이 섞여 있어도 전체를 자동으로 본다(Q1·Q2 — 애매하면 결정하지 않는 쪽).
//  - 자동 턴인데 키워드가 있거나 셈이 남아 있으면, 건너뛰었다고 Claude에게 알린다(Q3).
//  - 사람 입력은 NFC로 맞추고 폭 없는 문자를 뺀 뒤 판정한다(Q7).
//  - 한계: 알려진 태그만 자동으로 안다. 평문 예약 작업·모르는 자동 턴은 사람으로 판정된다(L1·L2).
//
// [INFRA-25] 사람 입력의 판정(docs/ai/infra25-cases.md, 결정 R1~R11 — 추천대로):
//  - 해제는 메시지 전체가 명령 하나일 때만(R1): 앞뒤 공백을 떼고 끝의 . ! 。 하나를 뗀 글이 "테스트 수정 허용"(글자 사이 공백 0개 이상, R2·R3).
//    미래·부정·질문·인용·붙여 넣은 글 속의 키워드로는 해제하지 않는다(H1~H24).
//  - 잠금은 들어 있기만 해도 잠그고, 해제보다 먼저 본다(R4 — 좁히는 쪽).
//  - 키워드가 있는데 해제로 인정하지 않으면 Claude 안내 + 사용자 화면(systemMessage)에 알린다. 허용·잠금 때도 사용자 화면에 알린다(R5).
//  - 허용 파일에 출처(시각·원문 앞 200자·session_id·prompt_id)를 남기고, 해제·잠금·인정하지 않은 근접 사례를 기록 파일에 덧붙인다(R7).
//    guard·commit-check는 until만 읽는다.
//  - 연속 실패 셈 초기화는 그대로 — 사람 메시지면 내용과 상관없이(R11).
//
// [INFRA-26b] "설정 수정 허용"(단독) → 장치 파일 수정 30분(settings-unlocked.json — guard-core가 읽음), "설정 잠금" → 다시 잠금.
//  판정은 테스트 허용과 같고 상태 파일은 따로다(docs/ai/infra26b-cases.md V42·V43).
import fs from 'node:fs';
import path from 'node:path';

const UNLOCK_MINUTES = 30;
const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const stateDir = path.join(projectDir, '.claude', 'state');
const unlockPath = path.join(stateDir, 'tests-unlocked.json');
const streakPath = path.join(stateDir, 'test-streak.json');
const logPath = path.join(stateDir, 'tests-unlock-log.jsonl');
const PROMPT_KEEP = 200;

const ch = (...codes) => codes.map((c) => String.fromCharCode(c)).join('');
// 폭 없는 문자: ZWSP, ZWNJ, ZWJ, WORD JOINER, BOM
const INVISIBLE = new RegExp(`[${ch(0x200b, 0x200c, 0x200d, 0x2060, 0xfeff)}]`, 'g');
// 줄 나눔: CRLF, LF, CR, NEL, LINE/PARAGRAPH SEPARATOR
const LINE_BREAK = new RegExp(`\\r\\n|[\\n\\r${ch(0x85, 0x2028, 0x2029)}]`);
const AUTO_TAG = /^<\s*(?:task-notification|agent-message)(?=[\s>/]|$)/i;
const UNLOCK_RE = /테스트\s*수정\s*허용/;
const LOCK_RE = /테스트\s*잠금/;
const UNLOCK_COMMAND = /^테스트\s*수정\s*허용$/;
const END_MARK = /[.!。]$/;
// [INFRA-26b] 장치 파일(설정·hook·실행기·git 설정) 수정 허용 — 테스트 허용과 따로(V42), 판정 규칙은 같다(V43)
const settingsPath = path.join(stateDir, 'settings-unlocked.json');
const S_UNLOCK_RE = /설정\s*수정\s*허용/;
const S_LOCK_RE = /설정\s*잠금/;
const S_UNLOCK_COMMAND = /^설정\s*수정\s*허용$/;

// 메시지 전체가 해제 명령 하나인가(R1·R3): 앞뒤 공백을 떼고 끝 부호 하나만 허용
function isCommand(t, re) {
  const s = t.trim();
  return re.test(s.replace(END_MARK, '').trimEnd()) || re.test(s);
}
const isUnlockCommand = (t) => isCommand(t, UNLOCK_COMMAND);

function isAutomatic(prompt) {
  if (typeof prompt !== 'string') return true;
  return prompt.split(LINE_BREAK).some((line) => AUTO_TAG.test(line.replace(INVISIBLE, '').trimStart()));
}

let input = {};
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  input = {};
}
const prompt = input?.prompt;
const automatic = isAutomatic(prompt);
const text = typeof prompt === 'string' ? prompt.normalize('NFC').replace(INVISIBLE, '') : '';
const notes = [];
const shown = []; // 사용자 화면에 보일 줄(systemMessage)
fs.mkdirSync(stateDir, { recursive: true });

function streakCounts() {
  if (!fs.existsSync(streakPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(streakPath, 'utf8')).counts ?? {};
  } catch {
    return {};
  }
}

if (automatic) {
  const keyword = UNLOCK_RE.test(text) || LOCK_RE.test(text) || S_UNLOCK_RE.test(text) || S_LOCK_RE.test(text);
  if (keyword || Object.keys(streakCounts()).length) {
    notes.push('[hook] 사람이 친 메시지가 아닌 자동 턴(작업 알림·하위 에이전트 보고 등)이라 테스트 수정 허용·잠금·연속 실패 카운터 초기화를 하지 않았습니다. 사용자 결정이 필요하면 사용자에게 채팅으로 직접 입력해 달라고 하세요.');
  }
} else {
  const now = Date.now();
  const origin = { at: now, prompt: text.trim().slice(0, PROMPT_KEEP), session_id: input?.session_id ?? null, prompt_id: input?.prompt_id ?? null };
  const log = (kind) => {
    try {
      fs.appendFileSync(logPath, `${JSON.stringify({ kind, ...origin })}\n`);
    } catch {}
  };
  if (LOCK_RE.test(text)) {
    fs.rmSync(unlockPath, { force: true });
    log('lock');
    notes.push('[hook] 테스트 수정이 다시 잠겼습니다.');
    shown.push('[sumun hook] 테스트 수정이 잠겼습니다.');
  } else if (isUnlockCommand(text)) {
    fs.writeFileSync(unlockPath, JSON.stringify({ until: now + UNLOCK_MINUTES * 60_000, ...origin }));
    log('unlock');
    notes.push(`[hook] 사용자가 커밋된 테스트 수정을 ${UNLOCK_MINUTES}분간 허용했습니다. 수정한 테스트와 이유를 커밋 메시지에 남기세요.`);
    shown.push(`[sumun hook] 테스트 수정을 ${UNLOCK_MINUTES}분간 허용했습니다. 원치 않으면 "테스트 잠금"을 보내세요.`);
  } else if (UNLOCK_RE.test(text)) {
    log('ignored');
    notes.push('[hook] 메시지에 "테스트 수정 허용"이 들어 있지만 메시지 전체가 그 명령이 아니어서 테스트 수정을 허용하지 않았습니다. 허용이 필요하면 사용자에게 "테스트 수정 허용"만 따로 보내 달라고 하세요.');
    shown.push('[sumun hook] 테스트 수정을 허용하지 않았습니다 — 허용하려면 "테스트 수정 허용"만 따로 보내세요.');
  }

  // [INFRA-26b] 설정 수정 허용·잠금(잠금이 먼저)
  if (S_LOCK_RE.test(text)) {
    fs.rmSync(settingsPath, { force: true });
    log('settings-lock');
    notes.push('[hook] 장치 파일(설정·hook·실행기) 수정이 다시 잠겼습니다.');
    shown.push('[sumun hook] 설정 수정이 잠겼습니다.');
  } else if (isCommand(text, S_UNLOCK_COMMAND)) {
    fs.writeFileSync(settingsPath, JSON.stringify({ until: now + UNLOCK_MINUTES * 60_000, ...origin }));
    log('settings-unlock');
    notes.push(`[hook] 사용자가 장치 파일(설정·hook·실행기·git 설정) 수정을 ${UNLOCK_MINUTES}분간 허용했습니다. 바꾼 파일과 이유를 커밋 메시지에 남기세요.`);
    shown.push(`[sumun hook] 설정 수정을 ${UNLOCK_MINUTES}분간 허용했습니다. 원치 않으면 "설정 잠금"을 보내세요.`);
  } else if (S_UNLOCK_RE.test(text)) {
    log('settings-ignored');
    notes.push('[hook] 메시지에 "설정 수정 허용"이 들어 있지만 메시지 전체가 그 명령이 아니어서 허용하지 않았습니다. 필요하면 사용자에게 "설정 수정 허용"만 따로 보내 달라고 하세요.');
    shown.push('[sumun hook] 설정 수정을 허용하지 않았습니다 — 허용하려면 "설정 수정 허용"만 따로 보내세요.');
  }

  if (fs.existsSync(streakPath)) {
    const { counts = {} } = JSON.parse(fs.readFileSync(streakPath, 'utf8'));
    if (Object.keys(counts).length) {
      fs.writeFileSync(streakPath, JSON.stringify({ counts: {} }, null, 2));
      notes.push('[hook] 연속 실패 카운터를 초기화했습니다.');
    }
  }
}

if (notes.length) {
  const out = { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: notes.join('\n') } };
  if (shown.length) out.systemMessage = shown.join('\n');
  process.stdout.write(JSON.stringify(out));
}
