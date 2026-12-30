import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();

const ArchProfiles = require(path.join(root, 'src/core/arch-profiles.js'));
const PipelineIR = require(path.join(root, 'src/core/pipeline-ir.js'));
const AscendCMapper = require(path.join(root, 'src/core/ascendc-mapper.js'));

// 1. ArchProfiles verification (1 AIC + 2 AIV + OUT + SSBuf + FixP->UB + UB<->L1)
const arch = ArchProfiles.get(ArchProfiles.DEFAULT_ARCH_ID);
assert.equal(arch.subcores.length, 3, 'Should define AIC, AIV1, AIV2');
const unitIds = new Set(arch.units.map(u => u.id));
for (const reqId of ['OUT', 'SSBuf', 'AIC.L1', 'AIC.L0A', 'AIC.L0B', 'AIC.BT', 'AIC.FP', 'AIC.CUBE', 'AIC.L0C', 'AIC.FixP', 'AIC.SCALAR', 'AIV1.VECTOR', 'AIV1.SFU', 'AIV1.REG', 'AIV1.UB', 'AIV2.VECTOR', 'AIV2.UB']) {
  assert.ok(unitIds.has(reqId), `Missing architecture unit: ${reqId}`);
}
const pathIds = new Set(arch.paths.map(p => p.id));
for (const reqPath of ['path_gm_to_l1', 'path_l1_to_l0a', 'path_fixp_to_gm', 'path_fixp_to_aiv1_ub', 'path_fixp_to_aiv2_ub', 'path_aiv1_ub_to_l1', 'path_ssbuf_aic']) {
  assert.ok(pathIds.has(reqPath), `Missing datapath: ${reqPath}`);
}

// 2. Pure IR -> Pipeline normalization WITHOUT any source code
const pureIrDataset = PipelineIR.normalizeIR({
  id: 'pure_ir_test',
  operator: 'GenericFusionOp',
  freq_ghz: 1.65,
  core_cycles: [18000, 17500, 19200, 16800, 18100, 17900, 0, 0],
  events: [
    { subcore: 'AIC', pipe: 'MTE2', opcode: 'LOAD_GM2L1', start_us: 0.2, dur_us: 2.0, src_mem: 'OUT', dst_mem: 'AIC.L1' },
    { subcore: 'AIC', pipe: 'MTE1', opcode: 'LOAD_L12L0', start_us: 1.5, dur_us: 1.0, src_mem: 'AIC.L1', dst_mem: 'AIC.L0A' },
    { subcore: 'AIC', pipe: 'CUBE', opcode: 'MMAD.BF16', start_us: 2.0, dur_us: 3.2, src_mem: 'AIC.L0A', dst_mem: 'AIC.L0C' },
    { subcore: 'AIC', pipe: 'FIXP_UB', opcode: 'FIXP_L0C2UB', start_us: 5.2, dur_us: 1.1, src_mem: 'AIC.L0C', dst_mem: 'AIV1.UB' },
    { subcore: 'AIV1', pipe: 'VECTOR', opcode: 'VEXP.F32', start_us: 6.3, dur_us: 2.4, src_mem: 'AIV1.UB', dst_mem: 'AIV1.SFU' },
    { subcore: 'AIV1', pipe: 'MTE3', opcode: 'COPY_UB2GM', start_us: 8.7, dur_us: 1.2, src_mem: 'AIV1.UB', dst_mem: 'OUT' }
  ]
});
assert.equal(pureIrDataset.schema_version, '2.0');
const ver = pureIrDataset.versions.ir_v1;
assert.equal(ver.events.length, 6);
const analysis = PipelineIR.analyzeVersion(ver, { coreCount: 8 });
assert.equal(analysis.cores.criticalCoreId, 2);
assert.ok(analysis.cores.loadBalancePct > 90 && analysis.cores.loadBalancePct < 100);
assert.ok(analysis.components.transferGm.items.length === 3, 'GM transfer must split MTE2, MTE3, FixP->GM');
assert.ok(analysis.components.transferOnChip.items.length === 2, 'On-chip transfer must split MTE1, FixP->UB');
assert.ok(analysis.components.compute.items.length === 2, 'Compute must split Cube, Vector');
assert.ok(analysis.components.transferOnChip.items[1].us > 1.0, 'FixP->UB should be tracked independently');
assert.ok(analysis.bound.category.includes('Bound'));

