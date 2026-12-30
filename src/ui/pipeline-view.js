(function (root, factory) {
  root.PipelineView = factory(root.ArchProfiles, root.PipelineIR);
})(typeof globalThis !== 'undefined' ? globalThis : window, function (ArchProfiles, PipelineIR) {
  'use strict';

  const LANES = PipelineIR.LANES;
  const ARCH = ArchProfiles.SIMPLIFIED_DATAFLOW;
  const FONT_UI = '"Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif';
  const FONT_MONO = '"Cascadia Mono", "Consolas", "PingFang SC", "Microsoft YaHei UI", monospace';
  const TOP_PAD = 4, ROW_H = 26, GROUP_GAP = 6, BOT_PAD = 4;
  const LANE_Y = LANES.map((_, i) => TOP_PAD + i * ROW_H + (i >= 6 ? GROUP_GAP : 0) + (i >= 10 ? GROUP_GAP : 0));
  const TRACK_H = LANE_Y[LANES.length - 1] + ROW_H + BOT_PAD;

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function setupCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(10, Math.round(rect.width));
    const h = Math.max(10, Math.round(rect.height));
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function drawRoundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function samplePolyline(pts, t) {
    let total = 0;
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dy = pts[i + 1][1] - pts[i][1];
      const len = Math.hypot(dx, dy);
      segs.push({ len, p0: pts[i], p1: pts[i + 1] });
      total += len;
    }
    if (total <= 0) return { x: pts[0][0], y: pts[0][1] };
    let target = Math.max(0, Math.min(1, t)) * total;
    for (const s of segs) {
      if (target <= s.len || s === segs[segs.length - 1]) {
        const r = s.len > 0 ? target / s.len : 0;
        return { x: s.p0[0] + (s.p1[0] - s.p0[0]) * r, y: s.p0[1] + (s.p1[1] - s.p0[1]) * r };
      }
      target -= s.len;
    }
    return { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] };
  }

  function drawPolylineArrow(ctx, pts, color, width, headLen, bidirectional) {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();

    const drawHead = (from, to) => {
      const a = Math.atan2(to[1] - from[1], to[0] - from[0]);
      const hl = headLen || 6.5;
      ctx.beginPath();
      ctx.moveTo(to[0], to[1]);
      ctx.lineTo(to[0] - hl * Math.cos(a - 0.44), to[1] - hl * Math.sin(a - 0.44));
      ctx.lineTo(to[0] - hl * Math.cos(a + 0.44), to[1] - hl * Math.sin(a + 0.44));
      ctx.closePath();
      ctx.fill();
    };
    drawHead(pts[pts.length - 2], pts[pts.length - 1]);
    if (bidirectional) drawHead(pts[1], pts[0]);
    ctx.restore();
  }

  /**
   * Pipeline View (Google M3):
   * - Top: Unified 32-Core Horizontal AI Core Overview + Runtime Stats + Hardware Unit Alerts
   * - Bottom-Left: Detailed AIC + AIV1 + AIV2 separated Intra-Core Architecture (single OR A/B dual)
   * - Bottom-Right: Tightly-fitted 14-Lane Instruction Pipeline for the selected AI Core
   */
  function create(host) {
    const simpleHitBoxes = { A: [], B: [] };
    const laneHeat = { A: new Float32Array(LANES.length), B: new Float32Array(LANES.length) };
    let dragState = null;
    let cachedAnA = null;
    let cachedAnB = null;
    let projVerA = null;
    let projVerB = null;
    let lastChipKey = '';
    let lastWindowKey = '';
    let lastPlayheadTxt = '';
    let alertScope = 'single'; // 'single' (per-unit columns + pipeline breaks) | 'all' (32-core grid)
    let alertRollMode = true;  // true = live chronological rolling scroll with playhead; false = static all
    let alertVerOverride = null; // null (follows pipeCompareMode/pipeActiveVer) | 'A' | 'B' | 'AB'
    let coreViewMode = 'B';    // 'B' | 'A' | 'diff'
    let coreGridCollapsed = false;
    let allCoreAlertsCache = [];
    let lastAgentReportText = '';
    let lastLiveAlertKey = '';
    let lastCoreTileLiveKey = '';
    let coreTileRefs = [];
    let coreTileMeta = { maxCycles: 1, maxSpanUs: 1, activeCount: 0, list: [] };
    let lastAlertWinSig = '';
    let winAlertTimer = null;
    let hoveredTrackInfo = null; // { trackKey, tUs, laneId, ev } when hovering above timeline

    const LANE_TO_HW_UNITS = {
      0: ['MTE'], 1: ['MTE', 'CUBE'], 2: ['CUBE'], 3: ['CUBE', 'UB'], 4: ['CUBE', 'MTE'], 5: ['SCALAR'],
      6: ['MTE', 'UB'], 7: ['VECTOR', 'UB'], 8: ['MTE', 'UB'], 9: ['SCALAR'],
      10: ['MTE', 'UB'], 11: ['VECTOR', 'UB'], 12: ['MTE', 'UB'], 13: ['SCALAR']
    };

    function fmtCycles(c) {
      if (c >= 1e6) return (c / 1e6).toFixed(2) + 'M';
      if (c >= 1e3) return (c / 1e3).toFixed(1) + 'K';
      return String(Math.round(c));
    }

    function fmtTime(us) {
      return host.fmtTime(us);
    }

    function isDualCompare() {
      return Boolean(host.state.pipeCompareMode && host.state.verA !== host.state.verB);
    }

    function getProjectedVersions() {
      const cid = host.state.selectedCore;
      const cnt = host.state.coreCount;
      projVerA = PipelineIR.projectCoreVersion(host.getVerA(), cid, cnt);
      projVerB = PipelineIR.projectCoreVersion(host.getVerB(), cid, cnt);
      return { projVerA, projVerB };
    }

    /**
     * Compute an exact tight timeline span with zero trailing blank space.
     */
    function computeTightSpan() {
      const { projVerA: pA, projVerB: pB } = getProjectedVersions();
      const maxOf = (v) => v.events.reduce((m, e) => Math.max(m, e.startUs + e.durUs), 0);
      const endA = maxOf(pA);
      const endB = maxOf(pB);
      let activeEnd = 0;
      if (isDualCompare()) activeEnd = Math.max(endA, endB);
      else activeEnd = host.state.pipeActiveVer === 'A' ? endA : endB;
      if (activeEnd <= 0.01) {
        const rawActive = host.state.pipeActiveVer === 'A' ? host.getVerA() : host.getVerB();
        activeEnd = rawActive.traceSpanUs || rawActive.formalUs || 10;
      }
      return activeEnd;
    }

    // -----------------------------------------------------------------------
    // 1. Slow Path: Top 32-Core AI Core Overview + Hardware Alerts + Lanes
    // -----------------------------------------------------------------------
    function renderOverview() {
      const state = host.state;
      const { projVerA: pA, projVerB: pB } = getProjectedVersions();
      const range = state.rangeSelection;
      const isZoomWindow = !range && state.totalSpan > 0 && (state.viewEnd - state.viewStart) < state.totalSpan * 0.992;
      const activeWinStart = range ? range[0] : (isZoomWindow ? state.viewStart : null);
      const activeWinEnd = range ? range[1] : (isZoomWindow ? state.viewEnd : null);
      const winOpts = {
        coreCount: 32, // Standardized 32-core horizontal layout
        selectedCore: state.selectedCore,
        winStart: activeWinStart,
        winEnd: activeWinEnd
      };

      // Global multi-core analysis uses full version core cycles; per-core lane stats use projected core
      const rawVer = state.pipeActiveVer === 'A' ? host.getVerA() : host.getVerB();
      const globalAn = PipelineIR.analyzeVersion(rawVer, winOpts);
      cachedAnA = PipelineIR.analyzeVersion(pA, winOpts);
      cachedAnB = PipelineIR.analyzeVersion(pB, winOpts);
      const coreAn = state.pipeActiveVer === 'A' ? cachedAnA : cachedAnB;

      // Range selection notice
      const rangeBanner = document.getElementById('pipeRangeBanner');
      if (rangeBanner) {
        if (coreAn.isWindowed) {
          rangeBanner.hidden = false;
          document.getElementById('pipeRangeText').textContent =
            `Core #${state.selectedCore} 局部窗口统计: ${fmtTime(range[0])} — ${fmtTime(range[1])} (${fmtCycles(coreAn.spanCycles)} cyc)`;
        } else {
          rangeBanner.hidden = true;
        }
      }

      // Selected core tags across page
      const c = globalAn.cores;
      const coreLabel = 'core' + String(state.selectedCore).padStart(2, '0');
      const selCyc = c.cycles[state.selectedCore] || 0;
      const utilPct = (c.activeCount / 32) * 100;

      const activePill = document.getElementById('coreActivePill');
      if (activePill) {
        activePill.className = utilPct >= 80 ? 'pill good' : (utilPct >= 50 ? 'pill warn' : 'pill info');
        activePill.textContent = `${c.activeCount} / 32 核 · ${utilPct.toFixed(1)}%`;
      }
      const b1 = document.getElementById('selectedCoreBadge');
      const b2 = document.getElementById('simpleCoreTag');
      const b3 = document.getElementById('pipeCoreTag');
      if (b1) b1.textContent = `当前查看：${coreLabel}`;
      if (b2) b2.textContent = coreLabel;
      if (b3) b3.textContent = coreLabel;

      const sumEl = document.getElementById('ovCyclesSummary');
      if (sumEl) {
        sumEl.innerHTML = `
          <span>Max <b>${fmtCycles(c.maxCycles)}</b></span>
          <span>Avg <b>${fmtCycles(c.avgCycles)}</b></span>
          <span>均衡 <b class="${c.loadBalancePct >= 88 ? 'good' : 'warn'}">${c.loadBalancePct.toFixed(1)}%</b></span>
          <span>拖尾 <b class="${c.tailLossPct <= 10 ? 'good' : 'danger'}">${c.tailLossPct.toFixed(1)}%</b></span>
        `;
      }

      // 32-Core Per-Core Alert & Metric Diagnostics (for B, A, and Diff mode!)
      const rawVerA = host.getVerA();
      const rawVerB = host.getVerB();
      const globA = PipelineIR.analyzeVersion(rawVerA, { coreCount: 32, selectedCore: state.selectedCore });
      const globB = PipelineIR.analyzeVersion(rawVerB, { coreCount: 32, selectedCore: state.selectedCore });
      const coresA = PipelineIR.diagnoseAllCoresAlerts(rawVerA, globA, state.coreCount);
      const coresB = PipelineIR.diagnoseAllCoresAlerts(rawVerB, globB, state.coreCount);
      allCoreAlertsCache = coreViewMode === 'A' ? coresA : coresB;

      renderCoreTileGrid(coresB, coresA, c.criticalCoreId, state.selectedCore);
      renderAlertsPanel(globA, globB, coresA, coresB, activeWinStart, activeWinEnd);
    }

    function renderAlertsPanel(globA, globB, coresA, coresB, winStart, winEnd) {
      const state = host.state;
      const pA = projVerA;
      const pB = projVerB;
      if (!pA || !pB) return;
      const coreLabel = 'core' + String(state.selectedCore).padStart(2, '0');
      const winOpts = { coreCount: 32, selectedCore: state.selectedCore, winStart, winEnd };
      const anA = PipelineIR.analyzeVersion(pA, winOpts);
      const anB = PipelineIR.analyzeVersion(pB, winOpts);
      cachedAnA = anA;
      cachedAnB = anB;

      // Update window tag inside live strip
      const winTag = document.getElementById('alertWindowTag');
      if (winTag) {
        if (winStart != null && winEnd != null) {
          winTag.textContent = `视窗联动 ${fmtTime(winStart)} — ${fmtTime(winEnd)}`;
        } else {
          winTag.textContent = `全局视窗 0.00 — ${fmtTime(state.totalSpan)}`;
        }
      }
      lastAlertWinSig = `${winStart == null ? '' : winStart.toFixed(3)}|${winEnd == null ? '' : winEnd.toFixed(3)}|${state.selectedCore}|${state.pipeActiveVer}|${alertVerOverride || ''}`;

      // Bottom Per-Core Hardware Unit Columns + Pipeline Alerts + Agent Diagnostic Text
      const ds = host.getDS();
      const opDisplayName = ds.operator || ds.title || state.opId;
      const effectiveAlertMode = alertVerOverride || (isDualCompare() ? 'AB' : state.pipeActiveVer);
      const isAbAlerts = effectiveAlertMode === 'AB' && host.state.verA !== host.state.verB;

      const alertsA = PipelineIR.diagnoseCoreHardwareAlerts(anA, globA, pA, state.selectedCore);
      const alertsB = PipelineIR.diagnoseCoreHardwareAlerts(anB, globB, pB, state.selectedCore);
      const selectedAlerts = effectiveAlertMode === 'A' ? alertsA : alertsB;
      const hwAlerts = selectedAlerts.filter(a => a.category === 'hardware');
      const pipeAlerts = selectedAlerts.filter(a => a.category === 'pipeline');

      const titleEl = document.getElementById('hwAlertsTitle');
      const hwBadge = document.getElementById('hwAlertCountBadge');
      const pipeBadge = document.getElementById('pipeAlertCountBadge');
      const abSummaryEl = document.getElementById('alertAbSummary');
      const colsEl = document.getElementById('coreAlertColumns');
      const allGridEl = document.getElementById('allCoresAlertsGrid');
      const agentPre = document.getElementById('agentAlertText');

      const verShortA = pA.shortLabel || pA.label || 'A';
      const verShortB = pB.shortLabel || pB.label || 'B';
      const alertVerBadge = document.getElementById('alertVersionBadge');
      if (alertVerBadge) {
        if (isAbAlerts) {
          alertVerBadge.className = 'pill info';
          alertVerBadge.textContent = `${opDisplayName} · A (${verShortA}) vs B (${verShortB})`;
        } else {
          const vk = effectiveAlertMode === 'A' ? 'A' : 'B';
          const vs = vk === 'A' ? verShortA : verShortB;
          alertVerBadge.className = 'track-badge ' + (vk === 'A' ? 'a' : 'b');
          alertVerBadge.textContent = `${opDisplayName} · 版本 ${vk} (${vs})`;
        }
      }
      document.querySelectorAll('#alertVerSeg button').forEach(b => {
        b.classList.toggle('active', b.dataset.v === (isAbAlerts ? 'AB' : (effectiveAlertMode === 'A' ? 'A' : 'B')));
      });

      // Build Agent iteration diagnostic report (with [AB_ALERT_DIFF] when in A/B compare mode!)
      lastAgentReportText = PipelineIR.formatAgentAlertReport({
        opName: opDisplayName,
        versionLabel: isAbAlerts ? `B (${verShortB})` : `${effectiveAlertMode} (${effectiveAlertMode === 'A' ? verShortA : verShortB})`,
        coreId: state.selectedCore,
        coreAnalysis: effectiveAlertMode === 'A' ? cachedAnA : cachedAnB,
        globalAnalysis: effectiveAlertMode === 'A' ? globA : globB,
        alerts: selectedAlerts,
        compareA: isAbAlerts ? {
          versionLabel: `A (${verShortA})`,
          coreAnalysis: cachedAnA,
          globalAnalysis: globA,
          alerts: alertsA
        } : null
      });
      if (agentPre) agentPre.textContent = lastAgentReportText;

      const hwCrit = hwAlerts.filter(a => a.severity === 'critical').length;
      const pipeCrit = pipeAlerts.filter(a => a.severity === 'critical').length;
      if (hwBadge) {
        if (isAbAlerts) {
          const aHw = alertsA.filter(a => a.category === 'hardware').length;
          hwBadge.className = 'pill warn';
          hwBadge.style.background = ''; hwBadge.style.color = '';
          hwBadge.textContent = `硬件告警 A:${aHw} → B:${hwAlerts.length}`;
        } else {
          hwBadge.className = hwAlerts.length ? 'pill warn' : 'pill good';
          hwBadge.style.background = hwCrit > 0 ? '#fce8e6' : '';
          hwBadge.style.color = hwCrit > 0 ? '#c5221f' : '';
          hwBadge.textContent = hwAlerts.length ? `硬件告警 ${hwAlerts.length}` : '硬件单元正常';
        }
      }
      if (pipeBadge) {
        if (isAbAlerts) {
          const aPipe = alertsA.filter(a => a.category === 'pipeline').length;
          pipeBadge.className = 'pill good';
          pipeBadge.style.background = '#e6f4ea'; pipeBadge.style.color = '#137333';
          pipeBadge.textContent = `流水告警 A:${aPipe} → B:${pipeAlerts.length}`;
        } else {
          pipeBadge.className = 'pill good';
          pipeBadge.style.background = pipeCrit > 0 ? '#fef7e0' : '#e6f4ea';
          pipeBadge.style.color = pipeCrit > 0 ? '#8a4b00' : '#137333';
          pipeBadge.textContent = pipeAlerts.length ? `流水告警 ${pipeAlerts.length}` : '流水连续健康';
        }
      }

      const UNIT_META = {
        UB:     { title: 'UB 单元', sub: '利用率 / Bank / BG' },
        MTE:    { title: 'MTE 单元', sub: 'Cacheline / L2' },
        SCALAR: { title: 'SCALAR 单元', sub: '标量运算 / 发射' },
        CUBE:   { title: 'CUBE 单元', sub: 'AIC / L1 水位' },
        VECTOR: { title: 'VECTOR 单元', sub: 'AIV0 / AIV1' }
      };

      const triggerAlertAction = (a) => {
        if (!a) return;
        if (a.jumpTimeUs != null && Number.isFinite(a.jumpTimeUs)) {
          host.state.playhead = Math.max(0, Math.min(host.state.totalSpan, a.jumpTimeUs));
        }
        if (a.targetLane != null) {
          host.state.focusedLane = host.state.focusedLane === a.targetLane ? -1 : a.targetLane;
          host.renderStructure();
          host.toast(`已定位 ${a.unit}`);
        } else if (a.targetCore != null && a.targetCore !== host.state.selectedCore) {
          host.selectCore(a.targetCore);
        } else {
          host.renderFrame();
        }
      };

      const alertMatchKey = (a) => (a.id && a.id.startsWith('pipe.break.')) ? `break:${a.metricName}` : a.id;

      const buildUnitColumnsHtml = (list, clickLookup, diffTagFn) => {
        const hwList = list.filter(a => a.category === 'hardware');
        const pList = list.filter(a => a.category === 'pipeline');
        const pCrit = pList.filter(a => a.severity === 'critical').length;
        const cols = [];

        for (const unitKey of PipelineIR.HW_UNIT_ORDER) {
          const meta = UNIT_META[unitKey] || { title: unitKey, sub: '' };
          const items = hwList.filter(a => a.hwUnit === unitKey).slice().sort((x, y) => (x.triggerUs || 0) - (y.triggerUs || 0));
          if (!items.length) continue;
          const stCls = items.some(x => x.severity === 'critical') ? 'has-crit' : 'has-warn';
          const bodyHtml = items.map((a, idx) => {
            const cidIdx = clickLookup.push(a) - 1;
            const dTag = diffTagFn ? diffTagFn(a) : '';
            const trig = a.triggerUs != null ? a.triggerUs : 0;
            return `
              <div role="button" tabindex="0" class="alert-item ${a.severity}" data-col-alert="${cidIdx}" data-hw-unit="${escHtml(unitKey)}" data-target-lane="${a.targetLane != null ? a.targetLane : ''}" data-trigger-us="${trig.toFixed(4)}" data-alert-title="${escHtml(a.title)}" title="点击聚焦关联硬件泳道">
                <div class="alert-flow-bar"><i></i></div>
                <div class="alert-top">
                  <span class="alert-idx">告警${idx + 1}</span>
                  <span class="alert-ts">@${trig.toFixed(2)}μs</span>
                  ${dTag}
                  <span class="alert-thresh">${escHtml(a.thresholdText)}</span>
                </div>
                <div class="alert-title">${escHtml(a.title)}</div>
                <div class="alert-detail">${escHtml(a.detail)}</div>
                <div class="alert-suggest">↳ ${escHtml(a.suggestion)}</div>
              </div>
            `;
          }).join('');
          cols.push(`
            <div class="alert-unit-col hw ${stCls}" data-hw-unit="${escHtml(unitKey)}" data-total-cnt="${items.length}">
              <div class="alert-col-head hw ${stCls}">
                <div>
                  <div>${escHtml(meta.title)}</div>
                  <div class="col-sub">${escHtml(meta.sub)}</div>
                </div>
                <span class="alert-col-cnt" data-role="col-cnt">${items.length}</span>
              </div>
              <div class="alert-col-body">${bodyHtml}</div>
            </div>
          `);
        }

        if (pList.length) {
          const pipeStCls = pCrit > 0 ? 'has-crit' : 'has-warn';
          const sortedPipe = pList.slice().sort((x, y) => (x.triggerUs || 0) - (y.triggerUs || 0));
          let breakIdx = 0;
          let pipeIdx = 0;
          const pipeBodyHtml = sortedPipe.map((a) => {
            const cidIdx = clickLookup.push(a) - 1;
            const isBreak = a.id && a.id.startsWith('pipe.break.');
            const prefix = isBreak ? `断连${++breakIdx}` : `流水${++pipeIdx}`;
            const dTag = diffTagFn ? diffTagFn(a) : '';
            const bStart = a.breakStartUs != null ? a.breakStartUs.toFixed(4) : '';
            const bEnd = a.breakEndUs != null ? a.breakEndUs.toFixed(4) : '';
            const trig = a.triggerUs != null ? a.triggerUs : 0;
            return `
              <div role="button" tabindex="0" class="alert-item ${a.severity}" data-col-alert="${cidIdx}" data-hw-unit="PIPELINE" data-target-lane="${a.targetLane != null ? a.targetLane : ''}" data-trigger-us="${trig.toFixed(4)}" data-break-start="${bStart}" data-break-end="${bEnd}" data-alert-title="${escHtml(a.title)}" title="点击跳转至流水断连时刻或木桶核">
                <div class="alert-flow-bar"><i data-role="break-fill"></i></div>
                <div class="alert-top">
                  <span class="alert-idx">${prefix}</span>
                  <span class="alert-ts">@${trig.toFixed(2)}μs</span>
                  <span class="alert-live-pill" data-role="break-pill">▶ 断连中</span>
                  ${dTag}
                  <span class="alert-thresh">${escHtml(a.thresholdText)}</span>
                </div>
                <div class="alert-title">${escHtml(a.title)}</div>
                <div class="alert-detail">${escHtml(a.detail)}</div>
                <div class="alert-suggest">↳ ${escHtml(a.suggestion)}</div>
              </div>
            `;
          }).join('');
          cols.push(`
            <div class="alert-unit-col pipe ${pipeStCls}" data-hw-unit="PIPELINE" data-total-cnt="${sortedPipe.length}">
              <div class="alert-col-head pipe ${pipeStCls}">
                <div>
                  <div>流水告警</div>
                  <div class="col-sub">断连 / 掩盖 / 并发 / 均衡</div>
                </div>
                <span class="alert-col-cnt" data-role="col-cnt">${sortedPipe.length}</span>
              </div>
              <div class="alert-col-body">${pipeBodyHtml}</div>
            </div>
          `);
        }
        return cols;
      };

      if (alertScope === 'single') {
        if (titleEl) titleEl.textContent = isAbAlerts
          ? `${coreLabel.toUpperCase()} A/B 双版本告警对比`
          : `${coreLabel.toUpperCase()} 硬件告警 & 流水告警`;
        if (colsEl) colsEl.hidden = false;
        if (allGridEl) allGridEl.hidden = true;

        if (isAbAlerts) {
          const aKeys = new Set(alertsA.map(alertMatchKey));
          const bKeys = new Set(alertsB.map(alertMatchKey));
          const resolvedCnt = alertsA.filter(x => !bKeys.has(alertMatchKey(x))).length;
          const addedCnt = alertsB.filter(x => !aKeys.has(alertMatchKey(x))).length;
          const keptCnt = alertsB.filter(x => aKeys.has(alertMatchKey(x))).length;
          if (abSummaryEl) {
            abSummaryEl.hidden = false;
            abSummaryEl.innerHTML = `
              <div class="ab-sum-group">
                <span class="track-badge a">A · ${escHtml(verShortA)} (${alertsA.length}项)</span>
                <span>→</span>
                <span class="track-badge b">B · ${escHtml(verShortB)} (${alertsB.length}项)</span>
              </div>
              <div class="ab-sum-group">
                <span class="ab-chip resolved">✓ B 已消除 ${resolvedCnt}</span>
                <span class="ab-chip added">+ B 新增 ${addedCnt}</span>
                <span class="ab-chip kept">• 持续存在 ${keptCnt}</span>
              </div>
            `;
          }
          if (colsEl) {
            const clickLookup = [];
            const colsA = buildUnitColumnsHtml(alertsA, clickLookup, (a) =>
              !bKeys.has(alertMatchKey(a)) ? '<span class="alert-diff-tag resolved">B 已消除</span>' : ''
            );
            const colsB = buildUnitColumnsHtml(alertsB, clickLookup, (a) =>
              !aKeys.has(alertMatchKey(a))
                ? '<span class="alert-diff-tag added">新增</span>'
                : '<span class="alert-diff-tag kept">持续</span>'
            );
            colsEl.classList.remove('all-healthy');
            colsEl.classList.add('ab-mode');
            colsEl.innerHTML = `
              <div class="alert-ab-block ver-a">
                <div class="alert-ab-block-head">
                  <span class="track-badge a">版本 A (基线) · ${escHtml(verShortA)} · ${fmtCycles(pA.selectedCoreCycles)} cyc</span>
                  <span class="mono" style="font-size:11px;color:var(--wb-muted)">共 ${alertsA.length} 项触发告警</span>
                </div>
                ${colsA.length
                  ? `<div class="alert-ab-block-cols">${colsA.join('')}</div>`
                  : `<div class="alerts-all-ok">✓ 版本 A 所有硬件与流水指标均达标</div>`}
              </div>
              <div class="alert-ab-block ver-b">
                <div class="alert-ab-block-head">
                  <span class="track-badge b">版本 B (当前) · ${escHtml(verShortB)} · ${fmtCycles(pB.selectedCoreCycles)} cyc</span>
                  <span class="mono" style="font-size:11px;color:var(--wb-muted)">共 ${alertsB.length} 项触发告警</span>
                </div>
                ${colsB.length
                  ? `<div class="alert-ab-block-cols">${colsB.join('')}</div>`
                  : `<div class="alerts-all-ok">✓ 版本 B 所有硬件与流水指标均达标</div>`}
              </div>
            `;
            colsEl.querySelectorAll('[data-col-alert]').forEach(el => {
              const act = () => triggerAlertAction(clickLookup[Number(el.dataset.colAlert)]);
              el.onclick = act;
              el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } };
            });
          }
        } else {
          if (abSummaryEl) abSummaryEl.hidden = true;
          if (colsEl) {
            colsEl.classList.remove('ab-mode');
            const clickLookup = [];
            const triggeredCols = buildUnitColumnsHtml(selectedAlerts, clickLookup, null);
            if (!triggeredCols.length) {
              colsEl.classList.add('all-healthy');
              colsEl.innerHTML = `<div class="alerts-all-ok">✓ ${escHtml(coreLabel.toUpperCase())} 所有硬件单元与流水指标均已达标，无告警项</div>`;
            } else {
              colsEl.classList.remove('all-healthy');
              colsEl.innerHTML = triggeredCols.join('');
              colsEl.querySelectorAll('[data-col-alert]').forEach(el => {
                const act = () => triggerAlertAction(clickLookup[Number(el.dataset.colAlert)]);
                el.onclick = act;
                el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } };
              });
            }
          }
        }
      } else {
        if (abSummaryEl) abSummaryEl.hidden = true;
        const view32List = effectiveAlertMode === 'A' ? coresA : coresB;
        const alertCores = view32List.filter(x => x.severity === 'critical' || x.severity === 'warn');
        const idleCores = view32List.filter(x => x.isIdle);
        if (titleEl) titleEl.textContent = `32 核逐核告警总览（${alertCores.length} 活跃核触发阈值 · ${idleCores.length} 核空闲）`;
        if (colsEl) colsEl.hidden = true;
        if (allGridEl) {
          allGridEl.hidden = false;
          const ordered = [
            ...view32List.filter(x => x.severity === 'critical'),
            ...view32List.filter(x => x.severity === 'warn'),
            ...view32List.filter(x => x.isIdle)
          ];
          if (!ordered.length) {
            allGridEl.innerHTML = `<div class="alerts-all-ok">✓ 全部 32 个 AI Core 硬件与流水指标均已达标，无告警项</div>`;
          } else {
            allGridEl.innerHTML = ordered.map(entry => {
              const top = entry.alerts[0];
              const sev = top ? top.severity : 'warn';
              const titleTxt = top ? top.title : '触发阈值告警';
              const detailTxt = top ? `${top.thresholdText} · ${top.detail}` : '';
              return `
                <div role="button" tabindex="0" class="alert-item ${sev}" data-jump-core="${entry.coreId}" title="点击切换到 Core #${entry.coreId} 查看完整按单元告警">
                  <div class="alert-top">
                    <span class="alert-unit">C${String(entry.coreId).padStart(2, '0')}</span>
                    <span class="alert-thresh">硬件 ${entry.hwCount} · 流水 ${entry.pipeCount}</span>
                  </div>
                  <div class="alert-title">${escHtml(titleTxt)}</div>
                  <div class="alert-detail">${escHtml(detailTxt)}</div>
                </div>
              `;
            }).join('');
            allGridEl.querySelectorAll('[data-jump-core]').forEach(el => {
              const act = () => {
                const cid = Number(el.dataset.jumpCore);
                alertScope = 'single';
                document.querySelectorAll('#alertScopeSeg button').forEach(b => b.classList.toggle('active', b.dataset.scope === 'single'));
                host.selectCore(cid);
              };
              el.onclick = act;
              el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } };
            });
          }
        }
      }
    }

    function renderCoreTileGrid(coresB, coresA, criticalCoreId, selectedCore) {
      const grid = document.getElementById('coreTileGrid');
      if (!grid) return;
      const isDiff = coreViewMode === 'diff';
      const activeList = coreViewMode === 'A' ? coresA : coresB;
      const maxCycles = Math.max(1, ...activeList.map(x => x.cycles || 0));
      const rawActive = coreViewMode === 'A' ? host.getVerA() : host.getVerB();
      const maxSpanUs = Math.max(0.01, (rawActive && rawActive.traceSpanUs) || host.state.totalSpan || 1);
      const activeCount = activeList.filter(x => !x.isIdle).length;

      coreTileMeta = {
        maxCycles,
        maxSpanUs,
        activeCount,
        list: activeList.map(x => ({
          isIdle: x.isIdle,
          cycles: x.cycles || 0,
          lenPct: x.isIdle ? 0 : Math.max(8, Math.min(100, ((x.cycles || 0) / maxCycles) * 100)),
          endUs: x.isIdle ? 0 : maxSpanUs * ((x.cycles || 0) / maxCycles),
          aicPct: x.aicPct || 0,
          v0Pct: x.v0Pct || 0,
          v1Pct: x.v1Pct || 0
        }))
      };

      grid.innerHTML = Array.from({ length: 32 }, (_, i) => {
        const cur = activeList[i];
        const meta = coreTileMeta.list[i];
        const a = coresA[i];
        const b = coresB[i];
        const code = 'C' + String(i).padStart(2, '0');
        const isSel = i === selectedCore;
        const isCrit = !cur.isIdle && i === criticalCoreId;

        let aicTxt, v0Txt, v1Txt, aicBar, v0Bar, v1Bar, aicCls = '', v0Cls = '', v1Cls = '';
        if (isDiff) {
          const dAic = b.aicPct - a.aicPct;
          const dV0 = b.v0Pct - a.v0Pct;
          const dV1 = b.v1Pct - a.v1Pct;
          const fD = (v) => (v >= 0 ? '+' : '') + v.toFixed(1);
          aicTxt = (a.isIdle && b.isIdle) ? '—' : fD(dAic);
          v0Txt = (a.isIdle && b.isIdle) ? '—' : fD(dV0);
          v1Txt = (a.isIdle && b.isIdle) ? '—' : fD(dV1);
          aicCls = dAic >= 0 ? 'pos' : 'neg';
          v0Cls = dV0 >= 0 ? 'pos' : 'neg';
          v1Cls = dV1 >= 0 ? 'pos' : 'neg';
          aicBar = Math.min(100, Math.abs(dAic) * 2.5);
          v0Bar = Math.min(100, Math.abs(dV0) * 2.5);
          v1Bar = Math.min(100, Math.abs(dV1) * 2.5);
        } else {
          aicTxt = cur.isIdle ? '空闲' : cur.aicPct.toFixed(1);
          v0Txt = cur.isIdle ? '—' : cur.v0Pct.toFixed(1);
          v1Txt = cur.isIdle ? '—' : cur.v1Pct.toFixed(1);
          aicBar = cur.isIdle ? 0 : Math.min(100, cur.aicPct);
          v0Bar = cur.isIdle ? 0 : Math.min(100, cur.v0Pct);
          v1Bar = cur.isIdle ? 0 : Math.min(100, cur.v1Pct);
        }

        const cls = [
          'core-tile',
          cur.isIdle ? 'idle-tile' : (isCrit ? 'critical-tile' : 'active-tile'),
          isSel ? 'selected' : ''
        ].filter(Boolean).join(' ');
        const firstAlert = cur.alerts[0] ? cur.alerts[0].title : '';
        const tip = `${code} · ${cur.cycles.toLocaleString()} cycles (${meta.lenPct.toFixed(0)}% 相对时长) · AIC ${cur.aicPct.toFixed(1)}% / V0 ${cur.v0Pct.toFixed(1)}% / V1 ${cur.v1Pct.toFixed(1)}%${firstAlert ? ' · ' + firstAlert : ''}`;

        const mkBar = (kind, barPct, role) => !isDiff && !cur.isIdle
          ? `<div class="ct-bar ${kind}"><i class="ct-bar-full" style="width:${barPct.toFixed(1)}%"></i><i class="ct-bar-live" data-role="${role}" style="width:${barPct.toFixed(1)}%"></i></div>`
          : `<div class="ct-bar ${kind}"><i style="width:${barPct.toFixed(1)}%"></i></div>`;

        return `
          <button type="button" class="${cls}" data-core="${i}" title="${escHtml(tip)}">
            <div class="ct-cols">
              <div class="ct-left">
                <div class="ct-top">
                  <span class="ct-id">${code}<i class="ct-dot ${cur.severity}"></i></span>
                  <span class="ct-aic-lbl">AIC</span>
                </div>
                <div class="ct-aic-val ${aicCls}" data-role="aic-val">${aicTxt}</div>
                ${mkBar('aic', aicBar, 'aic-bar')}
              </div>
              <div class="ct-right">
                <div class="ct-vrow">
                  <div class="ct-vtop"><span class="ct-vlbl v0">V0</span><span class="ct-vval ${v0Cls}" data-role="v0-val">${v0Txt}</span></div>
                  ${mkBar('v0', v0Bar, 'v0-bar')}
                </div>
                <div class="ct-vrow">
                  <div class="ct-vtop"><span class="ct-vlbl v1">V1</span><span class="ct-vval ${v1Cls}" data-role="v1-val">${v1Txt}</span></div>
                  ${mkBar('v1', v1Bar, 'v1-bar')}
                </div>
              </div>
            </div>
            <div class="ct-exec-row">
              <span class="ct-state ${cur.isIdle ? 'idle' : 'working'}" data-role="state">${cur.isIdle ? 'IDLE' : 'WORK'}</span>
              <div class="ct-exec-track" title="相对执行时长 ${meta.lenPct.toFixed(0)}% (相对于最慢核)">
                <i class="ct-exec-cap" style="width:${meta.lenPct.toFixed(1)}%"></i>
                <i class="ct-exec-live" data-role="exec-bar" style="width:${meta.lenPct.toFixed(1)}%"></i>
              </div>
            </div>
          </button>
        `;
      }).join('');

      lastCoreTileLiveKey = '';
      coreTileRefs = Array.from(grid.querySelectorAll('[data-core]')).map((btn) => {
        btn.onclick = () => host.selectCore(Number(btn.dataset.core));
        return {
          el: btn,
          aicVal: btn.querySelector('[data-role="aic-val"]'),
          v0Val: btn.querySelector('[data-role="v0-val"]'),
          v1Val: btn.querySelector('[data-role="v1-val"]'),
          aicBar: btn.querySelector('[data-role="aic-bar"]'),
          v0Bar: btn.querySelector('[data-role="v0-bar"]'),
          v1Bar: btn.querySelector('[data-role="v1-bar"]'),
          stateEl: btn.querySelector('[data-role="state"]'),
          execBar: btn.querySelector('[data-role="exec-bar"]')
        };
      });
    }

    function buildLaneDOM(trackKey, analysis, ver) {
      const labelsEl = document.getElementById('pipeLabels' + trackKey);
      const ratiosEl = document.getElementById('pipeRatios' + trackKey);
      const wrapEl = document.getElementById('pipeWrap' + trackKey);
      if (!labelsEl || !ratiosEl || !wrapEl) return;

      wrapEl.style.height = TRACK_H + 'px';
      labelsEl.style.height = TRACK_H + 'px';
      ratiosEl.style.height = TRACK_H + 'px';

      labelsEl.innerHTML = LANES.map((l, i) => `
        <div class="lane-lbl ${host.state.focusedLane === i ? 'focused' : ''}" data-lane="${i}" style="top:${LANE_Y[i]}px;height:${ROW_H}px" title="点击聚焦 ${escHtml(l.full)}">
          <span class="grp ${l.subcore.toLowerCase()}">${l.subcore}</span>
          <span class="dot" style="background:${l.color}"></span>
          <span class="name">${l.short}</span>
        </div>
      `).join('');

      const waitMode = host.state.ratioMode === 'wait';
      ratiosEl.innerHTML = LANES.map((l, i) => {
        const util = analysis.laneUtilPct[i] || 0;
        const dur = analysis.laneDurUs[i] || 0;
        const waitVal = ver.waitRatios && ver.waitRatios[i] != null ? ver.waitRatios[i] * 100 : null;
        const val = waitMode ? (waitVal != null ? waitVal : 0) : util;
        const txt = waitMode
          ? (waitVal != null ? waitVal.toFixed(1) + '%' : '—')
          : util.toFixed(1) + '%';
        return `
          <div class="lane-ratio" style="top:${LANE_Y[i]}px;height:${ROW_H}px" title="${escHtml(l.full)}: ${dur.toFixed(2)} μs">
            <div class="rbar"><i style="width:${Math.min(100, val).toFixed(1)}%;background:${l.color}"></i></div>
            <span class="rval mono">${txt}</span>
          </div>
        `;
      }).join('');

      labelsEl.querySelectorAll('.lane-lbl').forEach(el => {
        el.onclick = () => {
          const lid = Number(el.dataset.lane);
          host.state.focusedLane = host.state.focusedLane === lid ? -1 : lid;
          host.renderStructure();
        };
      });
    }

    function syncSimpleDataflowSlots() {
      const dual = isDualCompare();
      const stack = document.getElementById('pipeSimpleStack');
      const slotA = document.getElementById('pipeSimpleSlotA');
      const slotB = document.getElementById('pipeSimpleSlotB');
      const deltaEl = document.getElementById('pipeSimpleDelta');

      if (stack) stack.classList.toggle('dual', dual);
      if (slotA) slotA.hidden = !dual && host.state.pipeActiveVer !== 'A';
      if (slotB) slotB.hidden = !dual && host.state.pipeActiveVer !== 'B';

      const setSlotHead = (k, pVer, an) => {
        const badge = document.getElementById('pipeSimpleBadge' + k);
        const meta = document.getElementById('pipeSimpleMeta' + k);
        if (badge) badge.textContent = `版本 ${k} · ${pVer.shortLabel}`;
        if (meta && an) {
          meta.textContent = pVer.isCoreIdle
            ? `Core #${pVer.selectedCoreId} 空闲`
            : `Core #${pVer.selectedCoreId} · ${fmtCycles(pVer.selectedCoreCycles)} cyc · ${an.bound.category}`;
        }
      };
      setSlotHead('A', projVerA, cachedAnA);
      setSlotHead('B', projVerB, cachedAnB);

      if (deltaEl) {
        if (dual && cachedAnA && cachedAnB) {
          deltaEl.hidden = false;
          const dTime = projVerB.traceSpanUs - projVerA.traceSpanUs;
          const dCube = cachedAnB.laneUtilPct[2] - cachedAnA.laneUtilPct[2];
          const dV1 = cachedAnB.laneUtilPct[7] - cachedAnA.laneUtilPct[7];
          const dV2 = cachedAnB.laneUtilPct[11] - cachedAnA.laneUtilPct[11];
          const fmtD = (v, suffix, invertGood) => {
            const good = invertGood ? v <= 0 : v >= 0;
            return `<b class="${good ? 'good' : 'bad'}">${v >= 0 ? '+' : ''}${v.toFixed(1)}${suffix}</b>`;
          };
          deltaEl.innerHTML = `
            <span>Core #${host.state.selectedCore} A→B 耗时 ${fmtD(dTime, 'μs', true)}</span>
            <span>Cube ${fmtD(dCube, '%', false)}</span>
            <span>AIV0 ${fmtD(dV1, '%', false)}</span>
            <span>AIV1 ${fmtD(dV2, '%', false)}</span>
          `;
        } else {
          deltaEl.hidden = true;
        }
      }
    }

    function renderStructure() {
      const state = host.state;
      renderOverview();
      syncSimpleDataflowSlots();

      const dual = isDualCompare();
      const blockA = document.getElementById('pipeTrackBlockA');
      const blockB = document.getElementById('pipeTrackBlockB');
      if (blockA) blockA.hidden = !dual && state.pipeActiveVer !== 'A';
      if (blockB) blockB.hidden = !dual && state.pipeActiveVer !== 'B';

      const setBanner = (k, pVer, an) => {
        const badge = document.getElementById('pipeBadge' + k);
        const stats = document.getElementById('pipeStats' + k);
        if (badge) badge.textContent = `版本 ${k} · ${pVer.shortLabel} · Core #${pVer.selectedCoreId}`;
        if (stats) {
          stats.innerHTML = pVer.isCoreIdle
            ? `<span>状态 <b>空闲 (0 cyc)</b></span>`
            : `
              <span>单核周期 <b>${fmtCycles(pVer.selectedCoreCycles)} cyc</b></span>
              <span>轨迹跨度 <b>${pVer.traceSpanUs.toFixed(2)} μs</b></span>
              <span>Cube <b>${an.laneUtilPct[2].toFixed(1)}%</b></span>
              <span>AIV0 / AIV1 <b>${an.laneUtilPct[7].toFixed(1)}% / ${an.laneUtilPct[11].toFixed(1)}%</b></span>
              <span>掩盖率 <b>${an.bound.overlapRatioPct.toFixed(0)}%</b></span>
            `;
        }
      };
      setBanner('A', projVerA, cachedAnA);
      setBanner('B', projVerB, cachedAnB);

      if (blockA && !blockA.hidden) buildLaneDOM('A', cachedAnA, projVerA);
      if (blockB && !blockB.hidden) buildLaneDOM('B', cachedAnB, projVerB);

      const selBar = document.getElementById('pipeSelectedInfo');
      if (selBar) {
        if (state.selectedEvent) {
          const ev = state.selectedEvent.ev;
          const lane = LANES[ev.laneId];
          const bytesTxt = PipelineIR.fmtBytes(ev.bytes);
          selBar.innerHTML = `已选：<b>${escHtml(lane.full)}</b> · <code>${escHtml(ev.opcode)}</code>${ev.tensorName ? ' · ' + escHtml(ev.tensorName) : ''}${bytesTxt ? ' (' + bytesTxt + ')' : ''}`;
        } else {
          selBar.textContent = '点击任意指令查看依赖；Shift+拖拽可框选局部区间重算统计';
        }
      }

      lastChipKey = '';
      lastLiveAlertKey = '';
      renderFrame();
    }

    // -----------------------------------------------------------------------
    // 2. Fast 60fps Path: Detailed AIC + AIV1 + AIV2 Architecture + Timeline
    // -----------------------------------------------------------------------
    function renderDetailedDataflowCanvas(trackKey, pVer, an) {
      const canvas = document.getElementById('pipeSimpleCanvas' + trackKey);
      if (!canvas || !an || !pVer) return null;
      const slot = document.getElementById('pipeSimpleSlot' + trackKey);
      if (slot && slot.hidden) return null;

      const { ctx, w, h } = setupCanvas(canvas);
      ctx.clearRect(0, 0, w, h);

      const state = host.state;
      const snap = PipelineIR.sampleAtTime(pVer, state.playhead);
      const activeLaneSet = new Set(snap.active.map(e => e.laneId));

      // Smooth activity envelope per lane (eliminates harsh strobe flashing on short AIV1/AIV2 bursts -> continuous flow!)
      const heatArr = laneHeat[trackKey] || laneHeat.B;
      for (let i = 0; i < LANES.length; i++) {
        if (activeLaneSet.has(i)) heatArr[i] = 1.0;
        else heatArr[i] = state.playing ? Math.max(0, heatArr[i] - 0.032) : 0;
      }

      const sc = Math.min((w - 8) / ARCH.width, (h - 8) / ARCH.height);
      const offX = (w - ARCH.width * sc) / 2;
      const offY = (h - ARCH.height * sc) / 2;

      ctx.save();
      ctx.translate(offX, offY);
      ctx.scale(sc, sc);

      // 1. Subcore Enclosures: Crisp Google Material 3 Cards (AIC, AIV1, AIV2)
      for (const scBox of ARCH.subcores) {
        const [x, y, bw, bh] = scBox.rect;
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#dfe3e8';
        ctx.lineWidth = 1.2;
        drawRoundRect(ctx, x, y, bw, bh, 12);
        ctx.fill(); ctx.stroke();

        // Subtle top header band inside enclosure
        ctx.save();
        drawRoundRect(ctx, x + 0.6, y + 0.6, bw - 1.2, 24, 11);
        ctx.fillStyle = '#f8fafd';
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = '#eef1f5';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x + 1, y + 25); ctx.lineTo(x + bw - 1, y + 25); ctx.stroke();

        // Accent dot + crisp title
        ctx.fillStyle = scBox.accent;
        ctx.beginPath(); ctx.arc(x + 12, y + 13, 3.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#202124';
        ctx.font = `600 11px ${FONT_UI}`;
        ctx.textAlign = 'left';
        ctx.fillText(scBox.label, x + 21, y + 16.5);
        ctx.restore();
      }

      // 2. Datapaths: Continuously Flowing Animated Data Streams (AIC + AIV1 + AIV2)
      for (const edge of ARCH.edges) {
        const pct = Math.max(...edge.lanes.map(l => an.laneUtilPct[l] || 0));
        const heat = Math.max(...edge.lanes.map(l => heatArr[l] || 0));
        const isLive = heat > 0.08;
        const isFocused = edge.lanes.includes(state.focusedLane);
        const lineW = isLive || isFocused ? 2.0 : (edge.group === 'sync' ? 1.15 : 1.3);

        ctx.save();
        if (isLive || isFocused) {
          // Soft bus conduit glow
          ctx.globalAlpha = 0.16 * Math.max(0.5, heat);
          ctx.strokeStyle = edge.color;
          ctx.lineWidth = 5.2;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(edge.points[0][0], edge.points[0][1]);
          for (let i = 1; i < edge.points.length; i++) ctx.lineTo(edge.points[i][0], edge.points[i][1]);
          ctx.stroke();

          // Marching flowing stream dashes along exact dataflow direction
          ctx.globalAlpha = 0.45 + 0.55 * heat;
          ctx.setLineDash([7, 5]);
          ctx.lineDashOffset = -(state.animPhase * 38);
          drawPolylineArrow(ctx, edge.points, edge.color, lineW, 6.5, edge.bidirectional);
          ctx.setLineDash([]);

          // Flowing comet packets gliding smoothly along the entire path
          const pktCount = edge.points.length > 2 ? 3 : 2;
          for (let k = 0; k < pktCount; k++) {
            const baseT = (state.animPhase * 0.85 + k / pktCount) % 1;
            // Comet tail
            for (let tail = 2; tail >= 1; tail--) {
              const tt = Math.max(0, baseT - tail * 0.06);
              const tp = samplePolyline(edge.points, tt);
              ctx.globalAlpha = (0.35 / tail) * heat;
              ctx.fillStyle = edge.color;
              ctx.beginPath(); ctx.arc(tp.x, tp.y, 2.5 - tail * 0.5, 0, Math.PI * 2); ctx.fill();
            }
            // Bright packet head
            const pt = samplePolyline(edge.points, baseT);
            ctx.globalAlpha = Math.min(1, 0.35 + heat * 0.65);
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = edge.color;
            ctx.lineWidth = 1.9;
            ctx.beginPath(); ctx.arc(pt.x, pt.y, 3.0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          }
        } else {
          ctx.globalAlpha = pct > 1 ? 0.40 : 0.20;
          if (edge.group === 'sync') ctx.setLineDash([3, 3]);
          drawPolylineArrow(ctx, edge.points, '#80868b', lineW, 5, edge.bidirectional);
          ctx.setLineDash([]);
        }

        if (edge.label) {
          const lx = edge.labelPos ? edge.labelPos[0] : samplePolyline(edge.points, 0.5).x;
          const ly = edge.labelPos ? edge.labelPos[1] : samplePolyline(edge.points, 0.5).y;
          ctx.globalAlpha = 1;
          ctx.font = `${isLive ? '700' : '600'} 9.5px ${FONT_MONO}`;
          ctx.textAlign = 'center';
          const txt = edge.label;
          const tw = ctx.measureText(txt).width + 8;
          ctx.fillStyle = isLive ? '#ffffff' : 'rgba(248,250,253,0.92)';
          ctx.strokeStyle = isLive ? edge.color : '#e0e3e7';
          ctx.lineWidth = isLive ? 1 : 0.7;
          drawRoundRect(ctx, lx - tw / 2, ly - 6.5, tw, 13, 4);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = isLive ? edge.color : '#5f6368';
          ctx.fillText(txt, lx, ly + 3);
        }
        ctx.restore();
      }

      // 3. Hardware Units: Clean Material 3 Tonal Cards with smooth flow sheen (zero strobe flash!)
      const hits = [];
      const palette = {
        gm:      { idleBg: '#f1f8f9', liveBg: '#e4f7fb', accent: '#007b83', fg: '#004d52' },
        buffer:  { idleBg: '#ffffff', liveBg: '#fef7e0', accent: '#e37400', fg: '#3c4043', liveFg: '#7c3f00' },
        compute: { idleBg: '#ffffff', liveBg: '#e6f4ea', accent: '#1e8e3e', fg: '#202124', liveFg: '#0d652d' },
        fixp:    { idleBg: '#ffffff', liveBg: '#fce8e6', accent: '#d93025', fg: '#3c4043', liveFg: '#a50e0e' },
        vector:  { idleBg: '#ffffff', liveBg: '#ede7f6', accent: '#5e35b1', fg: '#202124', liveFg: '#311b92' },
        scalar:  { idleBg: '#f8f9fa', liveBg: '#e8f0fe', accent: '#1a73e8', fg: '#3c4043', liveFg: '#174ea6' },
        sync:    { idleBg: '#b91c1c', liveBg: '#d93025', accent: '#991b1b', fg: '#ffffff', liveFg: '#ffffff' }
      };

      for (const node of ARCH.nodes) {
        const [x, y, nw, nh] = node.rect;
        const pct = Math.max(...node.lanes.map(l => an.laneUtilPct[l] || 0));
        const heat = Math.max(...node.lanes.map(l => heatArr[l] || 0));
        const isLive = heat > 0.08;
        const isFocused = node.lanes.includes(state.focusedLane);
        const pal = palette[node.kind] || palette.scalar;
        const highlighted = isLive || isFocused;

        ctx.save();
        ctx.shadowColor = highlighted ? 'rgba(60,64,67,0.14)' : 'rgba(60,64,67,0.06)';
        ctx.shadowBlur = highlighted ? 5 : 2;
        ctx.shadowOffsetY = highlighted ? 2 : 1;
        ctx.fillStyle = highlighted ? pal.liveBg : pal.idleBg;
        ctx.strokeStyle = highlighted ? pal.accent : (node.kind === 'gm' ? '#a1d8de' : '#d8dde4');
        ctx.lineWidth = highlighted ? 1.8 : 1;
        drawRoundRect(ctx, x, y, nw, nh, 8);
        ctx.fill(); ctx.stroke();
        ctx.restore();

        // Flowing internal shimmer sweep inside active hardware units (UB1, UB2, VECTOR, CUBE, L1, FixP...)
        if (isLive && node.kind !== 'gm' && node.kind !== 'sync') {
          ctx.save();
          drawRoundRect(ctx, x + 1, y + 1, nw - 2, nh - 2, 7);
          ctx.clip();
          const sweepX = x - nw * 0.4 + ((state.animPhase * 0.65) % 1) * (nw * 1.8);
          const grad = ctx.createLinearGradient(sweepX - 24, y, sweepX + 24, y);
          grad.addColorStop(0, 'rgba(255,255,255,0)');
          grad.addColorStop(0.5, 'rgba(255,255,255,0.48)');
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(x, y, nw, nh);
          ctx.restore();

          // Crisp top-right live pulse dot
          ctx.fillStyle = pal.accent;
          ctx.beginPath(); ctx.arc(x + nw - 6.5, y + 6.5, 2.7, 0, Math.PI * 2); ctx.fill();
        }

        // Clean utilization progress strip inside bottom of roomy units
        if (nh >= 34 && nw >= 54 && node.kind !== 'gm' && node.kind !== 'sync') {
          const bw = nw - 14;
          ctx.fillStyle = 'rgba(32,33,36,0.07)';
          drawRoundRect(ctx, x + 7, y + nh - 7, bw, 3.2, 2);
          ctx.fill();
          ctx.fillStyle = pal.accent;
          drawRoundRect(ctx, x + 7, y + nh - 7, bw * Math.min(1, pct / 100), 3.2, 2);
          ctx.fill();
        }

        ctx.fillStyle = highlighted ? (pal.liveFg || pal.fg) : pal.fg;
        ctx.textAlign = 'center';
        ctx.font = `${nh < 28 ? '600 10px' : '700 11px'} ${FONT_UI}`;
        const cy = node.id === 'GM' ? y + nh / 2 - 4 : (y + (nh >= 68 ? nh * 0.37 : (nh >= 34 ? nh * 0.44 : nh * 0.62)));
        ctx.fillText(node.label, x + nw / 2, cy);

        if (node.sub && nh >= 34) {
          ctx.fillStyle = node.kind === 'sync' ? 'rgba(255,255,255,0.92)' : '#5f6368';
          ctx.font = `400 9px ${FONT_UI}`;
          ctx.fillText(node.sub, x + nw / 2, cy + 12.5, nw - 10);
        }
        if (nh >= 68 && node.id !== 'GM') {
          ctx.fillStyle = pal.accent;
          ctx.font = `700 10.5px ${FONT_MONO}`;
          ctx.fillText(pct.toFixed(1) + '%', x + nw / 2, cy + 27);
        }

        hits.push({ node, pct, x: offX + x * sc, y: offY + y * sc, w: nw * sc, h: nh * sc });
      }

      if (pVer.isCoreIdle) {
        ctx.fillStyle = 'rgba(248, 249, 250, 0.72)';
        ctx.fillRect(0, 0, ARCH.width, ARCH.height);
        ctx.fillStyle = '#5f6368';
        ctx.font = `600 15px ${FONT_UI}`;
        ctx.textAlign = 'center';
        ctx.fillText(`Core #${pVer.selectedCoreId} 当前空闲（未分配指令）`, ARCH.width / 2, ARCH.height / 2);
      }

      simpleHitBoxes[trackKey] = hits;
      ctx.restore();
      return snap;
    }

    function renderRuler() {
      const canvas = document.getElementById('pipeRulerCanvas');
      if (!canvas) return;
      const { ctx, w, h } = setupCanvas(canvas);
      ctx.clearRect(0, 0, w, h);

      const { viewStart, viewEnd, playhead } = host.state;
      const span = Math.max(0.001, viewEnd - viewStart);
      const rawStep = span / Math.max(4, Math.floor(w / 95));
      const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
      const norm = rawStep / mag;
      const step = (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;

      ctx.strokeStyle = '#dadce0';
      ctx.fillStyle = '#5f6368';
      ctx.font = `500 10.5px ${FONT_MONO}`;
      ctx.textAlign = 'center';

      const first = Math.ceil(viewStart / step) * step;
      for (let t = first; t <= viewEnd + 1e-6; t += step) {
        const x = ((t - viewStart) / span) * w;
        ctx.beginPath(); ctx.moveTo(x, h - 7); ctx.lineTo(x, h); ctx.stroke();
        ctx.fillText(host.fmtTick(t, step), Math.max(20, Math.min(w - 20, x)), h - 10);
      }

      if (playhead >= viewStart && playhead <= viewEnd) {
        const px = ((playhead - viewStart) / span) * w;
        ctx.fillStyle = '#d93025';
        ctx.beginPath();
        ctx.moveTo(px, h); ctx.lineTo(px - 5, h - 8); ctx.lineTo(px + 5, h - 8);
        ctx.closePath(); ctx.fill();
      }
    }

    function renderMinimap() {
      const canvas = document.getElementById('pipeMinimapCanvas');
      if (!canvas) return;
      const { ctx, w, h } = setupCanvas(canvas);
      ctx.clearRect(0, 0, w, h);

      const state = host.state;
      const ver = state.pipeActiveVer === 'A' ? projVerA : projVerB;
      if (!ver) return;
      const total = Math.max(0.001, state.totalSpan);

      for (const ev of ver.events) {
        const x = (ev.startUs / total) * w;
        const bw = Math.max(1.2, (ev.durUs / total) * w);
        const y = 3 + (ev.laneId / LANES.length) * (h - 6);
        ctx.fillStyle = LANES[ev.laneId].color;
        ctx.globalAlpha = 0.72;
        ctx.fillRect(x, y, bw, Math.max(1.5, (h - 6) / LANES.length));
      }
      ctx.globalAlpha = 1;

      const px = (state.playhead / total) * w;
      ctx.strokeStyle = '#d93025';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();

      const vp = document.getElementById('pipeMinimapViewport');
      if (vp) {
        vp.style.left = ((state.viewStart / total) * 100).toFixed(2) + '%';
        vp.style.width = Math.max(2, ((state.viewEnd - state.viewStart) / total) * 100).toFixed(2) + '%';
      }
      const spanEl = document.getElementById('pipeMinimapSpan');
      if (spanEl) spanEl.textContent = (((state.viewEnd - state.viewStart) / total) * 100).toFixed(0) + '%';
    }

    function renderTrackCanvas(trackKey, pVer) {
      const block = document.getElementById('pipeTrackBlock' + trackKey);
      if (block && block.hidden) return;
      const canvas = document.getElementById('pipeCanvas' + trackKey);
      if (!canvas || !pVer) return;
      const { ctx, w, h } = setupCanvas(canvas);
      ctx.clearRect(0, 0, w, h);

      const state = host.state;
      const { viewStart, viewEnd, playhead, focusedLane, selectedEvent, rangeSelection } = state;
      const span = Math.max(0.001, viewEnd - viewStart);
      const xOf = (t) => ((t - viewStart) / span) * w;

      for (let i = 0; i < LANES.length; i++) {
        const y = LANE_Y[i];
        ctx.fillStyle = i === focusedLane ? 'rgba(26, 115, 232, 0.08)' : (i % 2 === 0 ? '#ffffff' : '#f8f9fa');
        ctx.fillRect(0, y, w, ROW_H);
        if (i === 6 || i === 10) {
          ctx.fillStyle = '#e8eaed';
          ctx.fillRect(0, y - GROUP_GAP, w, GROUP_GAP);
        }
      }

      if (pVer.isCoreIdle) {
        ctx.fillStyle = '#80868b';
        ctx.font = `500 13px ${FONT_UI}`;
        ctx.textAlign = 'center';
        ctx.fillText(`Core #${pVer.selectedCoreId} 当前空闲，无执行指令（点击顶部蓝色/红色活跃核查看流水）`, w / 2, h / 2);
        return;
      }

      const rawStep = span / Math.max(4, Math.floor(w / 95));
      const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
      const norm = rawStep / mag;
      const step = (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
      ctx.strokeStyle = 'rgba(218,220,224,0.55)';
      ctx.lineWidth = 1;
      for (let t = Math.ceil(viewStart / step) * step; t <= viewEnd; t += step) {
        const gx = xOf(t);
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
      }

      if (rangeSelection) {
        const rx1 = Math.max(0, xOf(rangeSelection[0]));
        const rx2 = Math.min(w, xOf(rangeSelection[1]));
        if (rx2 > rx1) {
          ctx.fillStyle = 'rgba(26, 115, 232, 0.11)';
          ctx.fillRect(rx1, 0, rx2 - rx1, h);
          ctx.strokeStyle = 'rgba(26, 115, 232, 0.55)';
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(rx1, 0, rx2 - rx1, h);
          ctx.setLineDash([]);
        }
      }

      const byId = new Map();
      for (const ev of pVer.events) {
        byId.set(ev.id, ev);
        const eEnd = ev.startUs + ev.durUs;
        if (eEnd < viewStart || ev.startUs > viewEnd) continue;
        const x1 = Math.max(0, xOf(ev.startUs));
        const x2 = Math.min(w, xOf(eEnd));
        const bw = Math.max(1.8, x2 - x1);
        const y = LANE_Y[ev.laneId] + 2.5;
        const bh = ROW_H - 5;
        const lane = LANES[ev.laneId];
        const isSel = selectedEvent && selectedEvent.track === trackKey && selectedEvent.ev.id === ev.id;
        const isDim = focusedLane >= 0 && focusedLane !== ev.laneId;

        ctx.save();
        ctx.globalAlpha = isDim ? 0.22 : (ev.slot === 'PONG' ? 0.85 : 0.96);
        ctx.fillStyle = lane.color;
        drawRoundRect(ctx, x1, y, bw, bh, 3);
        ctx.fill();

        if (ev.stallCycles > 0 && bw > 6) {
          ctx.fillStyle = '#f9ab00';
          ctx.fillRect(x1, y, Math.min(4, bw * 0.25), bh);
        }
        if (isSel) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = '#202124';
          ctx.lineWidth = 2;
          drawRoundRect(ctx, x1 - 0.5, y - 0.5, bw + 1, bh + 1, 3.5);
          ctx.stroke();
        }
        if (bw >= 38) {
          ctx.globalAlpha = isDim ? 0.35 : 1;
          ctx.fillStyle = '#ffffff';
          ctx.font = `600 10px ${FONT_MONO}`;
          ctx.textAlign = 'left';
          const lbl = ev.opcode.length * 6 < bw - 6 ? ev.opcode : lane.short;
          ctx.fillText(lbl, x1 + 4, y + bh - 4);
        }
        ctx.restore();
      }

      if (selectedEvent && selectedEvent.track === trackKey && selectedEvent.ev.deps?.length) {
        const cur = selectedEvent.ev;
        const cx = xOf(cur.startUs);
        const cy = LANE_Y[cur.laneId] + ROW_H / 2;
        ctx.save();
        ctx.strokeStyle = '#d93025';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        for (const dep of cur.deps) {
          const prev = byId.get(dep.fromId);
          if (!prev) continue;
          const px = xOf(prev.startUs + prev.durUs);
          const py = LANE_Y[prev.laneId] + ROW_H / 2;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.bezierCurveTo((px + cx) / 2, py, (px + cx) / 2, cy, cx, cy);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (dragState && dragState.trackKey === trackKey && dragState.mode === 'range') {
        const rx1 = Math.min(dragState.startX, dragState.curX);
        const rx2 = Math.max(dragState.startX, dragState.curX);
        ctx.fillStyle = 'rgba(26, 115, 232, 0.18)';
        ctx.fillRect(rx1, 0, rx2 - rx1, h);
        ctx.strokeStyle = '#1a73e8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(rx1, 0, rx2 - rx1, h);
      }

      if (playhead >= viewStart && playhead <= viewEnd) {
        const px = xOf(playhead);
        ctx.strokeStyle = '#d93025';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
      }
    }

    function scheduleWindowAlertRefresh() {
      const state = host.state;
      if (state.rangeSelection) return;
      const isZoomWin = state.totalSpan > 0 && (state.viewEnd - state.viewStart) < state.totalSpan * 0.992;
      const ws = isZoomWin ? state.viewStart : null;
      const we = isZoomWin ? state.viewEnd : null;
      const sig = `${ws == null ? '' : ws.toFixed(3)}|${we == null ? '' : we.toFixed(3)}|${state.selectedCore}|${state.pipeActiveVer}|${alertVerOverride || ''}`;
      if (sig === lastAlertWinSig) return;
      if (winAlertTimer) clearTimeout(winAlertTimer);
      winAlertTimer = setTimeout(() => {
        winAlertTimer = null;
        const rawVerA = host.getVerA();
        const rawVerB = host.getVerB();
        const globA = PipelineIR.analyzeVersion(rawVerA, { coreCount: 32, selectedCore: state.selectedCore });
        const globB = PipelineIR.analyzeVersion(rawVerB, { coreCount: 32, selectedCore: state.selectedCore });
        const coresA = PipelineIR.diagnoseAllCoresAlerts(rawVerA, globA, state.coreCount);
        const coresB = PipelineIR.diagnoseAllCoresAlerts(rawVerB, globB, state.coreCount);
        renderAlertsPanel(globA, globB, coresA, coresB, ws, we);
        lastLiveAlertKey = '';
      }, 110);
    }

    function syncLiveAlertsAtPlayhead(mainSnap) {
      const state = host.state;
      const useHover = !state.playing && hoveredTrackInfo && hoveredTrackInfo.tUs != null;
      const t = useHover ? hoveredTrackInfo.tUs : state.playhead;

      const timeEl = document.getElementById('alertLiveTime');
      if (timeEl) timeEl.textContent = (useHover ? '悬停 ' : 't = ') + fmtTime(t);
      const progBar = document.getElementById('alertLiveProgressBar');
      if (progBar) {
        const pct = Math.max(0, Math.min(100, (t / Math.max(0.001, state.totalSpan)) * 100));
        progBar.style.width = pct.toFixed(2) + '%';
      }

      const activeUnits = new Set();
      const activeOps = [];
      if (useHover && hoveredTrackInfo.laneId >= 0) {
        for (const u of (LANE_TO_HW_UNITS[hoveredTrackInfo.laneId] || [])) activeUnits.add(u);
        if (hoveredTrackInfo.ev) {
          activeOps.push(`${LANES[hoveredTrackInfo.laneId].full} · ${hoveredTrackInfo.ev.opcode}`);
        } else {
          activeOps.push(`${LANES[hoveredTrackInfo.laneId].full} (空隙)`);
        }
      } else {
        // Use smoothed laneHeat so bottom alert cards flow continuously instead of strobing on short bursts!
        const activeHeat = laneHeat[state.pipeActiveVer === 'A' ? 'A' : 'B'];
        if (activeHeat) {
          for (let lid = 0; lid < LANES.length; lid++) {
            if (activeHeat[lid] > 0.12) {
              for (const u of (LANE_TO_HW_UNITS[lid] || [])) activeUnits.add(u);
            }
          }
        }
        if (mainSnap && mainSnap.active) {
          for (const ev of mainSnap.active) {
            for (const u of (LANE_TO_HW_UNITS[ev.laneId] || [])) activeUnits.add(u);
            if (activeOps.length < 3) activeOps.push(`${LANES[ev.laneId].subcore}.${LANES[ev.laneId].short}`);
          }
        }
      }

      const colsEl = document.getElementById('coreAlertColumns');
      if (!colsEl || colsEl.hidden) return;

      const hitBreaks = [];
      const hitHwTitles = [];
      const hitUnits = new Set();

      // Match active cards against current timestamp / active hardware units + chronological rolling scroll!
      const colEls = colsEl.querySelectorAll('.alert-unit-col[data-hw-unit]');
      let rolledSig = '';
      colEls.forEach((col) => {
        const body = col.querySelector('.alert-col-body');
        const cntEl = col.querySelector('[data-role="col-cnt"]');
        const cards = col.querySelectorAll('.alert-item[data-hw-unit]');
        const total = cards.length;
        let visibleCount = 0;
        let newlyRevealed = false;
        let latestHitCard = null;
        const unitKey = col.dataset.hwUnit;

        cards.forEach((card) => {
          const trigUs = Number(card.dataset.triggerUs || 0);
          const shouldShow = !alertRollMode || trigUs <= t + 0.02;
          const wasPending = card.classList.contains('is-pending');
          card.classList.toggle('is-pending', !shouldShow);
          if (shouldShow) {
            visibleCount++;
            if (wasPending) {
              newlyRevealed = true;
              card.classList.remove('just-rolled');
              void card.offsetWidth;
              card.classList.add('just-rolled');
            }
          }

          const unit = card.dataset.hwUnit;
          const bs = card.dataset.breakStart;
          const be = card.dataset.breakEnd;
          const tLane = card.dataset.targetLane;
          let isHit = false;
          if (shouldShow) {
            if (unit === 'PIPELINE') {
              if (bs !== '' && be !== '') {
                const s = Number(bs), e = Number(be);
                const fillEl = card.querySelector('[data-role="break-fill"]');
                const pillEl = card.querySelector('[data-role="break-pill"]');
                if (t >= s && t <= e) {
                  isHit = true;
                  const prog = e > s ? Math.max(0, Math.min(100, ((t - s) / (e - s)) * 100)) : 100;
                  if (fillEl) fillEl.style.width = prog.toFixed(1) + '%';
                  if (pillEl) pillEl.textContent = `断连 ${prog.toFixed(0)}%`;
                  hitBreaks.push(card.dataset.alertTitle || '流水断连');
                  hitUnits.add('PIPELINE');
                } else {
                  if (fillEl) fillEl.style.width = t > e ? '100%' : '0%';
                  if (pillEl) pillEl.textContent = '断连中';
                }
              }
            } else if (activeUnits.has(unit)) {
              if (!useHover || tLane === '' || Number(tLane) === hoveredTrackInfo.laneId || activeUnits.has(unit)) {
                isHit = true;
                hitUnits.add(unit);
                if (hitHwTitles.length < 3 && card.dataset.alertTitle) hitHwTitles.push(card.dataset.alertTitle);
              }
            }
          }
          card.classList.toggle('is-live-hit', isHit);
          if (isHit) latestHitCard = card;
        });

        const wasColHidden = col.hidden;
        const shouldHideCol = visibleCount === 0;
        col.hidden = shouldHideCol;
        if (wasColHidden && !shouldHideCol) {
          col.classList.remove('col-entering');
          void col.offsetWidth;
          col.classList.add('col-entering');
        }
        col.classList.toggle('is-live', visibleCount > 0 && hitUnits.has(unitKey));
        if (cntEl) {
          const txt = alertRollMode ? String(visibleCount) : String(total);
          if (cntEl.textContent !== txt) cntEl.textContent = txt;
        }
        rolledSig += `${visibleCount},`;

        // Smooth auto-scroll inside the column when new alert rolls in or playhead sweeps through items (pause if hovered)
        if (body && !body.matches(':hover')) {
          if (newlyRevealed) {
            body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
          } else if (state.playing && body.scrollHeight > body.clientHeight + 8) {
            if (latestHitCard) {
              const targetTop = Math.max(0, latestHitCard.offsetTop - body.offsetTop - 10);
              if (Math.abs(body.scrollTop - targetTop) > 16) {
                body.scrollTo({ top: targetTop, behavior: 'smooth' });
              }
            } else if (alertRollMode && visibleCount > 1) {
              const ratio = Math.max(0, Math.min(1, t / Math.max(0.001, state.totalSpan)));
              body.scrollTop = ratio * (body.scrollHeight - body.clientHeight);
            }
          }
        }
      });

      const key = `${useHover ? 'H' : 'P'}|${rolledSig}|${[...hitUnits].sort().join(',')}|${hitBreaks.join(',')}|${hitHwTitles.join(',')}|${activeOps.join(',')}`;
      if (key === lastLiveAlertKey) return;
      lastLiveAlertKey = key;

      const dotEl = document.getElementById('alertLiveDot');
      const hitsEl = document.getElementById('alertLiveHits');
      if (dotEl) {
        dotEl.className = 'live-dot' + (hitBreaks.length ? ' hit-break' : (hitHwTitles.length ? ' hit-hw' : ''));
      }
      if (hitsEl) {
        const opStr = activeOps.length ? `运行中: <b>${escHtml(activeOps.join(' · '))}</b>` : '当前时刻无活跃指令';
        if (hitBreaks.length) {
          hitsEl.innerHTML = `${opStr} &nbsp;→&nbsp; <b class="break-hit">⚠ 正处于流水断连: ${escHtml(hitBreaks.join(' / '))}</b>`;
        } else if (hitHwTitles.length) {
          hitsEl.innerHTML = `${opStr} &nbsp;→&nbsp; <b class="hw-hit">命中告警: ${escHtml(hitHwTitles.join(' · '))}</b>`;
        } else {
          hitsEl.innerHTML = `${opStr} &nbsp;→&nbsp; 随时间轴滚动追踪中`;
        }
      }
    }

    function syncSelectedCoreTileAtTime() {
      const state = host.state;
      const pVer = (coreViewMode === 'A' || (coreViewMode !== 'diff' && state.pipeActiveVer === 'A')) ? projVerA : projVerB;
      if (!pVer) return;

      const useHover = !state.playing && hoveredTrackInfo && hoveredTrackInfo.tUs != null;
      const rawT = useHover ? hoveredTrackInfo.tUs : state.playhead;
      const selSpanUs = Math.max(0.001, pVer.traceSpanUs || state.totalSpan || 1);
      const t = Math.max(0, rawT);
      const coreLabel = 'core' + String(state.selectedCore).padStart(2, '0');

      const badge = document.getElementById('selectedCoreBadge');
      if (badge) {
        const badgeTxt = pVer.isCoreIdle
          ? `当前查看：${coreLabel} (空闲)`
          : `当前查看：${coreLabel} · ${fmtTime(Math.min(t, selSpanUs))} / ${fmtTime(selSpanUs)}`;
        if (badge.textContent !== badgeTxt) badge.textContent = badgeTxt;
      }

      if (!coreTileRefs.length || !coreTileMeta.list.length) return;
      const quantT = Math.round(t * 25); // ~0.04us quantization to avoid redundant style writes
      const key = `${state.selectedCore}|${coreViewMode}|${quantT}`;
      if (key === lastCoreTileLiveKey) return;
      lastCoreTileLiveKey = key;

      // Exact cumulative instruction progress for the selected core
      let selAicPct = 0, selV0Pct = 0, selV1Pct = 0;
      if (!pVer.isCoreIdle) {
        const aicIv = [], v0Iv = [], v1Iv = [];
        const evs = pVer.events || [];
        const tClip = Math.min(t, selSpanUs);
        for (let i = 0; i < evs.length; i++) {
          const e = evs[i];
          if (e.startUs >= tClip) continue;
          const end = Math.min(tClip, e.startUs + e.durUs);
          if (end <= e.startUs) continue;
          if (e.laneId <= 5) aicIv.push([e.startUs, end]);
          else if (e.laneId <= 9) v0Iv.push([e.startUs, end]);
          else v1Iv.push([e.startUs, end]);
        }
        selAicPct = Math.min(100, (PipelineIR.unionDuration(aicIv) / selSpanUs) * 100);
        selV0Pct = Math.min(100, (PipelineIR.unionDuration(v0Iv) / selSpanUs) * 100);
        selV1Pct = Math.min(100, (PipelineIR.unionDuration(v1Iv) / selSpanUs) * 100);
      }

      // Update ALL 32 AI Core tiles live: each core has its own length (有长有短) and WORKING -> DONE state!
      const isDiff = coreViewMode === 'diff';
      const maxSpanUs = coreTileMeta.maxSpanUs;
      let workingCnt = 0;
      let doneCnt = 0;

      for (let i = 0; i < coreTileRefs.length; i++) {
        const ref = coreTileRefs[i];
        const m = coreTileMeta.list[i];
        if (!ref || !m) continue;

        if (m.isIdle) {
          ref.el.classList.remove('is-working', 'is-done');
          continue;
        }

        const isDone = t >= m.endUs - 1e-4;
        const isWorking = t > 1e-4 && !isDone;
        if (isWorking) workingCnt++;
        else if (isDone) doneCnt++;

        ref.el.classList.toggle('is-working', isWorking);
        ref.el.classList.toggle('is-done', isDone);

        if (ref.stateEl) {
          const stTxt = isDone ? 'DONE' : (isWorking ? 'WORK' : 'READY');
          const stCls = 'ct-state ' + (isDone ? 'done' : (isWorking ? 'working' : 'ready'));
          if (ref.stateEl.textContent !== stTxt) ref.stateEl.textContent = stTxt;
          if (ref.stateEl.className !== stCls) ref.stateEl.className = stCls;
        }

        // Core execution bar grows from 0 up to its own relative length (m.lenPct — shorter cores stop earlier!)
        const execFillPct = Math.min(m.lenPct, (Math.min(t, m.endUs) / maxSpanUs) * 100);
        if (ref.execBar) ref.execBar.style.width = execFillPct.toFixed(1) + '%';

        if (!isDiff) {
          let aP, v0P, v1P;
          if (i === state.selectedCore) {
            aP = selAicPct; v0P = selV0Pct; v1P = selV1Pct;
          } else {
            const frac = m.endUs > 0 ? Math.min(1, t / m.endUs) : 0;
            aP = m.aicPct * frac;
            v0P = m.v0Pct * frac;
            v1P = m.v1Pct * frac;
          }
          if (ref.aicVal) ref.aicVal.textContent = aP.toFixed(1);
          if (ref.v0Val) ref.v0Val.textContent = v0P.toFixed(1);
          if (ref.v1Val) ref.v1Val.textContent = v1P.toFixed(1);
          if (ref.aicBar) ref.aicBar.style.width = aP.toFixed(1) + '%';
          if (ref.v0Bar) ref.v0Bar.style.width = v0P.toFixed(1) + '%';
          if (ref.v1Bar) ref.v1Bar.style.width = v1P.toFixed(1) + '%';
        }
      }

      // Live working / done core count pill in top header
      const activePill = document.getElementById('coreActivePill');
      if (activePill) {
        const utilPct = (coreTileMeta.activeCount / 32) * 100;
        const pillTxt = workingCnt > 0
          ? `WORKING ${workingCnt} / ${coreTileMeta.activeCount} 核 · 已完工 ${doneCnt}`
          : (doneCnt > 0
            ? `${coreTileMeta.activeCount} / 32 核 · 全部完工 (${utilPct.toFixed(1)}%)`
            : `${coreTileMeta.activeCount} / 32 核 · ${utilPct.toFixed(1)}%`);
        if (activePill.textContent !== pillTxt) activePill.textContent = pillTxt;
      }
    }

    function renderFrame() {
      const state = host.state;
      const snapA = renderDetailedDataflowCanvas('A', projVerA, cachedAnA);
      const snapB = renderDetailedDataflowCanvas('B', projVerB, cachedAnB);
      const mainSnap = (state.pipeActiveVer === 'A' ? snapA : snapB) || snapB || snapA;

      renderTrackCanvas('A', projVerA);
      renderTrackCanvas('B', projVerB);
      renderRuler();
      renderMinimap();

      const phTxt = `t = ${fmtTime(state.playhead)}`;
      if (phTxt !== lastPlayheadTxt) {
        lastPlayheadTxt = phTxt;
        const ph = document.getElementById('pipePlayheadReadout');
        if (ph) ph.textContent = phTxt;
      }

      const winKey = `${state.viewStart.toFixed(4)}|${state.viewEnd.toFixed(4)}|${state.totalSpan.toFixed(4)}|${state.timeUnit}`;
      if (winKey !== lastWindowKey) {
        lastWindowKey = winKey;
        const winBadge = document.getElementById('pipeWindowBadge');
        if (winBadge) winBadge.textContent = `${fmtTime(state.viewStart)} — ${fmtTime(state.viewEnd)}`;
        const zr = document.getElementById('pipeZoomReadout');
        if (zr) zr.textContent = (state.totalSpan / Math.max(0.01, state.viewEnd - state.viewStart)).toFixed(1) + '×';
        scheduleWindowAlertRefresh();
      }

      const activeChips = document.getElementById('pipeSimpleChips');
      if (activeChips && mainSnap) {
        const activeLaneIds = [...new Set(mainSnap.active.map(e => e.laneId))].sort((a, b) => a - b);
        const key = activeLaneIds.join(',');
        if (key !== lastChipKey) {
          lastChipKey = key;
          if (!activeLaneIds.length) {
            activeChips.innerHTML = '<span class="muted-chip">当前时刻无活跃指令</span>';
          } else {
            activeChips.innerHTML = activeLaneIds.map(lid => {
              const lane = LANES[lid];
              return `<span class="live-chip" style="border-color:${lane.color};color:${lane.color}"><i style="background:${lane.color}"></i>${escHtml(lane.subcore)}·${escHtml(lane.short)}</span>`;
            }).join('');
          }
        }
      }

      syncLiveAlertsAtPlayhead(mainSnap);
      syncSelectedCoreTileAtTime();
    }

    // -----------------------------------------------------------------------
    // 3. Interactions
    // -----------------------------------------------------------------------
    function hitTestTrack(trackKey, pVer, canvas, clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left, y = clientY - rect.top;
      const { viewStart, viewEnd } = host.state;
      const span = Math.max(0.001, viewEnd - viewStart);
      const tUs = viewStart + (x / Math.max(1, rect.width)) * span;

      let laneId = -1;
      for (let i = 0; i < LANES.length; i++) {
        if (y >= LANE_Y[i] && y <= LANE_Y[i] + ROW_H) { laneId = i; break; }
      }
      if (laneId < 0 || !pVer) return { tUs, ev: null, laneId: -1 };
      const tol = span * (3 / Math.max(100, rect.width));
      const ev = pVer.events.find(e => e.laneId === laneId && tUs >= e.startUs - tol && tUs <= e.startUs + e.durUs + tol) || null;
      return { tUs, ev, laneId };
    }

    function bindTrack(trackKey) {
      const canvas = document.getElementById('pipeCanvas' + trackKey);
      if (!canvas) return;
      const getVer = () => (trackKey === 'A' ? projVerA : projVerB);

      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        host.zoomAround(ratio, e.deltaY < 0 ? 0.78 : 1.28);
      }, { passive: false });

      canvas.addEventListener('mousedown', (e) => {
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const isRange = e.shiftKey || host.state.rangeSelectMode;
        const span = host.state.viewEnd - host.state.viewStart;
        const canPan = !isRange && span < host.state.totalSpan * 0.99;
        dragState = {
          trackKey, mode: isRange ? 'range' : (canPan ? 'pan' : 'scrub'),
          startX: x, curX: x, moved: false,
          origStart: host.state.viewStart, origEnd: host.state.viewEnd,
          width: Math.max(1, rect.width)
        };
      });

      window.addEventListener('mousemove', (e) => {
        if (!dragState || dragState.trackKey !== trackKey) return;
        const rect = canvas.getBoundingClientRect();
        const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        if (Math.abs(x - dragState.startX) > 4) dragState.moved = true;
        dragState.curX = x;
        if (dragState.mode === 'pan' && dragState.moved) {
          const dxRatio = (x - dragState.startX) / dragState.width;
          const span = dragState.origEnd - dragState.origStart;
          let ns = dragState.origStart - dxRatio * span;
          ns = Math.max(0, Math.min(host.state.totalSpan - span, ns));
          host.state.viewStart = ns; host.state.viewEnd = ns + span;
          renderFrame();
        } else if (dragState.mode === 'scrub' && dragState.moved) {
          const span = host.state.viewEnd - host.state.viewStart;
          const t = host.state.viewStart + (x / dragState.width) * span;
          host.state.playhead = Math.max(0, Math.min(host.state.totalSpan, t));
          renderFrame();
        } else if (dragState.mode === 'range') {
          renderTrackCanvas(trackKey, getVer());
        }
      });

      window.addEventListener('mouseup', (e) => {
        if (!dragState || dragState.trackKey !== trackKey) return;
        const ds = dragState;
        dragState = null;
        if (ds.mode === 'range' && ds.moved) {
          const span = host.state.viewEnd - host.state.viewStart;
          const t1 = host.state.viewStart + (Math.min(ds.startX, ds.curX) / ds.width) * span;
          const t2 = host.state.viewStart + (Math.max(ds.startX, ds.curX) / ds.width) * span;
          if (t2 - t1 > 0.02) {
            host.state.rangeSelection = [t1, t2];
            host.state.rangeSelectMode = false;
            document.getElementById('pipeRangeModeBtn')?.classList.remove('active');
            host.toast(`已框选局部统计窗口: ${fmtTime(t1)} — ${fmtTime(t2)}`);
            host.renderStructure();
          }
          return;
        }
        if (!ds.moved) {
          const hit = hitTestTrack(trackKey, getVer(), canvas, e.clientX, e.clientY);
          host.state.playhead = Math.max(0, Math.min(host.state.totalSpan, hit.tUs));
          host.state.pipeActiveVer = trackKey;
          if (hit.ev) {
            host.state.selectedEvent = { track: trackKey, ev: hit.ev };
            host.state.coreVer = trackKey;
          }
          host.renderStructure();
        }
      });

      canvas.addEventListener('mousemove', (e) => {
        if (dragState) return;
        const hit = hitTestTrack(trackKey, getVer(), canvas, e.clientX, e.clientY);
        hoveredTrackInfo = { trackKey, tUs: hit.tUs, laneId: hit.laneId, ev: hit.ev };
        syncLiveAlertsAtPlayhead(null);
        syncSelectedCoreTileAtTime();
        if (hit.ev) {
          const ev = hit.ev;
          const lane = LANES[ev.laneId];
          const bytesTxt = PipelineIR.fmtBytes(ev.bytes);
          host.showTooltip(e.clientX, e.clientY, `
            <strong>Core #${host.state.selectedCore} · ${escHtml(lane.full)} · ${escHtml(ev.opcode)}</strong>
            ${ev.tensorName ? `<div class="tt-row"><span>数据归属</span><b>${escHtml(ev.tensorName)}${bytesTxt ? ' · ' + bytesTxt : ''}</b></div>` : ''}
            ${ev.bankGroup ? `<div class="tt-row"><span>BankGroup</span><b>${escHtml(ev.bankGroup)}</b></div>` : ''}
            <div class="tt-row"><span>起止时间</span><b>${fmtTime(ev.startUs)} → ${fmtTime(ev.startUs + ev.durUs)}</b></div>
            <div class="tt-row"><span>持续时长</span><b>${ev.durUs.toFixed(3)} μs (${ev.durCycle.toLocaleString()} cyc)</b></div>
            <div class="tt-row"><span>通路 / 槽位</span><b>${escHtml(ev.srcMem)} → ${escHtml(ev.dstMem)} · ${ev.slot}</b></div>
            ${ev.stallCycles ? `<div class="tt-row warn"><span>同步阻塞</span><b>${ev.stallCycles} cyc (${escHtml(ev.stallReason)})</b></div>` : ''}
            <div class="tt-hint">点击选中指令 · 双击跳转到独立「核内流水」页回放</div>
          `);
        } else {
          host.hideTooltip();
        }
      });

      canvas.addEventListener('mouseleave', () => {
        hoveredTrackInfo = null;
        lastLiveAlertKey = '';
        lastCoreTileLiveKey = '';
        host.hideTooltip();
        renderFrame();
      });
      canvas.addEventListener('dblclick', (e) => {
        const hit = hitTestTrack(trackKey, getVer(), canvas, e.clientX, e.clientY);
        if (hit.ev) {
          host.state.playhead = hit.ev.startUs + hit.ev.durUs * 0.35;
          host.state.selectedEvent = { track: trackKey, ev: hit.ev };
          host.state.coreVer = trackKey;
          host.openCorePage();
        }
      });
    }

    function bindSimpleCanvas(trackKey) {
      const canvas = document.getElementById('pipeSimpleCanvas' + trackKey);
      if (!canvas) return;
      canvas.addEventListener('click', (e) => {
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left, y = e.clientY - rect.top;
        const hit = (simpleHitBoxes[trackKey] || []).find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
        if (hit && hit.node.lanes.length) {
          const target = hit.node.lanes[0];
          host.state.focusedLane = host.state.focusedLane === target ? -1 : target;
          host.renderStructure();
        }
      });
      canvas.addEventListener('mousemove', (e) => {
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left, y = e.clientY - rect.top;
        const hit = (simpleHitBoxes[trackKey] || []).find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
        if (hit) {
          host.showTooltip(e.clientX, e.clientY, `
            <strong>Core #${host.state.selectedCore} · 版本 ${trackKey} · ${escHtml(hit.node.label)}</strong>
            <div class="tt-row"><span>${escHtml(hit.node.sub)}</span><b>${hit.pct.toFixed(1)}%</b></div>
            <div class="tt-hint">点击聚焦右侧对应指令泳道</div>
          `);
        } else {
          host.hideTooltip();
        }
      });
      canvas.addEventListener('mouseleave', () => {
        hoveredTrackInfo = null;
        lastLiveAlertKey = '';
        lastCoreTileLiveKey = '';
        host.hideTooltip();
        renderFrame();
      });
    }

    function setCoreViewMode(mode) {
      coreViewMode = mode;
      renderOverview();
    }

    function setAlertVerOverride(mode) {
      alertVerOverride = mode || null;
      renderOverview();
    }

    function bindAll() {
      bindTrack('A');
      bindTrack('B');
      bindSimpleCanvas('A');
      bindSimpleCanvas('B');

      const toggleBtn = document.getElementById('toggleCoreGridBtn');
      const gridBody = document.getElementById('coreGridBody');
      if (toggleBtn && gridBody) {
        toggleBtn.onclick = () => {
          coreGridCollapsed = !coreGridCollapsed;
          gridBody.hidden = coreGridCollapsed;
          toggleBtn.setAttribute('aria-expanded', String(!coreGridCollapsed));
          toggleBtn.textContent = coreGridCollapsed ? '展开核览 ⌄' : '收起核览 ⌃';
        };
      }

      document.querySelectorAll('#alertScopeSeg button').forEach(b => {
        b.onclick = () => {
          alertScope = b.dataset.scope;
          document.querySelectorAll('#alertScopeSeg button').forEach(x => x.classList.toggle('active', x === b));
          renderOverview();
        };
      });

      const rollBtn = document.getElementById('alertRollToggleBtn');
      if (rollBtn) {
        rollBtn.onclick = () => {
          alertRollMode = !alertRollMode;
          rollBtn.classList.toggle('active', alertRollMode);
          rollBtn.textContent = alertRollMode ? '实时滚动：开' : '实时滚动：关';
          lastLiveAlertKey = '';
          renderFrame();
        };
      }

      const copyAgentText = () => {
        const txt = lastAgentReportText || '';
        if (!txt) return;
        const done = () => host.toast('已复制 Agent 迭代告警文本');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(done).catch(() => {
            const ta = document.createElement('textarea');
            ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            try { document.execCommand('copy'); } catch (_) {}
            ta.remove(); done();
          });
        } else {
          const ta = document.createElement('textarea');
          ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (_) {}
          ta.remove(); done();
        }
      };
      const cp1 = document.getElementById('copyAgentReportBtn');
      const cp2 = document.getElementById('copyAgentReportBtn2');
      if (cp1) cp1.onclick = copyAgentText;
      if (cp2) cp2.onclick = copyAgentText;

      const mmWrap = document.getElementById('pipeMinimapWrap');
      if (mmWrap) {
        mmWrap.addEventListener('mousedown', (e) => {
          const rect = mmWrap.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
          const span = host.state.viewEnd - host.state.viewStart;
          const center = ratio * host.state.totalSpan;
          const ns = Math.max(0, Math.min(host.state.totalSpan - span, center - span / 2));
          host.state.viewStart = ns; host.state.viewEnd = ns + span;
          renderFrame();
        });
      }
    }

    bindAll();
    return { computeTightSpan, setCoreViewMode, setAlertVerOverride, renderStructure, renderFrame, render: renderStructure };
  }

  return { create };
});
