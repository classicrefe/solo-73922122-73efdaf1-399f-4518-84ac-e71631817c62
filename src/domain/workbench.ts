import {
  GRID_COLS,
  GRID_ROWS,
  type EdgeIndex,
  type OpResult,
  type Orientation,
  type Tile,
  type WorkState,
} from './types';
import {
  mapGroupCell,
  mateCell,
  orientationDelta,
  solveMateOrientation,
} from './geometry';
import { buildGroups, groupHasLock, groupIdsOf } from './groups';

export function createInitialState(): WorkState {
  return { tiles: [], seams: [], seq: { tile: 0, seam: 0 } };
}

export function getTile(state: WorkState, id: string): Tile | undefined {
  return state.tiles.find((t) => t.id === id);
}

export function findTileByNumber(state: WorkState, number: string): Tile | undefined {
  const n = number.trim();
  return state.tiles.find((t) => t.number === n);
}

/** 格位是否在方格图范围内 */
export function inBounds(x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y)
    && x >= 0 && y >= 0 && x < GRID_COLS && y < GRID_ROWS;
}

/** 找到第一个空格（行优先），用于登记新砖 */
export function firstFreeCell(state: WorkState): { x: number; y: number } | undefined {
  const occupied = new Set(state.tiles.map((t) => `${t.x},${t.y}`));
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let x = 0; x < GRID_COLS; x++) {
      if (!occupied.has(`${x},${y}`)) return { x, y };
    }
  }
  return undefined;
}

function cloneState(state: WorkState): WorkState {
  return {
    tiles: state.tiles.map((t) => ({ ...t })),
    seams: state.seams.map((s) => ({ ...s })),
    seq: { ...state.seq },
  };
}

function fail(state: WorkState, error: string): OpResult {
  // 失败时原样返回同一引用，界面据此保留原图与全部记录
  return { ok: false, state, error };
}

/** 登记砖号：校验非空/唯一，放到第一个空格 */
export function registerTile(state: WorkState, rawNumber: string): OpResult {
  const number = rawNumber.trim();
  if (!number) return fail(state, '砖号不能为空。');
  if (findTileByNumber(state, number)) {
    return fail(state, `砖号“${number}”已经登记过，不能重复登记；原图与记录未改动。`);
  }
  const cell = firstFreeCell(state);
  if (!cell) return fail(state, '方格图已无空格，无法登记新砖。');

  const next = cloneState(state);
  next.seq.tile += 1;
  const tile: Tile = {
    id: `t${next.seq.tile}`,
    number,
    x: cell.x,
    y: cell.y,
    o: 0,
    locked: false,
  };
  next.tiles.push(tile);
  return {
    ok: true,
    state: next,
    message: `已登记砖号 ${number}，暂放格位 (${cell.x}, ${cell.y})。可拖动成组或选边接缝。`,
  };
}

/** 仅供演示/测试：在指定格位放砖 */
export function addTileAt(
  state: WorkState,
  number: string,
  x: number,
  y: number,
  o: Orientation = 0,
  locked = false,
): OpResult {
  const n = number.trim();
  if (!n) return fail(state, '砖号不能为空。');
  if (findTileByNumber(state, n)) return fail(state, `砖号“${n}”已存在。`);
  if (!inBounds(x, y)) return fail(state, `格位 (${x}, ${y}) 超出方格图范围。`);
  if (state.tiles.some((t) => t.x === x && t.y === y)) {
    return fail(state, `格位 (${x}, ${y}) 已被占用。`);
  }
  const next = cloneState(state);
  next.seq.tile += 1;
  next.tiles.push({ id: `t${next.seq.tile}`, number: n, x, y, o, locked });
  return { ok: true, state: next, message: `已放置砖 ${n}` };
}

interface Pose {
  x: number;
  y: number;
  o: Orientation;
}

/** 计算某砖作为活动砖、与锚砖接缝时应达到的位姿 */
function expectedMatePose(anchor: Tile, ea: EdgeIndex, moverEdge: EdgeIndex): Pose {
  const o = solveMateOrientation(ea, anchor.o, moverEdge);
  const c = mateCell(anchor.x, anchor.y, ea, anchor.o);
  return { x: c.x, y: c.y, o };
}

