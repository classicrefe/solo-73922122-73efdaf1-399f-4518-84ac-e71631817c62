import { CELL_PX, GRID_COLS, GRID_ROWS, type EdgeIndex, type Tile, type WorkState } from '../domain/types';
import { EDGE_NAMES, worldEdgeNormal } from '../domain/geometry';
import { buildGroups } from '../domain/groups';

export const RULER = 30;
export const SVG_W = RULER + GRID_COLS * CELL_PX + 12;
export const SVG_H = RULER + GRID_ROWS * CELL_PX + 12;

export const tx = (x: number) => RULER + x * CELL_PX;
export const ty = (y: number) => RULER + y * CELL_PX;

export const GROUP_COLORS = [
  '#2563eb', '#0d9488', '#d97706', '#dc2626',
  '#7c3aed', '#059669', '#db2777', '#4f46e5',
  '#ea580c', '#0891b2',
];

/** 为每个砖 id 分配所在组的颜色序号 */
export function groupColorMap(state: WorkState): Map<string, number> {
  const { groups } = buildGroups(state);
  const roots = [...groups.keys()].sort((a, b) => {
    const amin = Math.min(...groups.get(a)!.map((id) => state.tiles.findIndex((t) => t.id === id)));
    const bmin = Math.min(...groups.get(b)!.map((id) => state.tiles.findIndex((t) => t.id === id)));
    return amin - bmin;
  });
  const map = new Map<string, number>();
  roots.forEach((r, i) => {
    for (const id of groups.get(r)!) map.set(id, i % GROUP_COLORS.length);
  });
  return map;
}

export interface PoseOverride {
  x: number;
  y: number;
  o?: 0 | 1 | 2 | 3;
}

/** 局部湿洗在方格图上的叠加信息 */
export interface WashOverlay {
  /** 起洗点砖 id */
  startId: string | null;
  /** 怕水砖 id 集合 */
  fearIds: ReadonlySet<string>;
  /** 待贴接缝 id 集合（最少条数方案） */
  toTape: ReadonlySet<string>;
  /** 已确认贴带的接缝 id 集合 */
  taped: ReadonlySet<string>;
  /** 漏水路径（砖 id 有序列表，全为不可封共边） */
  leakPath: readonly string[];
}

export interface GridRenderOptions {
  state: WorkState;
  selectedTileId?: string | null;
  selectedSeamId?: string | null;
  pendingEdge?: { tileId: string; edge: EdgeIndex } | null;
  /** 拖动时的临时位姿（不落状态） */
  preview?: Map<string, PoseOverride> | null;
  previewInvalid?: boolean;
  colorMap?: Map<string, number>;
  /** 湿洗叠加层；null 表示未启用 */
  wash?: WashOverlay | null;
}

function effective(t: Tile, preview?: Map<string, PoseOverride> | null): Required<PoseOverride> {
  const p = preview?.get(t.id);
  return { x: p?.x ?? t.x, y: p?.y ?? t.y, o: p?.o ?? t.o };
}

/** 接缝在 SVG 坐标中的线段端点与中点（取 A 侧边） */
export function seamGeometry(
  state: WorkState,
  seamId: string,
  preview?: Map<string, PoseOverride> | null,
): { x1: number; y1: number; x2: number; y2: number; mx: number; my: number } | undefined {
  const seam = state.seams.find((s) => s.id === seamId);
  const a = state.tiles.find((t) => t.id === seam?.a);
  if (!seam || !a) return undefined;
  const p = effective(a, preview);
  const n = worldEdgeNormal(seam.ea, p.o);
  const cx = tx(p.x) + CELL_PX / 2;
  const cy = ty(p.y) + CELL_PX / 2;
  const mx = cx + (n.x * CELL_PX) / 2;
  const my = cy + (n.y * CELL_PX) / 2;
  // 边沿切向
  const tan = { x: -n.y, y: n.x };
  const half = CELL_PX * 0.4;
  return {
    mx, my,
    x1: mx - tan.x * half,
    y1: my - tan.y * half,
    x2: mx + tan.x * half,
    y2: my + tan.y * half,
  };
}

