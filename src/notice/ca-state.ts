// [SEC-7] stub
import type { WinStore } from '../ca/winstore.ts';
import type { Phase } from './sysproxy.ts';

export type CaState = { user: 'current' | 'old' | null; machine: boolean };
export type CaStore = Pick<WinStore, 'userRootThumbprints' | 'userRoot' | 'machineRootThumbprints'>;

export async function caRegistration(_store: CaStore, _caDir: string, _o: { machine: boolean }): Promise<CaState> {
  return { user: null, machine: false };
}
export function caNotices(_s: CaState, _phase: Phase): string[] {
  return [];
}