/** 检查给定位姿表是否造成格位重叠，返回冲突的两块砖 id */
export function findOverlapPair(
  state: WorkState,
  poses: Map<string, Pose>,
): [string, string] | undefined {
  const byCell = new Map<string, string>();
  for (const t of state.tiles) {
    const p = poses.get(t.id) ?? t;
    const key = `${p.x},${p.y}`;
    const prev = byCell.get(key);
    if (prev !== undefined) return [prev, t.id];
    byCell.set(key, t.id);
  }
  return undefined;
}

/** 检查给定位姿表是否造成格位重叠，返回可读原因 */
export function checkOverlap(
  state: WorkState,
  poses: Map<string, Pose>,
): string | undefined {
  const pair = findOverlapPair(state, poses);
  if (!pair) return undefined;
  const a = getTile(state, pair[0])!;
  const b = getTile(state, pair[1])!;
  const pa = poses.get(a.id) ?? a;
  return `砖 ${a.number} 与砖 ${b.number} 叠在同一格位 (${pa.x}, ${pa.y})`;
}

/** 检查位姿表是否越界 */
function checkBounds(poses: Map<string, Pose>, tiles: Tile[]): string | undefined {
  for (const t of tiles) {
    const p = poses.get(t.id) ?? t;
    if (!inBounds(p.x, p.y)) {
      return `移动后砖 ${t.number} 到达 (${p.x}, ${p.y})，超出方格图 0..${GRID_COLS - 1} 列、0..${GRID_ROWS - 1} 行范围`;
    }
  }
  return undefined;
}

export interface SeamChoice {
  aId: string;
  ea: EdgeIndex;
  bId: string;
  eb: EdgeIndex;
}

/**
 * 登记一条新接缝。
 *
 * 规则：
 * - 两块砖不能相同；同一条边对不能重复；同组内新缝必须与既有约束一致。
 * - 两个相连组中，含锁定砖的组不动；两组都锁定时现状必须已吻合，否则冲突。
 * - 两组都未锁定时，先选边所在的组（A 组）留在原位，移动 B 组。
 * - 移动只允许整组平移 + 90° 倍数转向。
 * - 接缝后若同组砖叠格（或与任何砖叠格/越界），拒绝并保留原状态。
 */
