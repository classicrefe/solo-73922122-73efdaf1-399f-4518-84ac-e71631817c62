import { describe, expect, it } from 'vitest';
import {
  addSeam,
  addTileAt,
  createInitialState,
  findTileByNumber,
  lockTile,
  moveGroup,
  registerTile,
  removeSeam,
  rotateGroup,
} from '../src/domain/workbench';
import { groupIdsOf } from '../src/domain/groups';
import { mapGroupCell, solveMateOrientation } from '../src/domain/geometry';
import { buildOverlapDemoState } from '../src/domain/demo';
import type { OpResult, WorkState } from '../src/domain/types';

function ok(r: OpResult): WorkState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function tile(state: ReturnType<typeof createInitialState>, n: string) {
  const t = findTileByNumber(state, n);
  if (!t) throw new Error(`missing tile ${n}`);
  return t;
}

describe('砖号登记', () => {
  it('登记到第一个空格，砖号不可为空或重复', () => {
    let s = createInitialState();
    const r1 = registerTile(s, '花01');
    expect(r1.ok).toBe(true);
    s = ok(r1);
    expect(tile(s, '花01')).toMatchObject({ x: 0, y: 0, o: 0, locked: false });

    expect(registerTile(s, '  ').ok).toBe(false);
    const dup = registerTile(s, '花01');
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.state).toBe(s); // 失败保留原引用
  });
});

describe('接缝几何', () => {
  it('右边接左边：B 落到 A 右格且朝向 0', () => {
    expect(solveMateOrientation(1, 0, 3)).toBe(0);
  });
  it('同边相贴需要 B 转 180°（右-右）', () => {
    expect(solveMateOrientation(1, 0, 1)).toBe(2);
  });
  it('朝向随 A 旋转正确传播', () => {
    // A 朝 90° 时，其“上边”世界法向为右；B 用左边接，o=0 时左法向恰为左
    expect(solveMateOrientation(0, 1, 3)).toBe(0);
    // 若 B 选用上边相接，则需转到朝 270°（上边法向变为左）
    expect(solveMateOrientation(0, 1, 0)).toBe(3);
  });
  it('整组绕枢轴旋转格位映射正确', () => {
    // 枢轴 (2,2)，东侧砖 (3,2) 顺时针 90° -> (2,3)
    expect(mapGroupCell(3, 2, 2, 2, 1, 2, 2)).toEqual({ x: 2, y: 3 });
  });
});

describe('addSeam - 两组未锁定', () => {
  it('先选的 A 组留在原位，B 组平移接合', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 9, 7));
    const before = s;
    const r = addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 });
    expect(r.ok).toBe(true);
    s = ok(r);
    expect(tile(s, '1')).toMatchObject({ x: 2, y: 2 });
    expect(tile(s, '2')).toMatchObject({ x: 3, y: 2, o: 0 });
    expect(s.seams).toHaveLength(1);
    expect(before.seams).toHaveLength(0); // 原记录未被原地修改
  });

  it('需要转向时整组按 90° 倍数旋转，组内相对关系保持', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 4, 4));
    s = ok(addTileAt(s, '2', 10, 10, 2));
    // 右-右相贴：B 目标朝向 2（恰好），落到 A 右格
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 1 }));
    expect(tile(s, '2')).toMatchObject({ x: 5, y: 4, o: 2 });
  });

  it('移动的是 B 整个相连组，而非单砖', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 0, 0));
    s = ok(addTileAt(s, '2', 8, 8));
    s = ok(addTileAt(s, '3', 8, 9));
    s = ok(addSeam(s, { aId: 't2', ea: 2, bId: 't3', eb: 0 })); // 2-3 竖组
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 })); // 1 右 - 2 左
    expect(tile(s, '2')).toMatchObject({ x: 1, y: 0 });
    expect(tile(s, '3')).toMatchObject({ x: 1, y: 1 });
    expect(groupIdsOf(s, 't1').size).toBe(3);
  });
});

