import type { EdgeIndex, Orientation, Vec } from './types';

/** 四条自身边在登记朝向下的外法向量（y 向下） */
export const EDGE_NORMALS: readonly Vec[] = [
  { x: 0, y: -1 }, // 0 上
  { x: 1, y: 0 }, //  1 右
  { x: 0, y: 1 }, //   2 下
  { x: -1, y: 0 }, //  3 左
];

export const EDGE_NAMES = ['上边', '右边', '下边', '左边'] as const;
export const ORIENTATION_ANGLES = [0, 90, 180, 270] as const;

/** 顺时针旋转整数个 90°（屏幕坐标系 y 向下） */
export function rotateVec(v: Vec, steps: number): Vec {
  const k = ((steps % 4) + 4) % 4;
  switch (k) {
    case 0:
      return { x: v.x, y: v.y };
    case 1:
      return { x: -v.y, y: v.x };
    case 2:
      return { x: -v.x, y: -v.y };
    default:
      return { x: v.y, y: -v.x };
  }
}

/** 砖在世界朝向下，某条自身边的外法向量 */
export function worldEdgeNormal(edge: EdgeIndex, o: Orientation): Vec {
  return rotateVec(EDGE_NORMALS[edge], o);
}

/**
 * 已知锚砖 A 的格位/朝向与相贴边 ea，以及活动砖 B 所选的自身边 eb，
 * 求使两边完全相贴时 B 应有的朝向。
 * 条件：两条边的世界外法向量相反。
 */
export function solveMateOrientation(
  ea: EdgeIndex,
  oa: Orientation,
  eb: EdgeIndex,
): Orientation {
  const targetNormal = { ...worldEdgeNormal(ea, oa) };
  targetNormal.x = -targetNormal.x;
  targetNormal.y = -targetNormal.y;
  for (let o = 0 as Orientation; o < 4; o = (o + 1) as Orientation) {
    const n = worldEdgeNormal(eb, o);
    if (n.x === targetNormal.x && n.y === targetNormal.y) return o;
  }
  // 四条边的法向遍历四个方向，必有唯一解
  throw new Error('无法求解接缝朝向');
}

/** 锚砖 A 所选边外侧相邻格位，即相贴时 B 的格位 */
export function mateCell(ax: number, ay: number, ea: EdgeIndex, oa: Orientation): Vec {
  const n = worldEdgeNormal(ea, oa);
  return { x: ax + n.x, y: ay + n.y };
}

/** 朝向增量：从 from 顺时针转到 to 需要几个 90° */
export function orientationDelta(from: Orientation, to: Orientation): Orientation {
  return (((to - from) % 4) + 4) % 4 as Orientation;
}

/**
 * 给定活动组的枢轴砖当前格位 (px,py)，整组顺时针转 d 个 90°，
 * 再平移使枢轴砖落到 (tx,ty)。返回组内某块原格位 (x,y) 的新格位。
 */
export function mapGroupCell(
  x: number,
  y: number,
  px: number,
  py: number,
  d: Orientation,
  tx: number,
  ty: number,
): Vec {
  const r = rotateVec({ x: x - px, y: y - py }, d);
  return { x: tx + r.x, y: ty + r.y };
}

export function sameCell(a: Vec, b: Vec): boolean {
  return a.x === b.x && a.y === b.y;
}
