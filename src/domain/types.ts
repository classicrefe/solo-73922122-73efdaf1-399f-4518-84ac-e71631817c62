/**
 * 旧花砖复原台 - 领域类型定义
 *
 * 坐标：方格为整数格位 (x=列, y=行)，y 轴向下。
 * 朝向 o：相对登记朝向顺时针转过的 90° 份数，取值 0/1/2/3。
 * 边 edge：砖自身（登记朝向）的四条 intrinsic 边，
 *   0=上边(N) 1=右边(E) 2=下边(S) 3=左边(W)。
 * 接缝记录的是“哪块砖的哪条自身边”相贴，因此砖转向后记录仍成立。
 */

export type EdgeIndex = 0 | 1 | 2 | 3;
export type Orientation = 0 | 1 | 2 | 3;

export interface Tile {
  id: string;
  /** 砖号，非空且全表唯一 */
  number: string;
  x: number;
  y: number;
  o: Orientation;
  locked: boolean;
}

export interface Seam {
  id: string;
  /** 展示用接缝序号 J1、J2… */
  no: number;
  a: string;
  ea: EdgeIndex;
  b: string;
  eb: EdgeIndex;
}

export interface WorkState {
  tiles: Tile[];
  seams: Seam[];
  seq: { tile: number; seam: number };
}

export interface Vec {
  x: number;
  y: number;
}

/** 操作结果：失败时返回原 state 引用，调用方不得替换界面状态 */
export type OpResult =
  | { ok: true; state: WorkState; message: string }
  | { ok: false; state: WorkState; error: string };

export const GRID_COLS = 24;
export const GRID_ROWS = 16;
export const CELL_PX = 56;