export function addSeam(state: WorkState, choice: SeamChoice): OpResult {
  const { aId, ea, bId, eb } = choice;
  const A = getTile(state, aId);
  const B = getTile(state, bId);
  if (!A || !B) return fail(state, '所选砖不存在，无法接缝。');
  if (aId === bId) return fail(state, `砖 ${A.number} 不能与自身接缝，请选择另一块砖的边。`);

  // 重复接缝（含反向选择顺序）
  const dup = state.seams.find(
    (s) =>
      (s.a === aId && s.ea === ea && s.b === bId && s.eb === eb)
      || (s.a === bId && s.ea === eb && s.b === aId && s.eb === ea),
  );
  if (dup) {
    return fail(state, `这两条边已登记为接缝 ${dup.id.replace('s', 'J')}，无需重复登记；原图与记录未改动。`);
  }

  // 同一条砖边只能与一条缝相贴（单位方格的整条边）
  const edgeBusy = (id: string, edge: EdgeIndex) =>
    state.seams.find(
      (s) => (s.a === id && s.ea === edge) || (s.b === id && s.eb === edge),
    );
  const busyA = edgeBusy(aId, ea);
  if (busyA) {
    const otherId = busyA.a === aId ? busyA.b : busyA.a;
    const other = getTile(state, otherId);
    return fail(
      state,
      `接缝冲突：砖 ${A.number} 的${['上边', '右边', '下边', '左边'][ea]}`
      + `已在接缝 J${busyA.no} 中与砖 ${other?.number ?? '?'} 相贴，一条边不能同时接两条缝。原图与记录未改动。`,
    );
  }
  const busyB = edgeBusy(bId, eb);
  if (busyB) {
    const otherId = busyB.a === bId ? busyB.b : busyB.a;
    const other = getTile(state, otherId);
    return fail(
      state,
      `接缝冲突：砖 ${B.number} 的${['上边', '右边', '下边', '左边'][eb]}`
      + `已在接缝 J${busyB.no} 中与砖 ${other?.number ?? '?'} 相贴，一条边不能同时接两条缝。原图与记录未改动。`,
    );
  }

  const { roots } = buildGroups(state);
  const sameGroup = roots.get(aId) === roots.get(bId);

  // 同组内加缝：必须与既有接缝确定的相对位姿完全一致，否则就是接缝冲突
  if (sameGroup) {
    const expected = expectedMatePose(A, ea, eb);
    if (B.x === expected.x && B.y === expected.y && B.o === expected.o) {
      // 几何一致但此前没有这条缝（理论上方格相邻时边对唯一），允许补登记
      return appendSeam(state, choice, '两条边与该组既有接缝关系一致，已补登接缝。');
    }
    return fail(
      state,
      `接缝冲突：砖 ${A.number} 的该边与砖 ${B.number} 所选边无法在当前组内同时贴合`
      + `（按现有接缝推算，砖 ${B.number} 应在 (${expected.x}, ${expected.y})、`
      + `朝向 ${expected.o * 90}°，实际为 (${B.x}, ${B.y})、朝向 ${B.o * 90}°）。原图与记录未改动。`,
    );
  }

  const idsA = groupIdsOf(state, aId);
  const idsB = groupIdsOf(state, bId);
  const lockA = groupHasLock(state, idsA);
  const lockB = groupHasLock(state, idsB);

  // 两组都锁定：谁都不能动，现状必须已经吻合
  if (lockA && lockB) {
    const expected = expectedMatePose(A, ea, eb);
    if (B.x !== expected.x || B.y !== expected.y || B.o !== expected.o) {
      return fail(
        state,
        `锁定冲突：两组分别含现场锁定砖 ${lockA.number}、${lockB.number}，砖位与朝向均受保护。`
        + `按所选边，砖 ${B.number} 需在 (${expected.x}, ${expected.y})、朝向 ${expected.o * 90}° 才能贴合，`
        + `现状为 (${B.x}, ${B.y})、朝向 ${B.o * 90}°。请先调整选择或解锁。原图与记录未改动。`,
      );
    }
    return appendSeam(state, choice, '两组均已锁定且所选两边恰好吻合，接缝已登记（未移动任何砖）。');
  }

  // 决定锚组（不动）与活动组
  let anchor: Tile;
  let anchorEdge: EdgeIndex;
  let moverPivot: Tile;
  let moverEdge: EdgeIndex;
  let moverIds: Set<string>;
  let anchorLock: Tile | undefined;

  if (lockA) {
    // A 组锁定，B 组移动
    anchor = A; anchorEdge = ea;
    moverPivot = B; moverEdge = eb; moverIds = idsB; anchorLock = lockA;
  } else if (lockB) {
    // B 组锁定，A 组移动（反向求解）
    anchor = B; anchorEdge = eb;
    moverPivot = A; moverEdge = ea; moverIds = idsA; anchorLock = lockB;
  } else {
    // 两组都未锁定：先选的 A 组留在原位，B 组移动
    anchor = A; anchorEdge = ea;
    moverPivot = B; moverEdge = eb; moverIds = idsB;
  }

  const target = expectedMatePose(anchor, anchorEdge, moverEdge);
  const d = orientationDelta(moverPivot.o, target.o);

  const poses = new Map<string, Pose>();
  for (const id of moverIds) {
    const t = getTile(state, id)!;
    const c = mapGroupCell(
      t.x, t.y,
      moverPivot.x, moverPivot.y,
      d,
      target.x, target.y,
    );
    poses.set(id, { x: c.x, y: c.y, o: (((t.o + d) % 4) as Orientation) });
  }

  // 越界检查
  const moverTiles = state.tiles.filter((t) => moverIds.has(t.id));
  const oob = checkBounds(poses, moverTiles);
  if (oob) return fail(state, `${oob}，接缝已取消；原图与记录未改动。`);

  // 叠格检查（活动组新位姿 vs 全表；与锚组相叠即“同组砖叠格”）
  const allPoses = new Map<string, Pose>();
  for (const t of state.tiles) allPoses.set(t.id, poses.get(t.id) ?? { x: t.x, y: t.y, o: t.o });
  const overlapText = checkOverlap(state, allPoses);
  if (overlapText) {
    const pair = findOverlapPair(state, allPoses)!;
    // 即将通过新缝合并的两个组之间相叠 => 同组砖叠格
    const betweenJoiningGroups =
      (idsA.has(pair[0]) && idsB.has(pair[1])) || (idsA.has(pair[1]) && idsB.has(pair[0]));
    if (betweenJoiningGroups) {
      return fail(state, `同组砖叠格：接此缝后 ${overlapText}。接缝已取消，原图与记录未改动。`);
    }
    return fail(state, `叠格冲突：${overlapText}。接缝已取消，原图与记录未改动。`);
  }

  // 提交：整体应用活动组位姿并追加接缝
  const next = cloneState(state);
  next.seq.seam += 1;
  for (const t of next.tiles) {
    const p = poses.get(t.id);
    if (p) {
      t.x = p.x;
      t.y = p.y;
      t.o = p.o;
    }
  }
  next.seams.push({
    id: `s${next.seq.seam}`,
    no: next.seq.seam,
    a: aId,
    ea,
    b: bId,
    eb,
  });

  const moverNumbers = moverTiles.map((t) => t.number).join('、');
  const parts: string[] = [];
  parts.push(`接缝 J${next.seq.seam} 已登记（砖 ${A.number} 与砖 ${B.number} 所选两边相贴）`);
  if (d !== 0) parts.push(`砖 ${moverNumbers} 整组顺时针转向 ${d * 90}°`);
  parts.push('整组平移接合');
  if (anchorLock) parts.push(`锁定砖 ${anchorLock.number} 的格位与朝向保持不变`);
  else if (!lockA && !lockB) parts.push(`先选的砖 ${A.number} 所在组留在原位`);
  return { ok: true, state: next, message: `${parts.join('，')}。` };
}