describe('addSeam - 锁定保护', () => {
  it('A 组含锁定砖时 A 不动，B 组落位', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 5, 5));
    s = ok(addTileAt(s, '2', 6, 5));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    s = ok(lockTile(s, 't1', 5, 5, 0));

    s = ok(addTileAt(s, '3', 20, 12, 1));
    const r = addSeam(s, { aId: 't2', ea: 2, bId: 't3', eb: 0 });
    expect(r.ok).toBe(true);
    s = ok(r);
    expect(tile(s, '1')).toMatchObject({ x: 5, y: 5, o: 0, locked: true });
    // t2 也未移动（本来就在），t3 被移到 t2 下方 (6,6)
    expect(tile(s, '2')).toMatchObject({ x: 6, y: 5 });
    expect(tile(s, '3').x).toBe(6);
    expect(tile(s, '3').y).toBe(6);
  });

  it('只有 B 组锁定时，A 组（先选组）反而移动以保住 B 锁定', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 10, 3));
    s = ok(lockTile(s, 't2', 10, 3, 0));
    const r = addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 });
    expect(r.ok).toBe(true);
    s = ok(r);
    expect(tile(s, '2')).toMatchObject({ x: 10, y: 3, locked: true });
    // B 左边在 (9,3)-(10,3)，A 应位于 (9,3)
    expect(tile(s, '1')).toMatchObject({ x: 9, y: 3 });
  });

  it('两组都锁定且不吻合 => 锁定冲突，状态引用不变', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2, 0, true));
    s = ok(addTileAt(s, '2', 8, 8, 0, true));
    const r = addSeam(s, { aId: 't1', ea: 0, bId: 't2', eb: 0 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain('锁定冲突');
      expect(r.state).toBe(s);
    }
    expect(s.seams).toHaveLength(0);
    expect(tile(s, '2')).toMatchObject({ x: 8, y: 8 });
  });

  it('两组都锁定但所选边恰好吻合 => 只记录不移动', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 4, 4, 0, true));
    s = ok(addTileAt(s, '2', 5, 4, 0, true));
    const r = addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 });
    expect(r.ok).toBe(true);
    expect(ok(r).seams).toHaveLength(1);
  });
});

describe('addSeam - 冲突与叠格', () => {
  it('同一条边重复使用 => 接缝冲突并保留状态', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 3, 2));
    s = ok(addTileAt(s, '3', 3, 5));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    const r = addSeam(s, { aId: 't1', ea: 1, bId: 't3', eb: 3 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('接缝冲突');
    expect(s.seams).toHaveLength(1);
  });

  it('演练布局：强制接合导致同组砖叠格 => 拒绝且原图记录不变', () => {
    const s0 = buildOverlapDemoState();
    expect(s0.seams).toHaveLength(3);
    const snapshot = JSON.stringify(s0);
    // 砖1 下边 与 砖3 上边：砖3组落位后砖5 落到 (4,3) 压住砖2
    const r = addSeam(s0, { aId: 't1', ea: 2, bId: 't3', eb: 0 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain('同组砖叠格');
      expect(r.state).toBe(s0);
    }
    expect(JSON.stringify(s0)).toBe(snapshot);
    expect(s0.seams).toHaveLength(3);
  });

  it('同组内矛盾的新缝 => 接缝冲突', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 3, 2));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    // 已经右-左相邻，却要求 1 上边 与 2 上边 相贴 => 矛盾
    const r = addSeam(s, { aId: 't1', ea: 0, bId: 't2', eb: 0 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('接缝冲突');
  });
});

