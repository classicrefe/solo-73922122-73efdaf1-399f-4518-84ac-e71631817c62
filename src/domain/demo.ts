import type { WorkState } from './types';
import { addSeam, addTileAt, createInitialState, lockTile } from './workbench';

function must<T extends { ok: boolean; state: WorkState; message?: string; error?: string }>(
  r: T,
): WorkState {
  if (!r.ok) throw new Error(`演示场景构造失败：${(r as { error?: string }).error}`);
  return r.state;
}

/**
 * 主演示场景：
 * - 砖 1-2-3 由 J1/J2 连成折线组，砖 1 已现场锁定；
 * - 砖 4-5 由 J3 相连；
 * - J4 把两组接到一起（锁定组不动，4-5 组整体转向平移）；
 * - 砖 6 是另一块单独锁定的砖，可用于演示“两组都锁定”的冲突。
 */
export function buildDemoState(): WorkState {
  let s = createInitialState();
  s = must(addTileAt(s, '1', 4, 3));
  s = must(addTileAt(s, '2', 5, 3));
  s = must(addTileAt(s, '3', 8, 6));
  s = must(addTileAt(s, '4', 12, 8, 1));
  s = must(addTileAt(s, '5', 14, 9, 2));
  s = must(addTileAt(s, '6', 18, 4, 2, true));

  s = must(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 })); // 1 右 - 2 左
  s = must(addSeam(s, { aId: 't2', ea: 2, bId: 't3', eb: 0 })); // 2 下 - 3 上
  s = must(addSeam(s, { aId: 't4', ea: 0, bId: 't5', eb: 1 })); // 4 上 - 5 右（活动组转向）
  s = must(lockTile(s, 't1', 4, 3, 0));
  s = must(addSeam(s, { aId: 't3', ea: 1, bId: 't4', eb: 3 })); // 3 右 - 4 左，合并两组
  return s;
}

/**
 * 叠格冲突演练布局（不预设那条会冲突的缝）：
 * - 砖 1、2 已接缝成组，位于 (3,3)(4,3)；
 * - 砖 3、4、5 为 L 形接缝组，位于右侧；
 * 手动选择：砖 1 的“下边”与砖 3 的“上边”，
 * 活动组落下后砖 5 会压到砖 2 => 同组砖叠格，操作被拒绝、原图与记录不变。
 */
export function buildOverlapDemoState(): WorkState {
  let s = createInitialState();
  s = must(addTileAt(s, '1', 3, 3));
  s = must(addTileAt(s, '2', 4, 3));
  s = must(addTileAt(s, '3', 10, 6));
  s = must(addTileAt(s, '4', 11, 6));
  s = must(addTileAt(s, '5', 11, 5));
  s = must(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 }));
  s = must(addSeam(s, { aId: 't3', ea: 1, bId: 't4', eb: 3 }));
  s = must(addSeam(s, { aId: 't4', ea: 0, bId: 't5', eb: 2 }));
  return s;
}