function appendSeam(state: WorkState, choice: SeamChoice, prefix: string): OpResult {
  const next = cloneState(state);
  next.seq.seam += 1;
  next.seams.push({
    id: `s${next.seq.seam}`,
    no: next.seq.seam,
    a: choice.aId,
    ea: choice.ea,
    b: choice.bId,
    eb: choice.eb,
  });
  return { ok: true, state: next, message: `${prefix} 编号 J${next.seq.seam}。` };
}

/** 拆缝：只删除接缝记录，所有砖留在原位；其余接缝继续决定砖组 */
export function removeSeam(state: WorkState, seamId: string): OpResult {
  const seam = state.seams.find((s) => s.id === seamId);
  if (!seam) return fail(state, '接缝记录不存在，可能已被拆除。');
  const next = cloneState(state);
  next.seams = next.seams.filter((s) => s.id !== seamId);
  const A = getTile(state, seam.a);
  const B = getTile(state, seam.b);
  return {
    ok: true,
    state: next,
    message: `接缝 J${seam.no}（砖 ${A?.number ?? '?'} 与砖 ${B?.number ?? '?'}）已拆除，砖体保持原位；仍由其他接缝相连的砖继续成组。`,
  };
}

/**
 * 用现场核实的格位与朝向锁定一块砖。
 * - 若同组已有其他锁定砖：整组位姿已固定，填报必须与推算位姿一致，否则锁定冲突。
 * - 否则把整组刚性平移/转向，使该砖到达核实位姿，然后锁定。
 */
