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

/* ---------------- 局部湿洗 · 贴带计划存档 ---------------- */

export interface WashPlanData {
  /** 起洗点砖 id */
  startId: string | null;
  /** 怕水砖 id 列表 */
  fearIds: string[];
  /** 已确认贴带的接缝 id 列表 */
  taped: string[];
}

const WASH_KEY = 'tile-restoration-workbench-wash-v1';

export function saveWashPlan(data: WashPlanData): void {
  try {
    localStorage.setItem(WASH_KEY, JSON.stringify(data));
  } catch {
    /* 存储不可用时静默 */
  }
}

/**
 * 读取湿洗计划，并按当前图面状态清洗：
 * 起洗点/怕水砖必须仍是图上的砖，贴带确认必须对应仍存在的接缝；
 * 存档损坏或与图面对不上的条目直接丢弃。
 */
export function loadWashPlan(state: WorkState): WashPlanData | undefined {
  try {
    const raw = localStorage.getItem(WASH_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as WashPlanData;
    if (!parsed || !Array.isArray(parsed.fearIds) || !Array.isArray(parsed.taped)) {
      return undefined;
    }
    const tileIds = new Set(state.tiles.map((t) => t.id));
    const seamIds = new Set(state.seams.map((s) => s.id));
    const startId = typeof parsed.startId === 'string' && tileIds.has(parsed.startId)
      ? parsed.startId
      : null;
    const fearIds = [...new Set(parsed.fearIds)]
      .filter((id): id is string => typeof id === 'string' && tileIds.has(id) && id !== startId);
    const taped = [...new Set(parsed.taped)]
      .filter((id): id is string => typeof id === 'string' && seamIds.has(id));
    return { startId, fearIds, taped };
  } catch {
    return undefined;
  }
}

export function clearWashPlan(): void {
  try {
    localStorage.removeItem(WASH_KEY);
  } catch {
    /* ignore */
  }
}
