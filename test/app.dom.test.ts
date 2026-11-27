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

function edge(tileId: string, edge: number): SVGElement {
  const el = root.querySelector(`[data-edge="${edge}"][data-tile="${tileId}"]`);
  if (!el) throw new Error(`edge ${tileId}/${edge} not found`);
  return el as SVGElement;
}

function register(number: string): void {
  const input = root.querySelector('#tile-number-input') as HTMLInputElement;
  input.value = number;
  root.querySelector('#register-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

describe('应用 DOM 全流程', () => {
  it('登记砖号后 SVG 出现对应砖，重复砖号显示错误提示', () => {
    register('花01');
    expect(app.getState().tiles).toHaveLength(1);
    expect(root.querySelector('[data-tile-id="t1"]')).not.toBeNull();
    expect(root.textContent).toContain('花01');

    register('花01');
    const notice = root.querySelector('#notice')!;
    expect(notice.className).toContain('notice-error');
    expect(notice.textContent).toContain('已经登记过');
    expect(app.getState().tiles).toHaveLength(1);
  });

  it('点击两条边完成接缝，接缝记录与 J 标记出现', () => {
    register('1');
    register('2');
    // 两块新砖依次放在 (0,0) 与 (1,0)，直接右-左即可
    clickEl(edge('t1', 1));
    expect(root.querySelector('.edge-hit.picked')).not.toBeNull();
    clickEl(edge('t2', 3));

    expect(app.getState().seams).toHaveLength(1);
    expect(root.querySelector('[data-seam-id="s1"]')).not.toBeNull();
    expect(root.querySelector('#seam-list')!.textContent).toContain('J1');
    // 第二块被平移到第一块右侧格位 (1,0)
    const t2 = app.getState().tiles.find((t) => t.id === 't2')!;
    expect([t2.x, t2.y]).toEqual([1, 0]);
  });

  it('载入主演示：4 条缝、2 块锁砖可见', () => {
    clickEl(root.querySelector('#btn-demo')!);
    const s = app.getState();
    expect(s.tiles).toHaveLength(6);
    expect(s.seams).toHaveLength(4);
    expect(root.querySelectorAll('.lock-badge')).toHaveLength(2);
    expect(root.querySelectorAll('.seam-marker')).toHaveLength(4);
  });

  it('接缝列表拆缝：记录减少且砖坐标不变，其余组仍相连', () => {
    clickEl(root.querySelector('#btn-demo')!);
    const before = JSON.stringify(app.getState().tiles.map(({ id, x, y, o }) => ({ id, x, y, o })));

    const removeBtn = root.querySelector('[data-seam-remove="s1"]') as HTMLButtonElement;
    clickEl(removeBtn);

    expect(app.getState().seams).toHaveLength(3);
    const after = JSON.stringify(app.getState().tiles.map(({ id, x, y, o }) => ({ id, x, y, o })));
    expect(after).toBe(before); // 砖体全部留在原位
    expect(root.querySelector('#notice')!.textContent).toContain('保持原位');
  });

  it('锁定表单：新砖按核实数据整体落位并锁定；与已有锁矛盾时提示冲突', () => {
    register('9');
    let form = root.querySelector('#lock-form') as HTMLFormElement;
    (form.querySelector('[name="x"]') as HTMLInputElement).value = '10';
    (form.querySelector('[name="y"]') as HTMLInputElement).value = '10';
    (form.querySelector('[name="o"]') as HTMLSelectElement).value = '2';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    let t9 = app.getState().tiles.find((t) => t.number === '9')!;
    expect(t9.locked).toBe(true);
    expect([t9.x, t9.y, t9.o]).toEqual([10, 10, 2]);

    // 主演示中 t3 与已锁定的 t1 同组，乱填核实数据应被锁定冲突拦截
    clickEl(root.querySelector('#btn-demo')!);
    clickEl(root.querySelector('[data-tile-id="t3"] [data-tile-body]')!);
    form = root.querySelector('#lock-form') as HTMLFormElement;
    (form.querySelector('[name="x"]') as HTMLInputElement).value = '19';
    (form.querySelector('[name="y"]') as HTMLInputElement).value = '13';
    (form.querySelector('[name="o"]') as HTMLSelectElement).value = '3';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(root.querySelector('#notice')!.className).toContain('notice-error');
    expect(root.querySelector('#notice')!.textContent).toContain('锁定冲突');
    const t3 = app.getState().tiles.find((t) => t.id === 't3')!;
    expect(t3.locked).toBe(false);
  });

  it('叠格冲突演练：选指定两边被拦截，接缝数与状态不变，界面提示原因', () => {
    clickEl(root.querySelector('#btn-demo-conflict')!);
    const stateBefore = app.getState();
    expect(stateBefore.seams).toHaveLength(3);

    clickEl(edge('t1', 2)); // 砖1 下边
    clickEl(edge('t3', 0)); // 砖3 上边 -> 同组砖叠格

    const notice = root.querySelector('#notice')!;
    expect(notice.className).toContain('notice-error');
    expect(notice.textContent).toContain('同组砖叠格');
    expect(app.getState().seams).toHaveLength(3);
    expect(app.getState()).toBe(stateBefore); // 失败保留原状态引用
    // 第一选仍保留，便于改选
    expect(root.querySelector('.edge-hit.picked')).not.toBeNull();
  });

  it('两组都锁定且不吻合时提示锁定冲突', () => {
    clickEl(root.querySelector('#btn-demo')!);
    // t1 与 t6 都是锁定砖且不相邻，任选两边
    clickEl(edge('t1', 0));
    clickEl(edge('t6', 0));
    const notice = root.querySelector('#notice')!;
    expect(notice.className).toContain('notice-error');
    expect(notice.textContent).toContain('锁定冲突');
    expect(app.getState().seams).toHaveLength(4);
  });

  it('方向按钮可整体移动未锁定砖组，锁定组被阻止', () => {
    register('1');
    const btn = root.querySelector('[data-move="1,0"]') as HTMLButtonElement;
    clickEl(btn);
    const t1 = app.getState().tiles.find((t) => t.id === 't1')!;
    expect(t1.x).toBe(1);

    // 演示场景中 t1 锁定，选中后移动应被拒绝
    clickEl(root.querySelector('#btn-demo')!);
    clickEl(root.querySelector('[data-tile-id="t1"] [data-tile-body]')!);
    const xBefore = app.getState().tiles.find((t) => t.id === 't1')!.x;
    clickEl(root.querySelector('#inspect-card [data-move="1,0"]')!);
    expect(root.querySelector('#notice')!.textContent).toContain('锁定');
    expect(app.getState().tiles.find((t) => t.id === 't1')!.x).toBe(xBefore);
  });
});
