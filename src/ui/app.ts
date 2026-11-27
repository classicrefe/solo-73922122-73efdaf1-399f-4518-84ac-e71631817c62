import type { EdgeIndex, OpResult, Orientation, WorkState } from '../domain/types';
import { CELL_PX } from '../domain/types';
import {
  addSeam,
  createInitialState,
  lockTile,
  moveGroup,
  registerTile,
  removeSeam,
  rotateGroup,
  unlockTile,
  getTile,
} from '../domain/workbench';
import { groupIdsOf } from '../domain/groups';
import { buildDemoState, buildOverlapDemoState, buildWashDemoState } from '../domain/demo';
import {
  clearSavedState,
  clearWashPlan,
  loadState,
  loadWashPlan,
  saveState,
  saveWashPlan,
} from '../domain/storage';
import { computeWashPlan, pruneTapedSeams, type WashPlan } from '../domain/wash';
import { groupColorMap, renderGridSvg, SVG_W, type PoseOverride, type WashOverlay } from './grid-view';

export interface AppHandle {
  getState(): WorkState;
  destroy(): void;
}

type NoticeKind = 'ok' | 'error' | 'info';
interface Notice {
  kind: NoticeKind;
  text: string;
}
interface LogEntry {
  id: number;
  kind: NoticeKind;
  text: string;
  time: string;
}

const EDGE_LABELS = ['上边', '右边', '下边', '左边'];

const SHELL = `
<div class="app">
  <header class="topbar">
    <div class="brand">
      <span class="brand-mark">❀</span>
      <div>
        <h1>旧花砖复原台</h1>
        <p>登记砖号 · 选边接缝 · 现场锁定 · 整组平移 / 90° 转向 · 拆缝</p>
      </div>
    </div>
    <div class="top-actions">
      <button id="btn-demo" class="btn btn-primary" type="button">载入主演示</button>
      <button id="btn-demo-conflict" class="btn btn-warn" type="button">叠格冲突演练</button>
      <button id="btn-demo-wash" class="btn btn-wash" type="button">湿洗演练</button>
      <button id="btn-clear" class="btn btn-ghost danger" type="button">清空全部</button>
    </div>
  </header>

  <main class="layout">
    <section class="canvas-card">
      <div id="notice" class="notice" aria-live="polite"></div>
      <div id="grid-host" class="grid-host"></div>
      <div class="canvas-legend">
        <span><i class="lg lg-group"></i>彩色描边＝接缝相连的砖组</span>
        <span><i class="lg lg-lock"></i>金锁标＝现场核实锁定</span>
        <span><i class="lg lg-edge"></i>砖边蓝条＝点击选为相贴边</span>
        <span><i class="lg lg-seam"></i>圆点 Jn＝接缝，点击后可在右侧拆除</span>
        <span><i class="lg lg-wash"></i>洗＝起洗点</span>
        <span><i class="lg lg-fear"></i>怕＝怕水砖</span>
        <span><i class="lg lg-totape"></i>橙圈＝待贴接缝</span>
        <span><i class="lg lg-tape"></i>黄带＝已贴防水带</span>
        <span><i class="lg lg-leak"></i>红虚线＝漏水路径</span>
        <span class="drag-tip">拖动砖体＝整组平移；方向键也可微调</span>
      </div>
    </section>

    <aside class="sidebar">
      <section class="card guide-card">
        <h2>演示步骤</h2>
        <ol>
          <li>点「载入主演示」：已有 J1–J4 接缝与锁定砖 1、6。</li>
          <li>接缝：点两块砖上的蓝色边条，选择相贴的两条边；未锁定的后选组会自动整体落位。</li>
          <li>锁定：选中砖，在下方填入现场格位与朝向并锁定；再接缝时锁定砖不动。</li>
          <li>拆分：在「接缝记录」里点「拆缝」，砖原地不动，其余缝继续成组。</li>
          <li>冲突：点「叠格冲突演练」后按提示选边，可看到原因提示且原图/记录不变。</li>
          <li>湿洗：点「湿洗演练」，在⑤把一块砖设为起洗点、再标怕水砖；按给出的最少条数逐条「确认贴带」。改图（移动/转动/拆缝）会取消相关贴带确认并自动复核。</li>
        </ol>
      </section>

      <section class="card">
        <h2>① 登记砖号</h2>
        <form id="register-form" class="row-form">
          <input id="tile-number-input" name="number" maxlength="8" placeholder="砖号，如 花-07" autocomplete="off" />
          <button class="btn btn-primary" type="submit">登记</button>
        </form>
      </section>

      <section class="card">
        <h2>② 接缝选边</h2>
        <div id="seam-status" class="seam-status"></div>
        <button id="btn-cancel-pick" class="btn btn-ghost" type="button" hidden>取消选边 (Esc)</button>
      </section>

      <section id="inspect-card" class="card"></section>

      <section class="card">
        <h2>④ 接缝记录 <span id="seam-count" class="count-badge"></span></h2>
        <div id="seam-list" class="seam-list"></div>
      </section>

      <section class="card wash-card">
        <h2>⑤ 局部湿洗 · 防水贴带</h2>
        <div id="wash-body"></div>
      </section>

      <section class="card log-card">
        <h2>操作记录</h2>
        <ul id="log-list" class="log-list"></ul>
      </section>
    </aside>
  </main>
</div>`;

