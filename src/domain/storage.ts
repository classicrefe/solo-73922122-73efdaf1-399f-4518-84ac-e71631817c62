import type { WorkState } from './types';

const KEY = 'tile-restoration-workbench-v1';

export function saveState(state: WorkState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* 存储不可用时静默：不影响演示 */
  }
}

export function loadState(): WorkState | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as WorkState;
    if (!parsed || !Array.isArray(parsed.tiles) || !Array.isArray(parsed.seams) || !parsed.seq) {
      return undefined;
    }
    // 基本字段校验，损坏存档直接弃用
    for (const t of parsed.tiles) {
      if (typeof t.id !== 'string' || typeof t.number !== 'string'
        || !Number.isInteger(t.x) || !Number.isInteger(t.y)
        || ![0, 1, 2, 3].includes(t.o) || typeof t.locked !== 'boolean') {
        return undefined;
      }
    }
    for (const sm of parsed.seams) {
      if (typeof sm.a !== 'string' || typeof sm.b !== 'string'
        || ![0, 1, 2, 3].includes(sm.ea) || ![0, 1, 2, 3].includes(sm.eb)) {
        return undefined;
      }
    }
    return parsed;
  } catch {
    return undefined;
  }
}

export function clearSavedState(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