// Sub-window recalculation test
const winAnalysis = PipelineIR.analyzeVersion(ver, { coreCount: 8, winStart: 2.0, winEnd: 5.2 });
assert.equal(winAnalysis.isWindowed, true);
assert.equal(winAnalysis.bound.type, 'compute-cube', 'Cube window [2.0, 5.2] must classify as compute-cube');

// 3. Operator-Agnostic Ascend C Source + ASM/CSV/JSON Translation
const mappedDs = AscendCMapper.translate({
  code: AscendCMapper.ASCENDC_TEMPLATES.flash_fusion.code,
  fileName: 'flash_attn.cpp',
  language: 'ascendc',
  instructions: AscendCMapper.SAMPLE_TRACES.flash_fusion,
  format: 'auto',
  meta: { operator: 'FlashAttn_Test' }
});
assert.ok(mappedDs.sourceMap.annotatedCount >= 8, 'Ascend C parser should classify API lines');
assert.equal(mappedDs.versions.mapped.events.length, 12);
assert.ok(mappedDs.versions.mapped.events.some(e => e.pipe === 'FIXP_UB'), 'Should detect FixP->UB lane');

// 4. Legacy NPU_WORKBENCH_DATA upgrade
const legacyRaw = fs.readFileSync(path.join(root, 'data/npu-workbench-data.js'), 'utf-8');
const sandbox = { window: {} };
vm.runInNewContext(legacyRaw, sandbox);
for (const ds of Object.values(sandbox.window.NPU_WORKBENCH_DATA.datasets)) {
  const upgraded = AscendCMapper.upgradeLegacyDataset(ds);
  assert.equal(upgraded.schema_version, '2.0');
  for (const v of Object.values(upgraded.versions)) {
    const an = PipelineIR.analyzeVersion(v, { coreCount: 32 });
    assert.ok(an.cores.maxCycles > 0);
  }
}

// 5. msOpProf Chrome-Trace (InstrTimeline) adapter verification (PR #3 format)
const mockMsopprof = {
  traceEvents: [
    { ph: 'M', pid: 'core0', tid: 1, name: 'thread_name', args: { name: 'MTE2' } },
    { ph: 'M', pid: 'core0', tid: 2, name: 'thread_name', args: { name: 'MTE1' } },
    { ph: 'M', pid: 'core0', tid: 3, name: 'thread_name', args: { name: 'CUBE' } },
    { ph: 'M', pid: 'core0', tid: 4, name: 'thread_name', args: { name: 'FIXP' } },
    { ph: 'M', pid: 'core1', tid: 3, name: 'thread_name', args: { name: 'CUBE' } },
    { ph: 'X', pid: 'core0', tid: 1, ts: 100.0, dur: 1.2, name: 'LOAD_GM2L1', args: { pc_addr: '0x1020', code: 'matmul_v3.cpp:26' } },
    { ph: 'X', pid: 'core0', tid: 2, ts: 100.8, dur: 0.6, name: 'LOAD_L12L0', args: { pc_addr: '0x1038', code: 'matmul_v3.cpp:34' } },
    { ph: 'X', pid: 'core0', tid: 3, ts: 101.2, dur: 2.1, name: 'MMAD.BF16', args: { pc_addr: '0x1044', code: 'matmul_v3.cpp:41' } },
    { ph: 'X', pid: 'core0', tid: 4, ts: 103.3, dur: 0.8, name: 'FIXP_L0C2GM', args: { pc_addr: '0x1050', code: 'matmul_v3.cpp:46' } },
    { ph: 'X', pid: 'core1', tid: 3, ts: 100.5, dur: 2.5, name: 'MMAD.BF16', args: { pc_addr: '0x1044' } }
  ]
};
const msDs = AscendCMapper.translateMsopprof(mockMsopprof, { operator: 'MatMulV3_s39427' });
assert.equal(msDs.schema_version, '2.0');
assert.equal(msDs.versions.msopprof.events.length, 5);
assert.equal(msDs.versions.msopprof.coreCycles32[0] > 0 && msDs.versions.msopprof.coreCycles32[1] > 0, true);
const msAn = PipelineIR.analyzeVersion(msDs.versions.msopprof, { coreCount: 32 });
assert.equal(msAn.cores.activeCount, 2);