export function lockTile(
  state: WorkState,
  tileId: string,
  x: number,
  y: number,
  o: Orientation,
): OpResult {
  const tile = getTile(state, tileId);
  if (!tile) return fail(state, '所选砖不存在。');
  if (!Number.isInteger(x) || !Number.isInteger(y) || !inBounds(x, y)) {
    return fail(state, `锁定冲突：格位必须是方格图内的整数坐标（列 0..${GRID_COLS - 1}，行 0..${GRID_ROWS - 1}）。原图与记录未改动。`);
  }
  if (![0, 1, 2, 3].includes(o)) {
    return fail(state, '锁定冲突：朝向只能是 0°、90°、180°、270°。原图与记录未改动。');
  }

  const ids = groupIdsOf(state, tileId);
  const otherLock = state.tiles.find((t) => ids.has(t.id) && t.locked && t.id !== tileId);

  if (otherLock) {
    if (tile.x === x && tile.y === y && tile.o === o) {
      if (tile.locked) {
        return { ok: true, state, message: `砖 ${tile.number} 的锁定信息与组内锁定砖 ${otherLock.number} 一致。` };
      }
      const next = cloneState(state);
      const tt = next.tiles.find((t) => t.id === tileId)!;
      tt.locked = true;
      return { ok: true, state: next, message: `砖 ${tile.number} 填报位姿与组内锁定砖 ${otherLock.number} 相容，已一同锁定。` };
    }
    return fail(
      state,
      `锁定冲突：砖 ${tile.number} 所在组已被锁定砖 ${otherLock.number}（格位 ${otherLock.x}, ${otherLock.y}，`
      + `朝向 ${otherLock.o * 90}°）固定。按接缝关系，砖 ${tile.number} 应在 (${tile.x}, ${tile.y})、`
      + `朝向 ${tile.o * 90}°；现场填报为 (${x}, ${y})、朝向 ${o * 90}°。原图与记录未改动。`,
    );
  }

  // 无其他锁：整组刚性落到核实位姿
  const d = orientationDelta(tile.o, o);
  const poses = new Map<string, Pose>();
  for (const id of ids) {
    const t = getTile(state, id)!;
    const c = mapGroupCell(t.x, t.y, tile.x, tile.y, d, x, y);
    poses.set(id, { x: c.x, y: c.y, o: (((t.o + d) % 4) as Orientation) });
  }

  const groupTiles = state.tiles.filter((t) => ids.has(t.id));
  const oob = checkBounds(poses, groupTiles);
  if (oob) return fail(state, `锁定冲突：${oob}，无法移到现场核实格位。原图与记录未改动。`);

  const allPoses = new Map<string, Pose>();
  for (const t of state.tiles) allPoses.set(t.id, poses.get(t.id) ?? { x: t.x, y: t.y, o: t.o });
  const overlap = checkOverlap(state, allPoses);
  if (overlap) return fail(state, `锁定冲突：移动该砖组会导致 ${overlap}。原图与记录未改动。`);

  const next = cloneState(state);
  for (const t of next.tiles) {
    const p = poses.get(t.id);
    if (p) {
      t.x = p.x;
      t.y = p.y;
      t.o = p.o;
    }
    if (t.id === tileId) t.locked = true;
  }
  const members = groupTiles.map((t) => t.number).join('、');
  const moves: string[] = [`砖 ${tile.number} 已锁定于 (${x}, ${y})、朝向 ${o * 90}°`];
  if (ids.size > 1) moves.push(`相连砖 ${members} 作为整组刚性落位`);
  if (d !== 0) moves.push(`整组转向 ${d * 90}°`);
  return { ok: true, state: next, message: `${moves.join('，')}；此后接新缝将保住该锁定砖。` };
}

export function unlockTile(state: WorkState, tileId: string): OpResult {
  const tile = getTile(state, tileId);
  if (!tile) return fail(state, '所选砖不存在。');
  if (!tile.locked) return { ok: true, state, message: `砖 ${tile.number} 本来就未锁定。` };
  const next = cloneState(state);
  next.tiles.find((t) => t.id === tileId)!.locked = false;
  return { ok: true, state: next, message: `砖 ${tile.number} 已解锁，格位与朝向保持不变；同组其他锁定砖仍受保护。` };
}

