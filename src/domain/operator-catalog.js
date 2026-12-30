(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.OperatorCatalog = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  /**
   * Unified Operator × Model × Scenario Catalog.
   * Maps A5 Linear / MatMulV3 RSI iterative optimization datasets onto real model & operator scenes
   * (e.g., GLM-5.1 MoE 共享专家, Qwen3.5-35B Attention 输出投影 / MoE 共享专家,
   *  DSV4.1-Flash Indexer 权重投影 / Engram 门控投影 / 融合 MLA Prolog, Kimi-K3 KDA F)
   * without exposing internal PR numbers or orphan test case IDs.
   */

  const RULE_SCENE_MAP = {
    T0458: {
      model: 'GLM-5.1', models: ['glm-5.1', 'glm-5.2', 'glm-5.3'],
      operator: 'MoE 共享专家', scene: 'MoE 共享专家 (K=128, N=6144)',
      opFamily: 'Linear', category: 'MoE', phaseHint: 'Decode / Prefill'
    },
    T0459: {
      model: 'GLM-5.1', models: ['glm-5.1', 'glm-5.2', 'glm-5.3'],
      operator: 'MoE 共享专家', scene: 'MoE 共享专家 (K=256, N=6144)',
      opFamily: 'Linear', category: 'MoE', phaseHint: 'Decode / Prefill'
    },
    T0562: {
      model: 'Qwen3.5-35B', models: ['qwen3.5-35b-a3b', 'qwen3.6-35b-a3b'],
      operator: 'Attention 输出投影', scene: 'Attention 输出投影 (K=256, N=2048)',
      opFamily: 'Linear', category: 'GEMM', phaseHint: 'Decode / Prefill'
    },
    T0577: {
      model: 'Qwen3.5-35B', models: ['qwen3.5-35b-a3b', 'qwen3.6-35b-a3b'],
      operator: 'MoE 共享专家', scene: 'MoE 共享专家 (K=128, N=2048)',
      opFamily: 'Linear', category: 'MoE', phaseHint: 'Decode / Prefill'
    },
    T0578: {
      model: 'Qwen3.5-35B', models: ['qwen3.5-35b-a3b', 'qwen3.6-35b-a3b'],
      operator: 'MoE 共享专家', scene: 'MoE 共享专家 (K=32, N=2048)',
      opFamily: 'Linear', category: 'MoE', phaseHint: 'Decode / Prefill'
    },
    T0579: {
      model: 'Qwen3.5-35B', models: ['qwen3.5-35b-a3b', 'qwen3.6-35b-a3b'],
      operator: 'MoE 共享专家', scene: 'MoE 共享专家 (K=64, N=2048)',
      opFamily: 'Linear', category: 'MoE', phaseHint: 'Decode / Prefill'
    },
    T0507: {
      model: 'Kimi-K3', models: ['kimi-k3', 'kimi-k3.1-pro'],
      operator: 'KDA F 投影', scene: 'KDA F 域外留出 (K=128, N=12288)',
      opFamily: 'Linear', category: 'GEMM', phaseHint: 'Decode / Prefill'
    },
    'D-R27': {
      model: 'DSV4.1-Flash', models: ['DSV4.1-Flash'],
      operator: 'Indexer 权重投影', scene: 'Attention/MLA Indexer 权重投影',
      opFamily: 'MatMulV3', category: 'GEMM', phaseHint: 'Decode'
    },
    'P-R27': {
      model: 'DSV4.1-Flash', models: ['DSV4.1-Flash'],
      operator: 'Indexer 权重投影', scene: 'Attention/MLA Indexer 权重投影',
      opFamily: 'MatMulV3', category: 'GEMM', phaseHint: 'Prefill'
    },
    'D-R50': {
      model: 'DSV4.1-Flash', models: ['DSV4.1-Flash'],
      operator: 'Engram 门控投影', scene: 'Engram 门投影与残差门控注入',
      opFamily: 'MatMulV3', category: 'GEMM', phaseHint: 'Decode'
    },
    'P-R50': {
      model: 'DSV4.1-Flash', models: ['DSV4.1-Flash'],
      operator: 'Engram 门控投影', scene: 'Engram 门投影与残差门控注入',
      opFamily: 'MatMulV3', category: 'GEMM', phaseHint: 'Prefill'
    },
    'D-R16': {
      model: 'DSV4.1-Flash', models: ['DSV4.1-Flash'],
      operator: '融合 MLA Prolog', scene: 'Attention/MLA 融合 MLA Prolog',
      opFamily: 'MatMulV3', category: 'Attention', phaseHint: 'Decode'
    },
    'P-R16': {
      model: 'DSV4.1-Flash', models: ['DSV4.1-Flash'],
      operator: '融合 MLA Prolog', scene: 'Attention/MLA 融合 MLA Prolog',
      opFamily: 'MatMulV3', category: 'Attention', phaseHint: 'Prefill'
    }
  };

  // Fallback mapping by (K, N) when only shape is supplied
  const KN_SCENE_MAP = {
    '128x6144':  RULE_SCENE_MAP.T0458,
    '256x6144':  RULE_SCENE_MAP.T0459,
    '256x2048':  RULE_SCENE_MAP.T0562,
    '128x2048':  RULE_SCENE_MAP.T0577,
    '32x2048':   RULE_SCENE_MAP.T0578,
    '64x2048':   RULE_SCENE_MAP.T0579,
    '128x12288': RULE_SCENE_MAP.T0507,
    '5120x32':   RULE_SCENE_MAP['D-R27'],
    '5120x5120': RULE_SCENE_MAP['P-R50'],
    '5120x1280': RULE_SCENE_MAP['D-R16']
  };

  function parseShapeMKN(shapeStr) {
    if (!shapeStr) return null;
    if (typeof shapeStr === 'object' && Number.isFinite(shapeStr.M) && Number.isFinite(shapeStr.K) && Number.isFinite(shapeStr.N)) {
      return { M: Number(shapeStr.M), K: Number(shapeStr.K), N: Number(shapeStr.N) };
    }
    const s = String(shapeStr);
    const mNamed = s.match(/M\s*=\s*(\d+)[^0-9]+K\s*=\s*(\d+)[^0-9]+N\s*=\s*(\d+)/i);
    if (mNamed) return { M: Number(mNamed[1]), K: Number(mNamed[2]), N: Number(mNamed[3]) };
    const mMul = s.match(/(\d+)\s*[×xX*]\s*(\d+)\s*[×xX*]\s*(\d+)/);
    if (mMul) return { M: Number(mMul[1]), K: Number(mMul[2]), N: Number(mMul[3]) };
    return null;
  }

  function extractRuleKey(caseId, rule) {
    if (rule && RULE_SCENE_MAP[rule]) return rule;
    const raw = String(caseId || '');
    const mT = raw.match(/\b(T\d{4})\b/i);
    if (mT && RULE_SCENE_MAP[mT[1].toUpperCase()]) return mT[1].toUpperCase();
    const mR = raw.match(/\b([DP]-R\d+)\b/i);
    if (mR && RULE_SCENE_MAP[mR[1].toUpperCase()]) return mR[1].toUpperCase();
    return '';
  }

  function resolveCaseMeta(info) {
    const p = info || {};
    const ruleKey = extractRuleKey(p.caseId, p.rule);
    const parsed = parseShapeMKN(p.shape);
    const knKey = parsed ? `${parsed.K}x${parsed.N}` : '';
    const mapped = (ruleKey && RULE_SCENE_MAP[ruleKey]) || (knKey && KN_SCENE_MAP[knKey]) || null;

    const model = p.model || (mapped ? mapped.model : '');
    const operator = p.operator || p.op || (mapped ? mapped.operator : 'Linear / MatMul');
    const scene = p.scene || (mapped ? mapped.scene : operator);
    const opFamily = mapped ? mapped.opFamily : (/matmul|gemm|linear|投影|共享专家/i.test(operator) ? 'Linear' : operator);
    const phase = p.phase || (parsed ? (parsed.M <= 768 ? 'Decode' : 'Prefill') : (mapped ? mapped.phaseHint : ''));

    return {
      ruleKey: ruleKey || (mapped ? '' : ''),
      model: model || 'Ascend 950DT',
      models: mapped ? mapped.models : (model ? [model] : []),
      operator,
      scene,
      opFamily,
      category: mapped ? mapped.category : 'GEMM',
      phase,
      shapeMKN: parsed
    };
  }

  /**
   * Look up real RSI iterative optimization measurements for any caseId or (M, K, N) shape
   * across both A5 Linear RSI data (`window.A5_LINEAR_DATA`) and MatMulV3 RSI summary JSON.
   */
  function lookupRsiMeasurements(query) {
    const q = query || {};
    const a5Data = q.a5LinearData || (typeof window !== 'undefined' ? window.A5_LINEAR_DATA : null) || [];
    const a5Labels = q.a5LinearLabels || (typeof window !== 'undefined' ? window.A5_LINEAR_LABELS : null) || [];
    const matmulSummary = q.matmulSummary || null;
    const caseId = String(q.caseId || '').trim();
    const parsed = parseShapeMKN(q.shape);

    // 1. Exact match in A5 Linear RSI measurements (by caseId or M×K×N)
    let matchedA5 = [];
    if (a5Data.length) {
      if (caseId) {
        matchedA5 = a5Data.filter(r => r.case && r.case.toLowerCase() === caseId.toLowerCase());
      }
      if (!matchedA5.length && parsed) {
        matchedA5 = a5Data.filter(r => r.m === parsed.M && r.k === parsed.K && r.n === parsed.N);
      }
    }
    if (matchedA5.length) {
      const sorted = matchedA5.slice().sort((a, b) => a.round - b.round);
      const latest = sorted[sorted.length - 1];
      const meta = resolveCaseMeta({ caseId: latest.case, shape: { M: latest.m, K: latest.k, N: latest.n } });
      const rounds = sorted.map(r => ({
        round: r.round,
        label: `R${r.round} ${a5Labels[r.round - 1] || ''}`.trim(),
        shortLabel: `R${r.round}`,
        nativeUs: r.native,
        customUs: r.custom,
        gainPct: r.gain,
        exact: Boolean(r.exact)
      }));
      return {
        source: 'linear-rsi',
        caseId: latest.case,
        meta,
        shape: `${latest.m}×${latest.k}×${latest.n}`,
        shapeMKN: { M: latest.m, K: latest.k, N: latest.n },
        dtype: 'BF16',
        nativeUs: latest.native,
        measuredUs: latest.custom,
        gainPct: latest.gain,
        latestRound: latest.round,
        latestRoundLabel: a5Labels[latest.round - 1] || `R${latest.round}`,
        role: latest.role,
        rounds
      };
    }

    // 2. Match in MatMulV3 RSI summary JSON (by record ID, local_shape_id, or M×K×N)
    const mappings = (matmulSummary && matmulSummary.mappings) || [];
    if (mappings.length) {
      const match = mappings.find(m =>
        m.operator && (
          (caseId && (m.source_record_id === caseId || m.local_shape_id === caseId || caseId.includes(m.source_record_id))) ||
          (parsed && m.shape && m.shape.M === parsed.M && m.shape.K === parsed.K && m.shape.N === parsed.N)
        )
      );
      if (match) {
        const s = match.shape;
        const meta = resolveCaseMeta({
          caseId: match.source_record_id,
          rule: match.source_rule,
          scene: match.source_scene,
          phase: match.source_phase,
          shape: s
        });
        return {
          source: 'matmul-rsi',
          caseId: match.source_record_id,
          localShapeId: match.local_shape_id,
          meta,
          shape: `${s.M}×${s.K}×${s.N}`,
          shapeMKN: s,
          dtype: s.dtype || 'BF16',
          nativeUs: match.operator.native_us,
          measuredUs: match.operator.current_us,
          gainPct: match.operator.gain_pct,
          kernel: match.kernel,
          latestRound: 10,
          latestRoundLabel: 'v10.01',
          rounds: [{
            round: 10,
            label: 'RSI v10.01 (尾波 B 缓存旁路)',
            shortLabel: 'v10.01',
            nativeUs: match.operator.native_us,
            customUs: match.operator.current_us,
            gainPct: match.operator.gain_pct,
            exact: true
          }]
        };
      }
    }

    return null;
  }

  /**
   * Build curated built-in Linear / MatMul scenario configs from real measured A5 Linear RSI
   * and MatMulV3 isolated-segment RSI data, cleanly organized as Model × Operator × Scenario.
   */
  function buildFeaturedLinearScenarios(opts) {
    const a5Data = (opts && opts.a5LinearData) || (typeof window !== 'undefined' ? window.A5_LINEAR_DATA : null) || [];
    const a5Labels = (opts && opts.a5LinearLabels) || (typeof window !== 'undefined' ? window.A5_LINEAR_LABELS : null) || [];
    const matmulSummary = (opts && opts.matmulSummary) || null;

    const specs = [];
    const pushFromA5 = (id, caseId, pmu) => {
      const hit = lookupRsiMeasurements({ caseId, a5LinearData: a5Data, a5LinearLabels: a5Labels });
      if (!hit) return;
      const gainStr = `${hit.gainPct >= 0 ? '+' : ''}${hit.gainPct.toFixed(1)}%`;
      const extraVersions = [];
      // Pick up to 3 intermediate milestone rounds if this shape was measured across multiple rounds
      const inter = hit.rounds.filter(r => r.round !== hit.latestRound);
      if (inter.length) {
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
      specs.push({
        id,
        group: 'Linear · 多模型 RSI 实测',
        model: hit.meta.model,
        op: hit.meta.operator,
        scene: hit.meta.scene,
        phase: hit.meta.phase,
        caseId: hit.caseId,
        linearCaseId: hit.caseId,
        shape: `M=${hit.shapeMKN.M}, K=${hit.shapeMKN.K}, N=${hit.shapeMKN.N}`,
        dtype: hit.dtype,
        nativeUs: hit.nativeUs,
        measuredUs: hit.measuredUs,
        baseLabel: 'Native 基线 (实测)',
        baseShort: 'Native',
        candLabel: `RSI R${hit.latestRound} ${hit.latestRoundLabel} (${gainStr})`,
        candShort: `R${hit.latestRound}`,
        extraVersions,
        blockNum: 28,
        kernel: `Linear_BF16_${hit.shapeMKN.M}x${hit.shapeMKN.K}x${hit.shapeMKN.N}_A5_RSI_R${hit.latestRound}`,
        name: `${hit.meta.model} · ${hit.meta.operator} (${hit.shape} · RSI ${gainStr})`,
        shortName: `${hit.meta.model} · ${hit.meta.operator} (${hit.shape} · ${gainStr})`,
        hardwareNote: `Ascend 950DT · ${hit.meta.model} · ${hit.meta.operator} · Linear RSI 实测 (${hit.caseId})`,
        pmu
      });
    };

    pushFromA5('linear_glm51_moe_t0459_m128', 'T0459-M128', { aic_mac: 0.62, aic_mte2: 0.72, aic_mte1: 0.44, aic_fixpipe: 0.24, blk: 28, aic_l2_r_pct: 64.0 });
    pushFromA5('linear_glm51_moe_t0458_m128', 'T0458-M128', { aic_mac: 0.54, aic_mte2: 0.76, aic_mte1: 0.40, aic_fixpipe: 0.22, blk: 28, aic_l2_r_pct: 61.5 });
    pushFromA5('linear_qwen35_o_t0562_m64',   'T0562-M64',  { aic_mac: 0.48, aic_mte2: 0.78, aic_mte1: 0.38, aic_fixpipe: 0.20, blk: 28, aic_l2_r_pct: 63.2 });
    pushFromA5('linear_qwen35_moe_t0579_m30', 'T0579-M30',  { aic_mac: 0.36, aic_mte2: 0.80, aic_mte1: 0.32, aic_fixpipe: 0.18, blk: 28, aic_l2_r_pct: 59.8 });

    // DSV4.1-Flash MatMulV3 real isolated-segment scenarios (from matmul-rsi-summary.json / built-in defaults)
    const dsvDefaults = [
      {
        id: 'linear_dsv41_engram_prefill',
        caseId: 'A5:P_00418:180',
        model: 'DSV4.1-Flash',
        op: 'Engram 门控投影',
        scene: 'Engram 门投影与残差门控注入',
        phase: 'Prefill',
        shape: 'M=3930, K=5120, N=5120',
        shortShape: '3930×5120×5120',
        nativeUs: 577.785,
        measuredUs: 577.938,
        candShort: 'v10.01',
        candLabel: 'RSI v10.01 (实测)',
        kernel: 'MatMulV3_ND_ND_ND_ND_BF16_BF16_BF16_BF16_high_performance_4162_mix_aic',
        pmu: { aic_mac: 0.79, aic_mte2: 0.62, aic_mte1: 0.48, aic_fixpipe: 0.22, blk: 28, aic_l2_r_pct: 66.4 }
      },
      {
        id: 'linear_dsv41_indexer_decode',
        caseId: 'A5:D_00228:110',
        model: 'DSV4.1-Flash',
        op: 'Indexer 权重投影',
        scene: 'Attention/MLA Indexer 权重投影',
        phase: 'Decode',
        shape: 'M=8, K=5120, N=32',
        shortShape: '8×5120×32',
        nativeUs: 5.619,
        measuredUs: 5.532,
        candShort: 'v10.01',
        candLabel: 'RSI v10.01 (+1.55%)',
        kernel: 'MatMulV3_ND_ND_ND_ND_BF16_BF16_BF16_BF16_high_performance_4162_mix_aic',
        pmu: { aic_mac: 0.24, aic_mte2: 0.76, aic_mte1: 0.34, aic_fixpipe: 0.18, blk: 28, aic_l2_r_pct: 58.2 }
      }
    ];

    for (const d of dsvDefaults) {
      const liveHit = matmulSummary ? lookupRsiMeasurements({ caseId: d.caseId, matmulSummary }) : null;
      const nativeUs = liveHit ? liveHit.nativeUs : d.nativeUs;
      const measuredUs = liveHit ? liveHit.measuredUs : d.measuredUs;
      specs.push({
        id: d.id,
        group: 'Linear · 多模型 RSI 实测',
        model: d.model,
        op: d.op,
        scene: d.scene,
        phase: d.phase,
        caseId: d.caseId,
        shape: d.shape,
        dtype: 'BF16',
        nativeUs,
        measuredUs,
        baseLabel: 'Native 基线 (实测)',
        baseShort: 'Native',
        candLabel: d.candLabel,
        candShort: d.candShort,
        blockNum: 28,
        kernel: d.kernel,
        name: `${d.model} · ${d.op} (${d.phase} ${d.shortShape})`,
        shortName: `${d.model} · ${d.op} (${d.phase} ${d.shortShape})`,
        hardwareNote: `Ascend 950DT · ${d.model} · ${d.op} · MatMulV3 实测片段 (${d.caseId})`,
        pmu: d.pmu
      });
    }

    return specs;
  }

  /**
   * Build unified bottom-drawer evidence rows from both A5 Linear RSI (GLM-5.1 / Qwen3.5-35B / Kimi-K3)
   * and MatMulV3 RSI summary (DSV4.1-Flash), organized cleanly by Model / Operator Scene / Round.
   */
  function buildDrawerRows(opts) {
    const a5Data = (opts && opts.a5LinearData) || (typeof window !== 'undefined' ? window.A5_LINEAR_DATA : null) || [];
    const a5Labels = (opts && opts.a5LinearLabels) || (typeof window !== 'undefined' ? window.A5_LINEAR_LABELS : null) || [];
    const matmulSummary = (opts && opts.matmulSummary) || null;
    const rows = [];

    // 1. Representative Round-10 measured Linear shapes per (model, scene, family)
    if (a5Data.length) {
      const r10 = a5Data.filter(r => r.round === 10);
      const byFam = new Map();
      for (const r of r10) {
        const fam = (r.case || '').split('-')[0];
        if (!byFam.has(fam)) byFam.set(fam, []);
        byFam.get(fam).push(r);
      }
      const repMs = [4, 16, 32, 64, 128];
      for (const [fam, list] of byFam.entries()) {
        const meta = resolveCaseMeta({ rule: fam });
        const picked = [];
        const seenM = new Set();
        for (const targetM of repMs) {
          const hit = list.find(x => x.m === targetM);
          if (hit && !seenM.has(hit.m)) { picked.push(hit); seenM.add(hit.m); }
        }
        if (!picked.length && list.length) picked.push(list[0], list[list.length - 1]);
        for (const r of picked) {
          rows.push({
            source: 'linear-rsi',
            sourceLabel: 'Linear RSI 实测',
            model: meta.model,
            operator: meta.operator,
            version: `R${r.round} · ${a5Labels[r.round - 1] || '冻结分派'}${r.role === 'blind' ? ' (域外)' : ''}`,
            shape: `M=${r.m}, K=${r.k}, N=${r.n}`,
            dtype: 'BF16',
            measuredUs: r.custom,
            theoreticalUs: r.native,
            gainPct: r.gain,
            achievementPct: null,
            mfuPct: null,
            mbuPct: null,
            blockNum: 28,
            kernel: `${r.case} · Linear A5 Kernel (${r.exact ? '逐位一致' : '容差一致'})`,
            sourceRecordId: r.case,
            linearCaseId: r.case,
            scene: meta.scene,
            phase: r.m <= 768 ? 'Decode' : 'Prefill'
          });
        }
      }
    }

    // 2. DSV4.1-Flash MatMulV3 isolated-segment measured points
    if (matmulSummary) {
      for (const m of (matmulSummary.mappings || [])) {
        if (m.mapping_status !== 'exact' || !m.operator) continue;
        const s = m.shape;
        const meta = resolveCaseMeta({
          caseId: m.source_record_id,
          rule: m.source_rule,
          scene: m.source_scene,
          phase: m.source_phase,
          shape: s
        });
        rows.push({
          source: 'linear-rsi',
          sourceLabel: 'MatMulV3 实测',
          model: meta.model,
          operator: meta.operator,
          version: `RSI v10.01 (${m.source_phase})`,
          shape: `M=${s.M}, K=${s.K}, N=${s.N}`,
          dtype: s.dtype || 'BF16',
          measuredUs: m.operator.current_us,
          theoreticalUs: m.operator.native_us,
          gainPct: m.operator.gain_pct,
          achievementPct: null,
          mfuPct: null,
          mbuPct: null,
          blockNum: 28,
          kernel: `${m.kernel} · ${m.source_record_id}`,
          sourceRecordId: m.source_record_id,
          localShapeId: m.local_shape_id,
          scene: meta.scene,
          phase: m.source_phase
        });
      }

      // 3. Linear / MatMulV3 RSI optimization rounds summary
      for (const rd of (matmulSummary.optimization_rounds || [])) {
        rows.push({
          source: 'rsi-rounds',
          sourceLabel: 'MatMulV3 迭代',
          model: 'DSV4.1-Flash',
          operator: `MatMulV3 · ${rd.layer}`,
          version: `R${rd.round} · ${rd.version}`,
          shape: rd.mechanism,
          dtype: rd.decision,
          measuredUs: null,
          theoreticalUs: null,
          achievementPct: null,
          mfuPct: null,
          mbuPct: null,
          blockNum: 28,
          kernel: `decision=${rd.decision} · layer=${rd.layer}`
        });
      }
    }

    // 4. A5 Linear 10-batch RSI iteration rounds
    if (a5Labels.length) {
      a5Labels.forEach((label, idx) => {
        const round = idx + 1;
        const pts = a5Data.filter(r => r.round === round && r.role !== 'blind');
        if (!pts.length) return;
        const gains = pts.map(r => r.gain).sort((a, b) => a - b);
        const med = gains[gains.length >> 1];
        rows.push({
          source: 'rsi-rounds',
          sourceLabel: 'Linear 迭代',
          model: 'GLM-5.1 / Qwen3.5',
          operator: 'Linear (多模型)',
          version: `第 ${round} 批 · ${label}`,
          shape: `${pts.length} 个实测点 · 中位增益 ${med >= 0 ? '+' : ''}${med.toFixed(1)}%`,
          dtype: 'BF16',
          measuredUs: null,
          theoreticalUs: null,
          gainPct: med,
          achievementPct: null,
          mfuPct: null,
          mbuPct: null,
          blockNum: 28,
          kernel: `A5 Linear RSI 第 ${round} 批优化 (${label})`
        });
      });
    }

    return rows;
  }

  return {
    RULE_SCENE_MAP,
    KN_SCENE_MAP,
    parseShapeMKN,
    extractRuleKey,
    resolveCaseMeta,
    lookupRsiMeasurements,
    buildFeaturedLinearScenarios,
    buildDrawerRows
  };
});
