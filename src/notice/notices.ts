// [SEC-7] stub
import type { Run } from '../ca/winstore.ts';
import type { CaStore } from './ca-state.ts';
import type { Phase } from './sysproxy.ts';

export async function collectNotices(_o: { run: Run; store: CaStore; caDir: string; port: number; phase: Phase; timeoutMs: number }): Promise<string[]> {
  return [];
}
