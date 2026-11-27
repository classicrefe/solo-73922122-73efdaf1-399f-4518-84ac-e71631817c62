import { describe, expect, it } from 'vitest';
import {
  addSeam,
  addTileAt,
  createInitialState,
  moveGroup,
  removeSeam,
  rotateGroup,
} from '../src/domain/workbench';
import { buildWashDemoState } from '../src/domain/demo';
import {
  buildWaterEdges,
  computeWashPlan,
  pruneTapedSeams,
} from '../src/domain/wash';
import type { OpResult, WorkState } from '../src/domain/types';

function ok(r: OpResult): WorkState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** 直线三连砖：A(2,2) B(3,2) C(4,2)，A-B 缝 s1、B-C 缝 s2 */
function chainState(): WorkState {
  let s = createInitialState();
  s = ok(addTileAt(s, 'A', 2, 2));
  s = ok(addTileAt(s, 'B', 3, 2));
  s = ok(addTileAt(s, 'C', 4, 2));
  s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
  s = ok(addSeam(s, { aId: 't2', ea: 1, bId: 't3', eb: 3 }));
  return s;
}

const NO_TAPE = new Set<string>();

describe('水路共边推导', () => {
  it('相邻砖生成共边；有缝的共边挂上接缝 id，没缝的为不可封共边', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 3, 2));
    s = ok(addTileAt(s, '3', 4, 2)); // 与 2 相邻但没登记接缝
    s = ok(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
    const edges = buildWaterEdges(s);
    expect(edges).toHaveLength(2);
    const e12 = edges.find((e) => e.u === 't1')!;
    const e23 = edges.find((e) => e.u === 't2')!;
    expect(e12.seamId).toBe('s1');
    expect(e23.seamId).toBeNull(); // 不可封共边
  });

  it('空格断开水路：隔一格的砖之间没有共边', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 4, 2));
    expect(buildWaterEdges(s)).toHaveLength(0);
  });
});

describe('贴带方案 computeWashPlan', () => {
  it('未设起洗点或怕水砖时为 idle', () => {
    const s = chainState();
    expect(computeWashPlan(s, { startId: null, fearIds: ['t3'] }, NO_TAPE).status).toBe('idle');
    expect(computeWashPlan(s, { startId: 't1', fearIds: [] }, NO_TAPE).status).toBe('idle');
  });

  it('相邻但没登记接缝 => 怎么贴都隔不开，漏水路径全为不可封共边', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 3, 2));
    const plan = computeWashPlan(s, { startId: 't1', fearIds: ['t2'] }, NO_TAPE);
    expect(plan.status).toBe('leak');
    if (plan.status === 'leak') expect(plan.path).toEqual(['t1', 't2']);
  });

  it('空格隔开 => 无需贴带即已隔离', () => {
    let s = createInitialState();
    s = ok(addTileAt(s, '1', 2, 2));
    s = ok(addTileAt(s, '2', 5, 5));
    expect(computeWashPlan(s, { startId: 't1', fearIds: ['t2'] }, NO_TAPE).status).toBe('isolated');
  });

  it('三连砖链：最少待贴 1 条（靠近起洗点的 J1），而不是两条都贴', () => {
    const s = chainState();
    const plan = computeWashPlan(s, { startId: 't1', fearIds: ['t3'] }, NO_TAPE);
    expect(plan.status).toBe('plan');
    if (plan.status === 'plan') expect(plan.toTape).toEqual(['s1']);
  });

  it('确认贴带后该缝阻水：s1 贴带 => 已隔开', () => {
    const s = chainState();
    const plan = computeWashPlan(s, { startId: 't1', fearIds: ['t3'] }, new Set(['s1']));
    expect(plan.status).toBe('isolated');
  });

  it('已贴一条后，剩余方案只含还没贴的缝', () => {
    // 起洗点在中间 B，两侧 A、C 都怕水：要贴 s1、s2 两条
    const s = chainState();
    const plan1 = computeWashPlan(s, { startId: 't2', fearIds: ['t1', 't3'] }, NO_TAPE);
    expect(plan1.status).toBe('plan');
    if (plan1.status === 'plan') expect(plan1.toTape).toEqual(['s1', 's2']);
    // 贴掉 s1 后只剩 s2
    const plan2 = computeWashPlan(s, { startId: 't2', fearIds: ['t1', 't3'] }, new Set(['s1']));
    expect(plan2.status).toBe('plan');
    if (plan2.status === 'plan') expect(plan2.toTape).toEqual(['s2']);
  });

  it('湿洗演练场景：起洗 1 怕水 3 => 最少 1 条 J2', () => {
    const s = buildWashDemoState();
    const plan = computeWashPlan(s, { startId: 't1', fearIds: ['t3'] }, NO_TAPE);
    expect(plan.status).toBe('plan');
    if (plan.status === 'plan') expect(plan.toTape).toEqual(['s2']);
  });

  it('湿洗演练场景：起洗 2 怕水 5 => 最少 2 条（J1、J3）', () => {
    const s = buildWashDemoState();
    const plan = computeWashPlan(s, { startId: 't2', fearIds: ['t5'] }, NO_TAPE);
    expect(plan.status).toBe('plan');
    if (plan.status === 'plan') expect(plan.toTape).toEqual(['s1', 's3']);
  });

  it('湿洗演练场景：起洗 1 怕水 4 => 漏水路径 1→5→4（全为不可封共边）', () => {
    const s = buildWashDemoState();
    const plan = computeWashPlan(s, { startId: 't1', fearIds: ['t4'] }, NO_TAPE);
    expect(plan.status).toBe('leak');
    if (plan.status === 'leak') expect(plan.path).toEqual(['t1', 't5', 't4']);
  });

  it('湿洗演练场景：多块怕水砖一起隔开（起洗 2，怕水 3 和 4 => J1、J2、J3 三条）', () => {
    const s = buildWashDemoState();
    const plan = computeWashPlan(s, { startId: 't2', fearIds: ['t3', 't4'] }, NO_TAPE);
    expect(plan.status).toBe('plan');
    if (plan.status === 'plan') expect(plan.toTape).toEqual(['s1', 's2', 's3']);
  });

  it('整组移走后不可封共边断开，漏水变可贴方案', () => {
    let s = buildWashDemoState();
    s = ok(moveGroup(s, 't1', 1, 0)); // 组 1-4 右移一格，砖 5 与砖 1 不再相邻
    const plan = computeWashPlan(s, { startId: 't1', fearIds: ['t4'] }, NO_TAPE);
    expect(plan.status).toBe('plan');
    // 只剩 1-2-4 一条水路，最少贴 1 条（取最靠近起洗点的 J1）
    if (plan.status === 'plan') expect(plan.toTape).toEqual(['s1']);
  });
});

