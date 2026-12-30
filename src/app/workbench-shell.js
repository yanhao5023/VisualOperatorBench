(function (root, factory) {
  root.WorkbenchShell = factory(root.ArchProfiles);
})(typeof globalThis !== 'undefined' ? globalThis : window, function (ArchProfiles) {
  'use strict';

  /**
   * Shared Workbench Application Shell.
   * Centralizes reusable behavior shared identically between `pipeline-workbench.html`
   * and `core-workbench.html`:
   *   - Unified single-pass playback controller (play/pause, end-of-sweep stop, restart from 0, event stepping)
   *   - Shared command-bar bindings (operator/scenario, version A/B, swap, unit, reset, import, mapper modal)
   *   - Shared cross-page navigation handoff & keyboard shortcuts (Space, ArrowLeft, ArrowRight)
   *   - Shared host adapter factory
   *
   * Page-specific visualization views (`PipelineView` and `CoreView`) remain cleanly decoupled
   * inside `pipeline-page.js` and `core-page.js`.
   */

  function createPlaybackController(cfg) {
    const state = cfg.state;

    function updatePlayButtons() {
      const btn = document.getElementById(cfg.playBtnId);
      if (btn) btn.textContent = state.playing ? '⏸ 暂停' : '▶ 播放';
    }

    function togglePlay() {
      const span = Math.max(0.01, Number(cfg.getSpan()) || 1);
      if (!state.playing && state.playhead >= span - 1e-4) {
        state.playhead = 0;
      }
      state.playing = !state.playing;
      updatePlayButtons();
    }

    function advancePlayhead(dt, baseDurationSec, speedNorm) {
      if (!state.playing) return false;
      const span = Math.max(0.01, Number(cfg.getSpan()) || 1);
      const dur = Math.max(0.1, Number(baseDurationSec) || 32);
      const spd = Math.max(0.01, Number(speedNorm != null ? speedNorm : state.speed) || 0.25);
      state.playhead += dt * (span / dur) * spd;
      if (state.playhead >= span) {
        state.playhead = span;
        state.playing = false;
        updatePlayButtons();
        return true;
      }
      return false;
    }

    function stepEvent(dir) {
      const evs = cfg.getEvents() || [];
      if (!evs.length) return;
      let idx = evs.findIndex(e => e.startUs > state.playhead + 1e-4);
      if (dir > 0) {
        if (idx < 0) idx = 0;
      } else {
        idx = idx < 0 ? evs.length - 1 : Math.max(0, idx - 2);
      }
      const target = evs[idx];
      state.playhead = target.startUs + target.durUs * 0.25;
      state.selectedEvent = { track: cfg.getActiveTrack(), ev: target };
      if (cfg.onStepSelect) cfg.onStepSelect(target);
    }

    return {
      updatePlayButtons,
      togglePlay,
      advancePlayhead,
      stepEvent
    };
  }

  function createHost(store, extras) {
    return Object.assign({
      state: store.state,
      getDS: store.getDS,
      getVerA: store.getVerA,
      getVerB: store.getVerB,
      fmtTime: store.fmtTime,
      fmtTick: store.fmtTick,
      fmtSubcore: ArchProfiles.fmtSubcore,
      toast: store.toast,
      showTooltip: store.showTooltip,
      hideTooltip: store.hideTooltip
    }, extras || {});
  }

  function bindCommonControls(cfg) {
    const { store, playback, mapperModal } = cfg;
    const state = store.state;

    // Peer workbench navigation buttons
    for (const btnId of (cfg.peerBtnIds || [])) {
      const el = document.getElementById(btnId);
      if (el) el.onclick = () => store.navigateToPeer(cfg.peerPage);
    }

    // Operator / Scenario selector
    const opSel = document.getElementById('opSelect');
    if (opSel) {
      opSel.onchange = (e) => {
        state.opId = e.target.value;
        const ds = store.getDS();
        const vKeys = Object.keys(ds.versions);
        state.verA = ds.defaultBase || vKeys[0];
        state.verB = ds.defaultCand || vKeys[vKeys.length - 1];
        store.populateSelectors();
        store.resetSpanForSelection(false);
        if (cfg.onDatasetChange) cfg.onDatasetChange(ds);
      };
    }

    // Version A / B & swap
    const verASel = document.getElementById('verASelect');
    if (verASel) {
      verASel.onchange = (e) => {
        state.verA = e.target.value;
        store.resetSpanForSelection(false);
        if (cfg.onVersionChange) cfg.onVersionChange('A');
      };
    }
    const verBSel = document.getElementById('verBSelect');
    if (verBSel) {
      verBSel.onchange = (e) => {
        state.verB = e.target.value;
        store.resetSpanForSelection(false);
        if (cfg.onVersionChange) cfg.onVersionChange('B');
      };
    }
    const swapBtn = document.getElementById('swapBtn');
    if (swapBtn) {
      swapBtn.onclick = () => {
        const tmp = state.verA;
        state.verA = state.verB;
        state.verB = tmp;
        store.populateSelectors();
        if (cfg.onSwap) cfg.onSwap();
        else if (cfg.onVersionChange) cfg.onVersionChange('swap');
      };
    }

    // Time unit & Reset & Context banner close
    const unitSel = document.getElementById('unitSelect');
    if (unitSel) {
      unitSel.onchange = (e) => {
        state.timeUnit = e.target.value;
        if (cfg.onUnitChange) cfg.onUnitChange(state.timeUnit);
      };
    }
    const resetBtn = document.getElementById('resetBtn');
    if (resetBtn) {
      resetBtn.onclick = () => {
        store.resetSpanForSelection(false);
        if (cfg.onReset) cfg.onReset();
        store.toast('视图已重置');
      };
    }
    const ctxClearBtn = document.getElementById('ctxClearBtn');
    if (ctxClearBtn) {
      ctxClearBtn.onclick = () => {
        const banner = document.getElementById('caseContextBanner');
        if (banner) banner.hidden = true;
      };
    }

    // Playback transport controls
    const playEl = document.getElementById(cfg.playBtnId);
    if (playEl) playEl.onclick = playback.togglePlay;

    const homeEl = document.getElementById(cfg.homeBtnId);
    if (homeEl) {
      homeEl.onclick = () => {
        state.playhead = 0;
        if (cfg.onRenderFrame) cfg.onRenderFrame();
      };
    }
    const prevEl = document.getElementById(cfg.prevBtnId);
    if (prevEl) prevEl.onclick = () => playback.stepEvent(-1);
    const nextEl = document.getElementById(cfg.nextBtnId);
    if (nextEl) nextEl.onclick = () => playback.stepEvent(1);

    const speedSel = document.getElementById(cfg.speedSelectId);
    if (speedSel) {
      const parsed = Number(speedSel.value);
      if (Number.isFinite(parsed) && parsed > 0) state.speed = parsed;
      speedSel.onchange = (e) => { state.speed = Number(e.target.value) || 0.25; };
    }

    // Mapper modal & raw file import
    const openMapperBtn = document.getElementById('openMapperBtn');
    if (openMapperBtn && mapperModal) openMapperBtn.onclick = () => mapperModal.open();
    const importBtn = document.getElementById('importBtn');
    const importInput = document.getElementById('importInput');
    if (importBtn && importInput) {
      importBtn.onclick = () => importInput.click();
      importInput.onchange = (e) => {
        const f = e.target.files?.[0];
        if (f) store.importRawFile(f, cfg.onDatasetActivated);
        e.target.value = '';
      };
    }

    // Unified keyboard shortcuts & window resize
    window.addEventListener('keydown', (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (document.getElementById('mapperDialog')?.open) return;
      if (e.code === 'Space') { e.preventDefault(); playback.togglePlay(); }
      else if (e.code === 'ArrowRight') { e.preventDefault(); playback.stepEvent(1); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); playback.stepEvent(-1); }
    });
    if (cfg.onResize) {
      window.addEventListener('resize', cfg.onResize);
    }
  }

  return {
    createPlaybackController,
    createHost,
    bindCommonControls
  };
});
