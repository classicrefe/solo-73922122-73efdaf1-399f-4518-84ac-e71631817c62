// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type AppHandle } from '../src/ui/app';

let app: AppHandle;
let root: HTMLDivElement;

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
  root = document.body.querySelector('#app') as HTMLDivElement;
  app = createApp(root);
});

afterEach(() => {
  app.destroy();
});

function clickEl(el: Element): void {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function selectTile(tileId: string): void {
  const el = root.querySelector(`[data-tile-id="${tileId}"] [data-tile-body]`);
  if (!el) throw new Error(`tile ${tileId} not found`);
  clickEl(el);
}

function loadWashDemo(): void {
  clickEl(root.querySelector('#btn-demo-wash')!);
}

function washText(): string {
  return (root.querySelector('#wash-body') as HTMLElement).textContent ?? '';
}

/** 起洗 1、怕水 3 的常用准备 */
function prepareStart1Fear3(): void {
  loadWashDemo();
  selectTile('t1');
  clickEl(root.querySelector('#wash-set-start')!);
  selectTile('t3');
  clickEl(root.querySelector('#wash-toggle-fear')!);
}

describe('局部湿洗 · 贴带规划 DOM 流程', () => {
  it('设起洗点与怕水砖后给出最少条数方案，确认贴带后显示已隔开', () => {
    prepareStart1Fear3();

    // 方案：待贴 1 条（J2），图上 J2 标为待贴
    expect(washText()).toContain('待贴接缝');
    expect(washText()).toContain('已是最少');
    expect(root.querySelectorAll('.wash-seam-row')).toHaveLength(1);
    expect(root.querySelector('[data-seam-id="s2"]')!.getAttribute('class')).toContain('to-tape');
    // 起洗点/怕水砖角标
    expect(root.querySelector('[data-tile-id="t1"] .wash-start')).not.toBeNull();
    expect(root.querySelector('[data-tile-id="t3"] .wash-fear')).not.toBeNull();

    // 逐条确认贴带
    clickEl(root.querySelector('[data-wash-tape="s2"]')!);
    expect(washText()).toContain('已全部隔开');
    // 图上出现防水带，接缝记录里显示已贴带
    expect(root.querySelector('[data-seam-id="s2"] .tape-band')).not.toBeNull();
    expect(root.querySelector('[data-seam-id="s2"]')!.getAttribute('class')).toContain('taped');
    expect(root.querySelector('#seam-list')!.textContent).toContain('已贴带');
  });

  it('不可封共边直达怕水砖时给出漏水路径', () => {
    loadWashDemo();
    selectTile('t1');
    clickEl(root.querySelector('#wash-set-start')!);
    selectTile('t4');
    clickEl(root.querySelector('#wash-toggle-fear')!);

    expect(washText()).toContain('怎么贴都隔不开');
    expect(washText()).toContain('砖 1 → 砖 5 → 砖 4');
    // 图上红虚线穿过 1、5、4 三块砖中心
    const leak = root.querySelector('.leak-path') as SVGPolylineElement;
    expect(leak).not.toBeNull();
    expect(leak.getAttribute('points')!.split(' ')).toHaveLength(3);
  });

  it('改图（整组平移）取消相关贴带确认并重新给出待贴方案', () => {
    prepareStart1Fear3();
    clickEl(root.querySelector('[data-wash-tape="s2"]')!);
    expect(washText()).toContain('已全部隔开');

    // 整组右移一格：J2 两侧砖都动了 → 确认取消，方案重新出现
    selectTile('t1');
    clickEl(root.querySelector('#inspect-card [data-move="1,0"]')!);

    expect(root.querySelector('#notice')!.textContent).toContain('贴带确认因拆缝或砖体移动/转动而取消');
    expect(washText()).toContain('待贴接缝');
    expect(washText()).not.toContain('已全部隔开');
    expect(root.querySelector('[data-seam-id="s2"]')!.getAttribute('class')).not.toContain('taped');
    expect(root.querySelector('#seam-list')!.textContent).not.toContain('已贴带');
  });

  it('失败的图面编辑保留贴带确认', () => {
    prepareStart1Fear3();
    clickEl(root.querySelector('[data-wash-tape="s2"]')!);
    expect(washText()).toContain('已全部隔开');

    // 整组左移一格会让砖 4 压到砖 5 → 叠格被拒绝，确认保留
    selectTile('t1');
    clickEl(root.querySelector('#inspect-card [data-move="-1,0"]')!);
    expect(root.querySelector('#notice')!.className).toContain('notice-error');
    expect(root.querySelector('#notice')!.textContent).toContain('叠格');

    expect(washText()).toContain('已全部隔开');
    expect(root.querySelector('[data-seam-id="s2"]')!.getAttribute('class')).toContain('taped');
  });

  it('拆缝取消该缝确认并按新图面重算（2-3 变成不可封共边）', () => {
    prepareStart1Fear3();
    clickEl(root.querySelector('[data-wash-tape="s2"]')!);
    expect(washText()).toContain('已全部隔开');

    clickEl(root.querySelector('[data-seam-remove="s2"]')!);
    expect(root.querySelector('#notice')!.textContent).toContain('贴带确认因拆缝或砖体移动/转动而取消');
    // 砖 2-3 之间变成不可封共边：要隔开砖 3 需贴 J1、J3 两条
    expect(washText()).toContain('待贴接缝');
    expect(root.querySelectorAll('.wash-seam-row')).toHaveLength(2);
    expect(root.querySelector('#seam-list')!.textContent).not.toContain('已贴带');
  });

  it('刷新后恢复选砖与贴带确认；清空全部后一并清除', () => {
    prepareStart1Fear3();
    clickEl(root.querySelector('[data-wash-tape="s2"]')!);
    expect(washText()).toContain('已全部隔开');

    // 模拟刷新：销毁并重新挂载
    app.destroy();
    document.body.innerHTML = '<div id="app"></div>';
    root = document.body.querySelector('#app') as HTMLDivElement;
    app = createApp(root);

    expect(washText()).toContain('已全部隔开');
    expect(washText()).toContain('砖 1'); // 起洗点
    expect(root.querySelector('[data-tile-id="t3"] .wash-fear')).not.toBeNull();
    expect(root.querySelector('[data-seam-id="s2"]')!.getAttribute('class')).toContain('taped');

    // 清空全部（两次点击确认）→ 湿洗计划一并清除
    const clearBtn = root.querySelector('#btn-clear') as HTMLButtonElement;
    clickEl(clearBtn);
    clickEl(clearBtn);
    expect(washText()).toContain('未设置');
    expect(localStorage.getItem('tile-restoration-workbench-wash-v1')).toBeNull();
  });

  it('换演示图时一并清除湿洗选砖与确认', () => {
    prepareStart1Fear3();
    clickEl(root.querySelector('[data-wash-tape="s2"]')!);
    expect(localStorage.getItem('tile-restoration-workbench-wash-v1')).not.toBeNull();

    clickEl(root.querySelector('#btn-demo')!); // 换主演示
    expect(washText()).toContain('未设置');
    expect(localStorage.getItem('tile-restoration-workbench-wash-v1')).toBeNull();
    expect(root.querySelectorAll('.wash-badge')).toHaveLength(0);
    expect(root.querySelectorAll('.tape-band')).toHaveLength(0);
  });

  it('接缝记录里也可直接确认贴带；怕水砖可逐块移出', () => {
    prepareStart1Fear3();
    // 从④接缝记录行点「贴带」
    const row = root.querySelector('[data-seam-row="s2"]')!;
    clickEl(row.querySelector('[data-seam-tape="s2"]')!);
    expect(washText()).toContain('已全部隔开');

    // 移出怕水砖后回到未设置完整状态
    clickEl(root.querySelector('[data-wash-fear-remove="t3"]')!);
    expect(washText()).toContain('尚未标出');
  });
});