describe('改图复核 pruneTapedSeams', () => {
  it('整组平移后，缝两侧砖动过的贴带确认被取消', () => {
    const s = chainState();
    const next = ok(moveGroup(s, 't1', 0, 1));
    const kept = pruneTapedSeams(s, next, new Set(['s1', 's2']));
    expect(kept.size).toBe(0); // 两条缝的砖都动过
  });

  it('只影响部分砖的改动，未受影响的缝保留确认', () => {
    let s = chainState(); // A-B-C 链：s1、s2
    s = ok(addTileAt(s, 'D', 10, 10));
    s = ok(addTileAt(s, 'E', 11, 10));
    s = ok(addSeam(s, { aId: 't4', ea: 1, bId: 't5', eb: 3 })); // D-E 缝 s3
    const next = ok(moveGroup(s, 't4', 0, 1)); // 只动 D-E 组
    const kept = pruneTapedSeams(s, next, new Set(['s1', 's2', 's3']));
    expect([...kept].sort()).toEqual(['s1', 's2']); // s3 被取消，s1/s2 保留
  });

  it('拆缝后该缝确认被取消，其余缝保留', () => {
    const s = chainState();
    const next = ok(removeSeam(s, 's1'));
    const kept = pruneTapedSeams(s, next, new Set(['s1', 's2']));
    expect([...kept]).toEqual(['s2']);
  });

  it('整组转动同样取消确认', () => {
    const s = chainState();
    const next = ok(rotateGroup(s, 't2', 1));
    const kept = pruneTapedSeams(s, next, new Set(['s1', 's2']));
    expect(kept.size).toBe(0);
  });

  it('状态没变化的编辑保留全部确认（失败编辑本就不落状态）', () => {
    const s = chainState();
    const kept = pruneTapedSeams(s, s, new Set(['s1', 's2']));
    expect(kept.size).toBe(2);
  });

  it('移走再移回原位也要重贴：确认在第一次移动时已取消，不会复活', () => {
    const s = chainState();
    const taped = new Set(['s1']);
    const moved = ok(moveGroup(s, 't1', 0, 1));
    const afterMove = pruneTapedSeams(s, moved, taped);
    expect(afterMove.size).toBe(0);
    const back = ok(moveGroup(moved, 't1', 0, -1)); // 移回原位
    expect(back.tiles).toEqual(s.tiles);
    const afterBack = pruneTapedSeams(moved, back, afterMove);
    expect(afterBack.size).toBe(0); // 仍然需要重新贴带
  });
});
