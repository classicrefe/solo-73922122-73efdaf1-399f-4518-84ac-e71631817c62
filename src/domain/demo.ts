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

/**
 * 局部湿洗演练布局（不预设起洗点/怕水砖，载入后在⑤里点选）：
 *
 *   y=3:  砖1   砖2   砖3
 *   y=4:  砖5   砖4
 *
 * - J1：1-2，J2：2-3，J3：2-4 已登记，砖 1-4 连成一组；
 * - 砖 5 与砖 1、砖 4 相邻但都没登记接缝（两条不可封共边）。
 *
 * 可试：
 * - 起洗 1、怕水 3 → 最少待贴 1 条（J2）；
 * - 起洗 2、怕水 5 → 最少待贴 2 条（J1、J3）；
 * - 起洗 1、怕水 4 → 怎么贴都隔不开，漏水路径 1→5→4；
 * - 整组平移后不可封共边断开，漏水结论会变；已贴带的确认也会因改图取消。
 */
export function buildWashDemoState(): WorkState {
  let s = createInitialState();
  s = must(addTileAt(s, '1', 3, 3));
  s = must(addTileAt(s, '2', 4, 3));
  s = must(addTileAt(s, '3', 5, 3));
  s = must(addTileAt(s, '4', 4, 4));
  s = must(addTileAt(s, '5', 3, 4));
  s = must(addSeam(s, { aId: 't1', ea: 1, bId: 't2', eb: 3 })); // 1 右 - 2 左
  s = must(addSeam(s, { aId: 't2', ea: 1, bId: 't3', eb: 3 })); // 2 右 - 3 左
  s = must(addSeam(s, { aId: 't2', ea: 2, bId: 't4', eb: 0 })); // 2 下 - 4 上
  return s;
}