/** 整组平移（拖动 / 方向按钮）。组内含锁定砖时拒绝 */
export function moveGroup(state: WorkState, tileId: string, dx: number, dy: number): OpResult {
  const tile = getTile(state, tileId);
  if (!tile) return fail(state, '所选砖不存在。');
  if (!Number.isInteger(dx) || !Number.isInteger(dy) || (dx === 0 && dy === 0)) {
    return fail(state, '平移量无效。');
  }
  const ids = groupIdsOf(state, tileId);
  const locker = groupHasLock(state, ids);
  if (locker) {
    return fail(state, `移动被阻止：该砖组含现场锁定砖 ${locker.number}，其格位与朝向必须保留。可先解锁再移动。原图与记录未改动。`);
  }

  const poses = new Map<string, Pose>();
  for (const id of ids) {
    const t = getTile(state, id)!;
    poses.set(id, { x: t.x + dx, y: t.y + dy, o: t.o });
  }
  const groupTiles = state.tiles.filter((t) => ids.has(t.id));
  const oob = checkBounds(poses, groupTiles);
  if (oob) return fail(state, `${oob}。原图与记录未改动。`);

  const allPoses = new Map<string, Pose>();
  for (const t of state.tiles) allPoses.set(t.id, poses.get(t.id) ?? { x: t.x, y: t.y, o: t.o });
  const overlap = checkOverlap(state, allPoses);
  if (overlap) return fail(state, `平移会造成叠格：${overlap}。原图与记录未改动。`);

  const next = cloneState(state);
  for (const t of next.tiles) {
    const p = poses.get(t.id);
    if (p) {
      t.x = p.x;
      t.y = p.y;
    }
  }
  return { ok: true, state: next, message: `砖 ${tile.number} 所在组已整体平移 (${dx}, ${dy})。` };
}

/** 整组按 90° 倍数转向，枢轴为指定砖（其格位不变，朝向改变） */
export function rotateGroup(
  state: WorkState,
  tileId: string,
  steps: 1 | -1,
  pivotId?: string,
): OpResult {
  const tile = getTile(state, tileId);
  if (!tile) return fail(state, '所选砖不存在。');
  const ids = groupIdsOf(state, tileId);
  const locker = groupHasLock(state, ids);
  if (locker) {
    return fail(state, `转向被阻止：该砖组含现场锁定砖 ${locker.number}，其格位与朝向必须保留。可先解锁再转向。原图与记录未改动。`);
  }
  const pivot = (pivotId ? getTile(state, pivotId) : tile) ?? tile;
  const d = (((steps % 4) + 4) % 4) as Orientation;

  const poses = new Map<string, Pose>();
  for (const id of ids) {
    const t = getTile(state, id)!;
    const c = mapGroupCell(t.x, t.y, pivot.x, pivot.y, d, pivot.x, pivot.y);
    poses.set(id, { x: c.x, y: c.y, o: (((t.o + d) % 4) as Orientation) });
  }
  const groupTiles = state.tiles.filter((t) => ids.has(t.id));
  const oob = checkBounds(poses, groupTiles);
  if (oob) return fail(state, `${oob}。原图与记录未改动。`);

  const allPoses = new Map<string, Pose>();
  for (const t of state.tiles) allPoses.set(t.id, poses.get(t.id) ?? { x: t.x, y: t.y, o: t.o });
  const overlap = checkOverlap(state, allPoses);
  if (overlap) return fail(state, `转向会造成叠格：${overlap}。原图与记录未改动。`);

  const next = cloneState(state);
  for (const t of next.tiles) {
    const p = poses.get(t.id);
    if (p) {
      t.x = p.x;
      t.y = p.y;
      t.o = p.o;
    }
  }
  return { ok: true, state: next, message: `砖 ${tile.number} 所在组已绕砖 ${pivot.number} 整体${steps === 1 ? '顺时针' : '逆时针'}转 90°。` };
}