function hashHue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

function fontSizeFor(number: string): number {
  const n = number.length;
  if (n <= 3) return 18;
  if (n <= 5) return 14;
  if (n <= 7) return 11;
  return 9;
}

const EDGE_RECTS: Record<EdgeIndex, { x: number; y: number; w: number; h: number }> = {
  0: { x: 13, y: 3, w: 30, h: 10 },
  1: { x: 43, y: 13, w: 10, h: 30 },
  2: { x: 13, y: 43, w: 30, h: 10 },
  3: { x: 3, y: 13, w: 10, h: 30 },
};

function renderTile(t: Tile, opts: GridRenderOptions): string {
  const p = effective(t, opts.preview);
  const colorIdx = opts.colorMap?.get(t.id) ?? 0;
  const groupColor = GROUP_COLORS[colorIdx];
  const hue = hashHue(t.number);
  const selected = opts.selectedTileId === t.id;
  const isPending = opts.pendingEdge?.tileId === t.id;
  const invalid = opts.previewInvalid && opts.preview?.has(t.id);
  const edges = ([0, 1, 2, 3] as EdgeIndex[])
    .map((e) => {
      const r = EDGE_RECTS[e];
      const picked = opts.pendingEdge?.tileId === t.id && opts.pendingEdge.edge === e;
      return `<rect class="edge-hit ${picked ? 'picked' : ''}" data-edge="${e}"
        data-tile="${t.id}" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="5">
        <title>${worldEdgeLabel(t, e)} · ${picked ? '已选为此缝边' : '点击选为相贴边'}</title></rect>`;
    })
    .join('');

  const fs = fontSizeFor(t.number);
  const wash = opts.wash;
  const isWashStart = wash?.startId === t.id;
  const isFear = wash?.fearIds.has(t.id) ?? false;
  const onLeakPath = wash?.leakPath.includes(t.id) ?? false;
  return `
  <g class="tile ${selected ? 'selected' : ''} ${t.locked ? 'locked' : ''} ${invalid ? 'drag-invalid' : ''} ${onLeakPath ? 'on-leak-path' : ''}"
     data-tile-id="${t.id}" transform="translate(${tx(p.x)},${ty(p.y)})">
    ${selected ? `<rect class="select-halo" x="-5" y="-5" width="${CELL_PX + 10}" height="${CELL_PX + 10}" rx="12"/>` : ''}
    ${onLeakPath ? `<rect class="leak-halo" x="-3" y="-3" width="${CELL_PX + 6}" height="${CELL_PX + 6}" rx="11"/>` : ''}
    <g class="tile-rot" transform="rotate(${p.o * 90} ${CELL_PX / 2} ${CELL_PX / 2})">
      <rect class="tile-shadow" x="2" y="3" width="52" height="52" rx="9"/>
      <rect class="tile-body" data-tile-body="1" x="1" y="1" width="54" height="54" rx="9"
        fill="hsl(${hue} 48% 89%)" stroke="${invalid ? '#dc2626' : groupColor}" stroke-width="${selected ? 3 : 2}"/>
      <!-- 花砖纹样 -->
      <g class="pattern" pointer-events="none">
        <ellipse cx="28" cy="17" rx="5" ry="8" fill="hsl(${hue} 52% 70%)" opacity="0.85"/>
        <ellipse cx="28" cy="39" rx="5" ry="8" fill="hsl(${hue} 52% 70%)" opacity="0.85"/>
        <ellipse cx="17" cy="28" rx="8" ry="5" fill="hsl(${hue} 52% 70%)" opacity="0.85"/>
        <ellipse cx="39" cy="28" rx="8" ry="5" fill="hsl(${hue} 52% 70%)" opacity="0.85"/>
        <circle cx="28" cy="28" r="5.5" fill="hsl(${hue} 58% 52%)"/>
        <rect x="22.5" y="22.5" width="11" height="11" rx="2" transform="rotate(45 28 28)"
          fill="none" stroke="hsl(${hue} 45% 45%)" stroke-width="1.4" opacity="0.7"/>
      </g>
      <!-- 朝向标记（砖的“上边”缺口三角） -->
      <polygon points="28,4 33,12 23,12" fill="#b45309" stroke="#fff7ed" stroke-width="1" pointer-events="none"/>
      <!-- 砖号（反向抵消旋转，保证任何朝向下都可认读；朝向由三角标记表达） -->
      <g transform="rotate(${-p.o * 90} ${CELL_PX / 2} ${CELL_PX / 2})" pointer-events="none">
        <rect x="5" y="18" width="46" height="21" rx="6" fill="rgba(255,255,255,0.88)"/>
        <text class="tile-number" x="28" y="${18 + 15}" text-anchor="middle"
          font-size="${fs}">${escapeXml(t.number)}</text>
      </g>
      ${edges}
    </g>
    ${t.locked ? `
      <g class="lock-badge" pointer-events="none">
        <circle cx="47" cy="9" r="9" fill="#f59e0b" stroke="#92400e" stroke-width="1.4"/>
        <rect x="43.4" y="8.6" width="7.2" height="5.6" rx="1" fill="none" stroke="#3b2503" stroke-width="1.5"/>
        <path d="M44.8 8.8 V7 a3.2 3.2 0 0 1 6.4 0 v1.8" fill="none" stroke="#3b2503" stroke-width="1.5"/>
      </g>` : ''}
    ${isWashStart ? `
      <g class="wash-badge wash-start" pointer-events="none">
        <circle cx="10" cy="46" r="9"/>
        <text x="10" y="49.5" text-anchor="middle">洗</text>
        <title>起洗点：湿洗从这里开始</title>
      </g>` : ''}
    ${isFear ? `
      <g class="wash-badge wash-fear" pointer-events="none">
        <circle cx="10" cy="46" r="9"/>
        <text x="10" y="49.5" text-anchor="middle">怕</text>
        <title>怕水砖：不能被湿洗水浸到</title>
      </g>` : ''}
    ${isPending ? `<circle class="pending-dot" cx="9" cy="9" r="4.5" fill="#2563eb" stroke="#fff" stroke-width="1.5"/>` : ''}
  </g>`;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);
}