describe('lockTile', () => {
  it('无其他锁时整组刚性移到核实格位并锁定', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 8, 8));
    s = ok(addTileAt(s, '2', 9, 8));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    const r = lockTile(s, 't1', 2, 3, 1);
    expect(r.ok).toBe(true);
    s = ok(r);
    expect(tile(s, '1')).toMatchObject({ x: 2, y: 3, o: 1, locked: true });
    // 东侧砖顺时针转后到枢轴下方：(2,4)，朝向 1
    expect(tile(s, '2')).toMatchObject({ x: 2, y: 4, o: 1 });
  });

  it('与组内已有锁定砖矛盾 => 锁定冲突，状态不变', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 4, 4, 0, true));
    s = ok(addTileAt(s, '2', 5, 4));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    const r = lockTile(s, 't2', 9, 9, 2);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain('锁定冲突');
      expect(r.state).toBe(s);
    }
    expect(tile(s, '2')).toMatchObject({ x: 5, y: 4, o: 0, locked: false });
  });

  it('填报与组内锁推算一致 => 允许加锁', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 4, 4, 0, true));
    s = ok(addTileAt(s, '2', 5, 4));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    const r = lockTile(s, 't2', 5, 4, 0);
    expect(r.ok).toBe(true);
    expect(ok(r).tiles.find((t) => t.id === 't2')?.locked).toBe(true);
  });

  it('锁定到被其他砖占用的格位 => 冲突并保留状态', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 5, 5));
    const r = lockTile(s, 't1', 5, 5, 0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('锁定冲突');
    expect(tile(s, '1')).toMatchObject({ x: 2, y: 2, locked: false });
  });
});

describe('拆缝 removeSeam', () => {
  it('拆缝后砖留在原位，其余接缝继续成组', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 0, 0));
    s = ok(addTileAt(s, '2', 1, 0));
    s = ok(addTileAt(s, '3', 1, 1));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    s = ok(addSeam(s, { aId: 't2', ea: 2, bId: 't3', eb: 0 }));
    expect(groupIdsOf(s, 't1').size).toBe(3);

    const r = removeSeam(s, 's1');
    expect(r.ok).toBe(true);
    s = ok(r);
    // 位置不变
    expect(tile(s, '1')).toMatchObject({ x: 0, y: 0 });
    expect(tile(s, '2')).toMatchObject({ x: 1, y: 0 });
    // 1 独立，2-3 仍成组
    expect(groupIdsOf(s, 't1').size).toBe(1);
    expect([...groupIdsOf(s, 't2')].sort()).toEqual(['t2', 't3']);
    expect(s.seams).toHaveLength(1);
  });
});

describe('手动平移/转向与锁定', () => {
  it('含锁定砖的组不能平移或转向', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 3, 3, 0, true));
    s = ok(addTileAt(s, '2', 4, 3));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));

    const m = moveGroup(s, 't2', 1, 0);
    expect(m.ok).toBe(false);
    if (!m.ok) expect(m.error).toContain('锁定砖 1');

    const r = rotateGroup(s, 't2', 1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('锁定砖 1');
    expect(tile(s, '2')).toMatchObject({ x: 4, y: 3, o: 0 });
  });

  it('未锁定组可整体平移，撞格时拒绝', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 3, 2));
    s = ok(addTileAt(s, '9', 5, 2));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));

    const good = moveGroup(s, 't1', 0, 2);
    expect(good.ok).toBe(true);
    s = ok(good);
    expect(tile(s, '1')).toMatchObject({ x: 2, y: 4 });
    expect(tile(s, '2')).toMatchObject({ x: 3, y: 4 });

    // 向右平移 2 格会让 t2 到 (5,4) 空；再尝试向上撞? 直接测撞 9 号：把组移到 y=2 后右移
    const back = moveGroup(s, 't1', 0, -2);
    s = ok(back);
    const crash = moveGroup(s, 't1', 2, 0); // t1 (4,2), t2 (5,2) 撞 9
    expect(crash.ok).toBe(false);
    if (!crash.ok) expect(crash.error).toContain('叠格');
  });

  it('未锁定组可整体转 90°', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 4, 4));
    s = ok(addTileAt(s, '2', 5, 4));
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    const r = rotateGroup(s, 't1', 1);
    expect(r.ok).toBe(true);
    s = ok(r);
    expect(tile(s, '1')).toMatchObject({ x: 4, y: 4, o: 1 });
    expect(tile(s, '2')).toMatchObject({ x: 4, y: 5, o: 1 });
  });
});
