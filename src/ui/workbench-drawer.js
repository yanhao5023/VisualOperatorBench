(function (root, factory) {
  root.WorkbenchDrawer = factory(root.AscendCMapper, root.OperatorCatalog);
})(typeof globalThis !== 'undefined' ? globalThis : window, function (AscendCMapper, OperatorCatalog) {
  'use strict';

  function create(store, onDatasetActivated) {
    const drawerEl = document.getElementById('drawer');
    if (!drawerEl) return { render() {} };

    let open = false;
    let activeTab = 'all';
    let search = '';
    let sort = { col: 'measuredUs', dir: 1 };

    function render() {
      const q = search.trim().toLowerCase();
      let rows = store.state.onboardRows.filter(r => {
        if (activeTab !== 'all' && r.source !== activeTab) return false;
        if (!q) return true;
        return [r.model, r.version, r.shape, r.kernel, r.sourceLabel, r.operator, r.scene, r.sourceRecordId, r.localShapeId]
          .join(' ').toLowerCase().includes(q);
      });

      const { col, dir } = sort;
      rows.sort((a, b) => {
        const av = a[col], bv = b[col];
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
        return String(av).localeCompare(String(bv)) * dir;
      });

      const linearCount = store.state.onboardRows.filter(r => r.source === 'linear-rsi').length;
      const kpis = document.getElementById('drawerKpis');
      if (kpis) {
        kpis.innerHTML = `
          <span><b>${rows.length}</b>当前条数</span>
          <span><b>${linearCount}</b>Linear / MatMul RSI</span>
          <span><b>${store.state.onboardRows.length}</b>实测库总条数</span>
        `;
      }

      const tbody = document.getElementById('onboardTbody');
      if (!tbody) return;
      tbody.innerHTML = rows.map((r, idx) => {
        const canInspect = r.measuredUs != null && r.measuredUs > 0;
        const gainStr = r.gainPct != null
          ? `<span style="color:${r.gainPct >= 0 ? '#16a34a' : '#dc2626'};font-weight:700">${r.gainPct >= 0 ? '+' : ''}${r.gainPct.toFixed(2)}%</span>`
          : (r.achievementPct != null ? `<span style="color:${r.achievementPct >= 70 ? '#16a34a' : '#d97706'};font-weight:700">${r.achievementPct.toFixed(1)}%</span>` : '—');
        const pillCls = r.source === 'linear-rsi' ? 'good' : (r.source === 'rsi-rounds' ? 'warn' : 'info');
        return `
          <tr>
            <td><span class="pill ${pillCls}">${store.escHtml(r.sourceLabel)}</span></td>
            <td><b>${store.escHtml(r.model)}</b>${r.operator ? ` <small style="color:var(--wb-muted)">${store.escHtml(r.operator)}</small>` : ''}</td>
            <td>${store.escHtml(r.version)}</td>
            <td class="mono">${store.escHtml(r.shape)}</td>
            <td>${store.escHtml(r.dtype)}</td>
            <td class="num"><b>${r.measuredUs == null ? '—' : r.measuredUs.toFixed(3)}</b></td>
            <td class="num">${r.theoreticalUs == null ? '—' : r.theoreticalUs.toFixed(3)}</td>
            <td class="num">${gainStr}</td>
            <td class="num">${r.mfuPct == null ? '—' : r.mfuPct.toFixed(1) + '%'}</td>
            <td class="num">${r.mbuPct == null ? '—' : r.mbuPct.toFixed(1) + '%'}</td>
            <td class="num">${r.blockNum == null ? '—' : r.blockNum}</td>
            <td class="mono" style="color:var(--wb-muted);max-width:240px;overflow:hidden;text-overflow:ellipsis" title="${store.escHtml(r.kernel)}">${store.escHtml(r.kernel)}</td>
            <td>${canInspect ? `<button class="btn-mini arch-jump-btn" data-inspect-row="${idx}">载入分析 ↗</button>` : '<span style="color:var(--wb-dim);font-size:11px">迭代轮次摘要</span>'}</td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('[data-inspect-row]').forEach(btn => {
        btn.onclick = () => {
          const r = rows[Number(btn.dataset.inspectRow)];
          if (!r) return;
          if (r.source === 'real-sparse' && store.DATASETS.sparse_mla_125) {
            store.state.opId = 'sparse_mla_125';
            store.populateSelectors();
            store.resetSpanForSelection(false);
            if (onDatasetActivated) onDatasetActivated();
          } else {
            const { synth } = store.buildDatasetFromDrilldown({
              opName: r.operator || r.model || 'Linear',
              model: r.model,
              scene: r.scene || r.operator,
              phase: r.phase || '',
              caseId: r.sourceRecordId || r.localShapeId || r.version,
              linearCaseId: r.linearCaseId || '',
              shape: r.shape,
              dtype: r.dtype,
              measuredUs: r.measuredUs,
              nativeUs: r.theoreticalUs || 0,
              kernel: r.kernel,
              pmu: {
                aic_mac: r.aicMacRatio != null ? r.aicMacRatio : undefined,
                aic_mte2: r.aicMte2Ratio != null ? r.aicMte2Ratio : undefined,
                aic_mte1: r.aicMte1Ratio != null ? r.aicMte1Ratio : undefined,
                aic_fixpipe: r.aicFixpRatio != null ? r.aicFixpRatio : undefined,
                aiv_vec: r.aivVecRatio != null ? r.aivVecRatio : undefined,
                blk: r.blockNum || 28,
                aic_l2_r_pct: r.l2ReadHitPct || 62
              }
            });
            store.registerDataset(synth, true, onDatasetActivated);
          }
          open = false;
          drawerEl.classList.remove('open');
          store.toast(`已载入场景: ${r.model} · ${r.operator || ''} (${r.shape})`);
        };
      });
    }

    document.getElementById('drawerHandle')?.addEventListener('click', () => {
      open = !open;
      drawerEl.classList.toggle('open', open);
    });
    document.querySelectorAll('#drawerTabSeg button').forEach(b => {
      b.onclick = () => {
        activeTab = b.dataset.tab;
        document.querySelectorAll('#drawerTabSeg button').forEach(x => x.classList.toggle('active', x === b));
        render();
      };
    });
    document.getElementById('drawerSearch')?.addEventListener('input', (e) => {
      search = e.target.value;
      render();
    });
    document.querySelectorAll('#onboardTable thead th[data-col]').forEach(th => {
      th.onclick = () => {
        const col = th.dataset.col;
        sort = sort.col === col ? { col, dir: -sort.dir } : { col, dir: 1 };
        render();
      };
    });

    return { render };
  }

  return { create };
});