export function renderGridSvg(opts: GridRenderOptions): string {
  const { state } = opts;
  const gridLines: string[] = [];
  for (let x = 0; x <= GRID_COLS; x++) {
    gridLines.push(`<line x1="${tx(x)}" y1="${ty(0)}" x2="${tx(x)}" y2="${ty(GRID_ROWS)}" class="grid-line"/>`);
  }
  for (let y = 0; y <= GRID_ROWS; y++) {
    gridLines.push(`<line x1="${tx(0)}" y1="${ty(y)}" x2="${tx(GRID_COLS)}" y2="${ty(y)}" class="grid-line"/>`);
  }
  const labels: string[] = [];
  for (let x = 0; x < GRID_COLS; x++) {
    labels.push(`<text class="ruler-label" x="${tx(x) + CELL_PX / 2}" y="19" text-anchor="middle">${x}</text>`);
  }
  for (let y = 0; y < GRID_ROWS; y++) {
    labels.push(`<text class="ruler-label" x="16" y="${ty(y) + CELL_PX / 2 + 3}" text-anchor="middle">${y}</text>`);
  }

  // 格位淡色棋盘底
  const cells: string[] = [];
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let x = 0; x < GRID_COLS; x++) {
      if ((x + y) % 2 === 0) {
        cells.push(`<rect x="${tx(x)}" y="${ty(y)}" width="${CELL_PX}" height="${CELL_PX}" class="grid-cell-alt"/>`);
      }
    }
  }

  const wash = opts.wash ?? null;
  const seams = state.seams
    .map((s) => {
      const g = seamGeometry(state, s.id, opts.preview);
      if (!g) return '';
      const active = opts.selectedSeamId === s.id;
      const toTape = wash?.toTape.has(s.id) ?? false;
      const taped = wash?.taped.has(s.id) ?? false;
      // 防水带：沿缝方向的黄色贴带
      const angle = (Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180) / Math.PI;
      const tapeBand = taped
        ? `<g class="tape-band" transform="translate(${g.mx},${g.my}) rotate(${angle})" pointer-events="none">
             <rect x="-25" y="-6.5" width="50" height="13" rx="3.5"/>
             <line x1="-25" y1="0" x2="25" y2="0" class="tape-crease"/>
           </g>`
        : '';
      return `
      <g class="seam-marker ${active ? 'active' : ''} ${toTape ? 'to-tape' : ''} ${taped ? 'taped' : ''}" data-seam-id="${s.id}">
        <line x1="${g.x1}" y1="${g.y1}" x2="${g.x2}" y2="${g.y2}" class="seam-line"/>
        ${tapeBand}
        ${toTape && !taped ? `<circle cx="${g.mx}" cy="${g.my}" r="12.5" class="to-tape-ring" pointer-events="none"/>` : ''}
        <circle cx="${g.mx}" cy="${g.my}" r="12" class="seam-hit"/>
        <circle cx="${g.mx}" cy="${g.my}" r="8.5" class="seam-dot"/>
        <text x="${g.mx}" y="${g.my + 3.4}" text-anchor="middle" class="seam-no">${s.no}</text>
        <title>接缝 J${s.no}${taped ? '（已贴防水带，阻水）' : toTape ? '（待贴防水带）' : ''}：点击选中，可在右侧拆除</title>
      </g>`;
    })
    .join('');

  // 漏水路径：穿过路径各砖中心的红虚线
  let leakPath = '';
  if (wash && wash.leakPath.length > 0) {
    const pts = wash.leakPath
      .map((id) => {
        const t = state.tiles.find((x) => x.id === id);
        if (!t) return null;
        const p = effective(t, opts.preview);
        return `${tx(p.x) + CELL_PX / 2},${ty(p.y) + CELL_PX / 2}`;
      })
      .filter((p): p is string => p !== null);
    if (pts.length > 0) {
      leakPath = `<polyline class="leak-path" points="${pts.join(' ')}" fill="none" pointer-events="none"/>`;
    }
  }

  const tiles = state.tiles.map((t) => renderTile(t, opts)).join('');
  const empty = state.tiles.length === 0
    ? `<text x="${SVG_W / 2}" y="${SVG_H / 2}" text-anchor="middle" class="empty-hint">方格图为空 —— 先在右侧登记砖号，或载入演示场景</text>`
    : '';

  return `
  <svg id="grid-svg" xmlns="http://www.w3.org/2000/svg"
       width="${SVG_W}" height="${SVG_H}" viewBox="0 0 ${SVG_W} ${SVG_H}"
       role="img" aria-label="花砖方格复原图">
    <rect x="0" y="0" width="${SVG_W}" height="${SVG_H}" class="svg-bg"/>
    ${cells.join('')}
    ${gridLines.join('')}
    ${labels.join('')}
    ${tiles}
    ${seams}
    ${leakPath}
    ${empty}
  </svg>`;
}

/** 供 UI 文案使用：世界坐标中某砖某边当前朝向描述 */
export function worldEdgeLabel(tile: Tile, edge: EdgeIndex): string {
  const n = worldEdgeNormal(edge, tile.o);
  const dir = n.y < 0 ? '上' : n.y > 0 ? '下' : n.x < 0 ? '左' : '右';
  return `${EDGE_NAMES[edge]}（现朝${dir}方）`;
}