export function createApp(root: HTMLElement): AppHandle {
  root.innerHTML = SHELL;

  let state: WorkState = loadState() ?? createInitialState();
  // 局部湿洗计划：起洗点、怕水砖、已确认贴带的接缝（刷新后恢复）
  const savedWash = loadWashPlan(state);
  let washStartId: string | null = savedWash?.startId ?? null;
  let washFearIds: string[] = savedWash?.fearIds ?? [];
  let tapedSeams: Set<string> = new Set(savedWash?.taped ?? []);
  let selectedTileId: string | null = state.tiles[0]?.id ?? null;
  let selectedSeamId: string | null = null;
  let pendingEdge: { tileId: string; edge: EdgeIndex } | null = null;
  let notice: Notice | null = state.tiles.length > 0
    ? { kind: 'info', text: '已恢复上次自动存档；可继续操作，或点「清空全部」重来。' }
    : { kind: 'info', text: '登记砖号或载入演示场景开始。' };
  let logs: LogEntry[] = [];
  let logSeq = 0;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let clearArmed = false;
  let clearTimer: ReturnType<typeof setTimeout> | undefined;

  const gridHost = root.querySelector('#grid-host') as HTMLElement;
  const noticeBox = root.querySelector('#notice') as HTMLElement;
  const inspectCard = root.querySelector('#inspect-card') as HTMLElement;
  const seamStatus = root.querySelector('#seam-status') as HTMLElement;
  const cancelPickBtn = root.querySelector('#btn-cancel-pick') as HTMLButtonElement;
  const seamList = root.querySelector('#seam-list') as HTMLElement;
  const seamCount = root.querySelector('#seam-count') as HTMLElement;
  const washBody = root.querySelector('#wash-body') as HTMLElement;
  const logList = root.querySelector('#log-list') as HTMLElement;
  const clearBtn = root.querySelector('#btn-clear') as HTMLButtonElement;
  const numberInput = root.querySelector('#tile-number-input') as HTMLInputElement;

  /* ---------------- 湿洗计划 ---------------- */

  function currentWashPlan(): WashPlan {
    return computeWashPlan(state, { startId: washStartId, fearIds: washFearIds }, tapedSeams);
  }

  function persistWash(): void {
    saveWashPlan({ startId: washStartId, fearIds: washFearIds, taped: [...tapedSeams] });
  }

  function resetWash(): void {
    washStartId = null;
    washFearIds = [];
    tapedSeams = new Set();
    clearWashPlan();
  }

  function washOverlay(): WashOverlay {
    const plan = currentWashPlan();
    return {
      startId: washStartId,
      fearIds: new Set(washFearIds),
      toTape: new Set(plan.status === 'plan' ? plan.toTape : []),
      taped: tapedSeams,
      leakPath: plan.status === 'leak' ? plan.path : [],
    };
  }

  function confirmTape(seamId: string): void {
    const seam = state.seams.find((s) => s.id === seamId);
    if (!seam || tapedSeams.has(seamId)) return;
    tapedSeams.add(seamId);
    persistWash();
    const plan = currentWashPlan();
    let text = `接缝 J${seam.no} 已确认贴带，该缝阻水。`;
    if (plan.status === 'isolated') text += ' 全部怕水砖已隔开。';
    else if (plan.status === 'plan') text += ` 还剩 ${plan.toTape.length} 条待贴。`;
    notice = { kind: 'ok', text };
    addLog('ok', text);
    renderAll();
  }

  /** 选砖变化后，让提示条同步最新的湿洗结论（避免残留过期结论） */
  function refreshWashNotice(): void {
    const plan = currentWashPlan();
    if (plan.status === 'leak') {
      notice = { kind: 'error', text: '湿洗复核：怎么贴都隔不开，图上已用红虚线标出漏水路径（全为不可封共边）。' };
    } else if (plan.status === 'isolated') {
      notice = { kind: 'ok', text: '湿洗复核：已全部隔开，水路到不了任何怕水砖。' };
    } else if (plan.status === 'plan') {
      notice = { kind: 'info', text: `湿洗复核：待贴接缝 ${plan.toTape.length} 条（已是最少），请逐条确认贴带。` };
    } else {
      notice = null;
    }
  }

  function renderWash(): void {
    const plan = currentWashPlan();
    const startTile = washStartId ? getTile(state, washStartId) : undefined;
    const sel = selectedTileId ? getTile(state, selectedTileId) : undefined;
    const selIsStart = sel !== undefined && sel.id === washStartId;
    const selIsFear = sel !== undefined && washFearIds.includes(sel.id);

    const fearChips = washFearIds.length === 0
      ? '<span class="muted">尚未标出</span>'
      : washFearIds
          .map((id) => {
            const t = getTile(state, id);
            if (!t) return '';
            return `<span class="wash-chip chip-fear">砖 ${escapeHtml(t.number)}<button type="button" class="chip-x" data-wash-fear-remove="${id}" title="移出怕水砖">×</button></span>`;
          })
          .join('');

    let verdict: string;
    if (plan.status === 'idle') {
      verdict = '<p class="muted">点选一块砖「设为起洗点」，再从其余砖中标出至少一块怕水砖；这里会给出条数最少的贴带方案。</p>';
    } else if (plan.status === 'isolated') {
      verdict = `<div class="wash-verdict verdict-ok">✓ 已全部隔开：水路到不了任何怕水砖。${tapedSeams.size > 0 ? '当前贴带有效。' : '无需贴带。'}</div>`;
    } else if (plan.status === 'leak') {
      const names = plan.path.map((id) => `砖 ${escapeHtml(getTile(state, id)?.number ?? '?')}`).join(' → ');
      verdict = `<div class="wash-verdict verdict-leak">⚠ 怎么贴都隔不开：存在全由不可封共边连成的漏水路径<br><b>${names}</b><br>可先改图（移开砖或沿水路补登接缝）再复核。</div>`;
    } else {
      const rows = plan.toTape
        .map((sid) => {
          const s = state.seams.find((x) => x.id === sid)!;
          const a = getTile(state, s.a);
          const b = getTile(state, s.b);
          return `<div class="wash-seam-row">
            <span class="wash-seam-desc"><b>J${s.no}</b> 砖 ${escapeHtml(a?.number ?? '?')}·${EDGE_LABELS[s.ea]} ↔ 砖 ${escapeHtml(b?.number ?? '?')}·${EDGE_LABELS[s.eb]}</span>
            <button type="button" class="btn btn-small btn-tape" data-wash-tape="${s.id}">确认贴带</button>
          </div>`;
        })
        .join('');
      verdict = `<div class="wash-verdict verdict-plan">待贴接缝 <b>${plan.toTape.length}</b> 条（已是最少），请逐条确认贴带：</div>${rows}`;
    }

    const tapedList = state.seams.filter((s) => tapedSeams.has(s.id));
    const tapedHtml = tapedList.length > 0
      ? `<div class="wash-taped">已贴带：${tapedList.map((s) => `<span class="wash-chip chip-taped">J${s.no} ✓</span>`).join('')}</div>`
      : '';

    const selLabel = sel ? `（砖 ${escapeHtml(sel.number)}）` : '';
    washBody.innerHTML = `
      <div class="wash-row">
        <span class="wash-label">起洗点</span>
        ${startTile ? `<span class="wash-chip chip-start">砖 ${escapeHtml(startTile.number)}</span>` : '<span class="muted">未设置</span>'}
      </div>
      <div class="wash-row">
        <span class="wash-label">怕水砖</span>
        <span class="wash-chips">${fearChips}</span>
      </div>
      <div class="wash-actions">
        <button type="button" id="wash-set-start" class="btn btn-small" ${!sel || selIsStart ? 'disabled' : ''}>把选中砖${selLabel}设为起洗点</button>
        <button type="button" id="wash-toggle-fear" class="btn btn-small" ${!sel || selIsStart ? 'disabled' : ''}>${selIsFear ? '把选中砖移出怕水砖' : `把选中砖${selLabel}标为怕水砖`}</button>
        <button type="button" id="wash-clear" class="btn btn-small btn-ghost" ${!washStartId && washFearIds.length === 0 && tapedSeams.size === 0 ? 'disabled' : ''}>清空湿洗计划</button>
      </div>
      ${verdict}
      ${tapedHtml}`;
  }

  function onWashClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const tapeBtn = target.closest<HTMLElement>('[data-wash-tape]');
    if (tapeBtn) {
      confirmTape(tapeBtn.dataset.washTape!);
      return;
    }
    const fearRemove = target.closest<HTMLElement>('[data-wash-fear-remove]');
    if (fearRemove) {
      const id = fearRemove.dataset.washFearRemove!;
      const t = getTile(state, id);
      washFearIds = washFearIds.filter((x) => x !== id);
      persistWash();
      addLog('info', `砖 ${t?.number ?? '?'} 已移出怕水砖。`);
      refreshWashNotice();
      renderAll();
      return;
    }
    if (target.id === 'wash-set-start' && selectedTileId) {
      const t = getTile(state, selectedTileId);
      washStartId = selectedTileId;
      washFearIds = washFearIds.filter((x) => x !== selectedTileId);
      persistWash();
      addLog('info', `砖 ${t?.number ?? '?'} 已设为起洗点。`);
      refreshWashNotice();
      renderAll();
      return;
    }
    if (target.id === 'wash-toggle-fear' && selectedTileId && selectedTileId !== washStartId) {
      const t = getTile(state, selectedTileId);
      if (washFearIds.includes(selectedTileId)) {
        washFearIds = washFearIds.filter((x) => x !== selectedTileId);
        addLog('info', `砖 ${t?.number ?? '?'} 已移出怕水砖。`);
      } else {
        washFearIds = [...washFearIds, selectedTileId];
        addLog('info', `砖 ${t?.number ?? '?'} 已标为怕水砖。`);
      }
      persistWash();
      refreshWashNotice();
      renderAll();
      return;
    }
    if (target.id === 'wash-clear') {
      resetWash();
      notice = { kind: 'info', text: '湿洗计划已清空（起洗点、怕水砖与全部贴带确认）。' };
      addLog('info', notice.text);
      renderAll();
    }
  }

  /* ---------------- 渲染 ---------------- */

  function renderNotice(): void {
    if (!notice) {
      noticeBox.className = 'notice';
      noticeBox.textContent = '';
      return;
    }
    noticeBox.className = `notice show notice-${notice.kind}`;
    const badge = notice.kind === 'error' ? '!' : notice.kind === 'ok' ? '✓' : 'i';
    noticeBox.innerHTML = `
      <span class="notice-badge badge-${notice.kind}">${badge}</span>
      <span class="notice-text"></span>
      <button class="notice-close" type="button" aria-label="关闭提示">×</button>`;
    (noticeBox.querySelector('.notice-text') as HTMLElement).textContent = notice.text;
  }

  function addLog(kind: NoticeKind, text: string): void {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    logs.unshift({ id: ++logSeq, kind, text, time });
    if (logs.length > 40) logs = logs.slice(0, 40);
  }

  function renderLog(): void {
    if (logs.length === 0) {
      logList.innerHTML = '<li class="log-empty">暂无操作记录</li>';
      return;
    }
    logList.innerHTML = logs
      .map((l) => `<li class="log-${l.kind}"><time>${l.time}</time><span></span></li>`)
      .join('');
    // 文本走 textContent，避免砖号中的特殊字符破坏结构
    logList.querySelectorAll('li').forEach((li, i) => {
      (li.querySelector('span') as HTMLElement).textContent = logs[i].text;
    });
  }

  function renderGrid(preview?: Map<string, PoseOverride> | null, previewInvalid = false): void {
    gridHost.innerHTML = renderGridSvg({
      state,
      selectedTileId,
      selectedSeamId,
      pendingEdge,
      preview: preview ?? dragPreview,
      previewInvalid,
      colorMap: groupColorMap(state),
      wash: washOverlay(),
    });
  }

  function renderSeamStatus(): void {
    if (!pendingEdge) {
      seamStatus.innerHTML = '还没选边。直接点击砖上的<span class="edge-token">蓝色边条</span>，先选第一块砖的一条边。';
      cancelPickBtn.hidden = true;
      return;
    }
    const t = getTile(state, pendingEdge.tileId);
    seamStatus.innerHTML = `已选 <b>砖 ${t?.number ?? '?'}</b> 的
      <span class="edge-token picked">${EDGE_LABELS[pendingEdge.edge]}</span>，
      请点击<b>另一块砖</b>上要相贴的那条边。`;
    cancelPickBtn.hidden = false;
  }

  function renderInspect(): void {
    const t = selectedTileId ? getTile(state, selectedTileId) : undefined;
    if (!t) {
      inspectCard.innerHTML = `
        <h2>③ 选中砖 · 现场锁定</h2>
        <p class="muted">点击方格中的砖，可查看砖组、整体移动/转向，并按现场核实数据锁定。</p>`;
      return;
    }
    const ids = groupIdsOf(state, t.id);
    const members = state.tiles.filter((x) => ids.has(x.id));
    const locker = members.find((x) => x.locked);
    inspectCard.innerHTML = `
      <h2>③ 选中砖 · 现场锁定</h2>
      <div class="inspect-head">
        <span class="inspect-number">砖 ${escapeHtml(t.number)}</span>
        ${t.locked ? '<span class="badge badge-lock">已锁定</span>' : '<span class="badge">未锁定</span>'}
      </div>
      <dl class="kv">
        <dt>当前格位</dt><dd>(${t.x}, ${t.y})</dd>
        <dt>当前朝向</dt><dd>${t.o * 90}°</dd>
        <dt>所在砖组</dt><dd>${members.map((m) => escapeHtml(m.number)).join('、')}（${ids.size} 块）</dd>
      </dl>
      ${locker && locker.id !== t.id ? `<p class="warn-line"><svg class="mini-lock" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>组内砖 ${escapeHtml(locker.number)} 已锁定，整组位姿受保护。</p>` : ''}
      <div class="move-pad">
        <div class="dpad">
          <button type="button" data-move="0,-1" title="整组上移一格">↑</button>
          <div>
            <button type="button" data-move="-1,0" title="整组左移一格">←</button>
            <button type="button" data-move="1,0" title="整组右移一格">→</button>
          </div>
          <button type="button" data-move="0,1" title="整组下移一格">↓</button>
        </div>
        <div class="rot-pad">
          <button type="button" data-rotate="-1">⟲ 左转 90°</button>
          <button type="button" data-rotate="1">右转 90° ⟳</button>
        </div>
      </div>
      <form id="lock-form" class="lock-form">
        <fieldset>
          <legend>现场核实格位与朝向</legend>
          <label>列 x <input name="x" type="number" min="0" max="23" step="1" value="${t.x}" required /></label>
          <label>行 y <input name="y" type="number" min="0" max="15" step="1" value="${t.y}" required /></label>
          <label>朝向
            <select name="o">
              <option value="0" ${t.o === 0 ? 'selected' : ''}>0°</option>
              <option value="1" ${t.o === 1 ? 'selected' : ''}>90°（顺时针）</option>
              <option value="2" ${t.o === 2 ? 'selected' : ''}>180°</option>
              <option value="3" ${t.o === 3 ? 'selected' : ''}>270°</option>
            </select>
          </label>
          <button class="btn btn-lock" type="submit">${t.locked ? '按核实数据更新锁定' : '核实无误，锁定此砖（整组落位）'}</button>
          ${t.locked ? '<button id="unlock-btn" class="btn btn-ghost" type="button">解锁此砖</button>' : ''}
        </fieldset>
      </form>`;
  }

  function renderSeamList(): void {
    seamCount.textContent = String(state.seams.length);
    if (state.seams.length === 0) {
      seamList.innerHTML = '<p class="muted">还没有接缝。用两块砖的边条登记第一条缝吧。</p>';
      return;
    }
    const plan = currentWashPlan();
    const toTapeSet = new Set(plan.status === 'plan' ? plan.toTape : []);
    seamList.innerHTML = state.seams
      .map((s) => {
        const a = getTile(state, s.a);
        const b = getTile(state, s.b);
        const taped = tapedSeams.has(s.id);
        return `
        <div class="seam-row ${selectedSeamId === s.id ? 'active' : ''} ${toTapeSet.has(s.id) ? 'to-tape' : ''}" data-seam-row="${s.id}">
          <div class="seam-desc">
            <b>J${s.no}</b>
            <span>砖 ${escapeHtml(a?.number ?? '?')} · ${EDGE_LABELS[s.ea]}</span>
            <span class="seam-x">↔</span>
            <span>砖 ${escapeHtml(b?.number ?? '?')} · ${EDGE_LABELS[s.eb]}</span>
          </div>
          <div class="seam-row-actions">
            ${taped
              ? '<span class="tape-badge" title="已确认贴带，该缝阻水">已贴带</span>'
              : `<button class="btn btn-small btn-tape" type="button" data-seam-tape="${s.id}" title="确认在这条缝上贴防水带">贴带</button>`}
            <button class="btn btn-small btn-danger-ghost" type="button" data-seam-remove="${s.id}">拆缝</button>
          </div>
        </div>`;
      })
      .join('');
  }

  function renderAll(): void {
    renderNotice();
    renderGrid();
    renderSeamStatus();
    renderInspect();
    renderSeamList();
    renderWash();
    renderLog();
  }

  /* ---------------- 结果提交 ---------------- */

  function commit(r: OpResult): void {
    if (r.ok) {
      // 改图复核：拆缝或缝两侧砖移动/转动 → 取消该缝的贴带确认
      const kept = pruneTapedSeams(state, r.state, tapedSeams);
      const dropped = tapedSeams.size - kept.size;
      tapedSeams = kept;
      state = r.state;
      let message = r.message;
      if (dropped > 0) {
        message += ` 注意：${dropped} 条接缝的贴带确认因拆缝或砖体移动/转动而取消，需重新贴带。`;
      }
      notice = { kind: 'ok', text: message };
      addLog('ok', message);
      saveState(state);
      persistWash();
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        if (notice?.kind === 'ok') {
          notice = null;
          renderNotice();
        }
      }, 8000);
      renderAll();
    } else {
      // 失败：只刷新提示与记录，方格图/表单/记录/贴带确认均保持原样
      notice = { kind: 'error', text: r.error };
      addLog('error', r.error);
      renderNotice();
      renderLog();
    }
  }

  /* ---------------- 选边接缝 ---------------- */

  function chooseEdge(tileId: string, edge: EdgeIndex): void {
    selectedTileId = tileId;
    selectedSeamId = null;
    if (!pendingEdge) {
      pendingEdge = { tileId, edge };
      renderGrid();
      renderSeamStatus();
      renderInspect();
      renderWash();
      return;
    }
    if (pendingEdge.tileId === tileId && pendingEdge.edge === edge) {
      pendingEdge = null;
      renderGrid();
      renderSeamStatus();
      return;
    }
    if (pendingEdge.tileId === tileId) {
      // 同一块砖改选另一条边
      pendingEdge = { tileId, edge };
      renderGrid();
      renderSeamStatus();
      return;
    }
    const r = addSeam(state, {
      aId: pendingEdge.tileId,
      ea: pendingEdge.edge,
      bId: tileId,
      eb: edge,
    });
    if (r.ok) pendingEdge = null;
    commit(r);
    if (!r.ok) {
      // 失败后保留第一选，刷新选中态即可
      renderGrid();
      renderSeamStatus();
      renderInspect();
      renderWash();
    }
  }

  function cancelPicking(): void {
    pendingEdge = null;
    renderGrid();
    renderSeamStatus();
  }

  /* ---------------- 拖动整组 ---------------- */

  interface DragState {
    tileId: string;
    startClientX: number;
    startClientY: number;
    dx: number;
    dy: number;
    moved: boolean;
  }
  let drag: DragState | null = null;
  let dragPreview: Map<string, PoseOverride> | null = null;
  let suppressClick = false;

  function pointerToCellDelta(clientX: number, clientY: number, startX: number, startY: number): { dx: number; dy: number } {
    const svg = gridHost.querySelector('#grid-svg') as SVGSVGElement | null;
    let cellOnScreen = CELL_PX;
    if (svg) {
      const rect = svg.getBoundingClientRect();
      cellOnScreen = CELL_PX * (rect.width / SVG_W) || CELL_PX;
    }
    return {
      dx: Math.round((clientX - startX) / cellOnScreen),
      dy: Math.round((clientY - startY) / cellOnScreen),
    };
  }

  function onPointerMove(e: PointerEvent): void {
    if (!drag) return;
    const { dx, dy } = pointerToCellDelta(e.clientX, e.clientY, drag.startClientX, drag.startClientY);
    if (!drag.moved && (Math.abs(e.clientX - drag.startClientX) > 4 || Math.abs(e.clientY - drag.startClientY) > 4)) {
      drag.moved = true;
    }
    if (dx === drag.dx && dy === drag.dy) return;
    drag.dx = dx;
    drag.dy = dy;
    if (dx === 0 && dy === 0) {
      dragPreview = null;
      renderGrid();
      return;
    }
    const probe = moveGroup(state, drag.tileId, dx, dy);
    if (probe.ok) {
      dragPreview = new Map(probe.state.tiles.map((t) => [t.id, { x: t.x, y: t.y, o: t.o }]));
      renderGrid(dragPreview, false);
    } else {
      // 非法落点：按刚性平移给出红色预览
      const ids = groupIdsOf(state, drag.tileId);
      dragPreview = new Map();
      for (const t of state.tiles) {
        if (ids.has(t.id)) dragPreview.set(t.id, { x: t.x + dx, y: t.y + dy, o: t.o });
      }
      renderGrid(dragPreview, true);
    }
  }

  function cancelDrag(): void {
    if (!drag) return;
    drag = null;
    dragPreview = null;
    window.removeEventListener('pointermove', onPointerMove);
    renderGrid();
  }

  function onPointerUp(): void {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointercancel', cancelDrag);
    if (!drag) return;
    const d = drag;
    drag = null;
    dragPreview = null;
    if (d.moved) suppressClick = true;
    if (d.dx !== 0 || d.dy !== 0) {
      commit(moveGroup(state, d.tileId, d.dx, d.dy));
    } else {
      renderGrid();
    }
  }

  function onGridPointerDown(e: PointerEvent): void {
    const target = e.target as Element | null;
    if (!target || !target.closest) return;
    const body = target.closest('[data-tile-body]');
    if (!body) return;
    const tileG = body.closest('[data-tile-id]') as HTMLElement | null;
    if (!tileG) return;
    const id = tileG.dataset.tileId!;
    selectedTileId = id;
    selectedSeamId = null;
    drag = { tileId: id, startClientX: e.clientX, startClientY: e.clientY, dx: 0, dy: 0, moved: false };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp, { once: true });
    window.addEventListener('pointercancel', cancelDrag, { once: true });
    renderGrid();
    renderInspect();
    renderWash();
  }

  function onGridClick(e: MouseEvent): void {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const target = e.target as Element | null;
    if (!target || !target.closest) return;

    const edgeEl = target.closest('[data-edge]') as HTMLElement | null;
    if (edgeEl) {
      e.stopPropagation();
      chooseEdge(edgeEl.dataset.tile!, Number(edgeEl.dataset.edge) as EdgeIndex);
      return;
    }
    const seamEl = target.closest('[data-seam-id]') as HTMLElement | null;
    if (seamEl) {
      selectedSeamId = seamEl.dataset.seamId!;
      renderGrid();
      renderSeamList();
      return;
    }
    const tileEl = target.closest('[data-tile-id]') as HTMLElement | null;
    if (tileEl) {
      selectedTileId = tileEl.dataset.tileId!;
      selectedSeamId = null;
      renderGrid();
      renderInspect();
      renderSeamList();
      renderWash();
      return;
    }
    // 点空白：取消接缝选中
    selectedSeamId = null;
    renderGrid();
    renderSeamList();
  }

  /* ---------------- 侧栏事件 ---------------- */

  function onRegisterSubmit(e: Event): void {
    e.preventDefault();
    const r = registerTile(state, numberInput.value);
    commit(r);
    if (r.ok) {
      numberInput.value = '';
      numberInput.focus();
      selectedTileId = r.state.tiles[r.state.tiles.length - 1]?.id ?? selectedTileId;
      renderAll();
    }
  }

  function onSidebarClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const moveBtn = target.closest<HTMLElement>('[data-move]');
    if (moveBtn && selectedTileId) {
      const [dx, dy] = moveBtn.dataset.move!.split(',').map(Number);
      commit(moveGroup(state, selectedTileId, dx, dy));
      return;
    }
    const rotBtn = target.closest<HTMLElement>('[data-rotate]');
    if (rotBtn && selectedTileId) {
      commit(rotateGroup(state, selectedTileId, Number(rotBtn.dataset.rotate) === 1 ? 1 : -1));
      return;
    }
    const removeBtn = target.closest<HTMLElement>('[data-seam-remove]');
    if (removeBtn) {
      e.stopPropagation();
      const id = removeBtn.dataset.seamRemove!;
      const r = removeSeam(state, id);
      if (selectedSeamId === id) selectedSeamId = null;
      commit(r);
      return;
    }
    const tapeBtn = target.closest<HTMLElement>('[data-seam-tape]');
    if (tapeBtn) {
      e.stopPropagation();
      confirmTape(tapeBtn.dataset.seamTape!);
      return;
    }
    const row = target.closest<HTMLElement>('[data-seam-row]');
    if (row && !target.closest('[data-seam-remove]')) {
      selectedSeamId = row.dataset.seamRow!;
      renderGrid();
      renderSeamList();
      return;
    }
    if (target.id === 'unlock-btn' && selectedTileId) {
      commit(unlockTile(state, selectedTileId));
    }
  }

  function onLockSubmit(e: Event): void {
    e.preventDefault();
    if (!selectedTileId) return;
    const form = inspectCard.querySelector('#lock-form') as HTMLFormElement;
    const data = new FormData(form);
    const x = Number(data.get('x'));
    const y = Number(data.get('y'));
    const o = Number(data.get('o')) as Orientation;
    commit(lockTile(state, selectedTileId, x, y, o));
  }

  function onKeyDown(e: KeyboardEvent): void {
    const el = document.activeElement as HTMLElement | null;
    const typing = el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA');
    if (e.key === 'Escape') {
      if (pendingEdge) cancelPicking();
      else if (selectedTileId || selectedSeamId) {
        selectedTileId = null;
        selectedSeamId = null;
        renderAll();
      }
      return;
    }
    if (typing || !selectedTileId) return;
    const dirs: Record<string, [number, number]> = {
      ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
    };
    if (dirs[e.key]) {
      e.preventDefault();
      const [dx, dy] = dirs[e.key];
      commit(moveGroup(state, selectedTileId, dx, dy));
    }
  }

  /* ---------------- 顶部按钮 ---------------- */

  function loadDemo(kind: 'main' | 'conflict' | 'wash'): void {
    state = kind === 'main'
      ? buildDemoState()
      : kind === 'conflict'
        ? buildOverlapDemoState()
        : buildWashDemoState();
    pendingEdge = null;
    selectedSeamId = null;
    selectedTileId = state.tiles[0]?.id ?? null;
    numberInput.value = '';
    resetWash(); // 换演示图时一并清除湿洗选砖与贴带确认
    saveState(state);
    const text = kind === 'main'
      ? '主演示场景已载入：砖 1 与砖 6 为锁定砖，J1–J4 为已登记接缝。可直接试拆缝或继续接新缝。'
      : kind === 'conflict'
        ? '叠格冲突演练已载入：请依次点 砖1 的「下边」和 砖3 的「上边」，将看到“同组砖叠格”拦截，原图与记录不变。'
        : '湿洗演练已载入：砖 1-4 由 J1–J3 连成组，砖 5 与砖 1、砖 4 相邻但没登记接缝（不可封共边）。在⑤设起洗点与怕水砖试试：起洗 1 怕水 3 → 待贴 1 条；起洗 1 怕水 4 → 漏水路径。';
    notice = { kind: 'info', text };
    addLog('info', text);
    renderAll();
  }

  function onTopClick(e: MouseEvent): void {
    const id = (e.target as HTMLElement).id;
    if (id === 'btn-demo') loadDemo('main');
    else if (id === 'btn-demo-conflict') loadDemo('conflict');
    else if (id === 'btn-demo-wash') loadDemo('wash');
    else if (id === 'btn-clear') {
      if (!clearArmed) {
        clearArmed = true;
        clearBtn.textContent = '再点一次确认清空';
        clearBtn.classList.add('armed');
        clearTimer = setTimeout(() => {
          clearArmed = false;
          clearBtn.textContent = '清空全部';
          clearBtn.classList.remove('armed');
        }, 3000);
      } else {
        if (clearTimer) clearTimeout(clearTimer);
        clearArmed = false;
        clearBtn.textContent = '清空全部';
        clearBtn.classList.remove('armed');
        state = createInitialState();
        pendingEdge = null;
        selectedTileId = null;
        selectedSeamId = null;
        resetWash(); // 清空时一并清除湿洗选砖与贴带确认
        clearSavedState();
        notice = { kind: 'info', text: '已清空方格图、全部接缝记录与湿洗计划。' };
        addLog('info', notice.text);
        renderAll();
      }
    } else if ((e.target as HTMLElement).classList.contains('notice-close')) {
      notice = null;
      renderNotice();
    } else if (id === 'btn-cancel-pick') {
      cancelPicking();
    }
  }

  /* ---------------- 绑定与启动 ---------------- */

  gridHost.addEventListener('click', onGridClick);
  gridHost.addEventListener('pointerdown', onGridPointerDown);
  (root.querySelector('.top-actions') as HTMLElement).addEventListener('click', onTopClick);
  cancelPickBtn.addEventListener('click', () => cancelPicking());
  root.querySelector('#register-form')!.addEventListener('submit', onRegisterSubmit);
  inspectCard.addEventListener('click', onSidebarClick);
  seamList.addEventListener('click', onSidebarClick);
  washBody.addEventListener('click', onWashClick);
  inspectCard.addEventListener('submit', onLockSubmit);
  noticeBox.addEventListener('click', onTopClick);
  document.addEventListener('keydown', onKeyDown);

  renderAll();

  return {
    getState: () => state,
    destroy() {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointercancel', cancelDrag);
      if (noticeTimer) clearTimeout(noticeTimer);
      if (clearTimer) clearTimeout(clearTimer);
      root.innerHTML = '';
    },
  };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}
