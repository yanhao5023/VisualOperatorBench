(() => {
  'use strict';

  const store = WorkbenchStore.createStore({ pageKind: 'pipeline' });
  const state = store.state;
  state.speed = 0.25;

  function syncZoomSlider() {
    const slider = document.getElementById('zoomSlider');
    if (!slider) return;
    const z = state.totalSpan / Math.max(0.001, state.viewEnd - state.viewStart);
    const val = Math.round((Math.log(Math.max(1, z)) / Math.log(32)) * 1000);
    slider.value = String(Math.max(0, Math.min(1000, val)));
  }

  function fitTightSpan(preservePlayhead) {
    const tight = pipelineView.computeTightSpan();
    state.totalSpan = tight;
    state.viewStart = 0;
    state.viewEnd = tight;
    if (!preservePlayhead || state.playhead > tight || state.playhead < 0) {
      state.playhead = Math.min(tight * 0.35, Math.max(0, state.playhead));
    }
    syncZoomSlider();
  }

  function zoomAround(ratio, factor) {
    const span = state.viewEnd - state.viewStart;
    const newSpan = Math.max(state.totalSpan / 32, Math.min(state.totalSpan, span * factor));
    const anchor = state.viewStart + ratio * span;
    let ns = anchor - ratio * newSpan;
    ns = Math.max(0, Math.min(state.totalSpan - newSpan, ns));
    state.viewStart = ns;
    state.viewEnd = ns + newSpan;
    syncZoomSlider();
    pipelineView.renderFrame();
  }

  function selectCore(coreId) {
    state.selectedCore = Math.max(0, Math.min(31, Number(coreId || 0)));
    state.rangeSelection = null;
    fitTightSpan(true);
    pipelineView.renderStructure();
    store.toast(`已切换至 AI Core #${state.selectedCore}`);
  }

  let playback;
  const host = WorkbenchShell.createHost(store, {
    zoomAround,
    selectCore,
    openCorePage: () => store.navigateToPeer('core-workbench.html'),
    registerDataset: (ds, activate) => store.registerDataset(ds, activate, () => { fitTightSpan(false); pipelineView.renderStructure(); }),
    renderStructure: () => { pipelineView.renderStructure(); playback.updatePlayButtons(); },
    renderFrame: () => pipelineView.renderFrame(),
    renderAll: () => { pipelineView.renderStructure(); playback.updatePlayButtons(); }
  });

  const pipelineView = PipelineView.create(host);
  const mapperModal = MapperModal.create(host);
  const drawer = WorkbenchDrawer.create(store, () => { fitTightSpan(false); pipelineView.renderStructure(); });

  playback = WorkbenchShell.createPlaybackController({
    state,
    playBtnId: 'playBtn',
    getSpan: () => Math.max(0.01, state.totalSpan),
    getEvents: () => {
      const rawVer = state.pipeActiveVer === 'A' ? store.getVerA() : store.getVerB();
      return PipelineIR.projectCoreVersion(rawVer, state.selectedCore, state.coreCount).events;
    },
    getActiveTrack: () => state.pipeActiveVer,
    onStepSelect: () => pipelineView.renderStructure()
  });

  function bindPipelineSpecificEvents() {
    document.getElementById('inspectInCoreBtn').onclick = () => {
      if (state.selectedEvent) {
        state.playhead = state.selectedEvent.ev.startUs + state.selectedEvent.ev.durUs * 0.3;
        state.coreVer = state.selectedEvent.track;
      }
      store.navigateToPeer('core-workbench.html');
    };

    document.getElementById('focusCriticalCoreBtn').onclick = () => {
      const ver = state.pipeActiveVer === 'A' ? store.getVerA() : store.getVerB();
      const an = PipelineIR.analyzeVersion(ver, { coreCount: state.coreCount });
      if (an.cores.criticalCoreId >= 0) selectCore(an.cores.criticalCoreId);
    };

    document.getElementById('coreSelect').onchange = (e) => {
      state.coreCount = Number(e.target.value);
      fitTightSpan(true);
      pipelineView.renderStructure();
    };
    document.getElementById('pipeClearRangeBtn').onclick = () => {
      state.rangeSelection = null;
      pipelineView.renderStructure();
    };

    document.querySelectorAll('#pipeVerSeg button').forEach(b => {
      b.onclick = () => {
        const v = b.dataset.v;
        document.querySelectorAll('#pipeVerSeg button').forEach(x => x.classList.toggle('active', x === b));
        if (v === 'diff') {
          pipelineView.setCoreViewMode('diff');
          pipelineView.setAlertVerOverride('AB');
        } else {
          state.pipeActiveVer = v;
          pipelineView.setAlertVerOverride(null);
          pipelineView.setCoreViewMode(v);
          fitTightSpan(true);
          pipelineView.renderStructure();
        }
      };
    });
    document.querySelectorAll('#alertVerSeg button').forEach(b => {
      b.onclick = () => {
        const v = b.dataset.v;
        if (v === 'AB') {
          pipelineView.setAlertVerOverride('AB');
        } else {
          state.pipeActiveVer = v;
          pipelineView.setAlertVerOverride(v);
          document.querySelectorAll('#pipeVerSeg button').forEach(x => x.classList.toggle('active', x.dataset.v === v));
          pipelineView.setCoreViewMode(v);
          fitTightSpan(true);
          pipelineView.renderStructure();
        }
      };
    });
    document.querySelectorAll('#pipeCompareSeg button').forEach(b => {
      b.onclick = () => {
        state.pipeCompareMode = b.dataset.cmp === '1';
        document.querySelectorAll('#pipeCompareSeg button').forEach(x => x.classList.toggle('active', x === b));
        pipelineView.setAlertVerOverride(null);
        fitTightSpan(true);
        pipelineView.renderStructure();
      };
    });
    document.querySelectorAll('#ratioModeSeg button').forEach(b => {
      b.onclick = () => {
        state.ratioMode = b.dataset.mode;
        document.querySelectorAll('#ratioModeSeg button').forEach(x => x.classList.toggle('active', x === b));
        pipelineView.renderStructure();
      };
    });

    document.getElementById('zoomInBtn').onclick = () => zoomAround(0.5, 0.72);
    document.getElementById('zoomOutBtn').onclick = () => zoomAround(0.5, 1.38);
    document.getElementById('fitBtn').onclick = () => { fitTightSpan(true); pipelineView.renderFrame(); };
    document.getElementById('zoomSlider').oninput = (e) => {
      const z = Math.pow(32, Number(e.target.value) / 1000);
      const newSpan = state.totalSpan / z;
      const mid = (state.viewStart + state.viewEnd) / 2;
      const ns = Math.max(0, Math.min(state.totalSpan - newSpan, mid - newSpan / 2));
      state.viewStart = ns;
      state.viewEnd = ns + newSpan;
      pipelineView.renderFrame();
    };
    document.getElementById('pipeRangeModeBtn').onclick = (e) => {
      state.rangeSelectMode = !state.rangeSelectMode;
      e.target.classList.toggle('active', state.rangeSelectMode);
      store.toast(state.rangeSelectMode ? '在泳道上拖拽框选区间，松手后重算统计' : '已退出框选模式');
    };
  }

  // Zero-jitter 60fps Canvas-only animation loop (calm default pace: ~32s full sweep at 1x)
  let lastTs = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    state.animPhase += dt * 0.75;
    playback.advancePlayhead(dt, 32, state.speed);
    pipelineView.renderFrame();
    requestAnimationFrame(tick);
  }

  const preserved = store.applyIncomingContext();
  store.populateSelectors();
  store.resetSpanForSelection(preserved);
  fitTightSpan(preserved);

  WorkbenchShell.bindCommonControls({
    store,
    playback,
    mapperModal,
    peerPage: 'core-workbench.html',
    peerBtnIds: ['navToCoreBtn', 'jumpToCoreFromSimple'],
    playBtnId: 'playBtn',
    homeBtnId: 'homeBtn',
    prevBtnId: 'prevEvtBtn',
    nextBtnId: 'nextEvtBtn',
    speedSelectId: 'speedSelect',
    onDatasetChange: () => { fitTightSpan(false); pipelineView.renderStructure(); },
    onVersionChange: () => { fitTightSpan(false); pipelineView.renderStructure(); },
    onSwap: () => { fitTightSpan(true); pipelineView.renderStructure(); },
    onUnitChange: () => pipelineView.renderStructure(),
    onReset: () => { fitTightSpan(false); pipelineView.renderStructure(); },
    onRenderFrame: () => pipelineView.renderFrame(),
    onDatasetActivated: () => { fitTightSpan(false); pipelineView.renderStructure(); },
    onResize: () => pipelineView.renderStructure()
  });
  bindPipelineSpecificEvents();

  pipelineView.renderStructure();
  drawer.render();
  store.loadLinearRsiCatalog(() => {
    store.populateSelectors();
    drawer.render();
  });
  requestAnimationFrame(tick);
})();
