import type { Seam, Tile, WorkState } from './types';

/** 并查集：按接缝求相连砖组 */
export function buildGroups(state: WorkState): {
  roots: Map<string, string>;
  groups: Map<string, string[]>;
} {
  const parent = new Map<string, string>();
  for (const t of state.tiles) parent.set(t.id, t.id);

  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = id;
    while (parent.get(cur) !== cur) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };

  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  for (const s of state.seams) union(s.a, s.b);

  const groups = new Map<string, string[]>();
  for (const t of state.tiles) {
    const r = find(t.id);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(t.id);
  }
  // 以 find 结果固化 roots
  const roots = new Map<string, string>();
  for (const t of state.tiles) roots.set(t.id, find(t.id));
  return { roots, groups };
}

export function groupIdsOf(state: WorkState, tileId: string): Set<string> {
  const { roots, groups } = buildGroups(state);
  const root = roots.get(tileId);
  if (root === undefined) return new Set([tileId]);
  return new Set(groups.get(root) ?? [tileId]);
}

export function groupHasLock(state: WorkState, ids: Set<string>): Tile | undefined {
  for (const t of state.tiles) {
    if (ids.has(t.id) && t.locked) return t;
  }
  return undefined;
}

export function seamsOfGroup(state: WorkState, ids: Set<string>): Seam[] {
  return state.seams.filter((s) => ids.has(s.a) && ids.has(s.b));
}
