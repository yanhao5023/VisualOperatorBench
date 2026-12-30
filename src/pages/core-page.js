(() => {
  'use strict';

  const store = WorkbenchStore.createStore({ pageKind: 'core' });
  const state = store.state;
  // Disable scalar/SSBuf overlay on Core Workbench for clean datapath-focused view
  state.coreLayers.scalar_sync = false;

  function getActiveVerSpan() {
    const ver = state.coreVer === 'A' ? store.getVerA() : store.getVerB();
    let maxEnd = 0;
    for (const ev of (ver?.events || [])) {
      const end = ev.startUs + ev.durUs;
      if (end > maxEnd) maxEnd = end;
    }
    return Math.max(0.01, maxEnd || ver?.traceSpanUs || state.totalSpan || 1);
  }

  function jumpToNextStall() {
    const ver = state.coreVer === 'A' ? store.getVerA() : store.getVerB();
    const stalls = ver.events.filter(e => e.stallCycles > 0);
    if (!stalls.length) {
      store.toast('当前流水未检测到显式同步阻塞事件');
      return;
    }
    const next = stalls.find(e => e.startUs > state.playhead + 1e-3) || stalls[0];
    state.playhead = next.startUs + next.durUs * 0.15;
    state.selectedEvent = { track: state.coreVer, ev: next };
    store.toast(`已跳转至阻塞点: ${ArchProfiles.fmtSubcore(next.subcore)}·${next.opcode} (${next.stallCycles} cyc)`);
    coreView.renderFrame();
  }

  let playback;
  const host = WorkbenchShell.createHost(store, {
    registerDataset: (ds, activate) => store.registerDataset(ds, activate, () => { coreView.invalidateCode(); coreView.renderStructure(); }),
    renderStructure: () => { coreView.renderStructure(); playback.updatePlayButtons(); },
    renderFrame: () => coreView.renderFrame(),
    renderAll: () => { coreView.renderStructure(); playback.updatePlayButtons(); }
  });

  const coreView = CoreView.create(host);
  const mapperModal = MapperModal.create(host);
  const drawer = WorkbenchDrawer.create(store, () => { coreView.invalidateCode(); coreView.renderStructure(); });

  playback = WorkbenchShell.createPlaybackController({
    state,
    playBtnId: 'corePlayBtn',
    getSpan: getActiveVerSpan,
    getEvents: () => (state.coreVer === 'A' ? store.getVerA() : store.getVerB()).events,
    getActiveTrack: () => state.coreVer,
    onStepSelect: () => coreView.renderFrame()
  });

  function bindCoreSpecificEvents() {
    document.querySelectorAll('#coreLayerToggles input[data-layer]').forEach(inp => {
      inp.onchange = () => {
        state.coreLayers[inp.dataset.layer] = inp.checked;
        inp.closest('.layer-chip')?.classList.toggle('active', inp.checked);
        coreView.renderFrame();
      };
    });
    document.querySelectorAll('#coreModeSeg button').forEach(b => {
      b.onclick = () => {
        state.coreViewMode = b.dataset.mode;
        document.querySelectorAll('#coreModeSeg button').forEach(x => x.classList.toggle('active', x === b));
        coreView.renderFrame();
      };
    });
    document.querySelectorAll('#coreVerSeg button').forEach(b => {
      b.onclick = () => {
        state.coreVer = b.dataset.v;
        document.querySelectorAll('#coreVerSeg button').forEach(x => x.classList.toggle('active', x === b));
        coreView.invalidateCode();
        coreView.renderStructure();
      };
    });

    document.getElementById('coreStepBackBtn').onclick = () => {
      const f = store.getVerB().freqGhz || 1.65;
      state.playhead = Math.max(0, state.playhead - 50 / (f * 1000));
      coreView.renderFrame();
    };
    document.getElementById('coreStepFwdBtn').onclick = () => {
      const f = store.getVerB().freqGhz || 1.65;
      state.playhead = Math.min(getActiveVerSpan(), state.playhead + 50 / (f * 1000));
      coreView.renderFrame();
    };
    document.getElementById('coreNextStallBtn').onclick = jumpToNextStall;
  }

  // Zero-jitter 60fps Canvas-only animation loop with event-density-aware slow-motion pacing
  let lastTs = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    const speedNorm = Math.max(0.02, Number(state.speed || 0.25));
    state.animPhase += dt * (0.35 + 0.85 * Math.min(1.5, speedNorm));
    if (state.playing) {
      const ver = state.coreVer === 'A' ? store.getVerA() : store.getVerB();
      const evCount = Math.max(1, (ver && ver.events ? ver.events.length : 20));
      const baseDurationSec = Math.max(36, Math.min(240, evCount * 0.65));
      playback.advancePlayhead(dt, baseDurationSec, speedNorm);
    }
    coreView.renderFrame();
    requestAnimationFrame(tick);
  }

  const preserved = store.applyIncomingContext();
  store.populateSelectors();
  store.resetSpanForSelection(preserved);

  WorkbenchShell.bindCommonControls({
    store,
    playback,
    mapperModal,
    peerPage: 'pipeline-workbench.html',
    peerBtnIds: ['navToPipelineBtn'],
    playBtnId: 'corePlayBtn',
    homeBtnId: 'coreHomeBtn',
    prevBtnId: 'corePrevBtn',
    nextBtnId: 'coreNextBtn',
    speedSelectId: 'coreSpeedSelect',
    onDatasetChange: () => { coreView.invalidateCode(); coreView.renderStructure(); },
    onVersionChange: () => { coreView.invalidateCode(); coreView.renderStructure(); },
    onSwap: () => { coreView.invalidateCode(); coreView.renderStructure(); },
    onUnitChange: () => coreView.renderFrame(),
    onReset: () => { coreView.invalidateCode(); coreView.renderStructure(); },
    onRenderFrame: () => coreView.renderFrame(),
    onDatasetActivated: () => { coreView.invalidateCode(); coreView.renderStructure(); },
    onResize: () => coreView.renderFrame()
  });
  bindCoreSpecificEvents();

  coreView.renderStructure();
  drawer.render();
  store.loadLinearRsiCatalog(() => {
    store.populateSelectors();
    drawer.render();
  });
  requestAnimationFrame(tick);
})();