// Verify no fabricated source lines when args.code is absent and no source is provided
const noCodeTrace = {
  traceEvents: [
    { ph: 'M', pid: 'core0', tid: 3, name: 'thread_name', args: { name: 'CUBE' } },
    { ph: 'X', pid: 'core0', tid: 3, ts: 10.0, dur: 1.5, name: 'MMAD.BF16', args: { pc_addr: '0x1044' } }
  ]
};
const noCodeDs = AscendCMapper.translateMsopprof(noCodeTrace, { operator: 'NoCodeOp' });
assert.equal(noCodeDs.versions.msopprof.events[0].srcLine, 0, 'Must not fabricate srcLine when args.code is absent');

// 6. PR #3 MatMulV3 real measured data integrity check
const pr3 = JSON.parse(fs.readFileSync(path.join(root, 'data/matmul-rsi-summary.json'), 'utf-8'));
assert.equal(pr3.stats.exact, 39);
assert.equal(pr3.stats.operator_measured, 5);
assert.equal(pr3.optimization_rounds.length, 12);
assert.equal(pr3.linear_scene_summary.length, 3);
assert.equal(pr3.semantics.source_us_not_used_for_operator_timing, true);
const measured = pr3.mappings.filter(m => m.mapping_status === 'exact' && m.operator);
assert.equal(measured.length, 5);

// 7. Tensor identity, data volume (bytes), BankGroup & Buffer residency checks
const richIr = PipelineIR.normalizeIR({
  id: 'rich_data_ir',
  operator: 'MatMulV3',
  events: [
    {
      subcore: 'AIC', pipe: 'MTE2', opcode: 'LOAD_GM2L1',
      start_us: 0.5, dur_us: 1.0, src_mem: 'OUT', dst_mem: 'AIC.L1',
      tensor_name: 'B 权重块', tensor_role: 'weight', bytes: 32768,
      bank_group: 'BG4-5', dtype: 'BF16', layout: 'NZ', l2_policy: 'L2 Bypass'
    }
  ]
});
const richSnap = PipelineIR.sampleAtTime(richIr.versions.ir_v1, 1.0);
assert.equal(richSnap.active.length, 1);
assert.equal(richSnap.active[0].tensorName, 'B 权重块');
assert.equal(richSnap.active[0].bankGroup, 'BG4-5');
assert.equal(PipelineIR.fmtBytes(richSnap.active[0].bytes), '32 KB');
assert.ok(richSnap.bufferResidents.get('AIC.L1')?.length === 1);

// 7b. Per-core projection, Hardware Unit Alerts, and separated AIC/AIV1/AIV2 pipeline architecture
const simArch = ArchProfiles.SIMPLIFIED_DATAFLOW;
assert.equal(simArch.subcores.length, 3, 'Pipeline architecture diagram must separate AIC, AIV1, AIV2');
const simNodeIds = new Set(simArch.nodes.map(n => n.id));
for (const nid of ['GM', 'SSBUF', 'L1', 'L0A', 'L0B', 'CUBE', 'L0C', 'FIXP', 'V1_VEC', 'V1_UB', 'V2_VEC', 'V2_UB']) {
  assert.ok(simNodeIds.has(nid), `Missing detailed pipeline node: ${nid}`);
}
const projActive = PipelineIR.projectCoreVersion(ver, 2, 32);
assert.equal(projActive.isCoreIdle, false);
assert.equal(projActive.selectedCoreId, 2);
const projIdle = PipelineIR.projectCoreVersion(ver, 30, 32);
assert.equal(projIdle.isCoreIdle, true);
assert.equal(projIdle.events.length, 0);
const alerts = PipelineIR.diagnoseHardwareAlerts(analysis, ver);
assert.ok(Array.isArray(alerts) && alerts.length >= 1, 'Must diagnose hardware & pipeline alerts');
assert.ok(alerts.every(a => a.category === 'hardware' || a.category === 'pipeline'), 'Every alert must be categorized as hardware or pipeline');
assert.ok(alerts.every(a => String(a.thresholdText || '').includes('阈值')), 'Every alert must explicitly state threshold');

