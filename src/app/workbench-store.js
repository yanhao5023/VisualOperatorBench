(function (root, factory) {
  root.WorkbenchStore = factory(root.PipelineIR, root.AscendCMapper, root.OperatorCatalog);
})(typeof globalThis !== 'undefined' ? globalThis : window, function (PipelineIR, AscendCMapper, OperatorCatalog) {
  'use strict';

  const HANDOFF_KEY = 'vob_wb_handoff_v2';

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /**
   * Shared multi-page Workbench Store.
   * Powers standalone `pipeline-workbench.html` and `core-workbench.html`
   * with unified operator × scenario dataset registry, multi-model Linear/MatMul RSI data,
   * cross-page handoff, and incoming drill-down context from `index.html` & `a5-linear.html`.
   */
  function createStore(options) {
    const opts = options || {};
    const RAW = window.NPU_WORKBENCH_DATA || { datasets: {}, onboardRows: [] };
    const DATASETS = {};
    const BUILTIN_IDS = new Set();

    // 1. Upgrade built-in trace & reference datasets into Unified 14-Lane Pipeline IR
    for (const [id, rawDs] of Object.entries(RAW.datasets || {})) {
      const upgraded = AscendCMapper.upgradeLegacyDataset(rawDs);
      if (!upgraded) continue;
      if (id === 'sparse_mla_125') {
        upgraded.group = 'Attention / MLA 实测';
        upgraded.model = 'SparseFlashMlaVllm';
        upgraded.scene = 'Sparse MLA (Decode 用例 125)';
        upgraded.shortName = 'SparseFlashMlaVllm · Sparse MLA (Decode 实测 Trace)';
      } else {
        upgraded.group = '参考示例场景';
        if (!/示例/.test(upgraded.shortName || '')) {
          upgraded.shortName = `${upgraded.shortName || upgraded.name} (示例)`;
        }
      }
      DATASETS[id] = upgraded;
      BUILTIN_IDS.add(id);
    }

    // 2. Register curated real-measured Linear / MatMul RSI scenarios across models & operator scenes
    const catalog = OperatorCatalog || null;
    if (catalog) {
      const featured = catalog.buildFeaturedLinearScenarios({
        a5LinearData: window.A5_LINEAR_DATA || [],
        a5LinearLabels: window.A5_LINEAR_LABELS || []
      });
      for (const spec of featured) {
        const ds = AscendCMapper.synthesizeFromOperatorCase(spec);
        DATASETS[ds.id] = ds;
        BUILTIN_IDS.add(ds.id);
      }
    }

    // Seed drawer rows immediately with A5 Linear RSI data + built-in onboard rows
    const initialRsiRows = catalog
      ? catalog.buildDrawerRows({
          a5LinearData: window.A5_LINEAR_DATA || [],
          a5LinearLabels: window.A5_LINEAR_LABELS || [],
          matmulSummary: null
        })
      : [];

    const state = {
      pageKind: opts.pageKind || 'pipeline', // 'pipeline' | 'core'
      opId: 'sparse_mla_125',
      verA: 'main',
      verB: 'AG',
      coreCount: 32,
      timeUnit: 'us',
      ratioMode: 'util',
      pipeActiveVer: 'B',
      pipeCompareMode: false,
      selectedCore: 0,
      focusedLane: -1,
      rangeSelectMode: false,
      rangeSelection: null,
      coreVer: 'B',
      coreViewMode: 'full',
      coreLayers: { gm_io: true, intra_compute: true, cross_core_fusion: true, scalar_sync: true },
      coreFilterLine: 0,
      playhead: 12.0,
      playing: false,
      speed: opts.pageKind === 'core' ? 0.25 : 0.25,
      totalSpan: 66,
      viewStart: 0,
      viewEnd: 66,
      selectedEvent: null,
      animPhase: 0,
      onboardRows: (RAW.onboardRows || []).filter(r => r.source !== 'sample-rsi').concat(initialRsiRows),
      matmulSummary: null,
      rsiStats: null,
      contextInfo: null,
      returnHash: ''
    };

    const getDS = () => DATASETS[state.opId] || Object.values(DATASETS)[0];
    const getVerA = () => getDS().versions[state.verA] || Object.values(getDS().versions)[0];
    const getVerB = () => getDS().versions[state.verB] || Object.values(getDS().versions)[0];

    function fmtTime(us, decimals = 2) {
      const f = getVerB().freqGhz || PipelineIR.DEFAULT_FREQ_GHZ;
      if (state.timeUnit === 'cycle') return Math.round(us * f * 1000).toLocaleString('en-US') + ' cyc';
      return us.toFixed(decimals) + ' μs';
    }

    function fmtTick(us, stepUs) {
      const f = getVerB().freqGhz || PipelineIR.DEFAULT_FREQ_GHZ;
      if (state.timeUnit === 'cycle') return Math.round(us * f * 1000).toLocaleString('en-US');
      if (stepUs < 0.2) return us.toFixed(2);
      if (stepUs < 1) return us.toFixed(1);
      return String(+us.toFixed(1));
    }

    function toast(msg) {
      const el = document.getElementById('toast');
      if (!el) return;
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(toast._t);
      toast._t = setTimeout(() => el.classList.remove('show'), 2200);
    }

    function showTooltip(clientX, clientY, html) {
      const el = document.getElementById('tooltip');
      if (!el) return;
      el.innerHTML = html;
      el.classList.add('show');
      const pad = 14;
      const x = Math.min(window.innerWidth - el.offsetWidth - pad, clientX + 14);
      const y = Math.min(window.innerHeight - el.offsetHeight - pad, clientY + 14);
      el.style.left = Math.max(8, x) + 'px';
      el.style.top = Math.max(8, y) + 'px';
    }

    function hideTooltip() {
      document.getElementById('tooltip')?.classList.remove('show');
    }

    function resetSpanForSelection(preservePlayhead) {
      const va = getVerA();
      const vb = getVerB();
      const maxA = va.events.reduce((m, e) => Math.max(m, e.startUs + e.durUs), va.traceSpanUs || va.formalUs);
      const maxB = vb.events.reduce((m, e) => Math.max(m, e.startUs + e.durUs), vb.traceSpanUs || vb.formalUs);
      const mx = Math.max(maxA, maxB, 1);
      state.totalSpan = mx * 1.04;
      state.viewStart = 0;
      state.viewEnd = state.totalSpan;
      state.rangeSelection = null;
      state.focusedLane = -1;
      state.coreFilterLine = 0;

      const anB = PipelineIR.analyzeVersion(vb, { coreCount: state.coreCount });
      state.selectedCore = Math.max(0, anB.cores.criticalCoreId);

      if (!preservePlayhead || state.playhead < 0 || state.playhead > state.totalSpan) {
        const targetEv = vb.events.find(e => e.pipe === 'CUBE' || e.pipe === 'FIXP_UB' || e.pipe === 'VECTOR') || vb.events[0];
        state.playhead = targetEv ? targetEv.startUs + targetEv.durUs * 0.4 : state.totalSpan * 0.25;
        state.selectedEvent = targetEv ? { track: 'B', ev: targetEv } : null;
      }
    }

    /**
     * Save current dataset + playhead + version state before navigating
     * between `pipeline-workbench.html` and `core-workbench.html`.
     */
    function saveCrossPageHandoff() {
      try {
        const ds = getDS();
        const isBuiltin = BUILTIN_IDS.has(ds.id);
        const payload = {
          ts: Date.now(),
          opId: state.opId,
          verA: state.verA,
          verB: state.verB,
          coreVer: state.coreVer,
          pipeActiveVer: state.pipeActiveVer,
          coreCount: state.coreCount,
          timeUnit: state.timeUnit,
          playhead: state.playhead,
          selectedCore: state.selectedCore,
          returnHash: state.returnHash,
          contextInfo: state.contextInfo,
          customDataset: isBuiltin ? null : ds
        };
        sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(payload));
      } catch (_) {}
    }

    function navigateToPeer(targetPage) {
      saveCrossPageHandoff();
      const params = new URLSearchParams();
      params.set('handoff', '1');
      params.set('dataset', state.opId);
      params.set('t', state.playhead.toFixed(4));
      if (state.returnHash) params.set('from', state.returnHash);
      location.href = `${targetPage}?${params.toString()}`;
    }

    /**
     * Build a dataset for a drill-down case, automatically upgrading to real measured RSI rounds
     * whenever the case or (M, K, N) shape matches A5 Linear RSI or MatMulV3 RSI evidence.
     */
    function buildDatasetFromDrilldown(info) {
      const rsiHit = catalog
        ? catalog.lookupRsiMeasurements({
            caseId: info.caseId,
            shape: info.shape,
            a5LinearData: window.A5_LINEAR_DATA || [],
            a5LinearLabels: window.A5_LINEAR_LABELS || [],
            matmulSummary: state.matmulSummary
          })
        : null;

      const resolvedMeta = catalog
        ? catalog.resolveCaseMeta({
            caseId: info.caseId,
            model: info.model,
            op: info.opName,
            scene: info.scene,
            phase: info.phase,
            shape: info.shape
          })
        : { model: info.model || '', operator: info.opName, scene: info.scene || info.opName, phase: info.phase || '' };

      const model = info.model || (rsiHit && rsiHit.meta.model) || resolvedMeta.model;
      const opName = info.opName || (rsiHit && rsiHit.meta.operator) || resolvedMeta.operator || 'Linear';
      const scene = info.scene || (rsiHit && rsiHit.meta.scene) || resolvedMeta.scene || opName;
      const phase = info.phase || (rsiHit && rsiHit.meta.phase) || resolvedMeta.phase || '';
      const shape = info.shape || (rsiHit && rsiHit.shape) || '';
      const dtype = info.dtype || (rsiHit && rsiHit.dtype) || 'BF16';
      const nativeUs = info.nativeUs > 0
        ? info.nativeUs
        : (rsiHit ? rsiHit.nativeUs : (info.measuredUs > 0 ? info.measuredUs * 1.12 : 21.0));
      const measuredUs = info.measuredUs > 0
        ? info.measuredUs
        : (rsiHit ? rsiHit.measuredUs : 18.5);
      const gainPct = nativeUs > 0 ? ((nativeUs - measuredUs) / nativeUs) * 100 : null;
      const gainTag = rsiHit && gainPct != null ? ` (${gainPct >= 0 ? '+' : ''}${gainPct.toFixed(1)}%)` : '';

      const extraVersions = [];
      if (rsiHit && rsiHit.rounds && rsiHit.rounds.length > 1) {
        const inter = rsiHit.rounds.filter(r => r.round !== rsiHit.latestRound);
        const picked = inter.length <= 3 ? inter : [inter[0], inter[Math.floor(inter.length / 2)], inter[inter.length - 1]];
        for (const r of picked) {
          extraVersions.push({
            id: `r${r.round}`,
            label: `RSI ${r.label} (${r.gainPct >= 0 ? '+' : ''}${r.gainPct.toFixed(1)}%)`,
            shortLabel: r.shortLabel,
            formalUs: r.customUs,
            optFactor: r.gainPct >= 0 ? 1.02 : 1.18,
            note: `RSI 第 ${r.round} 轮 · ${r.label} · 实测 ${r.customUs.toFixed(3)} μs`
          });
        }
      }

      const displayPrefix = [model, opName].filter(Boolean).join(' · ');
      const shortShape = shape ? shape.replace(/M=(\d+),\s*K=(\d+),\s*N=(\d+)/i, '$1×$2×$3') : (info.caseId || '实测');
      const linearCaseId = (rsiHit && rsiHit.source === 'linear-rsi') ? rsiHit.caseId : (info.linearCaseId || '');

      const synth = AscendCMapper.synthesizeFromOperatorCase({
        id: 'drill_' + (info.caseId || `${model}_${opName}_${shortShape}`).replace(/[^a-zA-Z0-9_]/g, '_'),
        group: '当前下钻 / 导入',
        model,
        op: opName,
        scene,
        phase,
        caseId: info.caseId || (rsiHit ? rsiHit.caseId : ''),
        linearCaseId,
        shape,
        dtype,
        measuredUs,
        nativeUs,
        baseLabel: rsiHit ? 'Native 基线 (实测)' : '基线参考',
        baseShort: 'Native',
        candLabel: rsiHit ? `RSI R${rsiHit.latestRound} ${rsiHit.latestRoundLabel}${gainTag}` : '当前实测',
        candShort: rsiHit ? `R${rsiHit.latestRound}` : 'Current',
        extraVersions,
        kernel: info.kernel || (rsiHit && rsiHit.kernel) || '',
        pmu: info.pmu || {},
        blockNum: (info.pmu && info.pmu.blk) || 28,
        name: `${displayPrefix} · ${shortShape}${gainTag}`,
        shortName: `${displayPrefix} (${shortShape}${gainTag})`,
        hardwareNote: `Ascend 950DT · ${displayPrefix}${phase ? ' · ' + phase : ''}${info.caseId ? ' · ' + info.caseId : ''}${rsiHit ? ' · 已联动 RSI 实测' : ''}`
      });

      return { synth, rsiHit, resolved: { model, opName, scene, phase, shape, dtype, measuredUs, nativeUs, gainPct, linearCaseId } };
    }

    /**
     * Restore either cross-page handoff (Pipeline <-> Core) or Operator/Linear RSI drill-down.
     */
    function applyIncomingContext() {
      const params = new URLSearchParams(location.search);
      const returnHash = params.get('from');
      if (returnHash) {
        state.returnHash = returnHash;
        const backBtn = document.getElementById('backToOpDetail');
        if (backBtn) backBtn.href = 'index.html' + (returnHash.startsWith('#') ? returnHash : '#' + returnHash);
      }

      // Case 1: Handoff from peer workbench page (Pipeline <-> Core)
      if (params.get('handoff') === '1') {
        try {
          const raw = sessionStorage.getItem(HANDOFF_KEY);
          if (raw) {
            const h = JSON.parse(raw);
            if (h.customDataset && h.customDataset.id) {
              DATASETS[h.customDataset.id] = h.customDataset;
            }
            if (h.opId && DATASETS[h.opId]) state.opId = h.opId;
            if (h.verA && getDS().versions[h.verA]) state.verA = h.verA;
            if (h.verB && getDS().versions[h.verB]) state.verB = h.verB;
            if (h.coreVer) state.coreVer = h.coreVer;
            if (h.pipeActiveVer) state.pipeActiveVer = h.pipeActiveVer;
            if (h.coreCount) state.coreCount = h.coreCount;
            if (h.timeUnit) state.timeUnit = h.timeUnit;
            if (Number.isFinite(h.playhead)) state.playhead = h.playhead;
            if (h.returnHash) {
              state.returnHash = h.returnHash;
              const backBtn = document.getElementById('backToOpDetail');
              if (backBtn) backBtn.href = 'index.html' + (h.returnHash.startsWith('#') ? h.returnHash : '#' + h.returnHash);
            }
            if (h.contextInfo) {
              state.contextInfo = h.contextInfo;
              renderContextBanner(h.contextInfo);
            }
            return true; // preserved playhead
          }
        } catch (_) {}
      }

      // Case 2: Incoming drill-down from `index.html` or `a5-linear.html`
      const opParam = params.get('op');
      const caseParam = params.get('case');
      const pmuKey = params.get('pmuKey');
      let pmuPayload = null;
      if (pmuKey) {
        try {
          const raw = sessionStorage.getItem(pmuKey);
          if (raw) pmuPayload = JSON.parse(raw);
        } catch (_) {}
      }

      if (opParam || caseParam || pmuPayload) {
        const rawInfo = {
          opName: pmuPayload?.op || opParam || '',
          caseId: pmuPayload?.caseId || caseParam || '',
          shape: pmuPayload?.shape || params.get('shape') || '',
          dtype: pmuPayload?.dtype || params.get('dtype') || 'BF16',
          measuredUs: Number(pmuPayload?.measuredUs || params.get('us') || 0),
          nativeUs: Number(pmuPayload?.nativeUs || params.get('nativeUs') || 0),
          kernel: pmuPayload?.kernel || params.get('kernel') || '',
          model: pmuPayload?.model || params.get('model') || '',
          scene: pmuPayload?.scene || params.get('scene') || '',
          phase: pmuPayload?.phase || params.get('phase') || '',
          pmu: pmuPayload?.pmu || null
        };

        if (/sparse.*mla/i.test(rawInfo.opName + ' ' + rawInfo.kernel) && !rawInfo.pmu) {
          state.opId = 'sparse_mla_125';
          state.verA = 'main';
          state.verB = 'AG';
          state.contextInfo = rawInfo;
          renderContextBanner(rawInfo);
        } else {
          const { synth, rsiHit, resolved } = buildDatasetFromDrilldown(rawInfo);
          DATASETS[synth.id] = synth;
          state.opId = synth.id;
          state.verA = synth.defaultBase;
          state.verB = synth.defaultCand;
          state.contextInfo = Object.assign({}, rawInfo, resolved, {
            rsiMatched: Boolean(rsiHit),
            rsiRoundsCount: rsiHit ? rsiHit.rounds.length : 0
          });
          renderContextBanner(state.contextInfo);
        }
      } else if (params.get('dataset') && DATASETS[params.get('dataset')]) {
        state.opId = params.get('dataset');
        const vKeys = Object.keys(getDS().versions);
        state.verA = getDS().defaultBase || vKeys[0];
        state.verB = getDS().defaultCand || vKeys[vKeys.length - 1];
      }
      return false;
    }

    function renderContextBanner(info) {
      const banner = document.getElementById('caseContextBanner');
      if (!banner || !info) return;
      banner.hidden = false;
      const tEl = document.getElementById('ctxTitle');
      const mEl = document.getElementById('ctxMeta');
      const titleParts = [info.model, info.opName || info.scene, info.caseId].filter(Boolean);
      if (tEl) tEl.textContent = titleParts.join(' · ') || '算子场景';
      if (mEl) {
        const metaParts = [
          info.phase,
          info.shape,
          info.dtype,
          info.nativeUs > 0 && info.measuredUs > 0 && info.rsiMatched
            ? `Native ${info.nativeUs.toFixed(3)} → RSI ${info.measuredUs.toFixed(3)} μs (${info.gainPct >= 0 ? '+' : ''}${info.gainPct.toFixed(1)}%)`
            : (info.measuredUs > 0 ? info.measuredUs.toFixed(3) + ' μs' : ''),
          info.kernel
        ].filter(Boolean);
        mEl.textContent = metaParts.join(' · ');
      }
    }

    function populateSelectors() {
      const opSel = document.getElementById('opSelect');
      if (opSel) {
        opSel.innerHTML = '';
        const groupOrder = ['当前下钻 / 导入', 'Attention / MLA 实测', 'Linear · 多模型 RSI 实测', '参考示例场景'];
        const buckets = new Map();
        for (const ds of Object.values(DATASETS)) {
          const g = ds.group || (BUILTIN_IDS.has(ds.id) ? '参考示例场景' : '当前下钻 / 导入');
          if (!buckets.has(g)) buckets.set(g, []);
          buckets.get(g).push(ds);
        }
        const sortedGroups = [...buckets.keys()].sort((a, b) => {
          const ia = groupOrder.indexOf(a), ib = groupOrder.indexOf(b);
          return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
        });
        for (const gName of sortedGroups) {
          const og = document.createElement('optgroup');
          og.label = gName;
          for (const ds of buckets.get(gName)) {
            const o = document.createElement('option');
            o.value = ds.id;
            o.textContent = ds.shortName || ds.name;
            o.selected = ds.id === state.opId;
            og.appendChild(o);
          }
          opSel.appendChild(og);
        }
      }

      const ds = getDS();
      const hwSub = document.getElementById('hwSubtitle');
      if (hwSub) hwSub.textContent = ds.hardwareNote || 'Ascend 950DT · 1 AIC + 2 AIV';

      const fillVer = (sel, selected) => {
        if (!sel) return;
        sel.innerHTML = '';
        for (const v of Object.values(ds.versions)) {
          const o = document.createElement('option');
          o.value = v.id;
          o.textContent = `${v.shortLabel} · ${v.formalUs.toFixed(2)} μs`;
          o.selected = v.id === selected;
          sel.appendChild(o);
        }
      };
      fillVer(document.getElementById('verASelect'), state.verA);
      fillVer(document.getElementById('verBSelect'), state.verB);
      const coreSel = document.getElementById('coreSelect');
      if (coreSel) coreSel.value = String(state.coreCount);
      const unitSel = document.getElementById('unitSelect');
      if (unitSel) unitSel.value = state.timeUnit;
    }

    function registerDataset(ds, activate, onUpdated) {
      if (!ds.group) ds.group = '当前下钻 / 导入';
      DATASETS[ds.id] = ds;
      if (activate) {
        state.opId = ds.id;
        const vKeys = Object.keys(ds.versions);
        state.verA = ds.defaultBase || vKeys[0];
        state.verB = ds.defaultCand || vKeys[vKeys.length - 1];
        populateSelectors();
        resetSpanForSelection(false);
        if (onUpdated) onUpdated();
      } else {
        populateSelectors();
      }
    }

    function importRawFile(file, onLoaded) {
      if (!file) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const text = String(r.result || '').trim();
          let ds = null;
          if (text.startsWith('{')) {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed.traceEvents)) {
              ds = AscendCMapper.translateMsopprof(parsed, { operator: file.name.replace(/\.json$/i, '') });
            } else if (parsed.schema_version || parsed.versions || Array.isArray(parsed.events)) {
              ds = PipelineIR.normalizeIR(Object.assign({ name: `[IR] ${file.name}`, shortName: `[IR] ${file.name}` }, parsed));
            }
          }
          if (!ds) {
            ds = AscendCMapper.translate({
              code: '',
              fileName: 'no_source_attached.ir',
              language: 'ascendc',
              instructions: text,
              format: 'auto',
              meta: { id: 'import_' + Date.now(), name: `[导入] ${file.name}`, shortName: `[导入] ${file.name}`, operator: file.name }
            });
          }
          ds.group = '当前下钻 / 导入';
          registerDataset(ds, true, onLoaded);
          toast(`已通过统一 Pipeline IR 载入 ${file.name}`);
        } catch (err) {
          toast('导入失败: ' + err.message);
        }
      };
      r.readAsText(file);
    }

    function updateRsiBadge() {
      const badge = document.getElementById('rsiBadge');
      if (!badge) return;
      const linearCount = state.onboardRows.filter(r => r.source === 'linear-rsi').length;
      const modelSet = new Set(state.onboardRows.filter(r => r.source === 'linear-rsi').map(r => r.model));
      badge.className = 'pill good';
      badge.textContent = `Linear RSI · ${modelSet.size} 模型 / ${linearCount} 实测场景`;
    }

    async function loadLinearRsiCatalog(onLoaded) {
      updateRsiBadge();
      if (location.protocol === 'file:') {
        if (onLoaded) onLoaded();
        return;
      }
      try {
        const resp = await fetch('data/matmul-rsi-summary.json', { cache: 'no-cache' });
        if (!resp.ok) {
          if (onLoaded) onLoaded();
          return;
        }
        const data = await resp.json();
        state.matmulSummary = data;
        state.rsiStats = data.stats;

        if (catalog) {
          const mergedRsiRows = catalog.buildDrawerRows({
            a5LinearData: window.A5_LINEAR_DATA || [],
            a5LinearLabels: window.A5_LINEAR_LABELS || [],
            matmulSummary: data
          });
          state.onboardRows = state.onboardRows
            .filter(r => r.source !== 'linear-rsi' && r.source !== 'rsi-rounds' && r.source !== 'rsi-matmul')
            .concat(mergedRsiRows);
        }
        updateRsiBadge();
        if (onLoaded) onLoaded();
      } catch (_) {
        if (onLoaded) onLoaded();
      }
    }

    return {
      DATASETS,
      state,
      escHtml,
      getDS,
      getVerA,
      getVerB,
      fmtTime,
      fmtTick,
      toast,
      showTooltip,
      hideTooltip,
      resetSpanForSelection,
      populateSelectors,
      registerDataset,
      importRawFile,
      applyIncomingContext,
      buildDatasetFromDrilldown,
      saveCrossPageHandoff,
      navigateToPeer,
      loadLinearRsiCatalog,
      loadPr3MatmulData: loadLinearRsiCatalog
    };
  }

  return { createStore };
});
