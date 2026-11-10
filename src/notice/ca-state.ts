// [SEC-7] sumun 루트 CA가 Windows 인증서 저장소에 등록돼 있는지(읽기만), 그리고 켤 때·끌 때 안내 줄.
// 사례·결정: docs/ai/sec7-cases.md(W1~W6, Q1~Q5). 등록은 sumun을 꺼도 남고, 등록된 동안 키가 새면 모든 사이트가 위조된다(sec-cases S11·S13).
//
// - CA를 만들지 않는다(W4): loadOrCreateCA를 부르지 않고 ca-cert.pem을 읽기만. 없거나 깨지면 "현재 CA 없음"으로 보고 옛 sumun CA만 찾는다.
// - 빠르게(Q4, W1): 사용자 Root의 키 이름(SHA-1) 목록을 먼저 읽는다. 현재 CA가 있으면 끝, 목록이 비면 끝. 아니면 Blob을 읽어 옛 sumun CA 모양을 찾는다.
// - 범위는 uninstall이 지우는 것과 같다(Q3): 현재 CA + sumunShape. 이름만 비슷한 인증서는 안내하지 않는다(status가 보여 준다).
// - 컴퓨터 Root는 machine: true일 때만(켤 때 — PowerShell이 느리다, Q5). uninstall로 지울 수 없으니 다른 문구.
import fs from 'node:fs';
import path from 'node:path';
import crypto, { X509Certificate } from 'node:crypto';
import type { WinStore } from '../ca/winstore.ts';
import { sumunShape } from '../ca/command.ts';
import type { Phase } from './sysproxy.ts';

export type CaState = { user: 'current' | 'old' | null; machine: boolean };
export type CaStore = Pick<WinStore, 'userRootThumbprints' | 'userRoot' | 'machineRootThumbprints'>;

// 현재 CA 인증서의 SHA-1(대문자). 파일이 없거나 인증서가 아니면 undefined. 폴더·파일을 만들지 않는다
function currentSha1(caDir: string): string | undefined {
  if (!path.isAbsolute(caDir)) return undefined; // LOCALAPPDATA가 없으면 index.ts가 빈 글자를 준다 — 현재 폴더의 파일을 읽지 않는다
  try {
    const x = new X509Certificate(fs.readFileSync(path.join(caDir, 'ca-cert.pem')));
    return crypto.createHash('sha1').update(x.raw).digest('hex').toUpperCase();
  } catch {
    return undefined;
  }
}

export async function caRegistration(store: CaStore, caDir: string, o: { machine: boolean }): Promise<CaState> {
  const cur = currentSha1(caDir);
  // 두 읽기를 함께 기다린다 — 한쪽이 먼저 실패해도 다른 쪽의 거부가 처리되지 않은 채 남지 않는다(구현 중 발견: unhandledRejection은 프로세스를 끝낸다)
  const machineP = o.machine && cur ? store.machineRootThumbprints().then((l) => l.includes(cur)) : Promise.resolve(false);
  const userP = (async (): Promise<CaState['user']> => {
    const thumbs = await store.userRootThumbprints();
    if (cur && thumbs.includes(cur)) return 'current';
    if (thumbs.length && (await store.userRoot()).some((c) => c.sha1 !== cur && sumunShape(c.der))) return 'old';
    return null;
  })();
  const [user, machine] = await Promise.all([userP, machineP]);
  return { user, machine };
}

export function caNotices(s: CaState, phase: Phase): string[] {
  if (phase === 'fail') return [];
  const lines: string[] = [];
  if (s.user === 'current')
    lines.push(
      phase === 'start'
        ? 'sumun: 루트 CA가 Windows(현재 사용자의 신뢰할 수 있는 루트)에 등록돼 있습니다 — 등록된 동안 개인키가 새면 이 사용자의 HTTPS가 위조될 수 있으니, 쓰지 않을 때는 npm run ca -- uninstall로 해제하세요.'
        : 'sumun: 루트 CA가 아직 Windows에 등록돼 있습니다(sumun을 꺼도 남습니다) — 쓰지 않으면 npm run ca -- uninstall로 해제하세요.',
    );
  if (s.user === 'old') lines.push('sumun: 옛 sumun 루트 CA가 Windows(현재 사용자의 신뢰할 수 있는 루트)에 남아 있습니다 — npm run ca -- uninstall로 지우세요.');
  if (s.machine && phase === 'start')
    lines.push('sumun: ⚠ 루트 CA가 Windows 컴퓨터 저장소(LocalMachine)에도 있습니다 — 이 PC의 모든 계정이 믿고, npm run ca -- uninstall로는 지울 수 없습니다. 관리자 권한으로 certlm.msc를 열어 직접 지우세요.');
  return lines;
}