// Dedicated test for UB (util + bank conflict + bankGroup conflict), MTE cacheline, SCALAR overload, and Pipeline breaks
const diagIr = PipelineIR.normalizeIR({
  id: 'diag_threshold_test',
  operator: 'AlertDiagOp',
  core_cycles: Array.from({ length: 32 }, (_, i) => i === 0 ? 25000 : 18000),
  resources: { l1: 86, ub0: 32, ub1: 30, bankConflict: 4.2, bankGroupConflict: 5.1, l2Hit: 42, mteCachelineUtil: 52 },
  events: [
    { subcore: 'AIC', pipe: 'MTE2', opcode: 'LOAD_GM2L1', start_us: 0.0, dur_us: 2.0, bytes: 1536 },
    { subcore: 'AIC', pipe: 'SCALAR', opcode: 'SCALAR_ADDR', start_us: 0.2, dur_us: 2.2 },
    { subcore: 'AIC', pipe: 'CUBE', opcode: 'MMAD.BF16', start_us: 2.0, dur_us: 1.5 },
    { subcore: 'AIC', pipe: 'CUBE', opcode: 'MMAD.BF16', start_us: 5.8, dur_us: 1.5 },
    { subcore: 'AIV1', pipe: 'VECTOR', opcode: 'VADD', start_us: 7.5, dur_us: 1.0 }
  ]
});
const diagVer = diagIr.versions.ir_v1;
const diagGlobal = PipelineIR.analyzeVersion(diagVer, { coreCount: 32, selectedCore: 0 });
const diagProj = PipelineIR.projectCoreVersion(diagVer, 0, 32);
const diagCoreAn = PipelineIR.analyzeVersion(diagProj, { coreCount: 32, selectedCore: 0 });
const diagAlerts = PipelineIR.diagnoseCoreHardwareAlerts(diagCoreAn, diagGlobal, diagProj, 0);
const diagIds = new Set(diagAlerts.map(a => a.id));
assert.ok(diagIds.has('hw.ub.util'), 'Must alert on low UB utilization');
assert.ok(diagIds.has('hw.ub.bank_conflict'), 'Must alert on UB bank conflict');
assert.ok(diagIds.has('hw.ub.bankgroup_conflict'), 'Must alert on UB bankGroup conflict');
assert.ok(diagIds.has('hw.mte.cacheline'), 'Must alert on MTE cacheline under-utilization');
assert.ok(diagIds.has('hw.scalar.overload'), 'Must alert on excessive Scalar unit usage');
assert.ok(diagAlerts.some(a => a.category === 'pipeline' && a.id.startsWith('pipe.break.')), 'Must detect timeline pipeline breaks (断连)');
const agentReport = PipelineIR.formatAgentAlertReport({
  opName: 'AlertDiagOp', versionLabel: 'v1', coreId: 0,
  coreAnalysis: diagCoreAn, globalAnalysis: diagGlobal, alerts: diagAlerts
});
assert.ok(agentReport.includes('[NPU_DIAGNOSTIC_REPORT]') && agentReport.includes('[HARDWARE_ALERTS]') && agentReport.includes('[PIPELINE_ALERTS]') && agentReport.includes('[AGENT_ITERATION_ACTIONS]'));

const all32Alerts = PipelineIR.diagnoseAllCoresAlerts(ver, analysis, 32);
assert.equal(all32Alerts.length, 32, 'Must produce per-core alert entries for all 32 AI Cores');
assert.equal(all32Alerts[30].isIdle, true);
assert.ok(all32Alerts[2].alerts.length > 0 && all32Alerts[2].alerts[0].coreId === 2, 'Each core alert must explicitly bind to its own core');

// 7c. Chip hardware topology & connectivity validation (Core + Pipeline views)
const topo = ArchProfiles.validateTopology();
assert.equal(topo.ok, true, `Chip topology validation failed: ${topo.errors.join('; ')}`);
assert.equal(ArchProfiles.fmtSubcore('AIV1'), 'AIV0');
assert.equal(ArchProfiles.fmtSubcore('AIV2'), 'AIV1');

