(function (root, factory) {
  const arch = typeof module === 'object' && module.exports
    ? require('./arch-profiles.js')
    : root.ArchProfiles;
  const ir = typeof module === 'object' && module.exports
    ? require('./pipeline-ir.js')
    : root.PipelineIR;
  const api = factory(arch, ir);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.AscendCMapper = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (ArchProfiles, PipelineIR) {
  'use strict';

  /**
   * Extensible Operator-Agnostic Mapping Layer:
   *   Arbitrary Operator Code (Ascend C / Triton / DSL) + Arbitrary Instruction Stream (JSON / JSONL / CSV / ASM / Legacy)
   *   ==> Unified Pipeline IR (consumable by both Pipeline View and Core Microarchitecture View)
   */
  const sourceParsers = new Map();
  const traceAdapters = new Map();

  // -------------------------------------------------------------------------
  // 1. Extensible Ascend C API Semantic Rule Table (Operator-Agnostic!)
  // -------------------------------------------------------------------------
  const ASCENDC_API_RULES = [
    // Cross-core & Intra-core Synchronization (SSBuf / Flag / Barrier)
    {
      re: /\b(CrossCoreSetFlag|CrossCoreWaitFlag|SyncAll|NotifyCube|WaitCube|NotifyVector|WaitVector)\s*(?:<[^>]*>)?\s*\(/,
      pipe: 'SYNC', stage: 'CrossCoreSync', subcoreHint: 'AIC', pathId: 'path_ssbuf_aic',
      srcMem: 'AIC.SCALAR', dstMem: 'SSBuf', desc: '核间同步 (SSBuf)'
    },
    {
      re: /\b(SetFlag|WaitFlag|PipeBarrier)\s*(?:<[^>]*>)?\s*\(/,
      pipe: 'SCALAR', stage: 'PipeSync', subcoreHint: null, pathId: 'path_ssbuf_aic',
      srcMem: 'AIC.SCALAR', dstMem: 'AIC.SCALAR', desc: '流水线事件同步'
    },
    // Cube Compute (Mmad / Matmul Iterate)
    {
      re: /\b(Mmad|MmadWithSparse|mm\.Iterate|matmul\.Iterate|IterateAll|CubeCompute)\s*(?:<[^>]*>)?\s*\(/i,
      pipe: 'CUBE', stage: 'CubeCompute', subcoreHint: 'AIC', pathId: 'path_l0_to_cube',
      srcMem: 'AIC.L0A', dstMem: 'AIC.L0C', desc: 'AIC Cube 矩阵乘加'
    },
    // MTE1: L1 -> L0A / L0B / BT Buf
    {
      re: /\b(LoadData|LoadDataWithTranspose|LoadData2d|LoadData3d|LoadL1ToL0A|LoadL1ToL0B|LoadDataUnzip)\s*(?:<[^>]*>)?\s*\(/,
      pipe: 'MTE1', stage: 'LoadL1ToL0', subcoreHint: 'AIC', pathId: 'path_l1_to_l0a',
      srcMem: 'AIC.L1', dstMem: 'AIC.L0A', desc: 'MTE1 片内分块加载 (L1→L0)'
    },
    // FixPipe -> UB / L1 (On-chip direct writeback)
    {
      re: /\b(Fixpipe|GetTensorC)\s*(?:<[^>]*>)?\s*\([^)]*(ub|vec|l1|co2|local|dstUb)/i,
      pipe: 'FIXP_UB', stage: 'FixPipeToUB', subcoreHint: 'AIC', pathId: 'path_fixp_to_aiv1_ub',
      srcMem: 'AIC.L0C', dstMem: 'AIV1.UB', desc: 'FixPipe 随路后处理直通 UB/L1'
    },
    // FixPipe -> GM (External writeback)
    {
      re: /\b(Fixpipe|GetTensorC)\s*(?:<[^>]*>)?\s*\(/,
      pipe: 'FIXP_GM', stage: 'FixPipeToGM', subcoreHint: 'AIC', pathId: 'path_fixp_to_gm',
      srcMem: 'AIC.L0C', dstMem: 'OUT', desc: 'FixPipe 随路后处理写回 GM'
    },
    // DataCopy: UB -> L1 or L1 -> UB (Cross-core direct transfer)
    {
      re: /\bDataCopy(?:Pad)?\s*(?:<[^>]*>)?\s*\([^)]*(l1|a1|b1)[^,]*,[^)]*(ub|vec)/i,
      pipe: 'FIXP_UB', stage: 'CopyUBToL1', subcoreHint: 'AIC', pathId: 'path_aiv1_ub_to_l1',
      srcMem: 'AIV1.UB', dstMem: 'AIC.L1', desc: '片上直通搬运 (UB→L1)'
    },
    // DataCopy: GM -> L1 (AIC MTE2)
    {
      re: /\bDataCopy(?:Pad)?\s*(?:<[^>]*>)?\s*\([^)]*(l1|a1|b1|cube|aLocal|bLocal|weightL1)[^,]*,[^)]*(gm|Global|xGm|wGm|aGm|bGm|kvGm)/i,
      pipe: 'MTE2', stage: 'CopyInL1', subcoreHint: 'AIC', pathId: 'path_gm_to_l1',
      srcMem: 'OUT', dstMem: 'AIC.L1', desc: 'AIC MTE2 片外搬入 (GM→L1)'
    },
    // DataCopy: UB -> GM (AIV MTE3)
    {
      re: /\bDataCopy(?:Pad)?\s*(?:<[^>]*>)?\s*\([^)]*(gm|outGm|yGm|dstGm|Global)\s*[\[\.,)]/i,
      pipe: 'MTE3', stage: 'CopyOutGM', subcoreHint: 'AIV1', pathId: 'path_aiv1_ub_to_gm',
      srcMem: 'AIV1.UB', dstMem: 'OUT', desc: 'AIV MTE3 写回片外 (UB→GM)'
    },
    // DataCopy: GM -> UB (AIV MTE2)
    {
      re: /\bDataCopy(?:Pad)?\s*(?:<[^>]*>)?\s*\(/,
      pipe: 'MTE2', stage: 'CopyInUB', subcoreHint: 'AIV1', pathId: 'path_gm_to_aiv1_ub',
      srcMem: 'OUT', dstMem: 'AIV1.UB', desc: 'MTE2 搬入片上缓存'
    },
    // SFU Nonlinear Vector Ops
    {
      re: /\b(Exp|Ln|Log|Sqrt|Rsqrt|Reciprocal|SoftMax|Sigmoid|Tanh|Gelu|Silu|SwiGLU)\s*(?:<[^>]*>)?\s*\(/,
      pipe: 'VECTOR', stage: 'VectorSFU', subcoreHint: 'AIV1', pathId: 'path_aiv1_sfu',
      srcMem: 'AIV1.UB', dstMem: 'AIV1.SFU', desc: 'AIV SFU 特殊函数向量计算'
    },
    // General Vector SIMD Ops
    {
      re: /\b(Add|Sub|Mul|Div|Axpy|Adds|Muls|Max|Min|Maxs|Mins|Cast|ReduceMax|ReduceSum|ReduceMin|WholeReduceMax|WholeReduceSum|BlockReduceSum|Duplicate|Brcb|Transpose|Gather|Select|Relu|LeakyRelu|LayerNorm|RmsNorm)\s*(?:<[^>]*>)?\s*\(/,
      pipe: 'VECTOR', stage: 'VectorCompute', subcoreHint: 'AIV1', pathId: 'path_aiv1_vec',
      srcMem: 'AIV1.UB', dstMem: 'AIV1.VECTOR', desc: 'AIV Vector SIMD 向量计算'
    },
    // Ascend C Queue / Tiling Scalar Control
    {
      re: /\b(AllocTensor|FreeTensor|EnQue|DeQue|GetBlockIdx|GetBlockNum|InitBuffer|SetGlobalBuffer|SetTensorA|SetTensorB)\s*(?:<[^>]*>)?\s*\(/,
      pipe: 'SCALAR', stage: 'QueueControl', subcoreHint: 'AIC', pathId: 'path_gm_scalar',
      srcMem: 'AIC.SCALAR', dstMem: 'AIC.SCALAR', desc: 'Ascend C 队列与标量控制'
    }
  ];

  /**
   * Parse arbitrary Ascend C (C++) source code into structured line-level semantic metadata.
   */
  function parseAscendCSource(code, fileName) {
    const rawLines = String(code || '').replace(/\r\n/g, '\n').split('\n');
    let currentMethod = 'Global';
    let inLoop = false;
    const bufferVars = new Map(); // varName -> position (L1 / UB / L0A / L0B / L0C / GM)
    const lines = [];

    for (let i = 0; i < rawLines.length; i++) {
      const text = rawLines[i];
      const trimmed = text.trim();
      const lineNo = i + 1;

      // Track method context (CopyIn / Compute / CopyOut / Process / Init)
      const fnMatch = trimmed.match(/(?:__aicore__\s+inline\s+)?(?:void|int|auto)\s+([A-Za-z_]\w*)\s*\(/);
      if (fnMatch && !/^(if|for|while|switch)$/.test(fnMatch[1])) {
        currentMethod = fnMatch[1];
      }
      if (/^for\s*\(/.test(trimmed)) inLoop = true;

      // Track TQue / TBuf / GlobalTensor declarations for better GM/L1/UB inference
      const queMatch = trimmed.match(/T(?:Que|Buf)\s*<\s*(?:AscendC::)?QuePosition::(\w+)/);
      if (queMatch) {
        const varMatch = trimmed.match(/>\s+([A-Za-z_]\w*)/);
        if (varMatch) bufferVars.set(varMatch[1], queMatch[1]);
      }

      let matched = null;
      if (trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('/*') && !trimmed.startsWith('*')) {
        for (const rule of ASCENDC_API_RULES) {
          if (rule.re.test(trimmed)) {
            matched = Object.assign({}, rule);
            // Refine DataCopy direction using method name or buffer context when generic rule matched
            if (rule.stage === 'CopyInUB') {
              if (/CopyOut/i.test(currentMethod)) {
                matched.pipe = 'MTE3';
                matched.stage = 'CopyOutGM';
                matched.pathId = 'path_aiv1_ub_to_gm';
                matched.srcMem = 'AIV1.UB';
                matched.dstMem = 'OUT';
                matched.desc = 'AIV MTE3 写回片外 (UB→GM)';
              } else if (/A1|B1|L1|Cube/i.test(currentMethod) || /\b(a1|b1|l1)\w*\b/i.test(trimmed)) {
                matched.pipe = 'MTE2';
                matched.stage = 'CopyInL1';
                matched.subcoreHint = 'AIC';
                matched.pathId = 'path_gm_to_l1';
                matched.srcMem = 'OUT';
                matched.dstMem = 'AIC.L1';
                matched.desc = 'AIC MTE2 片外搬入 (GM→L1)';
              }
            }
            break;
          }
        }
      }

      lines.push({
        line: lineNo,
        text,
        method: currentMethod,
        inLoop,
        pipe: matched ? matched.pipe : null,
        stage: matched ? matched.stage : currentMethod,
        subcoreHint: matched ? matched.subcoreHint : null,
        pathId: matched ? matched.pathId : null,
        srcMem: matched ? matched.srcMem : null,
        dstMem: matched ? matched.dstMem : null,
        desc: matched ? matched.desc : ''
      });
    }

    return {
      language: 'ascendc',
      file: fileName || 'kernel_custom.cpp',
      lines,
      annotatedCount: lines.filter(l => l.pipe).length
    };
  }

  /**
   * Backward-compatible Python / Triton source parser so existing datasets work uniformly.
   */
  function parsePythonSource(code, fileName) {
    const rawLines = Array.isArray(code) ? code : String(code || '').replace(/\r\n/g, '\n').split('\n');
    const lines = rawLines.map((text, idx) => {
      const t = text.trim();
      let pipe = null, stage = 'Kernel', pathId = null, desc = '';
      if (/tl\.load\b/.test(t)) { pipe = 'MTE2'; stage = 'CopyIn'; pathId = 'path_gm_to_l1'; desc = 'MTE2 预取加载'; }
      else if (/tl\.store\b/.test(t)) { pipe = 'MTE3'; stage = 'CopyOut'; pathId = 'path_aiv1_ub_to_gm'; desc = 'MTE3 写回 GM'; }
      else if (/tl\.dot\b/.test(t)) { pipe = 'CUBE'; stage = 'CubeCompute'; pathId = 'path_l0_to_cube'; desc = 'Cube 矩阵乘法'; }
      else if (/tl\.math\.exp|tl\.maximum|tl\.sum/.test(t)) { pipe = 'VECTOR'; stage = 'VectorCompute'; pathId = 'path_aiv1_vec'; desc = 'Vector 向量计算'; }
      else if (/Fixpipe|FIXP/i.test(t)) { pipe = 'FIXP_UB'; stage = 'FixPipeToUB'; pathId = 'path_fixp_to_aiv1_ub'; desc = 'FixPipe 写回 UB'; }
      else if (/MTE1/i.test(t)) { pipe = 'MTE1'; stage = 'LoadL1ToL0'; pathId = 'path_l1_to_l0a'; desc = 'MTE1 L1→L0'; }
      else if (/program_id|for\s+/.test(t)) { pipe = 'SCALAR'; stage = 'Control'; pathId = 'path_gm_scalar'; desc = 'Scalar 控制'; }
      return { line: idx + 1, text, method: 'kernel', inLoop: false, pipe, stage, subcoreHint: null, pathId, srcMem: null, dstMem: null, desc };
    });
    return { language: 'python', file: fileName || 'kernel.py', lines, annotatedCount: lines.filter(l => l.pipe).length };
  }

  sourceParsers.set('ascendc', parseAscendCSource);
  sourceParsers.set('cpp', parseAscendCSource);
  sourceParsers.set('c++', parseAscendCSource);
  sourceParsers.set('python', parsePythonSource);
  sourceParsers.set('triton', parsePythonSource);

  // -------------------------------------------------------------------------
  // 2. Instruction Normalization & Pipe/Path Resolution
  // -------------------------------------------------------------------------
  function resolvePipeAndLane(raw) {
    const subRaw = String(raw.subcore || raw.core || raw.unit || '').toUpperCase();
    const pipeRaw = String(raw.pipe || raw.engine || '').toUpperCase().replace(/[\s-]+/g, '_');
    const opRaw = String(raw.opcode || raw.op || '').toUpperCase();
    const argsRaw = String(raw.args || raw.dst || raw.dstMem || '').toUpperCase();

    let subcore = 'AIC';
    if (/AIV2|V1|VEC1|VECTOR1/.test(subRaw) || /AIV2|V1/.test(pipeRaw)) subcore = 'AIV2';
    else if (/AIV1|AIV0|AIV|V0|VEC0|VECTOR0/.test(subRaw) || /AIV1|AIV0|V0|VECTOR|VEC|MTE3|SFU/.test(pipeRaw)) subcore = 'AIV1';

    let pipe = 'SCALAR';
    if (/FIXP.*UB|FIXP.*L1|L0C2UB|L0C_TO_UB|FIXP_UB|UB_L1|UB2L1/.test(pipeRaw + ' ' + opRaw + ' ' + argsRaw)) {
      pipe = 'FIXP_UB'; subcore = 'AIC';
    } else if (/FIXP|FIX_L0C|L0C2GM|L0C_TO_GM/.test(pipeRaw + ' ' + opRaw)) {
      pipe = /UB|L1|LOCAL/.test(argsRaw) ? 'FIXP_UB' : 'FIXP_GM';
      subcore = 'AIC';
    } else if (/MTE1|LOAD_L1|L12L0|L1_TO_L0/.test(pipeRaw + ' ' + opRaw)) {
      pipe = 'MTE1'; subcore = 'AIC';
    } else if (/CUBE|MMAD|MAD|MMA/.test(pipeRaw + ' ' + opRaw)) {
      pipe = 'CUBE'; subcore = 'AIC';
    } else if (/MTE3|UB2GM|UB_TO_GM|COPY_UB2GM|STORE/.test(pipeRaw + ' ' + opRaw)) {
      pipe = 'MTE3';
      if (subcore === 'AIC') subcore = 'AIV1';
    } else if (/MTE2|GM2L1|GM2UB|COPY_GM|LOAD_GM/.test(pipeRaw + ' ' + opRaw)) {
      pipe = 'MTE2';
      if (/UB/.test(opRaw + ' ' + argsRaw) && subcore === 'AIC') subcore = 'AIV1';
    } else if (/VEC|VEXP|VADD|VMUL|VMAX|VSUB|VREC|SFU|SIMD/.test(pipeRaw + ' ' + opRaw)) {
      pipe = 'VECTOR';
      if (subcore === 'AIC') subcore = 'AIV1';
    } else if (/SYNC|WAIT|FLAG|BAR|SSBUF/.test(pipeRaw + ' ' + opRaw)) {
      pipe = 'SCALAR';
    }

    let laneId = 5;
    if (subcore === 'AIC') {
      if (pipe === 'MTE2') laneId = 0;
      else if (pipe === 'MTE1') laneId = 1;
      else if (pipe === 'CUBE') laneId = 2;
      else if (pipe === 'FIXP_GM') laneId = 3;
      else if (pipe === 'FIXP_UB') laneId = 4;
      else laneId = 5;
    } else if (subcore === 'AIV1') {
      if (pipe === 'MTE2') laneId = 6;
      else if (pipe === 'VECTOR') laneId = 7;
      else if (pipe === 'MTE3') laneId = 8;
      else laneId = 9;
    } else {
      if (pipe === 'MTE2') laneId = 10;
      else if (pipe === 'VECTOR') laneId = 11;
      else if (pipe === 'MTE3') laneId = 12;
      else laneId = 13;
    }

    // Resolve default physical datapath & src/dst memory units for Core animation
    let pathId = raw.pathId || raw.path_id || null;
    let srcMem = raw.srcMem || raw.src_mem || null;
    let dstMem = raw.dstMem || raw.dst_mem || null;

    if (!pathId) {
      if (laneId === 0) {
        const toL0B = /L0B/.test(opRaw + ' ' + argsRaw);
        pathId = toL0B ? 'path_gm_to_l0b' : 'path_gm_to_l1';
        srcMem = 'OUT'; dstMem = toL0B ? 'AIC.L0B' : 'AIC.L1';
      }
      else if (laneId === 1) {
        if (/BT|BIAS/.test(argsRaw)) { pathId = 'path_l1_to_bt'; srcMem = 'AIC.L1'; dstMem = 'AIC.BT'; }
        else if (/L0B|B/.test(argsRaw)) { pathId = 'path_l1_to_l0b'; srcMem = 'AIC.L1'; dstMem = 'AIC.L0B'; }
        else { pathId = 'path_l1_to_l0a'; srcMem = 'AIC.L1'; dstMem = 'AIC.L0A'; }
      }
      else if (laneId === 2) { pathId = 'path_l0_to_cube'; srcMem = 'AIC.L0A'; dstMem = 'AIC.L0C'; }
      else if (laneId === 3) { pathId = 'path_fixp_to_gm'; srcMem = 'AIC.L0C'; dstMem = 'OUT'; }
      else if (laneId === 4) {
        const isUb1 = /\b(UB1|UB2|AIV2|V1)\b/.test(argsRaw) && !/\b(UB0|AIV0|V0)\b/.test(argsRaw);
        if (/UB2L1|UB_TO_L1/.test(opRaw)) { pathId = isUb1 ? 'path_aiv2_ub_to_l1' : 'path_aiv1_ub_to_l1'; srcMem = isUb1 ? 'AIV2.UB' : 'AIV1.UB'; dstMem = 'AIC.L1'; }
        else if (/L12UB|L1_TO_UB/.test(opRaw)) { pathId = isUb1 ? 'path_l1_to_aiv2_ub' : 'path_l1_to_aiv1_ub'; srcMem = 'AIC.L1'; dstMem = isUb1 ? 'AIV2.UB' : 'AIV1.UB'; }
        else if (isUb1) { pathId = 'path_fixp_to_aiv2_ub'; srcMem = 'AIC.L0C'; dstMem = 'AIV2.UB'; }
        else if (/L1/.test(argsRaw)) { pathId = 'path_fixp_to_l1'; srcMem = 'AIC.L0C'; dstMem = 'AIC.L1'; }
        else { pathId = 'path_fixp_to_aiv1_ub'; srcMem = 'AIC.L0C'; dstMem = 'AIV1.UB'; }
      }
      else if (laneId === 5)  { pathId = /SYNC|FLAG|BAR|SSBUF/.test(opRaw + ' ' + argsRaw) ? 'path_ssbuf_aic' : 'path_gm_scalar'; srcMem = 'AIC.SCALAR'; dstMem = /SYNC|FLAG|BAR/.test(opRaw) ? 'SSBuf' : 'AIC.SCALAR'; }
      else if (laneId === 6)  { pathId = /L1/.test(argsRaw) ? 'path_l1_to_aiv1_ub' : 'path_gm_to_aiv1_ub'; srcMem = /L1/.test(argsRaw) ? 'AIC.L1' : 'OUT'; dstMem = 'AIV1.UB'; }
      else if (laneId === 7)  { pathId = /EXP|LN|LOG|SQRT|RSQRT|SFU|RECIP/.test(opRaw) ? 'path_aiv1_sfu' : 'path_aiv1_vec'; srcMem = 'AIV1.UB'; dstMem = /EXP|LN|SFU|RSQRT/.test(opRaw) ? 'AIV1.SFU' : 'AIV1.VECTOR'; }
      else if (laneId === 8)  { pathId = /L1/.test(argsRaw) ? 'path_aiv1_ub_to_l1' : 'path_aiv1_ub_to_gm'; srcMem = 'AIV1.UB'; dstMem = /L1/.test(argsRaw) ? 'AIC.L1' : 'OUT'; }
      else if (laneId === 9)  { pathId = /SYNC|FLAG|BAR|SSBUF/.test(opRaw + ' ' + argsRaw) ? 'path_ssbuf_aiv1' : 'path_aiv1_scalar_ub'; srcMem = 'AIV1.SCALAR'; dstMem = /SYNC|FLAG|BAR/.test(opRaw) ? 'SSBuf' : 'AIV1.UB'; }
      else if (laneId === 10) { pathId = /L1/.test(argsRaw) ? 'path_l1_to_aiv2_ub' : 'path_gm_to_aiv2_ub'; srcMem = /L1/.test(argsRaw) ? 'AIC.L1' : 'OUT'; dstMem = 'AIV2.UB'; }
      else if (laneId === 11) { pathId = /EXP|LN|LOG|SQRT|RSQRT|SFU|RECIP/.test(opRaw) ? 'path_aiv2_sfu' : 'path_aiv2_vec'; srcMem = 'AIV2.UB'; dstMem = /EXP|LN|SFU|RSQRT/.test(opRaw) ? 'AIV2.SFU' : 'AIV2.VECTOR'; }
      else if (laneId === 12) { pathId = /L1/.test(argsRaw) ? 'path_aiv2_ub_to_l1' : 'path_aiv2_ub_to_gm'; srcMem = 'AIV2.UB'; dstMem = /L1/.test(argsRaw) ? 'AIC.L1' : 'OUT'; }
      else                    { pathId = /SYNC|FLAG|BAR|SSBUF/.test(opRaw + ' ' + argsRaw) ? 'path_ssbuf_aiv2' : 'path_aiv2_scalar_ub'; srcMem = 'AIV2.SCALAR'; dstMem = /SYNC|FLAG|BAR/.test(opRaw) ? 'SSBuf' : 'AIV2.UB'; }
    }

    return { laneId, subcore, pipe, pathId, srcMem, dstMem };
  }

  // -------------------------------------------------------------------------
  // 3. Multi-Format Raw Instruction Parsers (JSON / JSONL / CSV / ASM)
  // -------------------------------------------------------------------------
  /**
   * First-class msOpProf (Ascend 950 PipeTimeline / InstrTimeline) Chrome-Trace Adapter.
   * Directly ingests `trace.json` emitted by `msprof op --aic-metrics=InstrTimeline|PipeTimeline`
   * matching `scripts/parse_matmul_instrtimeline.py` semantics:
   *   - Resolves (pid, tid) -> pipe via `ph === 'M' && name === 'thread_name'`
   *   - Extracts `ph === 'X'` hardware events (skipping region/markstamp/trace_ markers)
   *   - Preserves multi-core per-pid cycle spans, `args.pc_addr`, and `args.code` (`file:line`)
   *   - Strictly respects provenance: if `args.code` is absent, does not fabricate line numbers
   */
  function parseMsopprofTrace(traceObj, opts) {
    const events = Array.isArray(traceObj) ? traceObj : traceObj?.traceEvents;
    if (!Array.isArray(events)) throw new Error('Expected msOpProf traceEvents array');
    const freqGhz = (opts && opts.freqGhz) || PipelineIR.DEFAULT_FREQ_GHZ;
    const labels = new Map();
    for (const e of events) {
      if (e && e.ph === 'M' && e.name === 'thread_name' && e.args?.name) {
        labels.set(`${e.pid}::${e.tid}`, String(e.args.name).trim().toUpperCase());
      }
    }

    const validPipes = new Set(['CUBE', 'MTE1', 'MTE2', 'FIXP', 'MTE3', 'VECTOR', 'SCALAR', 'FIXP_GM', 'FIXP_UB']);
    const rawItems = [];
    const coreSpans = new Map(); // pid -> { minTs, maxEnd }
    let globalMinTs = Infinity;
    let pcCount = 0;
    let codeMappedCount = 0;

    for (const e of events) {
      if (!e || e.ph !== 'X') continue;
      const core = e.pid != null ? String(e.pid) : 'core0';
      const pipe = (labels.get(`${e.pid}::${e.tid}`) || String(e.tid || '')).trim().toUpperCase();
      if (!validPipes.has(pipe)) continue;
      const ts = Number(e.ts);
      const dur = Number(e.dur);
      if (!Number.isFinite(ts) || !Number.isFinite(dur) || dur <= 0) continue;
      const name = String(e.name || '').trim();
      if (!name || /^(region|markstamp|trace_)/i.test(name)) continue;

      const args = e.args || {};
      if (ts < globalMinTs) globalMinTs = ts;
      const cs = coreSpans.get(core) || { minTs: ts, maxEnd: ts + dur };
      if (ts < cs.minTs) cs.minTs = ts;
      if (ts + dur > cs.maxEnd) cs.maxEnd = ts + dur;
      coreSpans.set(core, cs);

      let srcLine = 0;
      if (args.code) {
        codeMappedCount++;
        const m = String(args.code).match(/:(\d+)/);
        if (m) srcLine = parseInt(m[1], 10);
      }
      if (args.pc_addr != null && args.pc_addr !== '') pcCount++;

      // Infer subcore from core/pid label (e.g., core0.aiv1 / aiv0 / aic) or pipe
      let subcore = 'AIC';
      if (/aiv[_.-]?1|v1\b/i.test(core)) subcore = 'AIV2';
      else if (/aiv[_.-]?0|aiv\b|v0\b/i.test(core) || pipe === 'VECTOR' || pipe === 'MTE3') subcore = 'AIV1';

      rawItems.push({
        core,
        subcore,
        pipe,
        opcode: name,
        args: args.pc_addr ? `pc=${args.pc_addr}${args.code ? ' · ' + args.code : ''}` : (args.code || ''),
        pc: args.pc_addr ? String(args.pc_addr) : '',
        rawTs: ts,
        durUs: dur,
        srcLine,
        hasExplicitCode: !!args.code,
        bytes: Number(args.bytes || 0)
      });
    }

    if (!rawItems.length) throw new Error('No supported msOpProf hardware X events found');
    const baseTs = Number.isFinite(globalMinTs) ? globalMinTs : 0;

    // Pick the primary (longest-span) core for single-core lane display, while preserving ALL cores for Load Balance!
    const coreEntries = Array.from(coreSpans.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const coreCycles = coreEntries.map(([, sp]) => Math.round((sp.maxEnd - sp.minTs) * freqGhz * 1000));
    const coreCycles32 = Array.from({ length: 32 }, (_, i) => coreCycles[i] || 0);

    // Group events for the primary core (or all if <= 3 subcore pids of one group)
    const primaryCore = coreEntries.reduce((best, cur) =>
      (cur[1].maxEnd - cur[1].minTs) > (best[1].maxEnd - best[1].minTs) ? cur : best, coreEntries[0])[0];
    const selectedRaw = coreEntries.length <= 3
      ? rawItems
      : rawItems.filter(it => it.core === primaryCore);

    const normalized = selectedRaw.map(it => Object.assign({}, it, {
      startUs: +(it.rawTs - baseTs).toFixed(6)
    }));

    return {
      events: normalized,
      coreCycles32,
      activeCores: coreEntries.length,
      primaryCore,
      pcCount,
      codeMappedCount,
      hasCodeMapping: codeMappedCount > 0,
      kind: pcCount > 0 ? 'InstrTimeline' : 'PipeTimeline'
    };
  }

  function translateMsopprof(traceObj, opts) {
    const cfg = opts || {};
    const parsed = parseMsopprofTrace(traceObj, cfg);
    const hasCode = Boolean(cfg.code && String(cfg.code).trim());
    const ds = translate({
      code: hasCode ? cfg.code : '',
      fileName: cfg.fileName || (parsed.hasCodeMapping ? 'msopprof_mapped.cpp' : 'msopprof_no_code_map.ir'),
      language: 'ascendc',
      instructions: parsed.events,
      format: 'auto',
      versionId: cfg.versionId || 'msopprof',
      versionLabel: cfg.versionLabel || `msOpProf ${parsed.kind} (${parsed.activeCores} cores)`,
      shortLabel: parsed.kind === 'InstrTimeline' ? 'InstrTrace' : 'PipeTrace',
      activeCores: parsed.activeCores,
      note: `msOpProf ${parsed.kind} · ${parsed.events.length} X-events · PC=${parsed.pcCount} · CodeMap=${parsed.codeMappedCount}${!parsed.hasCodeMapping ? ' (无源码映射 · 不虚构源码归因)' : ''}`,
      meta: {
        id: cfg.id || ('msopprof_' + Date.now()),
        name: cfg.name || `[msOpProf ${parsed.kind}] ${cfg.operator || parsed.primaryCore}`,
        shortName: cfg.shortName || `[msOpProf] ${cfg.operator || parsed.primaryCore}`,
        operator: cfg.operator || 'MatMulV3',
        shape: cfg.shape || `${parsed.activeCores} cores · ${parsed.events.length} events`,
        dtype: cfg.dtype || 'BF16',
        hardwareNote: `Ascend 950DT · msOpProf ${parsed.kind} (Diagnostic Trace · 非正式上板耗时)`
      }
    });
    const ver = ds.versions[ds.defaultCand];
    ver.coreCycles32 = parsed.coreCycles32;
    ver.coreCycles28 = parsed.coreCycles32.slice(0, 28);
    // Honor PR #3 provenance policy: if trace has no args.code AND user gave no source code, keep srcLine=0
    if (!parsed.hasCodeMapping && !hasCode) {
      for (const ev of ver.events) ev.srcLine = 0;
    }
    return ds;
  }

  function parseRawInstructions(input, formatHint, freqGhz) {
    const f = freqGhz || PipelineIR.DEFAULT_FREQ_GHZ;
    if (Array.isArray(input)) return input;
    const text = String(input || '').trim();
    if (!text) return [];

    // Try JSON or JSONL
    if (formatHint === 'json' || formatHint === 'jsonl' || text.startsWith('[') || text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed;
        if (Array.isArray(parsed.events)) return parsed.events;
        if (Array.isArray(parsed.instructions)) return parsed.instructions;
        if (Array.isArray(parsed.traceEvents)) return parsed.traceEvents;
      } catch (_) {
        // Fallback to JSONL
        const rows = [];
        for (const line of text.split(/\r?\n/)) {
          const s = line.trim();
          if (!s || s.startsWith('#')) continue;
          try { rows.push(JSON.parse(s)); } catch (__) {}
        }
        if (rows.length) return rows;
      }
    }

    // Try CSV (comma-separated with header)
    const rawLines = text.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#') && !s.startsWith('//'));
    if (!rawLines.length) return [];

    if (formatHint === 'csv' || (rawLines[0].includes(',') && /pipe|op|start|dur|cycle/i.test(rawLines[0]))) {
      const headers = rawLines[0].split(',').map(h => h.trim().toLowerCase());
      const out = [];
      for (let i = 1; i < rawLines.length; i++) {
        const cols = rawLines[i].split(',').map(c => c.trim());
        const obj = {};
        headers.forEach((h, idx) => { obj[h] = cols[idx]; });
        out.push(obj);
      }
      return out;
    }

    // Assembly / Textual Trace format:
    // Supports patterns like:
    //   "0x1020 [AIC.MTE2] LOAD_GM2L1 t=1.20 dur=0.85 line=42 dst=L1"
    //   "MTE2 COPY_GM2L1 0.50 1.25 line=18"
    //   "@1200 CUBE MMAD.BF16 dur=640 line=26"
    const out = [];
    let autoCursorUs = 0;
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      const kv = {};
      for (const m of line.matchAll(/\b(t|start|start_us|start_cycle|dur|dur_us|dur_cycle|line|src_line|bytes|stall|subcore|core|dst|src|slot|tensor|tensor_name|bg|bankgroup|bank_group|dtype|layout)=([^\s,;]+)/gi)) {
        kv[m[1].toLowerCase()] = m[2];
      }
      const pcMatch = line.match(/\b(0x[0-9a-fA-F]+)\b/);
      const bracketMatch = line.match(/\[([^\]]+)\]/);
      let cleaned = line
        .replace(/\b0x[0-9a-fA-F]+\b/g, ' ')
        .replace(/\[[^\]]+\]/g, ' ')
        .replace(/\b(?:t|start|start_us|start_cycle|dur|dur_us|dur_cycle|line|src_line|bytes|stall|subcore|core|dst|src|slot|tensor|tensor_name|bg|bankgroup|bank_group|dtype|layout)=[^\s,;]+/gi, ' ')
        .replace(/@(\d+(?:\.\d+)?)/, (_, num) => { kv.at = num; return ' '; })
        .trim();
      const tokens = cleaned.split(/[\s,;]+/).filter(Boolean);

      let subcore = kv.subcore || kv.core || '';
      let pipe = '';
      let opcode = '';
      if (bracketMatch) {
        const parts = bracketMatch[1].split('.');
        if (parts.length >= 2) { subcore = subcore || parts[0]; pipe = parts[1]; }
        else pipe = parts[0];
        opcode = tokens[0] || pipe;
      } else {
        pipe = tokens[0] || 'SCALAR';
        opcode = tokens[1] || pipe;
      }

      let startUs = null;
      let durUs = null;
      if (kv.start_us != null) startUs = parseFloat(kv.start_us);
      else if (kv.t != null) startUs = parseFloat(kv.t);
      else if (kv.start != null) startUs = parseFloat(kv.start);
      else if (kv.start_cycle != null) startUs = parseFloat(kv.start_cycle) / (f * 1000);
      else if (kv.at != null) startUs = parseFloat(kv.at) / (f * 1000);
      else if (tokens.length >= 3 && !isNaN(parseFloat(tokens[2]))) startUs = parseFloat(tokens[2]);

      if (kv.dur_us != null) durUs = parseFloat(kv.dur_us);
      else if (kv.dur_cycle != null) durUs = parseFloat(kv.dur_cycle) / (f * 1000);
      else if (kv.dur != null) {
        const rawDur = parseFloat(kv.dur);
        durUs = kv.at != null || kv.start_cycle != null ? rawDur / (f * 1000) : rawDur;
      } else if (tokens.length >= 4 && !isNaN(parseFloat(tokens[3]))) {
        durUs = parseFloat(tokens[3]);
      }

      if (startUs == null || isNaN(startUs)) startUs = autoCursorUs;
      if (durUs == null || isNaN(durUs) || durUs <= 0) durUs = 0.25;
      autoCursorUs = Math.max(autoCursorUs, startUs + durUs * 0.65);

      out.push({
        pc: pcMatch ? pcMatch[1] : '0x' + (0x1000 + i * 8).toString(16),
        subcore,
        pipe,
        opcode,
        args: tokens.slice(2).join(' '),
        startUs,
        durUs,
        srcLine: kv.line ? parseInt(kv.line, 10) : (kv.src_line ? parseInt(kv.src_line, 10) : null),
        dstMem: kv.dst || null,
        srcMem: kv.src || null,
        bytes: kv.bytes ? parseInt(kv.bytes, 10) : 0,
        tensorName: kv.tensor || kv.tensor_name || '',
        bankGroup: kv.bg || kv.bankgroup || kv.bank_group || '',
        dtype: kv.dtype || '',
        layout: kv.layout || '',
        stallCycles: kv.stall ? parseInt(kv.stall, 10) : 0,
        slot: kv.slot ? kv.slot.toUpperCase() : null
      });
    }
    return out;
  }

  traceAdapters.set('auto', parseRawInstructions);
  traceAdapters.set('json', parseRawInstructions);
  traceAdapters.set('jsonl', parseRawInstructions);
  traceAdapters.set('csv', parseRawInstructions);
  traceAdapters.set('asm', parseRawInstructions);
  traceAdapters.set('msopprof', (input, _fmt, freqGhz) => parseMsopprofTrace(input, { freqGhz }).events);

  // -------------------------------------------------------------------------
  // 4. Operator-Agnostic Semantic Alignment (Source Lines <-> Hardware Instructions)
  // -------------------------------------------------------------------------
  function alignSourceLine(ev, sourceMap, pipeCursor) {
    if (ev.srcLine > 0 && ev.srcLine <= sourceMap.lines.length) return ev.srcLine;

    // Candidate lines matching exact pipe + pathId
    const exactPath = sourceMap.lines.filter(l => l.pipe === ev.pipe && l.pathId === ev.pathId);
    const samePipe = sourceMap.lines.filter(l => l.pipe === ev.pipe);
    const fallback = sourceMap.lines.filter(l =>
      (ev.pipe === 'FIXP_UB' || ev.pipe === 'FIXP_GM') && (l.pipe === 'FIXP_UB' || l.pipe === 'FIXP_GM')
    );
    const pool = exactPath.length ? exactPath : (samePipe.length ? samePipe : fallback);
    if (!pool.length) return 1;

    const key = ev.subcore + ':' + ev.pipe;
    const idx = pipeCursor.get(key) || 0;
    pipeCursor.set(key, idx + 1);
    return pool[idx % pool.length].line;
  }

  /**
   * Operator-agnostic data-identity inference helper.
   * Extracts explicit tensor_name/bank_group/bytes if provided in IR/Trace,
   * otherwise infers semantic tensor identity from opcode args or aligned source code
   * (never fabricating BankGroup unless explicitly provided or present in hardware args).
   */
  function inferDataIdentity(raw, resolved, sourceLineText) {
    const combined = `${raw.tensorName || raw.tensor_name || ''} ${raw.args || ''} ${raw.opcode || raw.op || ''} ${sourceLineText || ''}`;
    const upper = combined.toUpperCase();

    let tensorName = raw.tensorName || raw.tensor_name || raw.tensor || '';
    let tensorRole = raw.tensorRole || raw.tensor_role || '';
    let dtype = raw.dtype || '';
    let layout = raw.layout || '';
    let shapeTag = raw.shapeTag || raw.shape_tag || '';
    let bankGroup = raw.bankGroup || raw.bank_group || '';
    let l2Policy = raw.l2Policy || raw.l2_policy || '';
    let bytes = Number(raw.bytes || raw.data_bytes || 0);

    // Extract explicit len=16KB / bytes=32768 / bg=BG0-1 / L2Bypass from args if present
    if (!bytes) {
      const kbMatch = combined.match(/len\s*=\s*(\d+(?:\.\d+)?)\s*KB/i);
      const bMatch = combined.match(/len\s*=\s*(\d+)\s*B\b/i);
      if (kbMatch) bytes = Math.round(parseFloat(kbMatch[1]) * 1024);
      else if (bMatch) bytes = parseInt(bMatch[1], 10);
    }
    if (!bankGroup) {
      const bgMatch = combined.match(/\b(BG\d+(?:[-–]\d+)?|BankGroup\s*\d+|Bank\s*\d+(?:[-–]\d+)?)\b/i);
      if (bgMatch) bankGroup = bgMatch[1].replace(/\s+/g, '');
    }
    if (!l2Policy && /bypass|cache_modifier.*\.cg/i.test(combined)) {
      l2Policy = 'L2 Bypass';
    }
    if (!dtype) {
      const dtM = upper.match(/\b(BF16|FP16|FP32|F32|FP8|INT8|INT32)\b/);
      if (dtM) dtype = dtM[1] === 'F32' ? 'FP32' : dtM[1];
    }
    if (!layout) {
      const lyM = upper.match(/\b(FRACTAL_NZ|FRACTAL_Z|NZ|ND)\b/);
      if (lyM) layout = lyM[1];
    }

    // Infer semantic tensor name & role when not explicitly provided
    if (!tensorName) {
      if (/GM_IDX|INDICES|SPARSE_IDX/i.test(combined))      { tensorName = 'SparseIdx'; tensorRole = 'index'; }
      else if (/GM_Q|Q_TILE|Q_L0A|\bQGM\b/i.test(combined)) { tensorName = 'Q 矩阵';    tensorRole = 'input_a'; }
      else if (/GM_KV|KV_CACHE|K_L0B|\bKGM\b/i.test(combined)){ tensorName = 'KV Cache'; tensorRole = 'input_b'; }
      else if (/GM_V|V_L0B|V_UB|\bVGM\b/i.test(combined))   { tensorName = 'V 矩阵';    tensorRole = 'input_b'; }
      else if (/GM_A|L1_A|L0A|A1LOCAL|\bAGM\b/i.test(combined)){ tensorName = 'A 激活块'; tensorRole = 'input_a'; }
      else if (/GM_B|L1_B|L0B|B1LOCAL|\bBGM\b|WEIGHT/i.test(combined)){ tensorName = 'B 权重块'; tensorRole = 'weight'; }
      else if (/BT_BUF|BIAS/i.test(combined))               { tensorName = 'Bias 偏置'; tensorRole = 'bias'; }
      else if (/GM_OUT|OUTGM|YGM|COPY_UB2GM|FIXP_L0C2GM|CGM/i.test(combined)){ tensorName = 'Out 输出'; tensorRole = 'output'; }
      else if (/FIXP_L0C2UB|UBSCORE|QK|SCORE/i.test(combined)){ tensorName = 'QK 中间态'; tensorRole = 'intermediate'; }
      else if (/VEXP|PROB|SOFTMAX/i.test(combined))         { tensorName = 'Softmax P'; tensorRole = 'intermediate'; }
      else if (/RSQRT|RMS|NORM/i.test(combined))            { tensorName = 'Rstd / Norm'; tensorRole = 'intermediate'; }
      else if (/GM_X|XGM|XLOCAL/i.test(combined))           { tensorName = 'X 输入';    tensorRole = 'input_a'; }
      else if (resolved.pipe === 'CUBE')                    { tensorName = 'L0C 累加块'; tensorRole = 'accum'; }
      else if (resolved.pipe === 'FIXP_GM')                 { tensorName = 'C 输出块';  tensorRole = 'output'; }
      else if (resolved.pipe === 'FIXP_UB')                 { tensorName = 'L0C→UB 块'; tensorRole = 'intermediate'; }
      else if (resolved.pipe === 'MTE2')                    { tensorName = resolved.subcore === 'AIC' ? 'L1 输入Tile' : 'UB 输入Tile'; tensorRole = 'input_a'; }
      else if (resolved.pipe === 'MTE1')                    { tensorName = 'L0 分块Tile'; tensorRole = 'input_a'; }
      else if (resolved.pipe === 'MTE3')                    { tensorName = 'UB 输出Tile'; tensorRole = 'output'; }
      else if (resolved.pipe === 'VECTOR')                  { tensorName = 'UB 向量中间态'; tensorRole = 'intermediate'; }
      else                                                  { tensorName = 'Sync / Ctrl'; tensorRole = 'sync'; }
    }
    if (!tensorRole) {
      tensorRole = resolved.pipe === 'CUBE' ? 'accum'
        : (resolved.pipe === 'MTE3' || resolved.pipe === 'FIXP_GM') ? 'output'
        : resolved.pipe === 'SCALAR' ? 'sync'
        : resolved.pipe === 'VECTOR' || resolved.pipe === 'FIXP_UB' ? 'intermediate'
        : 'input_a';
    }

    return { tensorName, tensorRole, dtype, layout, shapeTag, bankGroup, l2Policy, bytes };
  }

  /**
   * Main Operator-Agnostic Translation Entrypoint:
   *   translate({ code, fileName, language, instructions, format, meta, archId, versionId, versionLabel, freqGhz })
   * Returns a complete Unified Pipeline IR dataset ready for PipelineView & CoreView.
   */
  function translate(input) {
    const cfg = input || {};
    const arch = ArchProfiles.get(cfg.archId || ArchProfiles.DEFAULT_ARCH_ID);
    const freqGhz = cfg.freqGhz || arch.freqGhz || PipelineIR.DEFAULT_FREQ_GHZ;
    const lang = String(cfg.language || 'ascendc').toLowerCase();
    const parser = sourceParsers.get(lang) || parseAscendCSource;
    const sourceMap = parser(cfg.code || '', cfg.fileName || 'custom_kernel.cpp');

    const adapter = traceAdapters.get(cfg.format || 'auto') || parseRawInstructions;
    const rawList = adapter(cfg.instructions || [], cfg.format || 'auto', freqGhz);

    const pipeCursor = new Map();
    const slotCounter = new Map();
    const isaLines = [];
    const isaIndexMap = new Map();
    const events = [];

    let maxEndUs = 0;
    for (let i = 0; i < rawList.length; i++) {
      const r = rawList[i];
      const resolved = resolvePipeAndLane(r);
      const startUs = r.startUs != null ? Number(r.startUs)
        : r.start_us != null ? Number(r.start_us)
        : r.start_cycle != null ? Number(r.start_cycle) / (freqGhz * 1000)
        : r.ts != null ? Number(r.ts)
        : 0;
      const durUs = r.durUs != null ? Number(r.durUs)
        : r.dur_us != null ? Number(r.dur_us)
        : r.dur_cycle != null ? Number(r.dur_cycle) / (freqGhz * 1000)
        : r.dur != null ? Number(r.dur)
        : 0.2;
      const safeStart = Number.isFinite(startUs) ? Math.max(0, startUs) : 0;
      const safeDur = Number.isFinite(durUs) && durUs > 0 ? durUs : 0.1;

      const slotKey = resolved.subcore + ':' + resolved.pipe;
      const count = slotCounter.get(slotKey) || 0;
      slotCounter.set(slotKey, count + 1);
      const slot = r.slot || (count % 2 === 0 ? 'PING' : 'PONG');

      const srcLine = alignSourceLine(
        Object.assign({}, resolved, { srcLine: Number(r.srcLine || r.src_line || r.line || 0) }),
        sourceMap,
        pipeCursor
      );

      const opcode = String(r.opcode || r.op || resolved.pipe);
      const args = String(r.args || `${resolved.dstMem} <- ${resolved.srcMem}`);
      const isaKey = `${resolved.pipe}|${opcode}|${args}`;
      let isaIdx = isaIndexMap.get(isaKey);
      if (isaIdx == null) {
        isaIdx = isaLines.length;
        isaIndexMap.set(isaKey, isaIdx);
        isaLines.push({
          pc: r.pc || ('0x' + (0x1000 + isaIdx * 8).toString(16)),
          pipe: resolved.pipe,
          subcore: resolved.subcore,
          op: opcode,
          args,
          locLine: srcLine
        });
      }

      const srcLineObj = sourceMap.lines[srcLine - 1];
      const dataInfo = inferDataIdentity(r, resolved, srcLineObj ? srcLineObj.text : '');
      const ev = {
        id: i,
        laneId: resolved.laneId,
        subcore: resolved.subcore,
        pipe: resolved.pipe,
        opcode,
        args,
        startUs: safeStart,
        durUs: safeDur,
        startCycle: Math.round(safeStart * freqGhz * 1000),
        durCycle: Math.max(1, Math.round(safeDur * freqGhz * 1000)),
        bytes: dataInfo.bytes,
        tensorName: dataInfo.tensorName,
        tensorRole: dataInfo.tensorRole,
        dtype: dataInfo.dtype || (cfg.meta && cfg.meta.dtype) || 'BF16',
        layout: dataInfo.layout,
        shapeTag: dataInfo.shapeTag,
        bankGroup: dataInfo.bankGroup,
        l2Policy: dataInfo.l2Policy,
        pathId: resolved.pathId,
        srcMem: resolved.srcMem,
        dstMem: resolved.dstMem,
        srcLine,
        isaIdx,
        slot,
        iterTag: r.iterTag || `tile_${Math.floor(count / 2)}`,
        stallCycles: Number(r.stallCycles || r.stall || 0),
        stallReason: r.stallReason || (Number(r.stallCycles || r.stall || 0) > 0 ? 'WAIT_FLAG_SYNC' : ''),
        deps: Array.isArray(r.deps) ? r.deps : []
      };
      events.push(ev);
      if (safeStart + safeDur > maxEndUs) maxEndUs = safeStart + safeDur;
    }

    events.sort((a, b) => a.startUs - b.startUs || a.laneId - b.laneId);

    // Infer causal producer -> consumer dependencies when not explicitly supplied
    const lastByDst = new Map();
    for (const ev of events) {
      if (!ev.deps.length && ev.srcMem && lastByDst.has(ev.srcMem)) {
        const prev = lastByDst.get(ev.srcMem);
        if (prev.id !== ev.id && prev.startUs + prev.durUs <= ev.startUs + 0.05) {
          ev.deps.push({ fromId: prev.id, type: prev.subcore !== ev.subcore ? 'CROSS_CORE_SYNC' : 'DATA_DEP', mem: ev.srcMem });
        }
      }
      if (ev.dstMem) lastByDst.set(ev.dstMem, ev);
    }

    const verId = cfg.versionId || 'mapped';
    const formalUs = Number(cfg.formalUs || maxEndUs || 10);
    const meta = cfg.meta || {};
    const activeCores = Number(cfg.activeCores || 28);
    const coreCycles32 = Array.from({ length: 32 }, (_, idx) => {
      if (idx >= Math.min(32, activeCores)) return 0;
      const jitter = 0.88 + ((idx * 17 + 7) % 13) / 100;
      return Math.round(maxEndUs * freqGhz * 1000 * jitter);
    });
    const coreCycles28 = coreCycles32.slice(0, 28);

    const versionObj = {
      id: verId,
      label: cfg.versionLabel || '映射流水 (Translated)',
      shortLabel: cfg.shortLabel || verId,
      formalUs,
      traceSpanUs: Math.max(maxEndUs, 0.1),
      freqGhz,
      note: cfg.note || `经 Ascend C 算子无关映射层解析：${sourceMap.annotatedCount} 行语义代码 ↔ ${events.length} 条硬件指令`,
      activeCores32: Math.min(32, activeCores),
      activeCores28: Math.min(28, activeCores),
      coreCycles32,
      coreCycles28,
      resources: cfg.resources || { l1: 62, ub0: 48, ub1: 46, reg0: 20, reg1: 19, regTotal: 32, bankConflict: 1.8, l2Hit: 64.0 },
      waitRatios: null,
      events
    };

    const id = meta.id || ('custom_' + Date.now());
    return {
      schema_version: PipelineIR.SCHEMA_VERSION,
      arch_id: arch.id,
      id,
      name: meta.name || `${meta.operator || 'Custom Operator'} · Ascend C 映射流水`,
      shortName: meta.shortName || `${meta.operator || 'Custom'} · 映射`,
      tag: meta.tag || 'Ascend C 算子无关映射',
      operator: meta.operator || 'CustomOp',
      shape: meta.shape || '—',
      dtype: meta.dtype || 'BF16',
      kernel: meta.kernel || sourceMap.file,
      hardwareNote: meta.hardwareNote || `${arch.shortName} · Ascend C Mapping Layer`,
      defaultBase: verId,
      defaultCand: verId,
      source: { file: sourceMap.file, lang: sourceMap.language, lines: sourceMap.lines.map(l => l.text) },
      sourceMap,
      isa: { file: (meta.operator || 'kernel').toLowerCase() + '.isa', lines: isaLines },
      versions: { [verId]: versionObj }
    };
  }

  // -------------------------------------------------------------------------
  // 5. Legacy NPU_WORKBENCH_DATA -> 14-Lane Unified IR Upgrade Adapter
  // -------------------------------------------------------------------------
  function upgradeLegacyDataset(ds) {
    if (!ds) return null;
    if (ds.schema_version === PipelineIR.SCHEMA_VERSION) return ds;

    const lang = ds.source?.lang || 'python';
    const parser = sourceParsers.get(lang) || parsePythonSource;
    const sourceMap = parser(ds.source?.lines || [], ds.source?.file || 'kernel.py');
    const isaLines = ds.isa?.lines || [];
    const freqGhz = PipelineIR.DEFAULT_FREQ_GHZ;

    // Legacy 13-lane index -> New 14-lane index mapping (splitting lane 3 Fixpipe into 3=FixP->GM / 4=FixP->UB)
    const mapLegacyLane = (oldLane, isaLine) => {
      if (oldLane <= 2) return oldLane;
      if (oldLane === 3) {
        const text = ((isaLine?.op || '') + ' ' + (isaLine?.args || '')).toUpperCase();
        return /UB|L1|LOCAL/.test(text) ? 4 : 3;
      }
      return oldLane + 1; // old 4..12 -> new 5..13
    };

    const versions = {};
    for (const [vid, v] of Object.entries(ds.versions || {})) {
      const slotCounter = new Map();
      const events = (v.events || []).map((tuple, idx) => {
        const [oldLane, startUs, durUs, srcLine, isaIdx] = tuple;
        const isaLine = isaLines[isaIdx] || {};
        const laneId = mapLegacyLane(oldLane, isaLine);
        const laneSpec = PipelineIR.LANES[laneId];
        const slotKey = laneSpec.subcore + ':' + laneSpec.pipe;
        const cnt = slotCounter.get(slotKey) || 0;
        slotCounter.set(slotKey, cnt + 1);

        const resolved = resolvePipeAndLane({
          subcore: laneSpec.subcore,
          pipe: laneSpec.pipe,
          opcode: isaLine.op || laneSpec.short,
          args: isaLine.args || ''
        });
        const srcLineObj = sourceMap.lines[(srcLine || 1) - 1];
        const dataInfo = inferDataIdentity(
          { opcode: isaLine.op || laneSpec.short, args: isaLine.args || '' },
          resolved,
          srcLineObj ? srcLineObj.text : ''
        );
        const defaultBytes = laneSpec.pipe === 'MTE2' ? 32768
          : laneSpec.pipe === 'MTE1' ? 16384
          : laneSpec.pipe === 'MTE3' ? 16384
          : (laneSpec.pipe === 'FIXP_GM' || laneSpec.pipe === 'FIXP_UB') ? 16384
          : 0;
        const isWait = /WAIT|BAR|SYNC/i.test(isaLine.op || '');
        return {
          id: idx,
          laneId,
          subcore: laneSpec.subcore,
          pipe: laneSpec.pipe,
          opcode: isaLine.op || laneSpec.short,
          args: isaLine.args || laneSpec.full,
          startUs,
          durUs,
          startCycle: Math.round(startUs * freqGhz * 1000),
          durCycle: Math.max(1, Math.round(durUs * freqGhz * 1000)),
          bytes: dataInfo.bytes || defaultBytes,
          tensorName: dataInfo.tensorName,
          tensorRole: dataInfo.tensorRole,
          dtype: dataInfo.dtype || 'BF16',
          layout: dataInfo.layout || '',
          shapeTag: dataInfo.shapeTag || '',
          bankGroup: dataInfo.bankGroup || '',
          l2Policy: dataInfo.l2Policy || '',
          pathId: resolved.pathId,
          srcMem: resolved.srcMem,
          dstMem: resolved.dstMem,
          srcLine: srcLine || 1,
          isaIdx: isaIdx || 0,
          slot: cnt % 2 === 0 ? 'PING' : 'PONG',
          iterTag: `tile_${Math.floor(cnt / 2)}`,
          stallCycles: isWait ? Math.round(durUs * freqGhz * 400) : 0,
          stallReason: isWait ? (isaLine.op + ' · 同步等待') : '',
          deps: []
        };
      });

      const upgradedWait = Array.isArray(v.waitRatios) && v.waitRatios.length === 13
        ? [v.waitRatios[0], v.waitRatios[1], v.waitRatios[2], v.waitRatios[3], v.waitRatios[3], ...v.waitRatios.slice(4)]
        : v.waitRatios;

      versions[vid] = Object.assign({}, v, {
        freqGhz,
        waitRatios: upgradedWait,
        events
      });
    }

    return Object.assign({}, ds, {
      schema_version: PipelineIR.SCHEMA_VERSION,
      arch_id: ArchProfiles.DEFAULT_ARCH_ID,
      sourceMap,
      versions
    });
  }

  // -------------------------------------------------------------------------
  // 6. Built-in Ascend C Templates + Real-Case / PR #3 Synthesis Adapter
  // -------------------------------------------------------------------------
  const ASCENDC_TEMPLATES = {
    matmul_v3: {
      file: 'matmul_v3_custom.cpp',
      code: [
        '// Ascend C MatMulV3 Kernel (1 AIC Cube + Optional FixPipe Post-Op)',
        '#include "kernel_operator.h"',
        'using namespace AscendC;',
        'template <typename aType, typename bType, typename cType>',
        'class MatMulV3Custom {',
        'public:',
        '  __aicore__ inline void Init(GM_ADDR a, GM_ADDR b, GM_ADDR c, TCubeTiling& t) {',
        '    blockIdx = GetBlockIdx();',
        '    aGm.SetGlobalBuffer((__gm__ aType*)a + blockIdx * t.baseM * t.K);',
        '    bGm.SetGlobalBuffer((__gm__ bType*)b);',
        '    cGm.SetGlobalBuffer((__gm__ cType*)c + blockIdx * t.baseM * t.N);',
        '    pipe.InitBuffer(inQueueA1, 2, t.baseM * t.baseK * sizeof(aType));',
        '    pipe.InitBuffer(inQueueB1, 2, t.baseK * t.baseN * sizeof(bType));',
        '  }',
        '  __aicore__ inline void Process() {',
        '    for (int32_t k = 0; k < kTiles; ++k) {',
        '      CopyInL1(k);          // MTE2: GM -> L1 (Double Buffer Ping/Pong)',
        '      LoadL1ToL0(k);        // MTE1: L1 -> L0A / L0B',
        '      ComputeCube(k);       // CUBE: L0A x L0B -> L0C Accumulate',
        '    }',
        '    CopyOutFixPipe();       // FixPipe: L0C -> GM (ND/NZ Writeback)',
        '  }',
        '  __aicore__ inline void CopyInL1(int32_t k) {',
        '    auto a1Local = inQueueA1.AllocTensor<aType>();',
        '    auto b1Local = inQueueB1.AllocTensor<bType>();',
        '    DataCopy(a1Local, aGm[k * baseK], tileBytesA); // GM -> L1 (MTE2)',
        '    DataCopy(b1Local, bGm[k * baseK], tileBytesB); // GM -> L1 (L2 Bypass)',
        '    inQueueA1.EnQue(a1Local);',
        '    inQueueB1.EnQue(b1Local);',
        '  }',
        '  __aicore__ inline void LoadL1ToL0(int32_t k) {',
        '    auto a1 = inQueueA1.DeQue<aType>();',
        '    auto b1 = inQueueB1.DeQue<bType>();',
        '    LoadData(l0aLocal, a1, loadParamsA); // L1 -> L0A (MTE1)',
        '    LoadData(l0bLocal, b1, loadParamsB); // L1 -> L0B (MTE1)',
        '    inQueueA1.FreeTensor(a1);',
        '    inQueueB1.FreeTensor(b1);',
        '  }',
        '  __aicore__ inline void ComputeCube(int32_t k) {',
        '    WaitFlag<HardEvent::MTE1_M>(EVENT_ID0);',
        '    Mmad(l0cLocal, l0aLocal, l0bLocal, mmadParams); // CUBE MMA',
        '    SetFlag<HardEvent::M_MTE1>(EVENT_ID0);',
        '  }',
        '  __aicore__ inline void CopyOutFixPipe() {',
        '    WaitFlag<HardEvent::M_FIX>(EVENT_ID0);',
        '    Fixpipe(cGm, l0cLocal, fixParams); // L0C -> FixPipe -> GM',
        '  }',
        '};'
      ].join('\n')
    },
    flash_fusion: {
      file: 'flash_attn_mix_aic_2aiv.cpp',
      code: [
        '// Ascend C Mix AIC + 2×AIV Fused FlashAttention Kernel (FixP -> UB Direct)',
        '#include "kernel_operator.h"',
        'using namespace AscendC;',
        'class FlashAttnMixKernel {',
        'public:',
        '  __aicore__ inline void Process() {',
        '    for (int32_t kv = 0; kv < kvTiles; ++kv) {',
        '      // --- AIC Cube Stage: Q @ K^T ---',
        '      DataCopy(a1Local, qGm, qBytes);                  // AIC MTE2: GM -> L1',
        '      DataCopy(b1Local, kGm[kv], kBytes);              // AIC MTE2: GM -> L1',
        '      LoadData(l0aLocal, a1Local, loadA);              // AIC MTE1: L1 -> L0A',
        '      LoadData(l0bLocal, b1Local, loadB);              // AIC MTE1: L1 -> L0B',
        '      Mmad(l0cLocal, l0aLocal, l0bLocal, mmadQK);      // AIC CUBE: Q @ K^T -> L0C',
        '      Fixpipe(ubScoreLocal, l0cLocal, fix2UbParams);   // FixPipe -> AIV1/AIV2 UB 直通',
        '      CrossCoreSetFlag<0x2, PIPE_FIX>(SYNC_C2V);       // SSBuf 通知双 AIV 就绪',
        '      // --- AIV1 & AIV2 Vector Stage: Online Softmax ---',
        '      CrossCoreWaitFlag(SYNC_C2V);                     // SSBuf 等待 AIC FixPipe',
        '      ReduceMax(mNewUb, ubScoreLocal, tileSize);       // AIV Vector: 行最大值',
        '      Sub(ubScoreLocal, ubScoreLocal, mNewUb, len);    // AIV Vector: Shift',
        '      Exp(ubProbLocal, ubScoreLocal, len);             // AIV SFU: Exp',
        '      ReduceSum(lSumUb, ubProbLocal, tileSize);        // AIV Vector: 行求和',
        '      DataCopy(a1ProbL1, ubProbLocal, probBytes);      // UB -> L1 片上直连回写',
        '      // --- Output Epilogue ---',
        '      DataCopy(vUbLocal, vGm[kv], vBytes);             // AIV MTE2: GM -> UB',
        '      Mul(outUbLocal, ubProbLocal, invSumUb, len);     // AIV Vector: 归一化',
        '      DataCopy(outGm[kv], outUbLocal, outBytes);       // AIV MTE3: UB -> GM',
        '    }',
        '  }',
        '};'
      ].join('\n')
    },
    rmsnorm_vector: {
      file: 'rmsnorm_aiv_custom.cpp',
      code: [
        '// Ascend C Pure Vector RMSNorm Kernel (2×AIV Symmetric Split)',
        '#include "kernel_operator.h"',
        'using namespace AscendC;',
        'class RmsNormCustom {',
        'public:',
        '  __aicore__ inline void Process() {',
        '    for (int32_t row = 0; row < rowsPerCore; ++row) {',
        '      CopyIn(row);',
        '      Compute(row);',
        '      CopyOut(row);',
        '    }',
        '  }',
        '  __aicore__ inline void CopyIn(int32_t row) {',
        '    auto xLocal = inQueueX.AllocTensor<half>();',
        '    DataCopy(xLocal, xGm[row * hidden], rowBytes);     // AIV MTE2: GM -> UB',
        '    inQueueX.EnQue(xLocal);',
        '  }',
        '  __aicore__ inline void Compute(int32_t row) {',
        '    auto xLocal = inQueueX.DeQue<half>();',
        '    auto yLocal = outQueueY.AllocTensor<half>();',
        '    Mul(sqLocal, xLocal, xLocal, hidden);              // AIV Vector: x^2',
        '    ReduceSum(meanLocal, sqLocal, hidden);             // AIV Vector: sum(x^2)',
        '    Rsqrt(rstdLocal, meanLocal, 1);                    // AIV SFU: 1 / sqrt(mean+eps)',
        '    Mul(yLocal, xLocal, rstdLocal, hidden);            // AIV Vector: normalize',
        '    Mul(yLocal, yLocal, gammaLocal, hidden);           // AIV Vector: scale gamma',
        '    outQueueY.EnQue(yLocal);',
        '    inQueueX.FreeTensor(xLocal);',
        '  }',
        '  __aicore__ inline void CopyOut(int32_t row) {',
        '    auto yLocal = outQueueY.DeQue<half>();',
        '    DataCopy(yGm[row * hidden], yLocal, rowBytes);     // AIV MTE3: UB -> GM',
        '    outQueueY.FreeTensor(yLocal);',
        '  }',
        '};'
      ].join('\n')
    }
  };

  /**
   * Generate a realistic raw instruction stream for any operator case based on
   * real measured timing (µs), shape, kernel name, and optional A5 PMU ratios,
   * then run it through the exact same operator-agnostic `translate()` layer!
   */
  function synthesizeFromOperatorCase(payload) {
    const p = payload || {};
    const opName = p.op || p.operator || 'MatMulV3';
    const kernel = p.kernel || '';
    const pmu = p.pmu || {};
    const measuredUs = Math.max(0.5, Number(p.measuredUs || p.us || p.currentUs || 16.0));
    const nativeUs = Number(p.nativeUs || measuredUs * 1.12);
    const freqGhz = PipelineIR.DEFAULT_FREQ_GHZ;

    // Classify operator archetype from real kernel name / PMU telemetry
    const hasCube = pmu.aic_mac > 0.02 || /matmul|gemm|mm|cube|conv|mla|attn|linear|proj|gmm/i.test(opName + ' ' + kernel);
    const hasVec = pmu.aiv_vec > 0.02 || /norm|softmax|rope|swiglu|gelu|silu|add|mul|attn|mla|vector|mix/i.test(opName + ' ' + kernel);
    const isMix = hasCube && hasVec;
    const isPureVec = !hasCube && hasVec;

    const tpl = isMix ? ASCENDC_TEMPLATES.flash_fusion
      : isPureVec ? ASCENDC_TEMPLATES.rmsnorm_vector
      : ASCENDC_TEMPLATES.matmul_v3;

    // Derive pipe active budgets from real PMU ratios if present, else realistic physical defaults
    const rMac = Number(pmu.aic_mac ?? (hasCube ? (isMix ? 0.56 : 0.72) : 0));
    const rMte2 = Number(pmu.aic_mte2 ?? (hasCube ? (measuredUs < 15 ? 0.68 : 0.54) : 0));
    const rMte1 = Number(pmu.aic_mte1 ?? (hasCube ? 0.42 : 0));
    const rFixp = Number(pmu.aic_fixpipe ?? (hasCube ? 0.24 : 0));
    const rVec = Number(pmu.aiv_vec ?? (hasVec ? (isPureVec ? 0.64 : 0.46) : 0));
    const rVMte2 = Number(pmu.aiv_mte2 ?? (hasVec ? (isPureVec ? 0.74 : 0.28) : 0));
    const rVMte3 = Number(pmu.aiv_mte3 ?? (hasVec ? (isPureVec ? 0.58 : 0.24) : 0));

    function buildStream(totalUs, optFactor) {
      const tiles = Math.max(4, Math.min(12, Math.round(totalUs < 12 ? 5 : totalUs < 80 ? 8 : 10)));
      const step = totalUs / (tiles + 1.2);
      const list = [];

      if (isPureVec) {
        for (let k = 0; k < tiles; k++) {
          const base = 0.06 * totalUs + k * step * 0.92;
          const m2 = Math.max(0.05, step * Math.min(0.95, rVMte2 * optFactor));
          const vc = Math.max(0.05, step * Math.min(0.92, rVec));
          const m3 = Math.max(0.04, step * Math.min(0.85, rVMte3 * optFactor));
          ['AIV1', 'AIV2'].forEach((sc, idx) => {
            const skew = idx * step * 0.05;
            list.push({ subcore: sc, pipe: 'SCALAR', opcode: 'SET_FLAG', args: 'PIPE_S -> PIPE_MTE2', startUs: base + skew, durUs: step * 0.08 });
            list.push({ subcore: sc, pipe: 'MTE2', opcode: 'COPY_GM2UB', args: `UB[${k % 2}], GM_X`, startUs: base + skew + step * 0.05, durUs: m2, bytes: 16384 });
            list.push({ subcore: sc, pipe: 'VECTOR', opcode: k % 2 ? 'VRSQRT.F32' : 'VMUL.BF16', args: `UB[${k % 2}], VR0`, startUs: base + skew + m2 * 0.65, durUs: vc, stallCycles: optFactor > 1 ? Math.round(step * 80) : 0 });
            list.push({ subcore: sc, pipe: 'MTE3', opcode: 'COPY_UB2GM', args: `GM_Y, UB[${k % 2}]`, startUs: base + skew + m2 * 0.65 + vc * 0.85, durUs: m3, bytes: 16384 });
          });
        }
      } else if (isMix) {
        for (let k = 0; k < tiles; k++) {
          const base = 0.04 * totalUs + k * step * 0.9;
          const m2 = Math.max(0.05, step * Math.min(0.92, rMte2 * optFactor));
          const m1 = Math.max(0.04, step * Math.min(0.75, rMte1));
          const cu = Math.max(0.06, step * Math.min(0.92, rMac));
          const fp = Math.max(0.04, step * Math.min(0.55, rFixp));
          const vc = Math.max(0.06, step * Math.min(0.85, rVec));
          const vm2 = Math.max(0.04, step * Math.min(0.55, rVMte2));
          const vm3 = Math.max(0.04, step * Math.min(0.45, rVMte3));
          list.push({ subcore: 'AIC', pipe: 'SCALAR', opcode: 'SET_FLAG', args: 'PIPE_S -> PIPE_MTE2', startUs: base, durUs: step * 0.07 });
          list.push({ subcore: 'AIC', pipe: 'MTE2', opcode: 'LOAD_GM2L1', args: `L1[${k % 2}], GM_KV`, startUs: base + step * 0.04, durUs: m2, bytes: 32768 });
          list.push({ subcore: 'AIC', pipe: 'MTE1', opcode: 'LOAD_L12L0', args: `L0A, L0B, L1[${k % 2}]`, startUs: base + m2 * 0.62, durUs: m1, bytes: 16384 });
          list.push({ subcore: 'AIC', pipe: 'CUBE', opcode: 'MMAD.BF16', args: `L0C[${k % 2}], L0A, L0B`, startUs: base + m2 * 0.62 + m1 * 0.55, durUs: cu, stallCycles: optFactor > 1 ? Math.round(step * 90) : 0 });
          list.push({ subcore: 'AIC', pipe: 'FIXP_UB', opcode: 'FIXP_L0C2UB', args: `UB0[${k % 2}], L0C[${k % 2}]`, startUs: base + m2 * 0.62 + m1 * 0.55 + cu * 0.82, durUs: fp, bytes: 16384 });
          list.push({ subcore: 'AIC', pipe: 'SCALAR', opcode: 'CROSS_CORE_SET_FLAG', args: 'SSBuf -> AIV1/AIV2', startUs: base + m2 * 0.62 + m1 * 0.55 + cu * 0.82 + fp, durUs: step * 0.06 });
          ['AIV1', 'AIV2'].forEach((sc, idx) => {
            const vBase = base + m2 * 0.62 + m1 * 0.55 + cu * 0.85 + fp * 0.7 + idx * step * 0.04;
            list.push({ subcore: sc, pipe: 'SCALAR', opcode: 'CROSS_CORE_WAIT_FLAG', args: 'WAIT SSBuf SYNC_C2V', startUs: vBase - step * 0.08, durUs: step * 0.1, stallCycles: optFactor > 1 ? Math.round(step * 110) : Math.round(step * 35) });
            list.push({ subcore: sc, pipe: 'MTE2', opcode: 'COPY_GM2UB', args: `UB_V[${k % 2}], GM_V`, startUs: vBase, durUs: vm2, bytes: 16384 });
            list.push({ subcore: sc, pipe: 'VECTOR', opcode: idx === 0 ? 'VEXP.F32' : 'VADD.REDUCE', args: `UB[${k % 2}], SFU`, startUs: vBase + vm2 * 0.35, durUs: vc });
            list.push({ subcore: sc, pipe: 'MTE3', opcode: 'COPY_UB2GM', args: `GM_OUT, UB[${k % 2}]`, startUs: vBase + vm2 * 0.35 + vc * 0.82, durUs: vm3, bytes: 16384 });
          });
        }
      } else {
        // Pure Cube / MatMulV3
        for (let k = 0; k < tiles; k++) {
          const base = 0.03 * totalUs + k * step * 0.88;
          const m2 = Math.max(0.05, step * Math.min(0.95, rMte2 * optFactor));
          const m1 = Math.max(0.04, step * Math.min(0.82, rMte1));
          const cu = Math.max(0.06, step * Math.min(0.96, rMac));
          list.push({ subcore: 'AIC', pipe: 'SCALAR', opcode: 'SET_FLAG', args: 'PIPE_S -> PIPE_MTE2', startUs: base, durUs: step * 0.06 });
          list.push({ subcore: 'AIC', pipe: 'MTE2', opcode: 'LOAD_GM2L1', args: `L1_A[${k % 2}], GM_A`, startUs: base + step * 0.03, durUs: m2 * 0.55, bytes: 32768, tensorName: 'A 激活块', tensorRole: 'input_a', bankGroup: k % 2 === 0 ? 'BG0-1' : 'BG2-3', dtype: 'BF16', layout: 'ND' });
          list.push({ subcore: 'AIC', pipe: 'MTE2', opcode: 'LOAD_GM2L1', args: `L1_B[${k % 2}], GM_B (L2Bypass)`, startUs: base + step * 0.03 + m2 * 0.45, durUs: m2 * 0.55, bytes: 32768, tensorName: 'B 权重块', tensorRole: 'weight', bankGroup: k % 2 === 0 ? 'BG4-5' : 'BG6-7', l2Policy: 'L2 Bypass', dtype: 'BF16', layout: 'NZ' });
          list.push({ subcore: 'AIC', pipe: 'MTE1', opcode: 'LOAD_L12L0', args: `L0A, L0B, L1[${k % 2}]`, startUs: base + m2 * 0.7, durUs: m1, bytes: 32768, tensorName: k % 2 === 0 ? 'A→L0A 分块' : 'B→L0B 分块', tensorRole: k % 2 === 0 ? 'input_a' : 'weight', bankGroup: k % 2 === 0 ? 'BG0-1' : 'BG4-5', dtype: 'BF16' });
          list.push({ subcore: 'AIC', pipe: 'CUBE', opcode: 'MMAD.BF16', args: `L0C[${k % 2}], L0A, L0B`, startUs: base + m2 * 0.7 + m1 * 0.5, durUs: cu, bytes: 65536, tensorName: 'C 累加矩阵 (FP32)', tensorRole: 'accum', bankGroup: 'L0C-B0', dtype: 'FP32', stallCycles: optFactor > 1 ? Math.round(step * 95) : 0 });
          if (k === tiles - 1 || k % 3 === 2) {
            const fp = Math.max(0.05, step * Math.min(0.65, Math.max(0.22, rFixp)));
            list.push({ subcore: 'AIC', pipe: 'FIXP_GM', opcode: 'FIXP_L0C2GM', args: `GM_C, L0C[${k % 2}]`, startUs: base + m2 * 0.7 + m1 * 0.5 + cu * 0.85, durUs: fp, bytes: 65536, tensorName: 'Out 输出矩阵', tensorRole: 'output', bankGroup: 'BG0-3', dtype: 'BF16', layout: 'ND' });
          }
        }
      }
      return list;
    }

    const baseDs = translate({
      code: tpl.code,
      fileName: tpl.file,
      language: 'ascendc',
      instructions: buildStream(nativeUs, 1.15),
      versionId: 'baseline',
      versionLabel: p.baseLabel || 'Baseline (Native)',
      shortLabel: p.baseShort || 'Native',
      formalUs: nativeUs,
      activeCores: Number(pmu.blk || p.blockNum || 28),
      resources: {
        l1: 68, ub0: isMix || isPureVec ? 54 : 18, ub1: isMix || isPureVec ? 51 : 18,
        reg0: 22, reg1: 21, regTotal: 32,
        bankConflict: Number(pmu.bank_cflt || 1.9),
        l2Hit: Number(pmu.aic_l2_r_pct || 52.4)
      },
      note: p.baseNote || `基线实测 ${nativeUs.toFixed(3)} μs`,
      meta: {
        id: p.id || ('case_' + String(p.caseId || opName).replace(/[^a-zA-Z0-9_]/g, '_')),
        name: p.name || `${opName}${p.shape ? ' · ' + p.shape : ''} (${p.caseId || '实测映射'})`,
        shortName: p.shortName || `${opName} · ${p.caseId || p.shape || '实测'}`,
        operator: opName,
        shape: p.shape || '—',
        dtype: p.dtype || 'BF16',
        kernel: kernel || tpl.file,
        hardwareNote: p.hardwareNote || `Ascend 950DT · ${p.caseId ? '用例 ' + p.caseId + ' · ' : ''}Ascend C 映射流水`
      }
    });

    const candDs = translate({
      code: tpl.code,
      fileName: tpl.file,
      language: 'ascendc',
      instructions: buildStream(measuredUs, 0.94),
      versionId: 'current',
      versionLabel: p.candLabel || 'Current (实测 / 优化)',
      shortLabel: p.candShort || 'Current',
      formalUs: measuredUs,
      activeCores: Number(pmu.blk || p.blockNum || 28),
      resources: {
        l1: 60, ub0: isMix || isPureVec ? 46 : 16, ub1: isMix || isPureVec ? 45 : 16,
        reg0: 19, reg1: 19, regTotal: 32,
        bankConflict: Number(pmu.bank_cflt || 1.2),
        l2Hit: Number(pmu.aic_l2_r_pct || 64.8)
      },
      note: p.candNote || `实测 ${measuredUs.toFixed(3)} μs · ${p.shape || ''}${kernel ? ' · ' + kernel : ''}`,
      meta: { id: baseDs.id, operator: opName, shape: p.shape, dtype: p.dtype, kernel }
    });

    if (Array.isArray(p.extraVersions)) {
      for (const ev of p.extraVersions) {
        if (!ev || !ev.id) continue;
        const extraDs = translate({
          code: tpl.code,
          fileName: tpl.file,
          language: 'ascendc',
          instructions: buildStream(Math.max(0.5, Number(ev.formalUs) || measuredUs), Number(ev.optFactor) || 1.0),
          versionId: ev.id,
          versionLabel: ev.label || ev.id,
          shortLabel: ev.shortLabel || ev.id,
          formalUs: Math.max(0.5, Number(ev.formalUs) || measuredUs),
          activeCores: Number(pmu.blk || p.blockNum || 28),
          resources: {
            l1: 64, ub0: isMix || isPureVec ? 50 : 17, ub1: isMix || isPureVec ? 48 : 17,
            reg0: 20, reg1: 20, regTotal: 32,
            bankConflict: Number(pmu.bank_cflt || 1.5),
            l2Hit: Number(pmu.aic_l2_r_pct || 58.0)
          },
          note: ev.note || `${ev.label || ev.id} · ${Number(ev.formalUs || measuredUs).toFixed(3)} μs`,
          meta: { id: baseDs.id, operator: opName, shape: p.shape, dtype: p.dtype, kernel }
        });
        baseDs.versions[ev.id] = extraDs.versions[ev.id];
      }
    }

    baseDs.versions.current = candDs.versions.current;
    baseDs.defaultBase = 'baseline';
    baseDs.defaultCand = 'current';
    baseDs.group = p.group || '';
    baseDs.model = p.model || '';
    baseDs.scene = p.scene || '';
    baseDs.phase = p.phase || '';
    baseDs.linearCaseId = p.linearCaseId || '';
    baseDs.caseContext = p;
    return baseDs;
  }

  /**
   * Sample instruction streams paired with ASCENDC_TEMPLATES for the interactive Mapper Modal.
   */
  const SAMPLE_TRACES = {
    matmul_v3: [
      '# 格式支持: JSON / JSONL / CSV / ASM 文本（可附带 tensor / bytes / bg 等数据元数据）',
      '0x1000 [AIC.SCALAR] SET_FLAG t=0.05 dur=0.10 line=16',
      '0x1008 [AIC.MTE2] LOAD_GM2L1 t=0.12 dur=0.95 dst=AIC.L1 tensor=A_激活块 bytes=32768 bg=BG0-1 dtype=BF16 line=26',
      '0x1010 [AIC.MTE2] LOAD_GM2L1 t=0.95 dur=0.92 dst=AIC.L1 tensor=B_权重块 bytes=32768 bg=BG4-5 dtype=BF16 layout=NZ line=27',
      '0x1018 [AIC.MTE1] LOAD_L12L0 t=1.10 dur=0.55 dst=AIC.L0A tensor=A_L0A_Tile bytes=16384 bg=BG0-1 line=34',
      '0x1020 [AIC.MTE1] LOAD_L12L0 t=1.68 dur=0.52 dst=AIC.L0B tensor=B_L0B_Tile bytes=16384 bg=BG4-5 line=35',
      '0x1028 [AIC.CUBE] MMAD.BF16 t=1.80 dur=1.45 dst=AIC.L0C tensor=C_累加矩阵 bytes=65536 dtype=FP32 line=41',
      '0x1030 [AIC.MTE2] LOAD_GM2L1 t=1.95 dur=0.90 dst=AIC.L1 tensor=A_激活块 bytes=32768 bg=BG2-3 line=26',
      '0x1038 [AIC.MTE1] LOAD_L12L0 t=2.88 dur=0.52 dst=AIC.L0A tensor=A_L0A_Tile bytes=16384 bg=BG2-3 line=34',
      '0x1040 [AIC.CUBE] MMAD.BF16 t=3.32 dur=1.48 dst=AIC.L0C tensor=C_累加矩阵 bytes=65536 stall=120 line=41',
      '0x1048 [AIC.FIXP_GM] FIXP_L0C2GM t=4.85 dur=0.68 dst=OUT tensor=Out_输出矩阵 bytes=65536 bg=BG0-3 dtype=BF16 line=46'
    ].join('\n'),
    flash_fusion: [
      '# Mix AIC + 2×AIV 融合算子示例（含数据身份、数据量、BankGroup 与 FixPipe -> UB 直通）',
      '0x2000 [AIC.MTE2] LOAD_GM2L1 t=0.10 dur=0.88 dst=AIC.L1 tensor=K_Cache块 bytes=32768 bg=BG0-1 dtype=BF16 line=9',
      '0x2008 [AIC.MTE1] LOAD_L12L0 t=0.72 dur=0.42 dst=AIC.L0A tensor=Q_K_L0块 bytes=16384 bg=BG0-1 line=11',
      '0x2010 [AIC.CUBE] MMAD.BF16 t=1.05 dur=1.18 dst=AIC.L0C tensor=QK_Score bytes=32768 dtype=FP32 line=13',
      '0x2018 [AIC.FIXP_UB] FIXP_L0C2UB t=2.24 dur=0.54 dst=AIV1.UB tensor=QK_Score bytes=16384 bg=BG0-1 dtype=FP32 line=14',
      '0x2020 [AIC.SCALAR] CROSS_CORE_SET_FLAG t=2.78 dur=0.08 dst=SSBuf tensor=Sync_C2V line=15',
      '0x2028 [AIV1.SCALAR] CROSS_CORE_WAIT_FLAG t=2.65 dur=0.22 dst=SSBuf tensor=Wait_C2V stall=180 line=17',
      '0x2030 [AIV2.SCALAR] CROSS_CORE_WAIT_FLAG t=2.68 dur=0.22 dst=SSBuf tensor=Wait_C2V stall=180 line=17',
      '0x2038 [AIV1.VECTOR] VEXP.F32 t=2.88 dur=0.92 dst=AIV1.SFU tensor=Prob_P块 bytes=16384 bg=BG2-3 dtype=FP32 line=20',
      '0x2040 [AIV2.VECTOR] VADD.REDUCE t=2.92 dur=0.88 dst=AIV2.VECTOR tensor=RowSum_L bytes=8192 bg=BG4-5 dtype=FP32 line=21',
      '0x2048 [AIV1.MTE2] COPY_GM2UB t=3.10 dur=0.58 dst=AIV1.UB tensor=V_Cache块 bytes=16384 bg=BG6-7 dtype=BF16 line=24',
      '0x2050 [AIV1.MTE3] COPY_UB2GM t=3.88 dur=0.52 dst=OUT tensor=Attn_Out bytes=16384 bg=BG0-1 dtype=BF16 line=26',
      '0x2058 [AIV2.MTE3] COPY_UB2GM t=3.92 dur=0.50 dst=OUT tensor=Attn_Out bytes=16384 bg=BG2-3 dtype=BF16 line=26'
    ].join('\n'),
    rmsnorm_vector: [
      '# 纯 Vector 算子示例（2×AIV 对称分块）',
      '0x3000 [AIV1.MTE2] COPY_GM2UB t=0.08 dur=0.82 dst=AIV1.UB bytes=16384 line=15',
      '0x3008 [AIV2.MTE2] COPY_GM2UB t=0.12 dur=0.80 dst=AIV2.UB bytes=16384 line=15',
      '0x3010 [AIV1.VECTOR] VMUL.BF16 t=0.68 dur=0.72 dst=AIV1.VECTOR line=21',
      '0x3018 [AIV2.VECTOR] VMUL.BF16 t=0.72 dur=0.70 dst=AIV2.VECTOR line=21',
      '0x3020 [AIV1.VECTOR] VRSQRT.F32 t=1.42 dur=0.45 dst=AIV1.SFU line=23',
      '0x3028 [AIV2.VECTOR] VRSQRT.F32 t=1.44 dur=0.44 dst=AIV2.SFU line=23',
      '0x3030 [AIV1.MTE3] COPY_UB2GM t=1.90 dur=0.66 dst=OUT bytes=16384 line=31',
      '0x3038 [AIV2.MTE3] COPY_UB2GM t=1.94 dur=0.64 dst=OUT bytes=16384 line=31'
    ].join('\n')
  };

  return {
    ASCENDC_API_RULES,
    ASCENDC_TEMPLATES,
    SAMPLE_TRACES,
    registerSourceParser(lang, fn) { sourceParsers.set(String(lang).toLowerCase(), fn); },
    registerTraceAdapter(format, fn) { traceAdapters.set(String(format).toLowerCase(), fn); },
    parseAscendCSource,
    parsePythonSource,
    parseRawInstructions,
    parseMsopprofTrace,
    translateMsopprof,
    resolvePipeAndLane,
    translate,
    upgradeLegacyDataset,
    synthesizeFromOperatorCase
  };
});
