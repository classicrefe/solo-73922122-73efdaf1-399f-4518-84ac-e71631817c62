import type { WorkState } from './types';

/**
 * 局部湿洗 · 防水贴带规划
 *
 * 水路模型：
 * - 两块砖占相邻格位即共用一条边，水沿共边流动；空格断开水路。
 * - 没登记接缝的共边永远通水，也封不住（不可封共边）。
 * - 已登记的接缝可以贴防水带；确认贴带后该缝阻水。
 *
 * 规划目标：在起洗点与全部怕水砖之间，找出需要贴带的接缝集合，
 * 条数必须最少（最小割）；若怎么贴都隔不开，给出一条全由
 * 不可封共边连成的漏水路径。
 */

export interface WashSelection {
  /** 起洗点砖 id */
  startId: string | null;
  /** 怕水砖 id 列表 */
  fearIds: readonly string[];
}

export type WashPlan =
  | { status: 'idle' }
  | { status: 'isolated' }
  | { status: 'plan'; toTape: string[] }
  | { status: 'leak'; path: string[] };

/** 一对相邻砖之间的水路共边 */
export interface WaterEdge {
  u: string;
  v: string;
  /** 该共边上已登记的接缝 id；null 表示不可封共边 */
  seamId: string | null;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** 由当前格位推导全部共边（右、下两个方向各查一次，保证每对只出现一次） */
export function buildWaterEdges(state: WorkState): WaterEdge[] {
  const byCell = new Map<string, string>();
  for (const t of state.tiles) byCell.set(`${t.x},${t.y}`, t.id);
  const seamByPair = new Map<string, string>();
  for (const s of state.seams) seamByPair.set(pairKey(s.a, s.b), s.id);

  const edges: WaterEdge[] = [];
  for (const t of state.tiles) {
    const right = byCell.get(`${t.x + 1},${t.y}`);
    if (right) edges.push({ u: t.id, v: right, seamId: seamByPair.get(pairKey(t.id, right)) ?? null });
    const down = byCell.get(`${t.x},${t.y + 1}`);
    if (down) edges.push({ u: t.id, v: down, seamId: seamByPair.get(pairKey(t.id, down)) ?? null });
  }
  return edges;
}

const SINK = '§sink';

/**
 * 计算贴带方案。
 *
 * 把每块砖看作节点：不可封共边容量 ∞，未贴带接缝容量 1，
 * 已贴带接缝直接断开；全部怕水砖汇到超级汇点。最大流 = 最小割，
 * 即最少待贴接缝条数；若最大流 ≥ ∞ 说明存在全由不可封共边
 * 连成的漏水路径，怎么贴都隔不开。
 */
export function computeWashPlan(
  state: WorkState,
  sel: WashSelection,
  taped: ReadonlySet<string>,
): WashPlan {
  const tileIds = new Set(state.tiles.map((t) => t.id));
  const start = sel.startId && tileIds.has(sel.startId) ? sel.startId : null;
  const fears = sel.fearIds.filter((id) => tileIds.has(id) && id !== start);
  if (!start || fears.length === 0) return { status: 'idle' };

  const edges = buildWaterEdges(state);
  // 有限割只会由“未贴带接缝”组成，条数 ≤ 接缝总数，故取 ∞ = 接缝总数 + 1
  const INF = state.seams.length + 1;

  // 残余容量图（正向弧；反向弧随增广逐步建立）
  const cap = new Map<string, Map<string, number>>();
  const addCap = (from: string, to: string, c: number) => {
    let row = cap.get(from);
    if (!row) { row = new Map(); cap.set(from, row); }
    row.set(to, (row.get(to) ?? 0) + c);
  };
  for (const e of edges) {
    if (e.seamId && taped.has(e.seamId)) continue; // 已贴带：阻水
    const c = e.seamId ? 1 : INF;
    addCap(e.u, e.v, c);
    addCap(e.v, e.u, c);
  }
  for (const f of fears) addCap(f, SINK, INF);

  // Edmonds-Karp：BFS 找增广路，返回瓶颈值并写父指针
  const bfsAugment = (): { f: number; prev: Map<string, string> } => {
    const prev = new Map<string, string>();
    const flow = new Map<string, number>([[start, Infinity]]);
    const queue: string[] = [start];
    while (queue.length > 0) {
      const u = queue.shift()!;
      for (const [v, c] of cap.get(u) ?? []) {
        if (c <= 0 || v === start || prev.has(v)) continue;
        prev.set(v, u);
        flow.set(v, Math.min(flow.get(u)!, c));
        if (v === SINK) return { f: flow.get(v)!, prev };
        queue.push(v);
      }
    }
    return { f: 0, prev };
  };

  let maxflow = 0;
  for (;;) {
    const { f, prev } = bfsAugment();
    if (f === 0) break;
    maxflow += f;
    let v = SINK;
    while (v !== start) {
      const u = prev.get(v)!;
      cap.get(u)!.set(v, cap.get(u)!.get(v)! - f);
      addCap(v, u, 0); // 确保反向行存在
      cap.get(v)!.set(u, cap.get(v)!.get(u)! + f);
      v = u;
    }
    if (maxflow >= INF) break; // 已确认隔不开，无需继续
  }

  if (maxflow >= INF) {
    // 漏水路径：只走不可封共边（无登记接缝），从起洗点到最近的怕水砖
    const prev = new Map<string, string>();
    const queue: string[] = [start];
    let hit: string | null = null;
    while (queue.length > 0 && !hit) {
      const u = queue.shift()!;
      for (const e of edges) {
        if (e.seamId !== null) continue; // 可封的边不算漏水路径
        const v = e.u === u ? e.v : e.v === u ? e.u : null;
        if (!v || v === start || prev.has(v)) continue;
        prev.set(v, u);
        if (fears.includes(v)) { hit = v; break; }
        queue.push(v);
      }
    }
    const path: string[] = [];
    if (hit !== null) {
      let cur: string | undefined = hit;
      while (cur !== undefined) {
        path.unshift(cur);
        cur = cur === start ? undefined : prev.get(cur);
      }
    }
    return { status: 'leak', path: path.length > 0 ? path : [start] };
  }

  // 最小割：残余图中从起点可达的集合 R，跨越 R 内外的未贴带接缝即待贴集合
  const reach = new Set<string>([start]);
  const queue: string[] = [start];
  while (queue.length > 0) {
    const u = queue.shift()!;
    for (const [v, c] of cap.get(u) ?? []) {
      if (c <= 0 || v === SINK || reach.has(v)) continue;
      reach.add(v);
      queue.push(v);
    }
  }
  const cutSeams = new Set<string>();
  for (const e of edges) {
    if (!e.seamId || taped.has(e.seamId)) continue;
    if (reach.has(e.u) !== reach.has(e.v)) cutSeams.add(e.seamId);
  }
  // 按接缝登记顺序输出，保证结果稳定
  const toTape = state.seams.filter((s) => cutSeams.has(s.id)).map((s) => s.id);
  if (toTape.length === 0) return { status: 'isolated' };
  return { status: 'plan', toTape };
}

/**
 * 改图后复核贴带确认：
 * - 接缝被拆除 → 确认随之取消；
 * - 缝两侧任一块砖的格位或朝向发生变化（移动/转动/接缝落位/锁定落位）
 *   → 确认取消；之后即使恢复原位或接回原缝，也需要重新贴带确认。
 * 失败的图面编辑不会调用本函数（状态原样保留），确认自然全部保留。
 */
export function pruneTapedSeams(
  prev: WorkState,
  next: WorkState,
  taped: ReadonlySet<string>,
): Set<string> {
  const prevTiles = new Map(prev.tiles.map((t) => [t.id, t]));
  const nextTiles = new Map(next.tiles.map((t) => [t.id, t]));
  const nextSeams = new Map(next.seams.map((s) => [s.id, s]));
  const kept = new Set<string>();
  for (const id of taped) {
    const seam = nextSeams.get(id);
    if (!seam) continue; // 拆缝
    const disturbed = [seam.a, seam.b].some((tid) => {
      const before = prevTiles.get(tid);
      const after = nextTiles.get(tid);
      if (!before || !after) return true;
      return before.x !== after.x || before.y !== after.y || before.o !== after.o;
    });
    if (!disturbed) kept.add(id);
  }
  return kept;
}