// 7d. OperatorCatalog multi-model Linear / MatMul RSI mapping & zero PR #3 UI leakage
const OperatorCatalog = require(path.join(root, 'src/domain/operator-catalog.js'));
const a5Win = {};
new Function('window', fs.readFileSync(path.join(root, 'data/a5-linear-data.js'), 'utf-8'))(a5Win);
const featured = OperatorCatalog.buildFeaturedLinearScenarios({
  a5LinearData: a5Win.A5_LINEAR_DATA,
  a5LinearLabels: a5Win.A5_LINEAR_LABELS,
  matmulSummary: pr3
});
assert.ok(featured.length >= 6, 'Must generate curated multi-model Linear/MatMul RSI scenarios');
assert.ok(featured.some(s => s.model === 'GLM-5.1'), 'Must map T0458/T0459 to GLM-5.1');
assert.ok(featured.some(s => s.model === 'Qwen3.5-35B'), 'Must map T0562/T0579 to Qwen3.5-35B');
assert.ok(featured.some(s => s.model === 'DSV4.1-Flash'), 'Must map D-R27/P-R50 to DSV4.1-Flash');
assert.ok(featured.every(s => !/pr\s*#?3/i.test(s.name + ' ' + s.shortName + ' ' + s.hardwareNote)), 'Must never leak internal PR #3 label');
const multiRoundSpec = featured.find(s => s.id === 'linear_glm51_moe_t0459_m128');
assert.ok(multiRoundSpec && multiRoundSpec.extraVersions.length >= 2, 'Multi-round Linear RSI case must expose intermediate rounds');
const multiRoundDs = AscendCMapper.synthesizeFromOperatorCase(multiRoundSpec);
assert.ok(Object.keys(multiRoundDs.versions).length >= 4, 'Synthesized multi-round dataset must preserve all RSI rounds');
const drillHit = OperatorCatalog.lookupRsiMeasurements({
  caseId: 'T0562-M64',
  a5LinearData: a5Win.A5_LINEAR_DATA,
  a5LinearLabels: a5Win.A5_LINEAR_LABELS,
  matmulSummary: pr3
});
assert.ok(drillHit && drillHit.meta.model === 'Qwen3.5-35B' && drillHit.meta.operator === 'Attention 输出投影', 'Drill-down lookup must resolve real model/scene & RSI timing');
const drawerRows = OperatorCatalog.buildDrawerRows({
  a5LinearData: a5Win.A5_LINEAR_DATA,
  a5LinearLabels: a5Win.A5_LINEAR_LABELS,
  matmulSummary: pr3
});
assert.ok(drawerRows.some(r => r.source === 'linear-rsi') && drawerRows.some(r => r.source === 'rsi-rounds'));
assert.ok(drawerRows.every(r => !/pr\s*#?3/i.test([r.sourceLabel, r.model, r.operator, r.version].join(' '))), 'Drawer rows must not leak PR #3 label');

// 8. Standalone HTML DOM ID & static asset integrity verification
function verifyHtmlPage(htmlFile, jsFiles) {
  const html = fs.readFileSync(path.join(root, htmlFile), 'utf-8');
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
  for (const rel of jsFiles) {
    const src = fs.readFileSync(path.join(root, rel), 'utf-8');
    for (const m of src.matchAll(/getElementById\(['"]([A-Za-z0-9_-]+)['"]\)/g)) {
      assert.ok(ids.has(m[1]), `Missing DOM element #${m[1]} in ${htmlFile} referenced by ${rel}`);
    }
  }
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const target = m[1].split(/[?#]/)[0];
    if (!target || target.startsWith('http') || target.startsWith('#')) continue;
    assert.ok(fs.existsSync(path.join(root, target)), `Missing static asset ${target} referenced in ${htmlFile}`);
  }
}

verifyHtmlPage('pipeline-workbench.html', ['src/app/workbench-shell.js', 'src/ui/pipeline-view.js', 'src/ui/mapper-modal.js', 'src/ui/workbench-drawer.js', 'src/pages/pipeline-page.js']);
verifyHtmlPage('core-workbench.html', ['src/app/workbench-shell.js', 'src/ui/core-view.js', 'src/ui/mapper-modal.js', 'src/ui/workbench-drawer.js', 'src/pages/core-page.js']);
verifyHtmlPage('a5-linear.html', []);
verifyHtmlPage('index.html', []);

console.log('ALL TESTS PASSED:', {
  archUnits: arch.units.length,
  archPaths: arch.paths.length,
  topologyOk: topo.ok,
  featuredLinearScenarios: featured.length,
  drawerRsiRows: drawerRows.length,
  pureIrBound: analysis.bound.label,
  windowBound: winAnalysis.bound.label,
  ascendcAnnotatedLines: mappedDs.sourceMap.annotatedCount,
  matmulExact: pr3.stats.exact,
  matmulMeasured: measured.length,
  matmulRounds: pr3.optimization_rounds.length
});
