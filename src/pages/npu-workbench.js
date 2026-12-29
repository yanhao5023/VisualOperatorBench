(() => {
  'use strict';

  // -------------------------------------------------------------------------
  // Embedded Data & Constants
  // -------------------------------------------------------------------------
  const RAW = window.NPU_WORKBENCH_DATA || JSON.parse(document.getElementById('wb-data').textContent);
  const DATASETS = RAW.datasets;
  let ONBOARD_ROWS = RAW.onboardRows.slice();

  const FREQ_GHZ = 1.65; // 950DT nominal 1650 MHz

  const LANES = [
    { id: 0,  group: 'AIC', short: 'MTE2',    full: 'AIC · MTE2',    kind: 'mte',    color: '#0d9488' },
    { id: 1,  group: 'AIC', short: 'MTE1',    full: 'AIC · MTE1',    kind: 'mte1',   color: '#14b8a6' },
    { id: 2,  group: 'AIC', short: 'Cube',    full: 'AIC · Cube',    kind: 'cube',   color: '#1a73e8' },
    { id: 3,  group: 'AIC', short: 'Fixpipe', full: 'AIC · Fixpipe', kind: 'fixp',   color: '#d97706' },
    { id: 4,  group: 'AIC', short: 'Scalar',  full: 'AIC · Scalar',  kind: 'scalar', color: '#64748b' },
    { id: 5,  group: 'V0',  short: 'MTE2',    full: 'V0 · MTE2',     kind: 'mte',    color: '#0d9488' },
    { id: 6,  group: 'V0',  short: 'Vector',  full: 'V0 · Vector',   kind: 'vec0',   color: '#0ea5e9' },
    { id: 7,  group: 'V0',  short: 'MTE3',    full: 'V0 · MTE3',     kind: 'mte3',   color: '#2563eb' },
    { id: 8,  group: 'V0',  short: 'Scalar',  full: 'V0 · Scalar',   kind: 'scalar', color: '#64748b' },
    { id: 9,  group: 'V1',  short: 'MTE2',    full: 'V1 · MTE2',     kind: 'mte',    color: '#0d9488' },
    { id: 10, group: 'V1',  short: 'Vector',  full: 'V1 · Vector',   kind: 'vec1',   color: '#6366f1' },
    { id: 11, group: 'V1',  short: 'MTE3',    full: 'V1 · MTE3',     kind: 'mte3',   color: '#2563eb' },
    { id: 12, group: 'V1',  short: 'Scalar',  full: 'V1 · Scalar',   kind: 'scalar', color: '#64748b' }
  ];

  // Pixel-exact lane geometry shared by labels, canvas, and ratio panel
  const TOP_PAD = 6, ROW_H = 22, GROUP_GAP = 6, BOT_PAD = 6;
  const LANE_Y = LANES.map((_, i) => TOP_PAD + i * ROW_H + (i >= 5 ? GROUP_GAP : 0) + (i >= 9 ? GROUP_GAP : 0));
  const TRACK_H = LANE_Y[12] + ROW_H + BOT_PAD; // 6 + 13*22 + 12 + 6 = 310

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------
  const state = {
    activeTab: 'overview', // 'overview' | 'dataflow'
    opId: 'sparse_mla_125',
    verA: 'main',
    verB: 'AG',
    coreCount: 32,
    timeUnit: 'us',       // 'us' | 'cycle'
    ratioMode: 'util',    // 'util' | 'wait'
    coreView: 'B',        // 'B' | 'A' | 'diff'
    selectedCore: 0,
    archMode: 'singleB',  // 'singleB' | 'singleA' | 'dual'
    dfVer: 'B',           // 'B' | 'A'
    dfTheme: 'light',     // 'light' | 'dark'
    codeVer: 'B',         // 'B' | 'A'
    playhead: 12.0,
    playing: false,
    speed: 1,
    totalSpan: 66,
    viewStart: 0,
    viewEnd: 66,
    boxZoomMode: false,
    focusedLane: -1,
    selectedBlock: null,  // { track: 'A'|'B', evt: [lane, start, dur, srcLine, isaIdx] }
    hoverBlock: null,
    drawerOpen: false,
    drawerHeight: 400,
    drawerTab: 'all',
    drawerSearch: '',
    drawerSort: { col: 'measuredUs', dir: 1 },
    animPhase: 0
  };

  // Precompute lane indices and merged ratios for a version
  function analyzeVersion(ver) {
    const byLane = Array.from({ length: 13 }, () => []);
    for (const ev of ver.events) {
      byLane[ev[0]].push(ev);
    }
    const maxEnd = ver.events.reduce((m, e) => Math.max(m, e[1] + e[2]), 0);
    const denom = Math.max(0.001, maxEnd || ver.traceSpanUs || 1);
    const laneUtil = byLane.map(list => {
      if (!list.length) return 0;
      const segs = list.map(e => [e[1], e[1] + e[2]]).sort((a, b) => a[0] - b[0]);
      let sum = 0, cur = segs[0].slice();
      for (let i = 1; i < segs.length; i++) {
        if (segs[i][0] <= cur[1]) cur[1] = Math.max(cur[1], segs[i][1]);
        else { sum += cur[1] - cur[0]; cur = segs[i].slice(); }
      }
      sum += cur[1] - cur[0];
      return Math.min(100, (sum / denom) * 100);
    });
    const laneDur = byLane.map(list => {
      if (!list.length) return 0;
      const segs = list.map(e => [e[1], e[1] + e[2]]).sort((a, b) => a[0] - b[0]);
      let sum = 0, cur = segs[0].slice();
      for (let i = 1; i < segs.length; i++) {
        if (segs[i][0] <= cur[1]) cur[1] = Math.max(cur[1], segs[i][1]);
        else { sum += cur[1] - cur[0]; cur = segs[i].slice(); }
      }
      return sum + (cur[1] - cur[0]);
    });
    return { byLane, maxEnd, denom, laneUtil, laneDur };
  }

  const cache = new Map();
  function getAnalysis(opId, verId) {
    const k = opId + ':' + verId;
    if (!cache.has(k)) cache.set(k, analyzeVersion(DATASETS[opId].versions[verId]));
    return cache.get(k);
  }

  const getDS = () => DATASETS[state.opId];
  const getVerA = () => getDS().versions[state.verA];
  const getVerB = () => getDS().versions[state.verB];

  // Format timestamp according to time unit
  function fmtTime(us, decimals = 2) {
    if (state.timeUnit === 'cycle') {
      const cyc = Math.round(us * FREQ_GHZ * 1000);
      return cyc.toLocaleString('en-US') + ' cyc';
    }
    return us.toFixed(decimals) + ' μs';
  }
  function fmtTick(us, stepUs) {
    if (state.timeUnit === 'cycle') {
      return Math.round(us * FREQ_GHZ * 1000).toLocaleString('en-US');
    }
    if (stepUs < 0.2) return us.toFixed(2);
    if (stepUs < 1) return us.toFixed(1);
    return String(+us.toFixed(1));
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 1800);
  }

  // -------------------------------------------------------------------------
  // HiDPI Canvas Helper
  // -------------------------------------------------------------------------
  function setupCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(10, Math.round(rect.width));
    const h = Math.max(10, Math.round(rect.height));
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  // -------------------------------------------------------------------------
  // Populate Selectors
  // -------------------------------------------------------------------------
  function populateSelectors() {
    const opSel = document.getElementById('opSelect');
    opSel.innerHTML = '';
    for (const ds of Object.values(DATASETS)) {
      const o = document.createElement('option');
      o.value = ds.id;
      o.textContent = ds.shortName;
      o.selected = ds.id === state.opId;
      opSel.appendChild(o);
    }
    const ds = getDS();
    document.getElementById('hwSubtitle').textContent = ds.hardwareNote;

    const fillVer = (sel, selected) => {
      sel.innerHTML = '';
      for (const v of Object.values(ds.versions)) {
        const o = document.createElement('option');
        o.value = v.id;
        o.textContent = v.shortLabel + ' · ' + v.formalUs.toFixed(2) + ' μs';
        o.selected = v.id === selected;
        sel.appendChild(o);
      }
    };
    fillVer(document.getElementById('verASelect'), state.verA);
    fillVer(document.getElementById('verBSelect'), state.verB);
    document.getElementById('coreSelect').value = String(state.coreCount);
    document.getElementById('unitSelect').value = state.timeUnit;
  }

  function resetSpanForSelection() {
    const a = getAnalysis(state.opId, state.verA);
    const b = getAnalysis(state.opId, state.verB);
    const mx = Math.max(a.maxEnd, b.maxEnd, getVerA().formalUs, getVerB().formalUs);
    state.totalSpan = Math.ceil(mx / 5) * 5 + 2;
    state.viewStart = 0;
    state.viewEnd = state.totalSpan;
    // Choose an interesting initial playhead with active Cube + Vector activity
    const cand = getVerB();
    const cubeEv = cand.events.find(e => e[0] === 2 && e[1] > 2);
    state.playhead = cubeEv ? +(cubeEv[1] + cubeEv[2] * 0.4).toFixed(3) : +(state.totalSpan * 0.28).toFixed(2);
    state.selectedBlock = cubeEv ? { track: 'B', evt: cubeEv } : null;
  }

  // -------------------------------------------------------------------------
  // Render KPI Strip
  // -------------------------------------------------------------------------
  function renderKPIs() {
    const va = getVerA(), vb = getVerB();
    const anB = getAnalysis(state.opId, state.verB);
    const deltaUs = vb.formalUs - va.formalUs;
    const deltaPct = va.formalUs > 0 ? (deltaUs / va.formalUs) * 100 : 0;
    const faster = deltaUs <= 0;

    const coresA = state.coreCount === 32 ? va.activeCores32 : va.activeCores28;
    const coresB = state.coreCount === 32 ? vb.activeCores32 : vb.activeCores28;
    const corePct = ((coresB / state.coreCount) * 100).toFixed(1);
    const coreDelta = coresB - coresA;

    const cubePct = anB.laneUtil[2];
    const vecPct = Math.max(anB.laneUtil[6], anB.laneUtil[10]);
    const mtePct = anB.laneUtil[0];
    const bnkName = cubePct >= vecPct && cubePct >= mtePct ? 'Cube 矩阵' : (mtePct >= vecPct ? 'AIC MTE2' : 'AIV Vector');
    const bnkVal = Math.max(cubePct, vecPct, mtePct);

    const activeB = getActiveEventsAt(vb, state.playhead);
    const activeTags = [...new Set(activeB.map(e => LANES[e[0]].full))].slice(0, 3);

    document.getElementById('kpiStrip').innerHTML = `
      <div class="kpi">
        <div class="kpi-top"><span>端到端耗时 (版本 B 正式计时)</span><span>${vb.shortLabel}</span></div>
        <div class="kpi-val">${vb.formalUs.toFixed(3)} <small>μs</small></div>
        <div class="kpi-sub">
          <span class="pill ${faster ? 'good' : 'bad'}">${faster ? '↓' : '↑'} ${Math.abs(deltaPct).toFixed(1)}% · ${faster ? '省' : '增'} ${Math.abs(deltaUs).toFixed(2)} μs</span>
          <span>vs ${va.shortLabel} ${va.formalUs.toFixed(2)} μs</span>
        </div>
      </div>
      <div class="kpi blue">
        <div class="kpi-top"><span>有效核利用率 (${state.coreCount} 核)</span><span>${vb.shortLabel}</span></div>
        <div class="kpi-val">${corePct}<small>%</small></div>
        <div class="kpi-sub">
          <span class="pill ${coreDelta >= 0 ? 'good' : 'warn'}">${coreDelta >= 0 ? '+' : ''}${coreDelta} 核</span>
          <span>${coresB} / ${state.coreCount} 核活跃 (基线 ${coresA})</span>
        </div>
      </div>
      <div class="kpi gold">
        <div class="kpi-top"><span>流水峰值单元 (时间占比)</span><span>${bnkName}</span></div>
        <div class="kpi-val">${bnkVal.toFixed(1)}<small>%</small></div>
        <div class="kpi-sub">
          <span class="pill info">Cube ${cubePct.toFixed(1)}%</span>
          <span class="pill muted">Vec ${vecPct.toFixed(1)}%</span>
          <span class="pill good">MTE2 ${mtePct.toFixed(1)}%</span>
        </div>
      </div>
      <div class="kpi purple">
        <div class="kpi-top"><span>当前时间指针快照</span><span>t = ${fmtTime(state.playhead, 2)}</span></div>
        <div class="kpi-val" style="font-size:16px;min-height:30px;align-items:center">
          ${activeTags.length ? activeTags.map(t => '<span class="pill warn">' + t + '</span>').join('') : '<span class="pill muted">当前时刻无活跃事件</span>'}
        </div>
        <div class="kpi-sub">
          <span>L1 ${vb.resources.l1}% · UB ${vb.resources.ub0}% · Reg ${vb.resources.reg0}/${vb.resources.regTotal}</span>
          ${vb.resources.spill0
            ? '<span class="pill bad" title="Register Spill（寄存器溢出）：可用寄存器不足，部分变量被迫换出到 UB/栈内存，会增加额外访存开销">Spill 风险</span>'
            : '<span class="pill good" title="BC = Bank Conflict（存储体冲突率，对应 aiv_vec_bank_cflt_ratio）：同一周期多请求争用同一 SRAM Bank 产生的串行停顿占比，越低越好（趋近 0% 最理想）">BC ' + vb.resources.bankConflict.toFixed(1) + '%</span>'}
        </div>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // Pipeline Zoom Helpers (logarithmic slider 1x..32x)
  // -------------------------------------------------------------------------
  const MIN_ZOOM = 1, MAX_ZOOM = 32;
  const getZoomFactor = () => state.totalSpan / Math.max(0.05, state.viewEnd - state.viewStart);

  function clampView(start, end) {
    const minLen = state.totalSpan / MAX_ZOOM;
    let len = Math.max(minLen, Math.min(state.totalSpan, end - start));
    if (start < 0) start = 0;
    if (start + len > state.totalSpan) start = state.totalSpan - len;
    state.viewStart = Math.max(0, start);
    state.viewEnd = Math.min(state.totalSpan, state.viewStart + len);
  }

  function setZoomCentered(targetZoom, centerUs) {
    targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom));
    const curLen = state.viewEnd - state.viewStart;
    const newLen = state.totalSpan / targetZoom;
    if (centerUs == null) {
      centerUs = (state.playhead >= state.viewStart && state.playhead <= state.viewEnd)
        ? state.playhead
        : (state.viewStart + state.viewEnd) / 2;
    }
    const frac = (centerUs - state.viewStart) / Math.max(0.001, curLen);
    clampView(centerUs - frac * newLen, centerUs - frac * newLen + newLen);
    renderPipelineAll();
  }

  function syncZoomUI() {
    const z = getZoomFactor();
    const t = Math.log(z / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM);
    document.getElementById('zoomSlider').value = String(Math.round(Math.max(0, Math.min(1, t)) * 1000));
    document.getElementById('zoomReadout').textContent = z.toFixed(1) + '×';
    document.getElementById('viewWindowBadge').textContent =
      fmtTime(state.viewStart, 2) + ' — ' + fmtTime(state.viewEnd, 2);
    document.getElementById('playheadReadout').textContent = 't = ' + fmtTime(state.playhead, 2);
    document.getElementById('minimapSpan').textContent = Math.round(((state.viewEnd - state.viewStart) / state.totalSpan) * 100) + '%';
    document.querySelectorAll('.qzoom').forEach(b => {
      b.classList.toggle('active', Math.abs(Number(b.dataset.z) - z) < 0.25);
    });
  }

  // Dynamic nice tick step
  function calcTickStep(spanUs) {
    const candidates = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20];
    const target = spanUs / 9;
    return candidates.find(c => c >= target) || 20;
  }

  // -------------------------------------------------------------------------
  // Render Lane Labels & Right-Side Utilization / PMU Wait Ratios
  // -------------------------------------------------------------------------
  function buildLaneSidebars(trackKey) {
    const ver = trackKey === 'A' ? getVerA() : getVerB();
    const an = getAnalysis(state.opId, ver.id);
    const labelRoot = document.getElementById('labels' + trackKey);
    const ratioRoot = document.getElementById('ratios' + trackKey);
    labelRoot.style.height = TRACK_H + 'px';
    ratioRoot.style.height = TRACK_H + 'px';

    labelRoot.innerHTML = LANES.map((ln, i) => {
      const gcls = ln.group === 'AIC' ? 'aic' : ln.group === 'V0' ? 'v0' : 'v1';
      const focused = state.focusedLane === i ? ' focused' : '';
      return `<div class="lane-label${focused}" data-lane="${i}" style="top:${LANE_Y[i]}px" title="点击聚焦 / 筛选 ${ln.full}">
        <span class="grp-tag ${gcls}">${ln.group}</span>
        <span>${ln.short}</span>
      </div>`;
    }).join('');

    labelRoot.querySelectorAll('.lane-label').forEach(el => {
      el.onclick = () => {
        const lid = Number(el.dataset.lane);
        state.focusedLane = state.focusedLane === lid ? -1 : lid;
        buildLaneSidebars('A'); buildLaneSidebars('B');
        renderTrackCanvas('A'); renderTrackCanvas('B');
        if (state.focusedLane >= 0) toast('已聚焦流水轨：' + LANES[state.focusedLane].full);
      };
    });

    ratioRoot.innerHTML = LANES.map((ln, i) => {
      if (state.ratioMode === 'wait') {
        const w = ver.waitRatios?.[i];
        if (w == null) {
          return `<div class="ratio-row" style="top:${LANE_Y[i]}px" title="PMU 无该通道独立等待比">
            <div class="ratio-bar"><i style="width:0%"></i></div>
            <span class="ratio-val na">—</span>
          </div>`;
        }
        const pct = Math.min(100, w * 100);
        return `<div class="ratio-row" style="top:${LANE_Y[i]}px" title="${ln.full} 等待比 (PMU ResourceConflictRatio): ${pct.toFixed(2)}%">
          <div class="ratio-bar"><i style="width:${pct.toFixed(1)}%;background:linear-gradient(90deg,#d97706,#f59e0b)"></i></div>
          <span class="ratio-val wait">${pct.toFixed(1)}%</span>
        </div>`;
      } else {
        const pct = an.laneUtil[i];
        const dur = an.laneDur[i];
        return `<div class="ratio-row" style="top:${LANE_Y[i]}px" title="${ln.full} 活跃 ${dur.toFixed(2)} μs / 总轨迹 ${an.denom.toFixed(2)} μs = ${pct.toFixed(1)}%">
          <div class="ratio-bar"><i style="width:${pct.toFixed(1)}%;background:${ln.color}"></i></div>
          <span class="ratio-val">${pct.toFixed(1)}%</span>
        </div>`;
      }
    }).join('');
  }

  function renderTrackBanners() {
    const va = getVerA(), vb = getVerB();
    const anA = getAnalysis(state.opId, va.id), anB = getAnalysis(state.opId, vb.id);

    document.getElementById('badgeA').textContent = '版本 A · ' + va.shortLabel;
    document.getElementById('statsA').innerHTML =
      `<span>正式耗时 <b>${va.formalUs.toFixed(3)} μs</b></span>` +
      `<span>轨迹末尾 <b>${anA.maxEnd.toFixed(2)} μs</b></span>` +
      `<span>Cube <b>${anA.laneUtil[2].toFixed(1)}%</b></span>` +
      `<span>事件数 <b>${va.events.length}</b></span>`;
    document.getElementById('noteA').textContent = va.note;

    document.getElementById('badgeB').textContent = '版本 B · ' + vb.shortLabel;
    document.getElementById('statsB').innerHTML =
      `<span>正式耗时 <b>${vb.formalUs.toFixed(3)} μs</b></span>` +
      `<span>轨迹末尾 <b>${anB.maxEnd.toFixed(2)} μs</b></span>` +
      `<span>Cube <b>${anB.laneUtil[2].toFixed(1)}%</b></span>` +
      `<span>事件数 <b>${vb.events.length}</b></span>`;
    document.getElementById('noteB').textContent = vb.note;

    document.getElementById('ratioColTitle').textContent = state.ratioMode === 'wait' ? '等待比 · PMU' : '流水使用占比';
  }

  // -------------------------------------------------------------------------
  // Render Minimap
  // -------------------------------------------------------------------------
  function renderMinimap() {
    const canvas = document.getElementById('minimapCanvas');
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.fillStyle = '#f8fafd';
    ctx.fillRect(0, 0, w, h);

    const drawMini = (ver, yBase, height, color) => {
      for (const ev of ver.events) {
        const x0 = (ev[1] / state.totalSpan) * w;
        const ew = Math.max(1, (ev[2] / state.totalSpan) * w);
        const ly = yBase + (ev[0] / 13) * height;
        ctx.fillStyle = ev[0] === 2 ? '#1a73e8' : (ev[0] === 6 || ev[0] === 10) ? '#0ea5e9' : ev[0] === 3 ? '#d97706' : color;
        ctx.globalAlpha = 0.78;
        ctx.fillRect(x0, ly, ew, Math.max(1.2, height / 13));
      }
      ctx.globalAlpha = 1;
    };
    drawMini(getVerA(), 2, 15, '#64748b');
    ctx.fillStyle = '#dce4ee';
    ctx.fillRect(0, 18.5, w, 1);
    drawMini(getVerB(), 21, 15, '#0d9488');

    // Playhead on minimap
    const px = (state.playhead / state.totalSpan) * w;
    ctx.fillStyle = '#c5221f';
    ctx.fillRect(px - 1, 0, 2, h);

    // Viewport rectangle
    const vp = document.getElementById('minimapViewport');
    const leftPct = (state.viewStart / state.totalSpan) * 100;
    const widthPct = ((state.viewEnd - state.viewStart) / state.totalSpan) * 100;
    vp.style.left = leftPct + '%';
    vp.style.width = Math.max(1.2, widthPct) + '%';
  }

  // -------------------------------------------------------------------------
  // Render Adaptive Time Ruler
  // -------------------------------------------------------------------------
  function renderRuler() {
    const canvas = document.getElementById('rulerCanvas');
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.fillStyle = '#f8fafd';
    ctx.fillRect(0, 0, w, h);

    const span = state.viewEnd - state.viewStart;
    const step = calcTickStep(span);
    const first = Math.ceil(state.viewStart / step) * step;

    ctx.font = '10.5px "Cascadia Mono", "Cascadia Code", Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';

    for (let t = first; t <= state.viewEnd + 1e-6; t += step) {
      const x = ((t - state.viewStart) / span) * w;
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(Math.round(x), h - 7, 1, 7);
      ctx.fillStyle = '#475569';
      if (x > 22 && x < w - 22) ctx.fillText(fmtTick(t, step), x, h / 2 - 2);
      // minor sub-ticks
      for (let m = 1; m < 4; m++) {
        const mt = t + (step * m) / 4;
        if (mt <= state.viewEnd) {
          const mx = ((mt - state.viewStart) / span) * w;
          ctx.fillStyle = '#cbd5e1';
          ctx.fillRect(Math.round(mx), h - 4, 1, 4);
        }
      }
    }

    // Playhead triangle
    if (state.playhead >= state.viewStart && state.playhead <= state.viewEnd) {
      const px = ((state.playhead - state.viewStart) / span) * w;
      ctx.fillStyle = '#1a73e8';
      ctx.beginPath();
      ctx.moveTo(px, h);
      ctx.lineTo(px - 5, h - 8);
      ctx.lineTo(px + 5, h - 8);
      ctx.closePath();
      ctx.fill();
    }
  }

  // -------------------------------------------------------------------------
  // Render Track HiDPI Canvas (13 lanes + LOD labels + brush box + playhead)
  // -------------------------------------------------------------------------
  let boxSelection = null; // { track, x0, x1 }

  function renderTrackCanvas(trackKey) {
    const ver = trackKey === 'A' ? getVerA() : getVerB();
    const an = getAnalysis(state.opId, ver.id);
    const canvas = document.getElementById('canvas' + trackKey);
    const { ctx, w, h } = setupCanvas(canvas);
    const span = state.viewEnd - state.viewStart;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Subtle alternating lane background + group dividers
    for (let i = 0; i < 13; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#f8fafd' : '#ffffff';
      ctx.fillRect(0, LANE_Y[i] + 1, w, ROW_H - 2);
    }
    // Group divider lines after lane 4 and 8
    ctx.fillStyle = '#cfd8e3';
    ctx.fillRect(0, LANE_Y[4] + ROW_H + 2.5, w, 1);
    ctx.fillRect(0, LANE_Y[8] + ROW_H + 2.5, w, 1);

    // Vertical grid lines matching ruler
    const step = calcTickStep(span);
    const first = Math.ceil(state.viewStart / step) * step;
    for (let t = first; t <= state.viewEnd + 1e-6; t += step) {
      const x = ((t - state.viewStart) / span) * w;
      ctx.fillStyle = '#e8edf5';
      ctx.fillRect(Math.round(x), 0, 1, h);
    }

    // End-of-trace marker
    if (an.maxEnd >= state.viewStart && an.maxEnd <= state.viewEnd) {
      const ex = ((an.maxEnd - state.viewStart) / span) * w;
      ctx.strokeStyle = trackKey === 'A' ? 'rgba(26,115,232,.55)' : 'rgba(13,148,136,.6)';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(ex, 0); ctx.lineTo(ex, h);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Draw events (clipped to viewport)
    ctx.font = '600 9.5px "Cascadia Mono", "Cascadia Code", Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (const ev of ver.events) {
      const [lane, s, d] = ev;
      const eEnd = s + d;
      if (eEnd < state.viewStart || s > state.viewEnd) continue;

      const x0 = ((s - state.viewStart) / span) * w;
      const rawW = (d / span) * w;
      const bw = Math.max(1.5, rawW);
      const by = LANE_Y[lane] + 3;
      const bh = ROW_H - 6;

      const active = state.playhead >= s && state.playhead < eEnd;
      const isSelected = state.selectedBlock && state.selectedBlock.track === trackKey && state.selectedBlock.evt === ev;
      const isHovered = state.hoverBlock && state.hoverBlock.track === trackKey && state.hoverBlock.evt === ev;
      const dimmed = state.focusedLane >= 0 && state.focusedLane !== lane;

      let fill = LANES[lane].color;
      let alpha = dimmed ? 0.16 : 0.9;
      if (active) { fill = '#0f172a'; alpha = 0.95; }
      else if (isSelected) { alpha = 1; }

      ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      if (bw >= 3.5) {
        ctx.beginPath();
        ctx.roundRect(x0, by, bw, bh, 3);
        ctx.fill();
      } else {
        ctx.fillRect(x0, by, bw, bh);
      }
      ctx.globalAlpha = 1;

      if (isSelected || isHovered || active) {
        ctx.strokeStyle = isSelected ? '#d97706' : (isHovered ? '#0f172a' : '#1a73e8');
        ctx.lineWidth = isSelected ? 2 : 1.2;
        ctx.strokeRect(x0 - 0.5, by - 0.5, Math.max(2, bw) + 1, bh + 1);
      }

      // LOD label inside wider bars
      const visLeft = Math.max(0, x0);
      const visRight = Math.min(w, x0 + bw);
      const visW = visRight - visLeft;
      if (visW >= 42 && !dimmed) {
        const label = visW >= 92
          ? LANES[lane].short + ' ' + d.toFixed(2) + 'μs'
          : LANES[lane].short;
        ctx.save();
        ctx.beginPath();
        ctx.rect(visLeft + 2, by, visW - 4, bh);
        ctx.clip();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, visLeft + 5, by + bh / 2 + 0.5);
        ctx.restore();
      }
    }

    // Playhead vertical cursor
    if (state.playhead >= state.viewStart && state.playhead <= state.viewEnd) {
      const px = ((state.playhead - state.viewStart) / span) * w;
      ctx.fillStyle = '#1a73e8';
      ctx.shadowColor = 'rgba(26,115,232,.45)';
      ctx.shadowBlur = 4;
      ctx.fillRect(px - 0.8, 0, 1.6, h);
      ctx.shadowBlur = 0;
    }

    // Brush box zoom overlay
    if (boxSelection && boxSelection.track === trackKey) {
      const bx0 = Math.min(boxSelection.x0, boxSelection.x1);
      const bw = Math.abs(boxSelection.x1 - boxSelection.x0);
      ctx.fillStyle = 'rgba(26,115,232,.14)';
      ctx.fillRect(bx0, 0, bw, h);
      ctx.strokeStyle = '#1a73e8';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx0, 0.5, bw, h - 1);
    }
  }

  function renderPipelineAll() {
    syncZoomUI();
    renderTrackBanners();
    buildLaneSidebars('A');
    buildLaneSidebars('B');
    renderMinimap();
    renderRuler();
    renderTrackCanvas('A');
    renderTrackCanvas('B');
  }

  // Hit test event under pointer on track canvas
  function hitTestTrack(trackKey, clientX, clientY) {
    const canvas = document.getElementById('canvas' + trackKey);
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    const lane = LANE_Y.findIndex(ly => y >= ly && y < ly + ROW_H);
    if (lane < 0) return { lane: -1, evt: null, t: state.viewStart + (x / Math.max(1, rect.width)) * (state.viewEnd - state.viewStart) };

    const span = state.viewEnd - state.viewStart;
    const t = state.viewStart + (x / Math.max(1, rect.width)) * span;
    const ver = trackKey === 'A' ? getVerA() : getVerB();
    const an = getAnalysis(state.opId, ver.id);
    const list = an.byLane[lane];
    // Tolerance of 3px so narrow events are easy to click/hover
    const tol = (3 / Math.max(1, rect.width)) * span;
    let best = null, bestDist = Infinity;
    for (const ev of list) {
      if (t >= ev[1] - tol && t <= ev[1] + ev[2] + tol) {
        const mid = ev[1] + ev[2] / 2;
        const dist = Math.abs(t - mid);
        if (dist < bestDist) { bestDist = dist; best = ev; }
      }
    }
    return { lane, evt: best, t };
  }

  // -------------------------------------------------------------------------
  // Active events at playhead
  // -------------------------------------------------------------------------
  function getActiveEventsAt(ver, t) {
    const out = [];
    for (const ev of ver.events) {
      if (t >= ev[1] && t < ev[1] + ev[2]) out.push(ev);
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Core Overview (4x8 or 4x7 grid + Diff view)
  // -------------------------------------------------------------------------
  function renderCores() {
    const va = getVerA(), vb = getVerB();
    const loadsA = state.coreCount === 32 ? va.coreLoads32 : va.coreLoads28;
    const loadsB = state.coreCount === 32 ? vb.coreLoads32 : vb.coreLoads28;
    const activeA = state.coreCount === 32 ? va.activeCores32 : va.activeCores28;
    const activeB = state.coreCount === 32 ? vb.activeCores32 : vb.activeCores28;

    const countEl = document.getElementById('coreCountText');
    const pctEl = document.getElementById('corePctText');
    const meterEl = document.getElementById('coreMeterFill');
    const subHint = document.getElementById('coreSubHint');
    const grid = document.getElementById('coreGrid');
    const legend = document.getElementById('coreLegend');

    if (state.coreView === 'diff') {
      const gained = activeB - activeA;
      countEl.innerHTML = (gained >= 0 ? '+' : '') + gained + ' <small>核变化</small>';
      pctEl.textContent = (activeB / state.coreCount * 100).toFixed(1) + '%';
      meterEl.style.width = (activeB / state.coreCount * 100) + '%';
      subHint.textContent = va.shortLabel + ' (' + activeA + ') → ' + vb.shortLabel + ' (' + activeB + ')';
      legend.innerHTML = `
        <span><i style="background:#0d9488"></i>新增激活</span>
        <span><i style="background:#1a73e8"></i>负载提升</span>
        <span><i style="background:#cbd5e1"></i>均活跃</span>
        <span><i style="background:#e2e8f0"></i>空闲</span>`;
    } else {
      const active = state.coreView === 'A' ? activeA : activeB;
      const pct = (active / state.coreCount) * 100;
      countEl.innerHTML = active + ' <small>/ ' + state.coreCount + ' 核</small>';
      pctEl.textContent = pct.toFixed(1) + '%';
      meterEl.style.width = pct + '%';
      subHint.textContent = (state.coreView === 'A' ? va.shortLabel : vb.shortLabel) + ' · 使用核数 / 总核数';
      legend.innerHTML = `
        <span><i style="background:#137333"></i>高 ≥75%</span>
        <span><i style="background:#1a73e8"></i>中 45–74%</span>
        <span><i style="background:#d97706"></i>低 &lt;45%</span>
        <span><i style="background:#cbd5e1"></i>空闲</span>`;
    }

    grid.innerHTML = '';
    for (let i = 0; i < state.coreCount; i++) {
      const btn = document.createElement('button');
      const la = loadsA[i] || 0, lb = loadsB[i] || 0;
      let cls = 'off', txt = '空闲';
      if (state.coreView === 'diff') {
        if (la === 0 && lb > 0) { cls = 'diff-new'; txt = '+' + lb + '%'; }
        else if (lb > la + 5) { cls = 'diff-up'; txt = '↑' + (lb - la) + '%'; }
        else if (lb > 0) { cls = 'diff-same'; txt = lb + '%'; }
        else { cls = 'off'; txt = '空闲'; }
      } else {
        const l = state.coreView === 'A' ? la : lb;
        cls = l >= 75 ? 'high' : l >= 45 ? 'mid' : l > 0 ? 'low' : 'off';
        txt = l > 0 ? l + '%' : '空闲';
      }
      if (state.selectedCore === i) cls += ' sel';
      btn.className = 'core-cell ' + cls;
      btn.innerHTML = '<span class="cid">core' + String(i).padStart(2, '0') + '</span><span class="cload">' + txt + '</span>';
      btn.onclick = () => {
        state.selectedCore = i;
        renderCores();
        toast('已选中 core' + String(i).padStart(2, '0') + ' (' + va.shortLabel + ': ' + la + '% → ' + vb.shortLabel + ': ' + lb + '%)');
      };
      grid.appendChild(btn);
    }

    const sc = Math.min(state.selectedCore, state.coreCount - 1);
    const la = loadsA[sc] || 0, lb = loadsB[sc] || 0;
    const peakVal = Math.max(...(state.coreView === 'A' ? loadsA : loadsB));
    const peakIdx = (state.coreView === 'A' ? loadsA : loadsB).indexOf(peakVal);
    document.getElementById('coreDetail').innerHTML = `
      <div><span>当前选中核</span><b>core${String(sc).padStart(2, '0')}</b></div>
      <div><span>${va.shortLabel} → ${vb.shortLabel}</span><b>${la}% → ${lb}%</b></div>
      <div><span>峰值核</span><b>core${String(peakIdx).padStart(2, '0')} · ${peakVal}%</b></div>
      <div><span>观测时间窗</span><b>${fmtTime(state.viewStart,1)} – ${fmtTime(state.viewEnd,1)}</b></div>
    `;
  }

  // -------------------------------------------------------------------------
  // High-Detail DaVinci Architecture Canvas (GM -> L2 -> AIC / AIV0 / AIV1)
  // -------------------------------------------------------------------------
  const ARCH_HIT_ZONES = []; // populated per canvas id

  function drawArchDiagram(canvas, ver, activeSet, animT) {
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Virtual design coordinate system 540 × 316 scaled cleanly into w × h
    const VW = 540, VH = 316;
    const scale = Math.min(w / VW, h / VH);
    const ox = (w - VW * scale) / 2;
    const oy = (h - VH * scale) / 2;

    const toS = (x, y, rw, rh) => [ox + x * scale, oy + y * scale, rw * scale, rh * scale];
    const zones = [];
    const hoverZones = [];

    const has = (...lanes) => lanes.some(l => activeSet.has(l));
    const C = {
      off: '#f8fafd', dim: '#cbd5e1', ink: '#1e293b', muted: '#64748b',
      blue: '#1a73e8', mint: '#0d9488', vec1: '#6366f1', gold: '#d97706', coral: '#c5221f', scalar: '#64748b'
    };

    const rbox = (x, y, rw, rh, fill, stroke, r = 6, lw = 1.2) => {
      const [sx, sy, sw, sh] = toS(x, y, rw, rh);
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, Math.min(r * scale, sw / 2, sh / 2));
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw * scale;
        ctx.stroke();
      }
    };

    const text = (str, x, y, size, color, weight = 600, align = 'center') => {
      ctx.font = `${weight} ${Math.max(8, size * scale)}px "Segoe UI Variable Text","Microsoft YaHei UI",sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(str, ox + x * scale, oy + y * scale);
    };

    const route = (pts, on, color, label, lx, ly) => {
      ctx.strokeStyle = on ? color : '#cbd5e1';
      ctx.lineWidth = (on ? 2.4 : 1.3) * scale;
      ctx.beginPath();
      ctx.moveTo(ox + pts[0][0] * scale, oy + pts[0][1] * scale);
      let total = 0, cum = [0];
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(ox + pts[i][0] * scale, oy + pts[i][1] * scale);
        total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        cum.push(total);
      }
      ctx.stroke();
      // arrow head
      const [ex, ey] = pts[pts.length - 1], [px, py] = pts[pts.length - 2];
      const ang = Math.atan2(ey - py, ex - px);
      const ax = ox + ex * scale, ay = oy + ey * scale, al = 6 * scale;
      ctx.fillStyle = on ? color : '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax - al * Math.cos(ang - 0.5), ay - al * Math.sin(ang - 0.5));
      ctx.lineTo(ax - al * Math.cos(ang + 0.5), ay - al * Math.sin(ang + 0.5));
      ctx.closePath();
      ctx.fill();

      if (on && total > 6) {
        const n = Math.max(1, Math.floor(total / 55));
        for (let j = 0; j < n; j++) {
          const q = ((animT * 0.9 + j / n) % 1) * total;
          let idx = cum.findIndex(d => d > q);
          if (idx < 1) idx = 1;
          const p = (q - cum[idx - 1]) / Math.max(0.001, cum[idx] - cum[idx - 1]);
          const dx = pts[idx - 1][0] + p * (pts[idx][0] - pts[idx - 1][0]);
          const dy = pts[idx - 1][1] + p * (pts[idx][1] - pts[idx - 1][1]);
          ctx.beginPath();
          ctx.arc(ox + dx * scale, oy + dy * scale, 3 * scale, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.1 * scale;
          ctx.stroke();
        }
      }
      if (label) {
        text(label, lx, ly, 9.5, on ? color : '#64748b', 700, 'center');
      }
    };

    const meterNode = (x, y, rw, rh, label, pct, color, on, badge, laneJump, hoverInfo, badgeHover) => {
      const fill = on ? color + '18' : C.off;
      const stroke = on ? color : C.dim;
      if (on) { ctx.shadowColor = color + '44'; ctx.shadowBlur = 8 * scale; }
      rbox(x, y, rw, rh, fill, stroke, 7, on ? 1.8 : 1.1);
      ctx.shadowBlur = 0;
      text(label, x + 8, y + 13, 10.5, on ? '#0f172a' : '#334155', 700, 'left');
      // meter bar
      rbox(x + 8, y + rh - 11, rw - 16, 5, '#e2e8f0', null, 2.5, 0);
      rbox(x + 8, y + rh - 11, Math.max(4, (rw - 16) * Math.min(1, pct / 100)), 5, pct > 88 ? C.coral : color, null, 2.5, 0);
      zones.push({ rect: toS(x, y, rw, rh), lane: laneJump, name: label });
      if (hoverInfo) hoverZones.push({ rect: toS(x, y, rw, rh), ...hoverInfo });
      if (badge) {
        const bx = x + rw - 48, by = y + 5, bw = 42, bh = 15;
        rbox(bx, by, bw, bh, badge.bg, badge.color + '66', 4, 1);
        text(badge.text, bx + bw / 2, by + bh / 2, 8.2, badge.color, 700, 'center');
        if (badgeHover) hoverZones.push({ rect: toS(bx - 2, by - 2, bw + 4, bh + 4), ...badgeHover });
      }
    };

    const unitNode = (x, y, rw, rh, label, sub, color, on, laneJump, hoverInfo) => {
      if (on) { ctx.shadowColor = color + '55'; ctx.shadowBlur = 10 * scale; }
      rbox(x, y, rw, rh, on ? color : C.off, on ? color : C.dim, 7, on ? 1.5 : 1.1);
      ctx.shadowBlur = 0;
      text(label, x + rw / 2, sub ? y + rh * 0.38 : y + rh / 2, 11.2, on ? '#ffffff' : '#334155', 700, 'center');
      if (sub) text(sub, x + rw / 2, y + rh * 0.72, 8.5, on ? 'rgba(255,255,255,.88)' : C.muted, 600, 'center');
      zones.push({ rect: toS(x, y, rw, rh), lane: laneJump, name: label });
      if (hoverInfo) hoverZones.push({ rect: toS(x, y, rw, rh), ...hoverInfo });
    };

    const makeBcHover = (unitName, bcVal) => ({
      title: 'BC · Bank Conflict（存储体冲突率）',
      dot: bcVal > 5 ? C.gold : C.mint,
      rows: [
        ['所在缓存', unitName],
        ['当前冲突率', bcVal.toFixed(1) + '% ' + (bcVal > 5 ? '(偏高)' : '(健康)')],
        ['对应指标', 'aiv_vec_bank_cflt_ratio']
      ],
      desc: '片上 L1/UB 由多个并行 Bank 组成。同一周期若多条访存争用同一 Bank 的不同地址，硬件只能串行化并产生停顿。数值越低越好（趋近 0% 最理想），偏高时通常通过 stride 对齐或 padding 缓解。'
    });

    const makeRegHover = (unitName, used, total, spill) => ({
      title: '寄存器分配 / Spill 状态',
      dot: spill ? C.coral : C.mint,
      rows: [
        ['所在单元', unitName],
        ['寄存器占用', used + ' / ' + total + ' (' + Math.round((used / total) * 100) + '%)'],
        ['当前状态', spill ? 'Spill 溢出风险' : 'OK 正常']
      ],
      desc: spill
        ? '活跃寄存器压力已接近/超出上限，编译器可能将部分变量换出到 UB 或栈内存（Register Spill），导致额外访存延迟。'
        : '寄存器占用在安全水位内，未发生溢出换出（Register Spill）。'
    });

    // Modulate cache/reg utilization gently around current playhead activity
    const r = ver.resources;
    const gmOn = has(0, 5, 7, 9, 11, 3);
    const l1Pct = Math.min(98, Math.max(10, Math.round(r.l1 + (has(0) ? 10 : has(1) ? -5 : 0))));
    const ub0Pct = Math.min(98, Math.max(10, Math.round(r.ub0 + (has(5) ? 9 : has(7) ? -6 : 0))));
    const ub1Pct = Math.min(98, Math.max(10, Math.round(r.ub1 + (has(9) ? 9 : has(11) ? -6 : 0))));
    const reg0Used = Math.min(r.regTotal, Math.max(4, Math.round(r.reg0 + (has(6) ? 2 : -1))));
    const reg1Used = Math.min(r.regTotal, Math.max(4, Math.round(r.reg1 + (has(10) ? 2 : -1))));

    // --- Top: GM & L2 Cache ---
    rbox(14, 10, 512, 30, gmOn ? '#e8f0fe' : C.off, gmOn ? C.blue : C.dim, 7, gmOn ? 1.6 : 1.1);
    text('GM 全局内存 (HBM)', 270, 25, 11.5, gmOn ? '#1967d2' : '#334155', 700);
    zones.push({ rect: toS(14, 10, 512, 30), lane: 0, name: 'GM' });
    hoverZones.push({
      rect: toS(14, 10, 512, 30), title: 'GM 全局内存 (HBM)', dot: C.blue,
      rows: [['当前状态', gmOn ? 'MTE 搬运活跃' : '空闲'], ['带宽通路', 'HBM ↔ L2 Cache']],
      desc: '片外高带宽全局存储，存放算子输入权重、激活值及最终输出。点击可跳转到 AIC MTE2 搬运事件。'
    });

    route([[230, 40], [230, 56]], has(0, 5, 9), C.mint);
    route([[310, 56], [310, 40]], has(7, 11), C.blue);

    rbox(14, 56, 512, 26, gmOn ? '#e6f6f3' : C.off, gmOn ? C.mint : C.dim, 6, gmOn ? 1.5 : 1.1);
    text(`L2 Cache  多核共享 (${state.coreCount} 核共享 · 读命中 ${r.l2Hit.toFixed(1)}%)`, 270, 69, 10, gmOn ? '#0f766e' : C.muted, 600);
    zones.push({ rect: toS(14, 56, 512, 26), lane: 0, name: 'L2 Cache' });
    hoverZones.push({
      rect: toS(14, 56, 512, 26), title: 'L2 Cache 多核共享缓存', dot: C.mint,
      rows: [['共享范围', state.coreCount + ' 核共享'], ['读命中率', r.l2Hit.toFixed(1) + '%'], ['当前状态', gmOn ? '读写活跃' : '空闲']],
      desc: '所有 AIC / AIV 核共享的片上二级缓存，用于降低 HBM 访存延迟并复用权重/KV Tile。'
    });

    // --- Column 1: AIC (Cube Core) ---
    rbox(14, 104, 158, 202, '#f5f9ff', '#c2d9fc', 9, 1.1);
    route([[93, 82], [93, 126]], has(0), C.mint, 'MTE2', 117, 94);
    rbox(20, 106, 88, 15, '#e8f0fe', null, 4, 0);
    text('AIC · Cube Core', 24, 113.5, 8.8, '#1967d2', 700, 'left');
    if (has(4)) {
      rbox(120, 106, 46, 15, '#e2e8f0', '#94a3b8', 4, 0.9);
      text('Scalar ON', 143, 113.5, 7.2, '#334155', 700);
    }
    meterNode(24, 126, 138, 42, `L1  ${l1Pct}%`, l1Pct, C.blue, has(0, 1),
      { text: `BC ${r.bankConflict.toFixed(1)}%`, bg: r.bankConflict > 5 ? '#fef7e0' : '#e6f4ea', color: r.bankConflict > 5 ? '#b06000' : '#137333' }, 0,
      {
        title: 'L1 Buffer（AIC 一级缓冲）', dot: C.blue,
        rows: [['当前占用', l1Pct + '%'], ['BC 冲突率', r.bankConflict.toFixed(1) + '%'], ['状态', has(0, 1) ? 'MTE2/MTE1 活跃' : '空闲']],
        desc: '矩阵核片上缓冲（512 KiB），承接 GM/L2 搬入的 A/B 矩阵分块并供 MTE1 装载到 L0A/L0B。'
      },
      makeBcHover('L1 Buffer', r.bankConflict));
    route([[93, 168], [93, 186]], has(1), C.mint, 'MTE1', 117, 177);
    unitNode(24, 186, 138, 26, 'L0A  /  L0B', null, C.blue, has(1, 2), 1, {
      title: 'L0A / L0B（矩阵输入缓冲）', dot: C.blue,
      rows: [['容量', '64 KiB + 64 KiB'], ['状态', has(1, 2) ? 'MTE1/Cube 活跃' : '空闲']],
      desc: '紧贴 Cube 阵列的高带宽私有缓冲，存放当前 K 分块的左/右矩阵操作数。'
    });
    route([[93, 212], [93, 226]], has(2), C.blue);
    unitNode(24, 226, 138, 34, 'AIC  Cube', 'MMAD Matrix Unit', C.blue, has(2), 2, {
      title: 'AIC Cube（矩阵计算单元）', dot: C.blue,
      rows: [['指令类型', 'MMAD.BF16 / FP16'], ['状态', has(2) ? '矩阵计算中' : '空闲']],
      desc: '核心张量矩阵乘加阵列，执行 Q@K^T、P@V 或 Linear 主循环。点击跳转到 Cube 事件。'
    });
    route([[93, 260], [93, 274]], has(2, 3), C.blue);
    unitNode(24, 274, 138, 25, 'L0C  累加器', null, has(3) ? C.gold : C.blue, has(2, 3), 3, {
      title: 'L0C（FP32 累加缓冲）', dot: C.gold,
      rows: [['容量', '256 KiB'], ['状态', has(3) ? 'Fixpipe 写出中' : (has(2) ? 'Cube 累加中' : '空闲')]],
      desc: '存放 Cube 输出的 FP32 累加结果，经 Fixpipe 缩放/转换后送往 UB 或 L2/GM。'
    });

    // Fixpipe golden bridge from L0C -> UB0 / UB1
    route([[162, 286], [182, 286], [182, 148], [198, 148]], has(3), C.gold, 'Fixpipe', 182, 240);

    // --- Column 2: AIV0 (Vector Core 0) ---
    rbox(190, 104, 162, 202, '#f2fbf9', '#a7e3d8', 9, 1.1);
    route([[235, 82], [235, 126]], has(5), C.mint, 'MTE2', 214, 94);
    route([[310, 126], [310, 82]], has(7), C.blue, 'MTE3', 332, 94);
    rbox(225, 106, 94, 15, '#e6f6f3', null, 4, 0);
    text('AIV0 · Vector Core', 272, 113.5, 8.8, '#0f766e', 700);
    meterNode(198, 126, 146, 42, `UB0  ${ub0Pct}%`, ub0Pct, C.mint, has(5, 6, 7),
      { text: `BC ${r.bankConflict.toFixed(1)}%`, bg: r.bankConflict > 5 ? '#fce8e6' : '#e6f4ea', color: r.bankConflict > 5 ? '#c5221f' : '#137333' }, 5,
      {
        title: 'UB0（AIV0 统一缓冲区）', dot: C.mint,
        rows: [['当前占用', ub0Pct + '%'], ['BC 冲突率', r.bankConflict.toFixed(1) + '%'], ['状态', has(5, 6, 7) ? '搬运 / 向量活跃' : '空闲']],
        desc: '向量核 0 的片上工作缓冲（256 KiB），用于 Softmax / RMSNorm / RoPE 等向量算子的输入、临时与输出缓冲。'
      },
      makeBcHover('UB0 (AIV0)', r.bankConflict));
    route([[245, 168], [245, 194]], has(6), C.mint);
    route([[298, 194], [298, 168]], has(6), C.mint);
    meterNode(198, 194, 146, 42, `Reg0 ${reg0Used}/${r.regTotal}`, (reg0Used / r.regTotal) * 100,
      r.spill0 ? C.coral : C.mint, has(6, 8),
      { text: r.spill0 ? 'Spill' : 'OK', bg: r.spill0 ? '#fce8e6' : '#e6f4ea', color: r.spill0 ? '#c5221f' : '#137333' }, 6,
      makeRegHover('AIV0 Reg0', reg0Used, r.regTotal, r.spill0),
      makeRegHover('AIV0 Reg0', reg0Used, r.regTotal, r.spill0));
    route([[245, 236], [245, 258]], has(6), C.mint);
    route([[298, 258], [298, 236]], has(6), C.mint);
    unitNode(198, 258, 146, 40, 'AIV0  Vector', has(8) ? 'Scalar 协同' : 'SIMD Vector Pipe', C.mint, has(6), 6, {
      title: 'AIV0 Vector（向量计算单元 0）', dot: C.mint,
      rows: [['状态', has(6) ? 'SIMD 计算中' : '空闲'], ['Scalar 协同', has(8) ? '活跃' : '空闲']],
      desc: '向量核 0 计算流水线，负责指数、归约、缩放、RMSNorm 与激活融合等逐元素操作。'
    });

    // --- Column 3: AIV1 (Vector Core 1) ---
    rbox(364, 104, 162, 202, '#f5f6ff', '#c7d2fe', 9, 1.1);
    route([[409, 82], [409, 126]], has(9), C.mint, 'MTE2', 388, 94);
    route([[484, 126], [484, 82]], has(11), C.blue, 'MTE3', 506, 94);
    rbox(399, 106, 94, 15, '#eef2ff', null, 4, 0);
    text('AIV1 · Vector Core', 446, 113.5, 8.8, '#4f46e5', 700);
    meterNode(372, 126, 146, 42, `UB1  ${ub1Pct}%`, ub1Pct, C.vec1, has(9, 10, 11),
      { text: `BC ${r.bankConflict.toFixed(1)}%`, bg: r.bankConflict > 5 ? '#fce8e6' : '#eef2ff', color: r.bankConflict > 5 ? '#c5221f' : '#4f46e5' }, 9,
      {
        title: 'UB1（AIV1 统一缓冲区）', dot: C.vec1,
        rows: [['当前占用', ub1Pct + '%'], ['BC 冲突率', r.bankConflict.toFixed(1) + '%'], ['状态', has(9, 10, 11) ? '搬运 / 向量活跃' : '空闲']],
        desc: '向量核 1 的片上工作缓冲（256 KiB），与 AIV0 并行分担向量计算与访存。'
      },
      makeBcHover('UB1 (AIV1)', r.bankConflict));
    route([[419, 168], [419, 194]], has(10), C.vec1);
    route([[472, 194], [472, 168]], has(10), C.vec1);
    meterNode(372, 194, 146, 42, `Reg1 ${reg1Used}/${r.regTotal}`, (reg1Used / r.regTotal) * 100,
      r.spill1 ? C.coral : C.vec1, has(10, 12),
      { text: r.spill1 ? 'Spill' : 'OK', bg: r.spill1 ? '#fce8e6' : '#e6f4ea', color: r.spill1 ? '#c5221f' : '#137333' }, 10,
      makeRegHover('AIV1 Reg1', reg1Used, r.regTotal, r.spill1),
      makeRegHover('AIV1 Reg1', reg1Used, r.regTotal, r.spill1));
    route([[419, 236], [419, 258]], has(10), C.vec1);
    route([[472, 258], [472, 236]], has(10), C.vec1);
    unitNode(372, 258, 146, 40, 'AIV1  Vector', has(12) ? 'Scalar 协同' : 'SIMD Vector Pipe', C.vec1, has(10), 10, {
      title: 'AIV1 Vector（向量计算单元 1）', dot: C.vec1,
      rows: [['状态', has(10) ? 'SIMD 计算中' : '空闲'], ['Scalar 协同', has(12) ? '活跃' : '空闲']],
      desc: '向量核 1 计算流水线，与 AIV0 对称协同处理另一半 Tile/Head 分片。'
    });

    canvas._zones = zones;
    canvas._hoverZones = hoverZones;
  }

  function renderArchitecture() {
    const grid = document.getElementById('archGrid');
    const pA = document.getElementById('archPanelA');
    const pB = document.getElementById('archPanelB');
    grid.classList.toggle('single', state.archMode !== 'dual');
    pA.style.display = state.archMode === 'singleB' ? 'none' : 'flex';
    pB.style.display = state.archMode === 'singleA' ? 'none' : 'flex';

    const va = getVerA(), vb = getVerB();
    const actA = new Set(getActiveEventsAt(va, state.playhead).map(e => e[0]));
    const actB = new Set(getActiveEventsAt(vb, state.playhead).map(e => e[0]));

    document.getElementById('archTitleA').textContent = '版本 A · ' + va.shortLabel;
    document.getElementById('archMetaA').textContent = va.formalUs.toFixed(2) + ' μs · 活跃 ' + actA.size + ' 轨';
    document.getElementById('archTitleB').textContent = '版本 B · ' + vb.shortLabel;
    document.getElementById('archMetaB').textContent = vb.formalUs.toFixed(2) + ' μs · 活跃 ' + actB.size + ' 轨';

    if (pA.style.display !== 'none') drawArchDiagram(document.getElementById('archCanvasA'), va, actA, state.animPhase);
    if (pB.style.display !== 'none') drawArchDiagram(document.getElementById('archCanvasB'), vb, actB, state.animPhase);

    const names = [...new Set([...actB].map(l => LANES[l].full))];
    document.getElementById('archActiveChips').innerHTML = names.length
      ? names.slice(0, 5).map(n => '<span class="active-chip">● ' + n + '</span>').join(' ')
      : '<span style="color:var(--wb-dim)">当前时间指针无活跃单元</span>';
  }

  // Click & Hover tooltip on architecture canvases
  function showRichTooltip(ev, hit) {
    const rowsHtml = (hit.rows || []).map(([k, v]) =>
      `<div class="tt-row"><span>${escHtml(k)}</span><b>${escHtml(v)}</b></div>`
    ).join('');
    const descHtml = hit.desc
      ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.14);font-size:11px;line-height:1.5;color:#9aa0a6">${escHtml(hit.desc)}</div>`
      : '';
    tooltip.innerHTML = `
      <div class="tt-title">
        <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${hit.dot || '#4285f4'}"></span>
        <span>${escHtml(hit.title)}</span>
      </div>
      ${rowsHtml}
      ${descHtml}
    `;
    tooltip.style.display = 'block';
    const tx = Math.min(window.innerWidth - 355, Math.max(8, ev.clientX + 14));
    const ty = Math.min(window.innerHeight - 190, Math.max(8, ev.clientY + 14));
    tooltip.style.left = tx + 'px';
    tooltip.style.top = ty + 'px';
  }

  ['A', 'B'].forEach(key => {
    const cv = document.getElementById('archCanvas' + key);
    cv.addEventListener('pointermove', ev => {
      const rect = cv.getBoundingClientRect();
      const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
      const hzones = cv._hoverZones || [];
      let hit = null;
      for (let i = hzones.length - 1; i >= 0; i--) {
        const [zx, zy, zw, zh] = hzones[i].rect;
        if (x >= zx && x <= zx + zw && y >= zy && y <= zy + zh) { hit = hzones[i]; break; }
      }
      if (hit) showRichTooltip(ev, hit);
      else tooltip.style.display = 'none';
    });
    cv.addEventListener('pointerleave', () => { tooltip.style.display = 'none'; });
    cv.addEventListener('click', ev => {
      const rect = cv.getBoundingClientRect();
      const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
      const zones = cv._zones || [];
      for (let i = zones.length - 1; i >= 0; i--) {
        const [zx, zy, zw, zh] = zones[i].rect;
        if (x >= zx && x <= zx + zw && y >= zy && y <= zy + zh) {
          const lane = zones[i].lane;
          const ver = key === 'A' ? getVerA() : getVerB();
          const an = getAnalysis(state.opId, ver.id);
          const list = an.byLane[lane];
          state.focusedLane = lane;
          if (list && list.length) {
            const target = list.find(e => e[1] >= state.playhead - 0.05) || list[0];
            state.selectedBlock = { track: key, evt: target };
            setPlayhead(target[1] + target[2] * 0.45, true);
            toast('已联动 ' + zones[i].name + ' → ' + LANES[lane].full + ' @ ' + target[1].toFixed(2) + ' μs');
          } else {
            toast(ver.shortLabel + ' 无 ' + LANES[lane].full + ' 事件');
          }
          return;
        }
      }
    });
  });

  // -------------------------------------------------------------------------
  // Dataflow Visualizer (1640 × 820 Memory Slot & Datapath View)
  // Inspired by usernamefull.github.io/operator-visualizer
  // -------------------------------------------------------------------------
  function evaluateDatapathAt(ver, t) {
    const an = getAnalysis(state.opId, ver.id);
    const maxEnd = Math.max(0.01, an.maxEnd || ver.traceSpanUs || 1);
    const prog = Math.max(0, Math.min(1, t / maxEnd));

    const activeByLane = Array.from({ length: 13 }, () => null);
    const doneCount = new Array(13).fill(0);
    const totalCount = an.byLane.map(l => l.length);
    for (const ev of ver.events) {
      const [ln, s, d] = ev;
      if (t >= s + d) doneCount[ln]++;
      else if (t >= s && t < s + d) {
        activeByLane[ln] = { evt: ev, p: Math.max(0, Math.min(1, (t - s) / Math.max(0.001, d))), idx: doneCount[ln] + 1 };
      }
    }

    const frac = ln => totalCount[ln] ? Math.min(1, (doneCount[ln] + (activeByLane[ln]?.p || 0)) / totalCount[ln]) : prog;

    // Live logical KiB occupancy derived smoothly from trace progress
    const l1Used  = +(Math.min(469.3, Math.max(64, 128 + frac(0) * 340 - frac(1) * 40 + (activeByLane[0] ? 32 : 0))).toFixed(1));
    const l0aUsed = +(frac(1) > 0.02 || activeByLane[1] ? 64.0 : 0).toFixed(1);
    const l0bUsed = +(frac(1) > 0.02 || activeByLane[1] ? 64.0 : 0).toFixed(1);
    const l0cUsed = +(frac(2) > 0.02 || activeByLane[2] ? Math.min(256.0, Math.max(64, 160 + frac(2) * 96)) : 0).toFixed(1);
    const yGmUsed = +(Math.min(512.0, frac(3) * 192 + (activeByLane[3] ? 24 : 0))).toFixed(1);
    const outGmUsed = +(Math.min(512.0, ((frac(7) + frac(11)) * 0.5) * 160 + ((activeByLane[7] || activeByLane[11]) ? 16 : 0))).toFixed(1);
    const ub0Used = +(Math.min(224.0, Math.max(48, 80 + frac(5) * 110 + frac(6) * 34))).toFixed(1);
    const ub1Used = +(Math.min(224.0, Math.max(48, 80 + frac(9) * 110 + frac(10) * 34))).toFixed(1);
    const rf0Used = activeByLane[6] ? 8.0 : (frac(6) > 0.05 ? 4.0 : 0.0);
    const rf1Used = activeByLane[10] ? 8.0 : (frac(10) > 0.05 ? 4.0 : 0.0);
    const btUsed  = Math.min(16, Math.round(4 + prog * 12));
    const fpUsed  = Math.min(16, Math.round(2 + frac(3) * 14));
    const dcUsed  = Math.min(32, Math.round(8 + frac(4) * 20));

    return {
      prog, activeByLane, doneCount, totalCount,
      mem: {
        GM_A:   { used: 512.0, res: 512.0, cap: 512.0 },
        GM_B:   { used: 512.0, res: 512.0, cap: 512.0 },
        GM_Y:   { used: yGmUsed, res: 512.0, cap: 512.0 },
        GM_Out: { used: outGmUsed, res: 512.0, cap: 512.0 },
        L1:     { used: l1Used, res: 469.3, cap: 512.0 },
        L0A:    { used: l0aUsed, res: 64.0, cap: 64.0 },
        L0B:    { used: l0bUsed, res: 64.0, cap: 64.0 },
        L0C:    { used: l0cUsed, res: 256.0, cap: 256.0 },
        UB0:    { used: ub0Used, res: 224.0, cap: 256.0 },
        UB1:    { used: ub1Used, res: 224.0, cap: 256.0 },
        RF0:    { used: rf0Used, res: 8.0, cap: 8.0 },
        RF1:    { used: rf1Used, res: 8.0, cap: 8.0 },
        BT:     { used: btUsed, cap: 16 },
        FP:     { used: fpUsed, cap: 16 },
        DC:     { used: dcUsed, cap: 32 }
      },
      // Ratio splits for multi-color L1 / UB logical slots
      l1Split: [Math.round(l1Used * 0.42), Math.round(l1Used * 0.36)], // A, B in KiB
      ub0Split: [frac(3) > 0.02 ? 0.25 : 0.08, frac(6) > 0.02 ? 0.26 : 0.14, frac(7) > 0.02 ? 0.16 : 0.06], // Y, Tmp, Out fraction of cap
      ub1Split: [frac(3) > 0.02 ? 0.25 : 0.08, frac(10) > 0.02 ? 0.26 : 0.14, frac(11) > 0.02 ? 0.16 : 0.06]
    };
  }

  function drawDataflowCanvas() {
    const canvas = document.getElementById('dfCanvas');
    if (!canvas) return;
    const { ctx, w, h } = setupCanvas(canvas);
    const light = state.dfTheme === 'light';
    const ver = state.dfVer === 'A' ? getVerA() : getVerB();
    const evState = evaluateDatapathAt(ver, state.playhead);
    const act = evState.activeByLane;
    const animT = state.animPhase;

    // Color palette matching operator-visualizer light screenshot or dark console theme
    const T = light ? {
      bg: '#f8fafc',
      gmPanel: '#f0fdf4', gmBorder: '#86efac', gmTitle: '#15803d',
      aicPanel: '#f5f3ff', aicBorder: '#c4b5fd', aicTitle: '#4338ca',
      aivPanel: '#f0fdf4', aivBorder: '#86efac', aivTitle: '#047857',
      cardBg: '#ffffff', cardBorder: '#cbd5e1',
      ink: '#0f172a', sub: '#64748b', muted: '#94a3b8',
      wire: '#94a3b8', slotEmpty: '#e2e8f0', slotRes: '#cbd5e1',
      badgeBg: '#f8fafc', badgeBorder: '#cbd5e1',
      blue: '#2563eb', teal: '#0891b2', amber: '#d97706', green: '#059669', rose: '#e11d48', indigo: '#6366f1',
      amberSoft: '#d6a679', roseSoft: '#d98a9a',
      shadow: 'rgba(15,23,42,.06)'
    } : {
      bg: '#06111c',
      gmPanel: 'rgba(10,34,42,.7)', gmBorder: '#1f6a60', gmTitle: '#3ee0b8',
      aicPanel: 'rgba(14,28,52,.78)', aicBorder: '#2f5a8c', aicTitle: '#78b8ff',
      aivPanel: 'rgba(9,32,42,.76)', aivBorder: '#1e6b6b', aivTitle: '#3ee0b8',
      cardBg: '#0b1c2e', cardBorder: '#234666',
      ink: '#e8f3fc', sub: '#85a4be', muted: '#52708a',
      wire: '#365a78', slotEmpty: '#102438', slotRes: '#1e3a52',
      badgeBg: '#071422', badgeBorder: '#2a5172',
      blue: '#3b82f6', teal: '#06b6d4', amber: '#f59e0b', green: '#10b981', rose: '#f43f5e', indigo: '#818cf8',
      amberSoft: '#7a5228', roseSoft: '#7a2f43',
      shadow: 'rgba(0,0,0,.3)'
    };

    ctx.fillStyle = T.bg;
    ctx.fillRect(0, 0, w, h);

    const VW = 1640, VH = 820;
    const scale = Math.min(w / VW, h / VH);
    const ox = (w - VW * scale) / 2;
    const oy = (h - VH * scale) / 2;
    const toS = (x, y, rw, rh) => [ox + x * scale, oy + y * scale, rw * scale, rh * scale];
    const hoverZones = [];
    const clickZones = [];

    const rbox = (x, y, rw, rh, fill, stroke, r = 10, lw = 1.4, shadow = false) => {
      const [sx, sy, sw, sh] = toS(x, y, rw, rh);
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, Math.min(r * scale, sw / 2, sh / 2));
      if (shadow) {
        ctx.shadowColor = T.shadow;
        ctx.shadowBlur = 10 * scale;
        ctx.shadowOffsetY = 2 * scale;
      }
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw * scale;
        ctx.stroke();
      }
    };

    const tx = (str, x, y, size, color, weight = 600, align = 'left') => {
      ctx.font = `${weight} ${Math.max(8, size * scale)}px "Inter","Microsoft YaHei UI",sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(str, ox + x * scale, oy + y * scale);
    };

    const drawSlots = (x, y, rw, rh, cols, rows, colorFn, dotIdx = -1) => {
      const gx = 3, gy = 3;
      const cw = (rw - gx * (cols - 1)) / cols;
      const ch = (rh - gy * (rows - 1)) / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          const col = colorFn(i, r, c, rows * cols);
          const [sx, sy, sw, sh] = toS(x + c * (cw + gx), y + r * (ch + gy), cw, ch);
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.roundRect(sx, sy, sw, sh, Math.max(1, 2.2 * scale));
          ctx.fill();
          if (i === dotIdx) {
            ctx.beginPath();
            ctx.arc(sx + sw / 2, sy + sh / 2, Math.max(2, 3.2 * scale), 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.strokeStyle = T.amber;
            ctx.lineWidth = 1.4 * scale;
            ctx.stroke();
          }
        }
      }
    };

    const memCard = (x, y, rw, rh, title, stat, subText, cols, rows, colorFn, opts = {}) => {
      const active = !!opts.active;
      rbox(x, y, rw, rh, T.cardBg, active ? (opts.accent || T.blue) : T.cardBorder, 10, active ? 2.2 : 1.3, true);
      tx(title, x + 14, y + 20, 14, T.ink, 700, 'left');
      tx(`${stat.used.toFixed(1)}/${stat.cap} KiB`, x + rw - 14, y + 20, 12.5, active ? (opts.accent || T.blue) : T.sub, 600, 'right');
      tx(subText, x + 14, y + 38, 10.5, T.sub, 500, 'left');
      drawSlots(x + 12, y + 50, rw - 24, rh - 62, cols, rows, colorFn, opts.dotIdx ?? -1);
      if (opts.hover) hoverZones.push({ rect: toS(x, y, rw, rh), ...opts.hover });
      if (opts.lane != null) clickZones.push({ rect: toS(x, y, rw, rh), lane: opts.lane, name: title });
    };

    const computeCard = (x, y, rw, rh, title, active, color, lane, statusText, desc) => {
      rbox(x, y, rw, rh, active ? (light ? '#ffffff' : '#102942') : T.cardBg, active ? color : T.cardBorder, 10, active ? 2.4 : 1.3, true);
      if (active) {
        rbox(x + 1, y + 1, rw - 2, 5, color, null, 4, 0);
      }
      tx(title, x + 16, y + rh * 0.4, 15, T.ink, 700, 'left');
      tx(statusText, x + 16, y + rh * 0.68, 12, active ? color : T.sub, active ? 700 : 500, 'left');
      hoverZones.push({
        rect: toS(x, y, rw, rh), title, dot: active ? color : T.muted,
        rows: [['当前状态', statusText], ['关联流水', LANES[lane].full]],
        desc
      });
      clickZones.push({ rect: toS(x, y, rw, rh), lane, name: title });
    };

    const portBadge = (x, y, rw, rh, label, active, color, lane, desc) => {
      rbox(x, y, rw, rh, active ? (light ? '#fffbeb' : '#1b2c3e') : T.badgeBg, active ? color : T.badgeBorder, 6, active ? 1.8 : 1.1);
      tx(label, x + rw / 2, y + 14, 11, active ? color : T.ink, 700, 'center');
      tx(active ? '搬运中' : '空闲', x + rw / 2, y + 29, 9.8, active ? color : T.sub, 600, 'center');
      hoverZones.push({
        rect: toS(x, y, rw, rh), title: label + ' 数据搬运端口', dot: active ? color : T.muted,
        rows: [['状态', active ? '搬运中' : '空闲'], ['对应流水轨', LANES[lane].full]],
        desc
      });
      clickZones.push({ rect: toS(x, y, rw, rh), lane, name: label });
    };

    const wire = (pts, on, color, dashed = false, tag = null, tagPos = 0.5) => {
      ctx.save();
      ctx.strokeStyle = on ? color : T.wire;
      ctx.lineWidth = (on ? 2.6 : 1.25) * scale;
      if (dashed && !on) ctx.setLineDash([4 * scale, 4 * scale]);
      ctx.beginPath();
      ctx.moveTo(ox + pts[0][0] * scale, oy + pts[0][1] * scale);
      let len = 0, cum = [0];
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(ox + pts[i][0] * scale, oy + pts[i][1] * scale);
        len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        cum.push(len);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      // Arrowhead
      const [ex, ey] = pts[pts.length - 1], [px, py] = pts[pts.length - 2];
      const ang = Math.atan2(ey - py, ex - px), al = 7 * scale;
      ctx.fillStyle = on ? color : T.wire;
      ctx.beginPath();
      ctx.moveTo(ox + ex * scale, oy + ey * scale);
      ctx.lineTo(ox + ex * scale - al * Math.cos(ang - 0.5), oy + ey * scale - al * Math.sin(ang - 0.5));
      ctx.lineTo(ox + ex * scale - al * Math.cos(ang + 0.5), oy + ey * scale - al * Math.sin(ang + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Animated moving packet pill when active
      if (on && tag && len > 12) {
        const q = (((animT * 0.55) + tagPos) % 1) * len;
        let idx = cum.findIndex(d => d > q);
        if (idx < 1) idx = 1;
        const p = (q - cum[idx - 1]) / Math.max(0.001, cum[idx] - cum[idx - 1]);
        const mx = pts[idx - 1][0] + p * (pts[idx][0] - pts[idx - 1][0]);
        const my = pts[idx - 1][1] + p * (pts[idx][1] - pts[idx - 1][1]);
        const pw = Math.max(40, tag.length * 6.8 + 12), ph = 18;
        rbox(mx - pw / 2, my - ph / 2, pw, ph, color, '#ffffff', 4, 1.2);
        tx(tag, mx, my, 9.8, '#ffffff', 700, 'center');
      }
    };

    // --- Outer Domain Frames ---
    rbox(18, 22, 214, 776, T.gmPanel, T.gmBorder, 14, 1.6);
    tx('GM / L2 · 全局存储', 32, 42, 13.5, T.gmTitle, 700);

    rbox(302, 22, 1318, 376, T.aicPanel, T.aicBorder, 14, 1.6);
    tx('AIC · Cube 核', 320, 40, 14, T.aicTitle, 700);

    rbox(302, 434, 620, 364, T.aivPanel, T.aivBorder, 14, 1.6);
    tx('AIV 0 · Vector 核', 320, 452, 14, T.aivTitle, 700);

    rbox(996, 434, 624, 364, T.aivPanel, T.aivBorder, 14, 1.6);
    tx('AIV 1 · Vector 核', 1014, 452, 14, T.aivTitle, 700);

    // --- GM / L2 Memory Modules ---
    const m = evState.mem;
    memCard(32, 60, 186, 168, 'A_gm', m.GM_A, '预留 512.0 KiB · 逻辑槽位', 12, 3,
      () => T.blue,
      { active: !!act[0], accent: T.blue, lane: 0, hover: { title: 'A_gm（左矩阵输入）', dot: T.blue, rows: [['占用', '512.0 / 512 KiB'], ['搬运方向', 'GM → L1 (MTE2)']], desc: '存放 Q / 激活矩阵输入分块，通过 AIC MTE2 搬入片上 L1 Buffer。' } });

    memCard(32, 242, 186, 168, 'B_gm', m.GM_B, '预留 512.0 KiB · 逻辑槽位', 12, 3,
      () => T.teal,
      { active: !!act[0], accent: T.teal, lane: 0, hover: { title: 'B_gm（右矩阵/KV 输入）', dot: T.teal, rows: [['占用', '512.0 / 512 KiB'], ['搬运方向', 'GM → L1 (MTE2)']], desc: '存放 K/V Cache 或权重矩阵分块（FRACTAL_NZ）。' } });

    const ySlots = Math.ceil((m.GM_Y.used / m.GM_Y.cap) * 36);
    memCard(32, 424, 186, 168, 'Y_gm', m.GM_Y, '预留 512.0 KiB · 逻辑槽位', 12, 3,
      i => i < ySlots ? T.amber : T.amberSoft,
      { active: !!act[3], accent: T.amber, lane: 3, hover: { title: 'Y_gm（中间结果写回）', dot: T.amber, rows: [['已写回', m.GM_Y.used.toFixed(1) + ' / 512 KiB'], ['来源', 'FIXPIPE → GM[Y]']], desc: 'Cube L0C 经 FixPipe 转换后写出的中间张量，供 Vector 核读取融合。' } });

    const oSlots = Math.ceil((m.GM_Out.used / m.GM_Out.cap) * 36);
    memCard(32, 606, 186, 168, 'Out_gm', m.GM_Out, '预留 512.0 KiB · 逻辑槽位', 12, 3,
      i => i < oSlots ? T.rose : T.roseSoft,
      { active: !!(act[7] || act[11]), accent: T.rose, lane: 7, hover: { title: 'Out_gm（最终输出）', dot: T.rose, rows: [['已写回', m.GM_Out.used.toFixed(1) + ' / 512 KiB'], ['来源', 'UB → GM (MTE3)']], desc: 'AIV0 / AIV1 经 MTE3 写回全局内存的最终算子输出张量。' } });

    // --- AIC Internal Modules ---
    const l1TotalCells = 32 * 6;
    const l1A = Math.round((evState.l1Split[0] / 512) * l1TotalCells);
    const l1B = Math.round((evState.l1Split[1] / 512) * l1TotalCells);
    const l1Res = Math.round((469.3 / 512) * l1TotalCells);
    memCard(320, 56, 364, 204, 'L1', m.L1, `预留 469.3 KiB · BC ${ver.resources.bankConflict.toFixed(1)}%`, 32, 6,
      i => i < l1A ? T.blue : (i < l1A + l1B ? T.teal : (i < l1Res ? T.slotRes : T.slotEmpty)),
      { active: !!(act[0] || act[1]), accent: T.blue, dotIdx: act[0] ? Math.min(l1A + l1B, l1Res - 1) : -1, lane: 0,
        hover: { title: 'L1 Buffer（AIC 片上缓冲）', dot: T.blue, rows: [['已占用', m.L1.used + ' / 512 KiB'], ['BC 冲突率', ver.resources.bankConflict.toFixed(1) + '%'], ['蓝 / 青槽位', 'Matrix A / Matrix B']], desc: '存放从 GM 预取的 A/B Tile，采用逻辑槽位排布。BC 为 Bank Conflict（存储体冲突率），越低越好。' } });

    const l0aFill = m.L0A.used > 0 ? 48 : 0;
    memCard(754, 56, 214, 96, 'L0A', m.L0A, '预留 64.0 KiB · 逻辑槽位', 16, 3,
      i => i < l0aFill ? T.blue : T.slotEmpty,
      { active: !!(act[1] || act[2]), accent: T.blue, lane: 1, hover: { title: 'L0A（左矩阵私有缓冲）', dot: T.blue, rows: [['占用', m.L0A.used + ' / 64 KiB'], ['输入', 'L1 → L0A (MTE1)']], desc: '紧贴 Cube 阵列的左矩阵操作数缓存。' } });

    const l0bFill = m.L0B.used > 0 ? 48 : 0;
    memCard(754, 164, 214, 96, 'L0B', m.L0B, '预留 64.0 KiB · 逻辑槽位', 16, 3,
      i => i < l0bFill ? T.teal : T.slotEmpty,
      { active: !!(act[1] || act[2]), accent: T.teal, lane: 1, hover: { title: 'L0B（右矩阵私有缓冲）', dot: T.teal, rows: [['占用', m.L0B.used + ' / 64 KiB'], ['输入', 'L1 → L0B (MTE1)']], desc: '紧贴 Cube 阵列的右矩阵操作数缓存。' } });

    computeCard(1042, 56, 184, 96, 'Cube', !!act[2], T.indigo, 2, act[2] ? '计算中 · MMAD' : '空闲', '矩阵乘加计算核心，消费 L0A/L0B 并将结果累加至 L0C。');
    computeCard(1042, 164, 184, 96, 'FIXPIPE Cast', !!act[3], T.amber, 3, act[3] ? '转换/写出中' : '空闲', '读取 L0C 中的 FP32 累加值，执行缩放/量化/格式转换并输出到 Y_gm / UB。');

    const l0cFill = Math.round((m.L0C.used / m.L0C.cap) * 64);
    memCard(1294, 56, 304, 204, 'L0C', m.L0C, '预留 256.0 KiB · FP32 累加', 16, 4,
      i => i < l0cFill ? T.amber : T.slotEmpty,
      { active: !!(act[2] || act[3]), accent: T.amber, lane: 3, hover: { title: 'L0C（Cube 输出累加器）', dot: T.amber, rows: [['占用', m.L0C.used + ' / 256 KiB'], ['数据格式', 'FP32']], desc: '存放 Cube 矩阵乘累加结果，由 FixPipe 读出。' } });

    // Bottom auxiliary AIC blocks
    const auxBlock = (x, y, rw, rh, label, val, pct, active, color, lane, desc) => {
      rbox(x, y, rw, rh, T.cardBg, active ? color : T.cardBorder, 8, active ? 1.8 : 1.1, true);
      tx(label, x + 14, y + 26, 12.5, T.ink, 700);
      tx(val, x + 14, y + 48, 11.5, active ? color : T.sub, active ? 700 : 500);
      rbox(x + 14, y + rh - 15, rw - 28, 5, T.slotEmpty, null, 2.5, 0);
      rbox(x + 14, y + rh - 15, Math.max(4, (rw - 28) * pct), 5, color, null, 2.5, 0);
      hoverZones.push({ rect: toS(x, y, rw, rh), title: label, dot: color, rows: [['占用 / 状态', val]], desc });
      clickZones.push({ rect: toS(x, y, rw, rh), lane, name: label });
    };
    auxBlock(320, 296, 292, 80, 'BT · BiasTable', m.BT.used + ' / 16 KiB', m.BT.used / 16, !!act[2], T.indigo, 2, 'Cube 偏置表缓冲，支持矩阵乘累加时融合 Bias。');
    auxBlock(634, 296, 292, 80, 'FP Buffer', m.FP.used + ' / 16 KiB', m.FP.used / 16, !!act[3], T.amber, 3, 'FixPipe 缩放与量化参数缓冲。');
    auxBlock(948, 296, 292, 80, 'Scalar', act[4] ? '调度活跃中' : '空闲', act[4] ? 0.85 : 0.08, !!act[4], '#64748b', 4, 'AIC 标量控制核，负责地址计算、循环与同步 Flag。');
    auxBlock(1262, 296, 336, 80, 'AIC · DCache', m.DC.used + ' / 32 KiB', m.DC.used / 32, !!act[4], T.blue, 4, 'AIC 标量数据缓存。');

    // --- AIV0 Internal Modules ---
    const ubColorFn = (split) => {
      const nY = Math.round(split[0] * 256);
      const nT = Math.round(split[1] * 256);
      const nO = Math.round(split[2] * 256);
      const nR = 224;
      return i => i < nY ? T.amber : (i < nY + nT ? T.green : (i < nY + nT + nO ? T.rose : (i < nR ? T.slotRes : T.slotEmpty)));
    };
    memCard(318, 466, 340, 202, 'UB', m.UB0, `预留 224.0 KiB · BC ${ver.resources.bankConflict.toFixed(1)}%`, 32, 8,
      ubColorFn(evState.ub0Split),
      { active: !!(act[5] || act[6] || act[7]), accent: T.green, dotIdx: act[5] ? 42 : -1, lane: 5,
        hover: { title: 'UB0（AIV0 统一缓冲）', dot: T.green, rows: [['占用', m.UB0.used + ' / 256 KiB'], ['BC 冲突率', ver.resources.bankConflict.toFixed(1) + '%'], ['配色', '橙 Y / 绿 Tmp / 红 Out']], desc: 'AIV0 片上工作缓冲，存放向量计算输入、临时变量与待写出结果。' } });
    computeCard(728, 466, 178, 144, 'Vector', !!act[6], T.green, 6, act[6] ? '向量计算中' : '空闲', 'AIV0 SIMD 向量计算流水线，执行 Softmax、RMSNorm、RoPE 等。');
    memCard(686, 682, 220, 98, 'SIMD RF 上限', m.RF0, m.RF0.used > 0 ? '8.0 KiB · 暂存中' : '空闲', 8, 1,
      i => (i < Math.round(m.RF0.used)) ? T.rose : T.slotEmpty,
      { active: !!act[6], accent: T.rose, lane: 6, hover: { title: 'AIV0 SIMD 寄存器堆', dot: T.rose, rows: [['暂存', m.RF0.used.toFixed(1) + ' / 8.0 KiB'], ['状态', act[6] ? '暂存活跃' : '空闲']], desc: '紧贴 Vector 流水线的 SIMD 寄存器文件，通过 VF_Load / VF_Store 与 UB 交互。' } });

    // --- AIV1 Internal Modules ---
    memCard(1012, 466, 340, 202, 'UB', m.UB1, `预留 224.0 KiB · BC ${ver.resources.bankConflict.toFixed(1)}%`, 32, 8,
      ubColorFn(evState.ub1Split),
      { active: !!(act[9] || act[10] || act[11]), accent: T.green, dotIdx: act[9] ? 42 : -1, lane: 9,
        hover: { title: 'UB1（AIV1 统一缓冲）', dot: T.green, rows: [['占用', m.UB1.used + ' / 256 KiB'], ['BC 冲突率', ver.resources.bankConflict.toFixed(1) + '%'], ['配色', '橙 Y / 绿 Tmp / 红 Out']], desc: 'AIV1 片上工作缓冲，与 AIV0 对称分担另一半向量计算任务。' } });
    computeCard(1422, 466, 182, 144, 'Vector', !!act[10], T.green, 10, act[10] ? '向量计算中' : '空闲', 'AIV1 SIMD 向量计算流水线。');
    memCard(1380, 682, 224, 98, 'SIMD RF 上限', m.RF1, m.RF1.used > 0 ? '8.0 KiB · 暂存中' : '空闲', 8, 1,
      i => (i < Math.round(m.RF1.used)) ? T.rose : T.slotEmpty,
      { active: !!act[10], accent: T.rose, lane: 10, hover: { title: 'AIV1 SIMD 寄存器堆', dot: T.rose, rows: [['暂存', m.RF1.used.toFixed(1) + ' / 8.0 KiB'], ['状态', act[10] ? '暂存活跃' : '空闲']], desc: 'AIV1 SIMD 寄存器文件，通过 VF_Load / VF_Store 与 UB1 交互。' } });

    // --- Interconnect Wires & Moving Packet Pills ---
    const tagA = act[0] ? 'A@k' + act[0].idx : null;
    const tagLA = act[1] ? 'LA@' + act[1].idx : null;
    const tagLB = act[1] ? 'LB@' + act[1].idx : null;
    const tagY0 = act[5] ? 'Y0@' + act[5].idx : null;
    const tagO0 = act[7] ? 'O0@' + act[7].idx : null;
    const tagY1 = act[9] ? 'Y1@' + act[9].idx : null;
    const tagO1 = act[11] ? 'O1@' + act[11].idx : null;
    const tagRF0 = act[6] ? 'RF0@' + act[6].idx : null;
    const tagRF1 = act[10] ? 'RF1@' + act[10].idx : null;

    // GM -> L1 (MTE2)
    wire([[218, 152], [320, 152]], !!act[0], T.blue, true);
    // L1 -> L0A / L0B (MTE1)
    wire([[684, 104], [754, 104]], !!act[1], T.blue, true, tagLA, 0.15);
    wire([[684, 212], [754, 212]], !!act[1], T.teal, true, tagLB, 0.6);
    tx('MTE1', 719, 88, 10, act[1] ? T.blue : T.sub, 700, 'center');
    tx('MTE1', 719, 196, 10, act[1] ? T.teal : T.sub, 700, 'center');
    // L0A / L0B -> Cube -> L0C -> FIXPIPE
    wire([[968, 104], [1042, 104]], !!act[2], T.indigo, true, act[2] ? 'MMA' : null, 0.4);
    wire([[968, 212], [1042, 128]], !!act[2], T.teal, true);
    wire([[1226, 104], [1294, 104]], !!act[2], T.indigo, true);
    wire([[1294, 212], [1226, 212]], !!act[3], T.amber, true, act[3] ? 'FP32' : null, 0.45);
    tx('FP32', 1260, 196, 9.8, act[3] ? T.amber : T.sub, 600, 'center');

    // FIXPIPE -> GM[Y] horizontal bus in corridor y=412
    wire([[1134, 260], [1134, 412], [268, 412], [268, 496], [218, 496]], !!act[3], T.amber, true, act[3] ? 'Y@' + act[3].idx : null, 0.5);
    tx('FIXPIPE → GM[Y]', 740, 412 - 11, 10.5, act[3] ? T.amber : T.sub, 600, 'center');

    // AIV0 wires
    wire([[218, 518], [318, 518]], !!act[5], T.amber, true);
    wire([[318, 604], [218, 604]], !!act[7], T.rose, true);
    wire([[658, 516], [728, 516]], !!act[6], T.blue, true);
    wire([[728, 564], [658, 564]], !!act[6], T.amber, true);
    tx('聚合读', 693, 502, 9.5, act[6] ? T.blue : T.sub, 600, 'center');
    tx('聚合写', 693, 578, 9.5, act[6] ? T.amber : T.sub, 600, 'center');
    // Vector0 <-> RF0 & UB0 <-> RF0
    wire([[790, 610], [790, 682]], !!act[6], T.rose, true, tagRF0, 0.2);
    wire([[854, 682], [854, 610]], !!act[6], T.rose, true);
    tx('RF 操作数', 762, 646, 9, T.sub, 500, 'right');
    tx('RF 结果', 862, 646, 9, T.sub, 500, 'left');
    wire([[492, 668], [492, 742], [686, 742]], !!act[6], T.rose, true);
    wire([[686, 718], [520, 718], [520, 668]], !!act[6], T.rose, true);
    tx('VF_Load', 606, 706, 9, T.sub, 500, 'center');
    tx('VF_Store', 606, 754, 9, T.sub, 500, 'center');

    // AIV1 wires (routed cleanly through 922..996 corridor)
    wire([[922, 518], [1012, 518]], !!act[9], T.amber, true);
    wire([[1012, 604], [922, 604]], !!act[11], T.rose, true);
    wire([[1352, 516], [1422, 516]], !!act[10], T.blue, true);
    wire([[1422, 564], [1352, 564]], !!act[10], T.amber, true);
    tx('聚合读', 1387, 502, 9.5, act[10] ? T.blue : T.sub, 600, 'center');
    tx('聚合写', 1387, 578, 9.5, act[10] ? T.amber : T.sub, 600, 'center');
    // Vector1 <-> RF1 & UB1 <-> RF1
    wire([[1484, 610], [1484, 682]], !!act[10], T.rose, true, tagRF1, 0.2);
    wire([[1548, 682], [1548, 610]], !!act[10], T.rose, true);
    tx('RF 操作数', 1456, 646, 9, T.sub, 500, 'right');
    tx('RF 结果', 1556, 646, 9, T.sub, 500, 'left');
    wire([[1186, 668], [1186, 742], [1380, 742]], !!act[10], T.rose, true);
    wire([[1380, 718], [1214, 718], [1214, 668]], !!act[10], T.rose, true);
    tx('VF_Load', 1300, 706, 9, T.sub, 500, 'center');
    tx('VF_Store', 1300, 754, 9, T.sub, 500, 'center');

    // --- Port Badges (drawn AFTER wires so always crisp & readable) ---
    portBadge(238, 131, 58, 42, 'MTE2', !!act[0], T.blue, 0, 'GM/L2 → AIC L1 搬运引擎。');
    portBadge(238, 497, 58, 42, 'MTE2', !!act[5], T.amber, 5, 'GM/L2 → AIV0 UB0 搬运引擎。');
    portBadge(238, 583, 58, 42, 'MTE3', !!act[7], T.rose, 7, 'AIV0 UB0 → GM/L2 写回引擎。');
    portBadge(930, 497, 58, 42, 'MTE2', !!act[9], T.amber, 9, 'GM/L2 → AIV1 UB1 搬运引擎。');
    portBadge(930, 583, 58, 42, 'MTE3', !!act[11], T.rose, 11, 'AIV1 UB1 → GM/L2 写回引擎。');

    // Static clear active tile pills above port badges so they never hide behind badges
    const badgeTag = (cx, cy, label, color) => {
      const pw = Math.max(40, label.length * 6.8 + 10), ph = 17;
      rbox(cx - pw / 2, cy - ph / 2, pw, ph, color, '#ffffff', 4, 1.1);
      tx(label, cx, cy, 9.5, '#ffffff', 700, 'center');
    };
    if (tagA)  badgeTag(267, 116, tagA,  T.blue);
    if (tagY0) badgeTag(267, 482, tagY0, T.amber);
    if (tagO0) badgeTag(267, 639, tagO0, T.rose);
    if (tagY1) badgeTag(959, 482, tagY1, T.amber);
    if (tagO1) badgeTag(959, 639, tagO1, T.rose);

    canvas._hoverZones = hoverZones;
    canvas._clickZones = clickZones;

    // Update UI metadata strip
    document.getElementById('dfVersionBadge').textContent = '版本 ' + state.dfVer + ' · ' + ver.shortLabel;
    document.getElementById('dfPlayheadReadout').textContent = 't = ' + fmtTime(state.playhead, 2);
    document.getElementById('dfProgressPct').textContent = (evState.prog * 100).toFixed(1) + '%';
    const actList = [];
    act.forEach((a, i) => { if (a) actList.push(LANES[i].full); });
    document.getElementById('dfActiveCount').textContent = '活跃通路：' + actList.length;
    document.getElementById('dfActiveTags').innerHTML = actList.length
      ? actList.slice(0, 6).map(n => '<span class="pill good">● ' + n + '</span>').join('')
      : '<span style="color:var(--wb-dim)">当前时刻无活跃搬运/计算事件</span>';
  }

  function renderDataflowMini() {
    const cv = document.getElementById('dfMiniCanvas');
    if (!cv) return;
    const { ctx, w, h } = setupCanvas(cv);
    const ver = state.dfVer === 'A' ? getVerA() : getVerB();
    ctx.fillStyle = '#f8fafd';
    ctx.fillRect(0, 0, w, h);
    for (const ev of ver.events) {
      const x0 = (ev[1] / state.totalSpan) * w;
      const bw = Math.max(1.2, (ev[2] / state.totalSpan) * w);
      const y0 = 2 + (ev[0] / 13) * (h - 4);
      ctx.fillStyle = LANES[ev[0]].color;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(x0, y0, bw, Math.max(1.6, (h - 4) / 13));
    }
    ctx.globalAlpha = 1;
    const px = (state.playhead / state.totalSpan) * w;
    ctx.fillStyle = '#1a73e8';
    ctx.fillRect(px - 1, 0, 2, h);
  }

  function renderDataflow() {
    if (state.activeTab !== 'dataflow') return;
    renderDataflowMini();
    drawDataflowCanvas();
  }

  // Mini timeline scrubber in Dataflow tab
  (function bindDataflow() {
    const mini = document.getElementById('dfMiniWrap');
    let dragging = false;
    const go = ev => {
      const r = mini.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
      setPlayhead(frac * state.totalSpan);
    };
    mini.addEventListener('pointerdown', ev => { dragging = true; mini.setPointerCapture?.(ev.pointerId); go(ev); });
    mini.addEventListener('pointermove', ev => { if (dragging) go(ev); });
    mini.addEventListener('pointerup', () => dragging = false);
    mini.addEventListener('pointercancel', () => dragging = false);

    const cv = document.getElementById('dfCanvas');
    cv.addEventListener('pointermove', ev => {
      const r = cv.getBoundingClientRect();
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      const hz = cv._hoverZones || [];
      let hit = null;
      for (let i = hz.length - 1; i >= 0; i--) {
        const [zx, zy, zw, zh] = hz[i].rect;
        if (x >= zx && x <= zx + zw && y >= zy && y <= zy + zh) { hit = hz[i]; break; }
      }
      if (hit) showRichTooltip(ev, hit);
      else tooltip.style.display = 'none';
    });
    cv.addEventListener('pointerleave', () => { tooltip.style.display = 'none'; });
    cv.addEventListener('click', ev => {
      const r = cv.getBoundingClientRect();
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      const cz = cv._clickZones || [];
      for (let i = cz.length - 1; i >= 0; i--) {
        const [zx, zy, zw, zh] = cz[i].rect;
        if (x >= zx && x <= zx + zw && y >= zy && y <= zy + zh) {
          const lane = cz[i].lane;
          const ver = state.dfVer === 'A' ? getVerA() : getVerB();
          const list = getAnalysis(state.opId, ver.id).byLane[lane];
          if (list && list.length) {
            const target = list.find(e => e[1] >= state.playhead + 0.02) || list[0];
            state.selectedBlock = { track: state.dfVer, evt: target };
            setPlayhead(target[1] + target[2] * 0.45, true);
            toast('已跳至 ' + cz[i].name + ' · ' + LANES[lane].full + ' @ ' + target[1].toFixed(2) + ' μs');
          }
          return;
        }
      }
    });
  })();

  function setActiveTab(tab) {
    state.activeTab = tab;
    document.getElementById('viewOverview').hidden = tab !== 'overview';
    document.getElementById('viewDataflow').hidden = tab !== 'dataflow';
    document.querySelectorAll('#viewTabs button').forEach(b => {
      const act = b.dataset.view === tab;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', String(act));
    });
    tooltip.style.display = 'none';
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => {
      if (tab === 'dataflow') renderDataflow();
      else {
        renderPipelineAll();
        renderArchitecture();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Syntax Highlighted Source & ISA Panes
  // -------------------------------------------------------------------------
  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  function hiPy(line) {
    const e = escHtml(line);
    if (/^s*#/.test(e)) return '<span class="tok-cm">' + e + '</span>';
    return e
      .replace(/(def|for|in|range|return|if|else)/g, '<span class="tok-kw">$1</span>')
      .replace(/(tl.[a-z_0-9]+|@triton.jit|apply_rope)/g, '<span class="tok-fn">$1</span>')
      .replace(/(#.*)$/, '<span class="tok-cm">$1</span>');
  }

  function renderCodeAndIsa() {
    const ds = getDS();
    const verKey = state.codeVer;
    const ver = verKey === 'A' ? getVerA() : getVerB();
    const active = getActiveEventsAt(ver, state.playhead);

    const primaryEvt = (state.selectedBlock && state.selectedBlock.track === verKey &&
      state.playhead >= state.selectedBlock.evt[1] && state.playhead <= state.selectedBlock.evt[1] + state.selectedBlock.evt[2])
      ? state.selectedBlock.evt
      : active[0] || null;

    const hlSrc = new Set(active.map(e => e[3]));
    const hlIsa = new Set(active.map(e => e[4]));
    const pSrc = primaryEvt ? primaryEvt[3] : -1;
    const pIsa = primaryEvt ? primaryEvt[4] : -1;

    document.getElementById('srcFileName').textContent = ds.source.file;
    document.getElementById('isaFileName').textContent = ds.isa.file;
    document.getElementById('srcLineBadge').textContent = pSrc > 0 ? '第 ' + pSrc + ' 行' : (hlSrc.size ? hlSrc.size + ' 行活跃' : '空闲');
    document.getElementById('isaBadge').textContent = pIsa >= 0 ? ds.isa.lines[pIsa].pc + ' · ' + ds.isa.lines[pIsa].pipe : '空闲';

    const srcScroll = document.getElementById('srcScroll');
    srcScroll.innerHTML = ds.source.lines.map((line, idx) => {
      const ln = idx + 1;
      const cls = ln === pSrc ? 'hl' : (hlSrc.has(ln) ? 'hl-sec' : '');
      return `<div class="cline ${cls}" data-src="${ln}"><span class="ln">${ln}</span><span>${hiPy(line)}</span></div>`;
    }).join('');

    srcScroll.querySelectorAll('.cline').forEach(el => {
      el.onclick = () => {
        const ln = Number(el.dataset.src);
        const target = ver.events.find(e => e[3] === ln && e[1] >= state.playhead) || ver.events.find(e => e[3] === ln);
        if (target) {
          state.selectedBlock = { track: verKey, evt: target };
          setPlayhead(target[1] + target[2] * 0.4, true);
          toast('源码第 ' + ln + ' 行 → ' + LANES[target[0]].full + ' @ ' + target[1].toFixed(2) + ' μs');
        } else {
          toast('当前版本没有直接映射到第 ' + ln + ' 行的事件');
        }
      };
    });

    const isaScroll = document.getElementById('isaScroll');
    isaScroll.innerHTML = ds.isa.lines.map((it, idx) => {
      const cls = idx === pIsa ? 'hl' : (hlIsa.has(idx) ? 'hl-sec' : '');
      return `<div class="cline ${cls}" data-isa="${idx}"><span class="pc">${it.pc}</span><span class="ptag ${it.pipe}">${it.pipe}</span><span><b style="color:#eef7ff">${it.op}</b> ${escHtml(it.args)}</span></div>`;
    }).join('');

    isaScroll.querySelectorAll('.cline').forEach(el => {
      el.onclick = () => {
        const idx = Number(el.dataset.isa);
        const target = ver.events.find(e => e[4] === idx && e[1] >= state.playhead) || ver.events.find(e => e[4] === idx);
        if (target) {
          state.selectedBlock = { track: verKey, evt: target };
          setPlayhead(target[1] + target[2] * 0.4, true);
          toast('指令 ' + ds.isa.lines[idx].op + ' → ' + LANES[target[0]].full + ' @ ' + target[1].toFixed(2) + ' μs');
        } else {
          toast('当前版本没有直接映射到该指令的事件');
        }
      };
    });

    document.getElementById('codeLinkInfo').textContent = primaryEvt
      ? `当前联动：${ver.shortLabel} · ${LANES[primaryEvt[0]].full} (${primaryEvt[1].toFixed(2)}–${(primaryEvt[1]+primaryEvt[2]).toFixed(2)} μs)`
      : '随时间轴自动高亮涉及代码与指令';

    // Scroll highlighted line strictly inside its own scroll container (never scrolls the window)
    const scrollInside = (box, el) => {
      if (!el || !box) return;
      const top = el.offsetTop;
      const bot = top + el.offsetHeight;
      if (top < box.scrollTop + 12 || bot > box.scrollTop + box.clientHeight - 12) {
        box.scrollTop = Math.max(0, top - box.clientHeight / 2 + el.offsetHeight / 2);
      }
    };
    scrollInside(srcScroll, srcScroll.querySelector('.cline.hl'));
    scrollInside(isaScroll, isaScroll.querySelector('.cline.hl'));
  }

  // -------------------------------------------------------------------------
  // Playhead Control
  // -------------------------------------------------------------------------
  function setPlayhead(us, ensureVisible = false) {
    state.playhead = Math.max(0, Math.min(state.totalSpan, us));
    if (ensureVisible) {
      const span = state.viewEnd - state.viewStart;
      if (state.playhead < state.viewStart || state.playhead > state.viewEnd) {
        clampView(state.playhead - span * 0.45, state.playhead + span * 0.55);
      }
    }
    syncZoomUI();
    renderKPIs();
    if (state.activeTab === 'overview') {
      renderMinimap();
      renderRuler();
      renderTrackCanvas('A');
      renderTrackCanvas('B');
      renderArchitecture();
      renderCodeAndIsa();
    } else {
      renderDataflow();
    }
  }

  // -------------------------------------------------------------------------
  // Bottom Pull-Up Drawer (Drag to resize + Click to toggle + Sort/Filter)
  // -------------------------------------------------------------------------
  function setDrawerOpen(open, h) {
    state.drawerOpen = open;
    const dr = document.getElementById('drawer');
    dr.classList.toggle('open', open);
    const targetH = open ? Math.max(180, Math.min(window.innerHeight * 0.82, h || state.drawerHeight)) : 44;
    if (open) state.drawerHeight = targetH;
    dr.style.height = targetH + 'px';
    document.documentElement.style.setProperty('--drawer-h', targetH + 'px');
    document.getElementById('drawerHint').textContent = open ? '下滑或点击收起' : '点击或上拉展开对比表';
  }

  function renderOnboardTable() {
    const q = state.drawerSearch.trim().toLowerCase();
    let rows = ONBOARD_ROWS.filter(r => {
      if (state.drawerTab !== 'all' && r.source !== state.drawerTab) return false;
      if (!q) return true;
      return [r.model, r.version, r.shape, r.kernel, r.sourceLabel, r.operator,
        r.sourceRecordId, r.localShapeId, r.mappingStatus].join(' ').toLowerCase().includes(q);
    });
    const { col, dir } = state.drawerSort;
    rows.sort((a, b) => {
      const va = a[col], vb = b[col];
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
      return String(va).localeCompare(String(vb)) * dir;
    });

    const realMm = ONBOARD_ROWS.filter(r => r.source === 'real-minimax').length;
    const withAchievement = rows.filter(r => typeof r.achievementPct === 'number');
    const avgAch = withAchievement.length ? withAchievement.reduce((s, r) => s + r.achievementPct, 0) / withAchievement.length : 0;
    document.getElementById('drawerKpis').innerHTML = `
      <span><b>${rows.length}</b>当前条数</span>
      <span><b>${realMm}</b>MiniMax 实测</span>
      <span><b>${avgAch.toFixed(1)}%</b>平均达成率</span>
    `;

    document.getElementById('onboardTbody').innerHTML = rows.map(r => {
      const tCls = r.source === 'real-minimax' ? 'real' : r.source === 'real-sparse' ? 'timing' : 'pending';
      return `<tr>
        <td><span class="tag-mini ${tCls}">${escHtml(r.sourceLabel)}</span></td>
        <td><b>${escHtml(r.model)}</b></td>
        <td>${escHtml(r.version)}</td>
        <td class="mono">${escHtml(r.shape)}</td>
        <td>${escHtml(r.dtype)}</td>
        <td class="num"><b>${r.measuredUs == null ? '—' : r.measuredUs.toFixed(3)}</b></td>
        <td class="num">${r.theoreticalUs == null ? '—' : r.theoreticalUs.toFixed(2)}</td>
        <td class="num" style="color:${r.achievementPct == null ? 'var(--wb-muted)' : r.achievementPct >= 70 ? '#137333' : '#b06000'};font-weight:600">${r.achievementPct == null ? '—' : r.achievementPct.toFixed(1) + '%'}</td>
        <td class="num">${r.mfuPct == null ? '—' : r.mfuPct.toFixed(1) + '%'}</td>
        <td class="num">${r.mbuPct == null ? '—' : r.mbuPct.toFixed(1) + '%'}</td>
        <td class="num">${r.blockNum}</td>
        <td class="num">${r.cubeUtilPct == null ? '—' : r.cubeUtilPct.toFixed(1) + '%'}</td>
        <td class="num">${r.aicMte2Ratio == null ? '—' : r.aicMte2Ratio.toFixed(1) + '%'}</td>
        <td class="num">${r.l2ReadHitPct == null ? '—' : r.l2ReadHitPct.toFixed(1) + '%'}</td>
        <td class="mono" style="color:var(--wb-muted);max-width:220px;overflow:hidden;text-overflow:ellipsis">${escHtml(r.kernel)}</td>
      </tr>`;
    }).join('');
  }

  // Drawer drag / click logic
  (function bindDrawer() {
    const dr = document.getElementById('drawer');
    const handle = document.getElementById('drawerHandle');
    let startY = 0, startH = 44, moved = false, dragging = false;

    handle.addEventListener('pointerdown', ev => {
      if (ev.target.closest('button')) return;
      handle.setPointerCapture?.(ev.pointerId);
      dragging = true; moved = false;
      startY = ev.clientY;
      startH = dr.getBoundingClientRect().height;
      dr.classList.add('dragging');
    });
    handle.addEventListener('pointermove', ev => {
      if (!dragging) return;
      const dy = startY - ev.clientY;
      if (Math.abs(dy) >= 5) moved = true;
      if (moved) {
        const nh = Math.max(44, Math.min(window.innerHeight * 0.82, startH + dy));
        dr.style.height = nh + 'px';
        document.documentElement.style.setProperty('--drawer-h', nh + 'px');
      }
    });
    const endDrag = ev => {
      if (!dragging) return;
      dragging = false;
      dr.classList.remove('dragging');
      if (!moved) {
        setDrawerOpen(!state.drawerOpen);
      } else {
        const finalH = dr.getBoundingClientRect().height;
        if (finalH < 110) setDrawerOpen(false);
        else setDrawerOpen(true, finalH);
      }
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
  })();

  // -------------------------------------------------------------------------
  // Interactive Events: Pipeline Tracks (Wheel zoom, Pan, Box zoom, Click, Tooltip)
  // -------------------------------------------------------------------------
  const tooltip = document.getElementById('tooltip');

  function bindTrackInteractions(trackKey) {
    const wrap = document.getElementById('wrap' + trackKey);
    let mode = null; // 'pan' | 'box'
    let downX = 0, origStart = 0, origEnd = 0, moved = false;

    wrap.addEventListener('wheel', ev => {
      ev.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      const anchorUs = state.viewStart + frac * (state.viewEnd - state.viewStart);
      if (ev.shiftKey || (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) && Math.abs(ev.deltaX) > 2)) {
        // Horizontal pan
        const span = state.viewEnd - state.viewStart;
        const shift = ((ev.deltaX || ev.deltaY) / Math.max(1, rect.width)) * span;
        clampView(state.viewStart + shift, state.viewEnd + shift);
        renderPipelineAll();
      } else {
        // Proportional zoom centered on cursor timestamp
        const factor = ev.deltaY < 0 ? 1.28 : 1 / 1.28;
        setZoomCentered(getZoomFactor() * factor, anchorUs);
      }
    }, { passive: false });

    wrap.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      wrap.setPointerCapture?.(ev.pointerId);
      downX = ev.clientX;
      origStart = state.viewStart;
      origEnd = state.viewEnd;
      moved = false;
      const rect = wrap.getBoundingClientRect();
      if (state.boxZoomMode || ev.shiftKey) {
        mode = 'box';
        boxSelection = { track: trackKey, x0: ev.clientX - rect.left, x1: ev.clientX - rect.left };
      } else {
        mode = 'pan';
        if (getZoomFactor() > 1.05) wrap.classList.add('panning');
      }
    });

    wrap.addEventListener('pointermove', ev => {
      const rect = wrap.getBoundingClientRect();
      if (mode === 'box') {
        boxSelection.x1 = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        moved = Math.abs(boxSelection.x1 - boxSelection.x0) > 6;
        renderTrackCanvas(trackKey);
        return;
      }
      if (mode === 'pan') {
        const dx = ev.clientX - downX;
        if (Math.abs(dx) > 4) moved = true;
        if (moved && getZoomFactor() > 1.02) {
          const span = origEnd - origStart;
          const shift = -(dx / Math.max(1, rect.width)) * span;
          clampView(origStart + shift, origEnd + shift);
          renderPipelineAll();
          return;
        }
      }

      // Hover tooltip
      const hit = hitTestTrack(trackKey, ev.clientX, ev.clientY);
      const prev = state.hoverBlock;
      state.hoverBlock = hit.evt ? { track: trackKey, evt: hit.evt } : null;
      if (prev?.evt !== state.hoverBlock?.evt) renderTrackCanvas(trackKey);

      if (hit.evt) {
        const ds = getDS();
        const ver = trackKey === 'A' ? getVerA() : getVerB();
        const [lane, s, d, srcLine, isaIdx] = hit.evt;
        const ln = LANES[lane];
        const isa = ds.isa.lines[isaIdx];
        tooltip.innerHTML = `
          <div class="tt-title">
            <span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${ln.color}"></span>
            <span>${ver.shortLabel} · ${ln.full}</span>
          </div>
          <div class="tt-row"><span>区间</span><b>${s.toFixed(3)} – ${(s+d).toFixed(3)} μs</b></div>
          <div class="tt-row"><span>持续时间</span><b>${d.toFixed(3)} μs (${Math.round(d*FREQ_GHZ*1000)} cyc)</b></div>
          <div class="tt-row"><span>源码定位</span><b>${ds.source.file}:${srcLine}</b></div>
          <div class="tt-row"><span>NPU 指令</span><b>${isa ? isa.pc + ' ' + isa.op : '—'}</b></div>
        `;
        tooltip.style.display = 'block';
        const tx = Math.min(window.innerWidth - 350, ev.clientX + 14);
        const ty = Math.min(window.innerHeight - 160, ev.clientY + 14);
        tooltip.style.left = tx + 'px';
        tooltip.style.top = ty + 'px';
      } else {
        tooltip.style.display = 'none';
      }
    });

    const endPtr = ev => {
      if (!mode) return;
      wrap.classList.remove('panning');
      if (mode === 'box' && boxSelection) {
        const rect = wrap.getBoundingClientRect();
        const bx0 = Math.min(boxSelection.x0, boxSelection.x1);
        const bx1 = Math.max(boxSelection.x0, boxSelection.x1);
        boxSelection = null;
        if (bx1 - bx0 > 8) {
          const span = state.viewEnd - state.viewStart;
          const ns = state.viewStart + (bx0 / rect.width) * span;
          const ne = state.viewStart + (bx1 / rect.width) * span;
          clampView(ns, ne);
          toast('已框选放大：' + fmtTime(state.viewStart, 2) + ' – ' + fmtTime(state.viewEnd, 2));
        }
        renderPipelineAll();
      } else if (mode === 'pan' && !moved) {
        const hit = hitTestTrack(trackKey, ev.clientX, ev.clientY);
        if (hit.evt) {
          state.selectedBlock = { track: trackKey, evt: hit.evt };
          state.codeVer = trackKey;
          document.querySelectorAll('#codeVerSeg button').forEach(b => b.classList.toggle('active', b.dataset.v === trackKey));
          setPlayhead(hit.evt[1] + hit.evt[2] * 0.45);
        } else {
          setPlayhead(hit.t);
        }
      }
      mode = null;
    };
    wrap.addEventListener('pointerup', endPtr);
    wrap.addEventListener('pointercancel', endPtr);
    wrap.addEventListener('pointerleave', () => {
      tooltip.style.display = 'none';
      if (state.hoverBlock) { state.hoverBlock = null; renderTrackCanvas(trackKey); }
    });
  }

  // Ruler scrubbing
  (function bindRuler() {
    const rw = document.getElementById('rulerWrap');
    let scrubbing = false;
    const go = ev => {
      const rect = rw.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      setPlayhead(state.viewStart + frac * (state.viewEnd - state.viewStart));
    };
    rw.addEventListener('pointerdown', ev => { scrubbing = true; rw.setPointerCapture?.(ev.pointerId); go(ev); });
    rw.addEventListener('pointermove', ev => { if (scrubbing) go(ev); });
    rw.addEventListener('pointerup', () => scrubbing = false);
    rw.addEventListener('pointercancel', () => scrubbing = false);
  })();

  // Minimap viewport dragging & edge resizing
  (function bindMinimap() {
    const wrap = document.getElementById('minimapWrap');
    const vp = document.getElementById('minimapViewport');
    let dragType = null, downX = 0, origS = 0, origE = 0;

    wrap.addEventListener('pointerdown', ev => {
      const edge = ev.target.dataset?.edge;
      const rect = wrap.getBoundingClientRect();
      if (edge) {
        dragType = edge;
      } else if (ev.target === vp) {
        dragType = 'move';
      } else {
        const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
        const len = state.viewEnd - state.viewStart;
        const center = frac * state.totalSpan;
        clampView(center - len / 2, center + len / 2);
        renderPipelineAll();
        dragType = 'move';
      }
      downX = ev.clientX; origS = state.viewStart; origE = state.viewEnd;
      wrap.setPointerCapture?.(ev.pointerId);
    });
    wrap.addEventListener('pointermove', ev => {
      if (!dragType) return;
      const rect = wrap.getBoundingClientRect();
      const du = ((ev.clientX - downX) / Math.max(1, rect.width)) * state.totalSpan;
      if (dragType === 'move') clampView(origS + du, origE + du);
      else if (dragType === 'left') clampView(origS + du, origE);
      else if (dragType === 'right') clampView(origS, origE + du);
      renderPipelineAll();
    });
    wrap.addEventListener('pointerup', () => dragType = null);
    wrap.addEventListener('pointercancel', () => dragType = null);
  })();

  // -------------------------------------------------------------------------
  // Playback Loop (smooth playhead + subtle architecture particle flow)
  // -------------------------------------------------------------------------
  let lastTs = performance.now();
  function tick(ts) {
    const dt = Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    state.animPhase += dt;
    if (state.playing) {
      const rate = (state.totalSpan / 16) * state.speed;
      let next = state.playhead + dt * rate;
      if (next >= state.totalSpan) next = 0;
      setPlayhead(next, true);
    } else {
      // Gentle particle animation on whichever tab is active
      if (state.activeTab === 'dataflow') drawDataflowCanvas();
      else renderArchitecture();
    }
    requestAnimationFrame(tick);
  }

  function syncPlayButtons() {
    const txt = state.playing ? '⏸ 暂停' : '▶ 播放';
    document.getElementById('playBtn').textContent = txt;
    const dfp = document.getElementById('dfPlayBtn');
    if (dfp) dfp.textContent = txt;
  }

  function stepEvent(dir) {
    state.playing = false;
    syncPlayButtons();
    const ver = state.codeVer === 'A' ? getVerA() : getVerB();
    const list = ver.events;
    if (!list.length) return;
    if (dir > 0) {
      const next = list.find(e => e[1] > state.playhead + 0.01) || list[0];
      state.selectedBlock = { track: state.codeVer, evt: next };
      setPlayhead(next[1] + next[2] * 0.35, true);
    } else {
      let prev = list[list.length - 1];
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i][1] < state.playhead - 0.02) { prev = list[i]; break; }
      }
      state.selectedBlock = { track: state.codeVer, evt: prev };
      setPlayhead(prev[1] + prev[2] * 0.35, true);
    }
  }

  // -------------------------------------------------------------------------
  // Bind Topbar & Toolbar Controls
  // -------------------------------------------------------------------------
  function refreshAll() {
    populateSelectors();
    renderKPIs();
    renderPipelineAll();
    renderCores();
    renderArchitecture();
    renderCodeAndIsa();
    renderOnboardTable();
    renderDataflow();
  }

  // View tab switcher & quick-jump button
  document.querySelectorAll('#viewTabs button').forEach(b => {
    b.onclick = () => setActiveTab(b.dataset.view);
  });
  document.getElementById('openDataflowBtn').onclick = () => setActiveTab('dataflow');
  document.querySelectorAll('#dfVerSeg button').forEach(b => {
    b.onclick = () => {
      state.dfVer = b.dataset.v;
      document.querySelectorAll('#dfVerSeg button').forEach(x => x.classList.toggle('active', x === b));
      renderDataflow();
    };
  });
  document.querySelectorAll('#dfThemeSeg button').forEach(b => {
    b.onclick = () => {
      state.dfTheme = b.dataset.t;
      document.querySelectorAll('#dfThemeSeg button').forEach(x => x.classList.toggle('active', x === b));
      document.getElementById('dfCanvasStage').classList.toggle('light', state.dfTheme === 'light');
      renderDataflow();
    };
  });
  document.getElementById('dfPlayBtn').onclick = () => {
    state.playing = !state.playing;
    syncPlayButtons();
  };
  document.getElementById('dfHomeBtn').onclick = () => {
    state.playing = false; syncPlayButtons();
    setPlayhead(0, true);
  };
  document.getElementById('dfPrevBtn').onclick = () => stepEvent(-1);
  document.getElementById('dfNextBtn').onclick = () => stepEvent(1);
  document.getElementById('dfSpeedSelect').onchange = e => {
    state.speed = Number(e.target.value);
    document.getElementById('speedSelect').value = e.target.value;
  };

  document.getElementById('opSelect').onchange = e => {
    state.opId = e.target.value;
    const ds = getDS();
    state.verA = ds.defaultBase;
    state.verB = ds.defaultCand;
    state.focusedLane = -1;
    resetSpanForSelection();
    refreshAll();
    toast('已切换算子：' + ds.shortName);
  };
  document.getElementById('verASelect').onchange = e => {
    state.verA = e.target.value;
    resetSpanForSelection();
    refreshAll();
  };
  document.getElementById('verBSelect').onchange = e => {
    state.verB = e.target.value;
    resetSpanForSelection();
    refreshAll();
  };
  document.getElementById('swapBtn').onclick = () => {
    const tmp = state.verA; state.verA = state.verB; state.verB = tmp;
    refreshAll();
    toast('已交换版本 A ↔ B');
  };
  document.getElementById('coreSelect').onchange = e => {
    state.coreCount = Number(e.target.value);
    renderKPIs();
    renderCores();
    renderArchitecture();
    toast('已切换为 ' + state.coreCount + ' 核视图');
  };
  document.getElementById('unitSelect').onchange = e => {
    state.timeUnit = e.target.value;
    syncZoomUI();
    renderKPIs();
    renderRuler();
    renderCores();
  };

  document.getElementById('playBtn').onclick = () => {
    state.playing = !state.playing;
    syncPlayButtons();
  };
  document.getElementById('homeBtn').onclick = () => {
    state.playing = false;
    syncPlayButtons();
    setPlayhead(0, true);
  };
  document.getElementById('prevEvtBtn').onclick = () => stepEvent(-1);
  document.getElementById('nextEvtBtn').onclick = () => stepEvent(1);
  document.getElementById('speedSelect').onchange = e => {
    state.speed = Number(e.target.value);
    const dfs = document.getElementById('dfSpeedSelect');
    if (dfs) dfs.value = e.target.value;
  };

  document.getElementById('zoomSlider').oninput = e => {
    const t = Number(e.target.value) / 1000;
    const z = MIN_ZOOM * Math.pow(MAX_ZOOM / MIN_ZOOM, t);
    setZoomCentered(z);
  };
  document.getElementById('zoomInBtn').onclick = () => setZoomCentered(getZoomFactor() * 1.5);
  document.getElementById('zoomOutBtn').onclick = () => setZoomCentered(getZoomFactor() / 1.5);
  document.querySelectorAll('.qzoom').forEach(b => {
    b.onclick = () => setZoomCentered(Number(b.dataset.z));
  });
  document.getElementById('fitBtn').onclick = () => {
    state.viewStart = 0; state.viewEnd = state.totalSpan;
    renderPipelineAll();
    toast('已适应全部时间窗口');
  };
  document.getElementById('boxZoomBtn').onclick = e => {
    state.boxZoomMode = !state.boxZoomMode;
    e.currentTarget.classList.toggle('active', state.boxZoomMode);
    document.getElementById('wrapA').classList.toggle('box-zoom', state.boxZoomMode);
    document.getElementById('wrapB').classList.toggle('box-zoom', state.boxZoomMode);
    toast(state.boxZoomMode ? '已开启框选放大：在时间轴上拖拽选取区间' : '已退出框选放大');
  };

  document.querySelectorAll('#ratioModeSeg button').forEach(b => {
    b.onclick = () => {
      state.ratioMode = b.dataset.mode;
      document.querySelectorAll('#ratioModeSeg button').forEach(x => x.classList.toggle('active', x === b));
      renderTrackBanners();
      buildLaneSidebars('A');
      buildLaneSidebars('B');
    };
  });

  document.querySelectorAll('#coreViewSeg button').forEach(b => {
    b.onclick = () => {
      state.coreView = b.dataset.v;
      document.querySelectorAll('#coreViewSeg button').forEach(x => x.classList.toggle('active', x === b));
      renderCores();
    };
  });

  document.querySelectorAll('#archModeSeg button').forEach(b => {
    b.onclick = () => {
      state.archMode = b.dataset.m;
      document.querySelectorAll('#archModeSeg button').forEach(x => x.classList.toggle('active', x === b));
      renderArchitecture();
    };
  });

  document.querySelectorAll('#codeVerSeg button').forEach(b => {
    b.onclick = () => {
      state.codeVer = b.dataset.v;
      document.querySelectorAll('#codeVerSeg button').forEach(x => x.classList.toggle('active', x === b));
      renderCodeAndIsa();
    };
  });

  document.querySelectorAll('#drawerTabSeg button').forEach(b => {
    b.onclick = () => {
      state.drawerTab = b.dataset.tab;
      document.querySelectorAll('#drawerTabSeg button').forEach(x => x.classList.toggle('active', x === b));
      renderOnboardTable();
    };
  });
  document.getElementById('drawerSearch').oninput = e => {
    state.drawerSearch = e.target.value;
    renderOnboardTable();
  };
  document.querySelectorAll('#onboardTable th').forEach(th => {
    th.onclick = () => {
      const col = th.dataset.col;
      if (!col) return;
      if (state.drawerSort.col === col) state.drawerSort.dir *= -1;
      else state.drawerSort = { col, dir: 1 };
      renderOnboardTable();
    };
  });

  document.getElementById('resetBtn').onclick = () => {
    state.opId = 'sparse_mla_125';
    state.verA = 'main';
    state.verB = 'AG';
    state.coreCount = 32;
    state.timeUnit = 'us';
    state.ratioMode = 'util';
    state.coreView = 'B';
    state.archMode = 'singleB';
    state.codeVer = 'B';
    document.querySelectorAll('#archModeSeg button').forEach(x => x.classList.toggle('active', x.dataset.m === 'singleB'));
    state.focusedLane = -1;
    state.boxZoomMode = false;
    state.playing = false;
    document.getElementById('playBtn').textContent = '▶ 播放';
    document.getElementById('boxZoomBtn').classList.remove('active');
    resetSpanForSelection();
    refreshAll();
    toast('已重置到默认视图');
  };

  // Import local JSON / CSV (extends onboard drawer or shows confirmation)
  document.getElementById('importBtn').onclick = () => document.getElementById('importInput').click();
  document.getElementById('importInput').onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const text = await f.text();
      if (f.name.endsWith('.json')) {
        const j = JSON.parse(text);
        if (j.rounds && Array.isArray(j.rounds)) {
          let added = 0;
          j.rounds.slice(0, 10).forEach(([runId, roundNum, pts]) => {
            const vals = Object.values(pts).filter(v => typeof v === 'number');
            if (!vals.length) return;
            const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
            ONBOARD_ROWS.push({
              source: 'sample-rsi', sourceLabel: 'RSI 导入', group: runId, model: runId,
              operator: 'Imported RSI', version: 'Round ' + roundNum, dtype: 'BF16',
              shape: vals.length + ' points', phase: 'Decode',
              measuredUs: +avg.toFixed(3), theoreticalUs: +(avg * 0.72).toFixed(2),
              achievementPct: 72.0, mfuPct: 51.0, mbuPct: 68.0, meanUs: +avg.toFixed(3),
              p90Us: +(avg * 1.05).toFixed(3), blockNum: 28, cubeUtilPct: 88.0,
              aicMacRatio: 60.0, aicMte1Ratio: 35.0, aicMte2Ratio: 70.0,
              aicFixpRatio: 9.0, aivVecRatio: 20.0, l2ReadHitPct: 48.0,
              l2WriteHitPct: 60.0, hbmReadBw: 150.0, tempC: 48, kernel: runId, status: 'measured'
            });
            added++;
          });
          setDrawerOpen(true, 360);
          renderOnboardTable();
          toast('已导入 RSI 数据：' + added + ' 轮');
        } else {
          toast('已读取 JSON 文件：' + f.name + ' (格式待映射)');
        }
      } else {
        toast('已读取 CSV 文件：' + f.name);
      }
    } catch (_) {
      toast('文件解析失败，请检查 JSON / CSV 格式');
    }
    e.target.value = '';
  };

  // Keyboard shortcuts
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); document.getElementById('playBtn').click(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); stepEvent(1); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); stepEvent(-1); }
    else if (e.key === '+' || e.key === '=') setZoomCentered(getZoomFactor() * 1.4);
    else if (e.key === '-') setZoomCentered(getZoomFactor() / 1.4);
  });

  // ResizeObserver for crisp HiDPI redraw on horizontal window resize (rAF throttled)
  let resizeRaf = 0;
  let lastW = window.innerWidth;
  const ro = new ResizeObserver(() => {
    if (Math.abs(window.innerWidth - lastW) < 1 && !resizeRaf) return;
    lastW = window.innerWidth;
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      if (state.activeTab === 'dataflow') renderDataflow();
      else {
        renderMinimap();
        renderRuler();
        renderTrackCanvas('A');
        renderTrackCanvas('B');
        renderArchitecture();
      }
    });
  });
  ro.observe(document.body);
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      if (state.activeTab === 'dataflow') renderDataflow();
      else {
        renderMinimap();
        renderRuler();
        renderTrackCanvas('A');
        renderTrackCanvas('B');
        renderArchitecture();
      }
    });
  });

  // Auto-load live VisualOperatorBench RSI snapshot when served over HTTP(S)
  async function loadSiteRsiSnapshot() {
    if (location.protocol === 'file:') return;
    try {
      const resp = await fetch('data/rsi.json', { cache: 'no-cache' });
      if (!resp.ok) return;
      const data = await resp.json();
      if (!Array.isArray(data?.rounds) || !data.rounds.length) return;
      const liveRows = [];
      for (const entry of data.rounds) {
        if (!Array.isArray(entry) || entry.length < 3) continue;
        const [runId, roundNum, pts] = entry;
        const vals = Object.values(pts || {}).filter(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
        if (!vals.length) continue;
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        const sorted = vals.slice().sort((a, b) => a - b);
        const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
        liveRows.push({
          source: 'sample-rsi', sourceLabel: 'RSI 实测 (rsi.json)', group: runId, model: runId,
          operator: runId, version: 'Round ' + roundNum, dtype: 'BF16',
          shape: vals.length + ' points', phase: 'Measured',
          measuredUs: +avg.toFixed(3), theoreticalUs: +(avg * 0.8).toFixed(2),
          achievementPct: 80.0, mfuPct: 0, mbuPct: 0, meanUs: +avg.toFixed(3),
          p90Us: +p90.toFixed(3), blockNum: 28, cubeUtilPct: 0,
          aicMacRatio: 0, aicMte1Ratio: 0, aicMte2Ratio: 0,
          aicFixpRatio: 0, aivVecRatio: 0, l2ReadHitPct: 0,
          l2WriteHitPct: 0, hbmReadBw: 0, tempC: 0, kernel: runId + ' (v' + (data.version || '').slice(0, 8) + ')',
          status: 'measured'
        });
      }
      if (!liveRows.length) return;
      ONBOARD_ROWS = ONBOARD_ROWS.filter(r => r.source !== 'sample-rsi').concat(liveRows);
      const badge = document.getElementById('rsiBadge');
      if (badge) {
        badge.className = 'pill good';
        badge.textContent = 'RSI 实测 ×' + liveRows.length;
      }
      renderOnboardTable();
    } catch (_) {
      // Quiet fallback to embedded dataset when offline or unavailable.
    }
  }

  // Load operator-level MatMulV3 evidence separately from the end-to-end RSI
  // overlay. The mapping file explicitly keeps scenario_us and operator_us
  // apart, so the workbench never presents a scenario time as an operator time.
  async function loadSiteMatmulSnapshot() {
    if (location.protocol === 'file:') return;
    try {
      const response = await fetch('data/matmul-rsi.json', { cache: 'no-cache' });
      if (!response.ok) return;
      const data = await response.json();
      const rows = [];
      for (const scene of (data.linear_scene_summary || [])) {
        rows.push({
          source: 'rsi-matmul', sourceLabel: 'RSI MatMulV3', group: scene.scene, model: 'MatMulV3',
          operator: 'Linear scene mapping', version: 'VisualOperatorBench main',
          shape: `${scene.records} records · ${scene.local_shapes} local shapes`, dtype: 'scene',
          phase: scene.phases.join(' / '), measuredUs: null, theoreticalUs: null,
          achievementPct: null, mfuPct: null, mbuPct: null, meanUs: null, p90Us: null,
          blockNum: null, cubeUtilPct: null, aicMacRatio: null, aicMte1Ratio: null,
          aicMte2Ratio: null, aicFixpRatio: null, aivVecRatio: null, l2ReadHitPct: null,
          l2WriteHitPct: null, hbmReadBw: null, tempC: null,
          kernel: `Linear scene · ${scene.scene}`, status: 'mapped', mappingStatus: 'scene_summary'
        });
      }
      for (const item of (data.round_summaries || [])) {
        rows.push({
          source: 'rsi-matmul', sourceLabel: 'RSI MatMulV3', group: 'MatMulV3 RSI', model: 'MatMulV3',
          operator: 'MatMulV3 round summary', version: `Round ${item.round} · ${item.version}`,
          shape: `${item.samples} inputs · ${item.measured} new / ${item.reused} reused`, dtype: 'mixed',
          phase: 'Round summary', measuredUs: item.mean_us, theoreticalUs: null,
          achievementPct: null, mfuPct: null, mbuPct: null, meanUs: item.mean_us,
          p90Us: item.mean_us, blockNum: 28, cubeUtilPct: null, aicMacRatio: null,
          aicMte1Ratio: null, aicMte2Ratio: null, aicFixpRatio: null, aivVecRatio: null,
          l2ReadHitPct: null, l2WriteHitPct: null, hbmReadBw: null, tempC: null,
          kernel: `${item.decision || item.version} · ${item.total_gain_pct.toFixed(3)}% total`,
          status: 'measured', mappingStatus: 'round_summary'
        });
      }
      for (const item of (data.mappings || [])) {
        if (item.mapping_status !== 'exact' || !item.operator) continue;
        const s = item.shape;
        rows.push({
          source: 'rsi-matmul', sourceLabel: 'RSI MatMulV3', group: item.source_record_id,
          model: 'MatMulV3', operator: 'MatMulV3 operator segment', version: '10.01.tail_stream',
          shape: `${s.M} × ${s.K} × ${s.N} · ${item.local_shape_id}`, dtype: s.dtype,
          phase: item.source_phase || 'Mapped segment', measuredUs: item.operator.current_us,
          theoreticalUs: null, achievementPct: null, mfuPct: null, mbuPct: null,
          meanUs: item.operator.current_us, p90Us: item.operator.current_us, blockNum: 28,
          cubeUtilPct: null, aicMacRatio: null, aicMte1Ratio: null, aicMte2Ratio: null,
          aicFixpRatio: null, aivVecRatio: null, l2ReadHitPct: null, l2WriteHitPct: null,
          hbmReadBw: null, tempC: null,
          kernel: `${item.kernel} · ${item.source_record_id}`,
          sourceRecordId: item.source_record_id, localShapeId: item.local_shape_id,
          mappingStatus: item.mapping_status, status: 'measured'
        });
      }
      if (!rows.length) return;
      ONBOARD_ROWS = ONBOARD_ROWS.filter(r => r.source !== 'rsi-matmul').concat(rows);
      const badge = document.getElementById('rsiBadge');
      if (badge) {
        badge.className = 'pill good';
        badge.textContent = 'RSI ×' + rows.length + ' · MatMul';
      }
      renderOnboardTable();
    } catch (_) {
      // Keep the normal workbench usable when the optional mapping is absent.
    }
  }

  // Init
  bindTrackInteractions('A');
  bindTrackInteractions('B');
  resetSpanForSelection();
  refreshAll();
  loadSiteRsiSnapshot();
  loadSiteMatmulSnapshot();
  requestAnimationFrame(tick);
})();
