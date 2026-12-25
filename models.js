// Estimators return microseconds, null, or {theoryUs, basis, details} for a breakdown.
// Add strategies here. No UI, database or device-specific dispatch in a strategy.
window.VOB_MODELS = {
  roofline: {
    label: 'Roofline',
    categories:{dual:'Vector · 计算与带宽',memory:'Vector · 仅带宽参考',other:'其他曲线'},
    category:p=>p.vector?(p.vector.computeUs==null?'memory':'dual'):p.util?.vector?(p.util.ops?'dual':'memory'):'other',
    description: '计算和访存可重叠，取两者中较长的耗时。只有一项可估算时，仅用该项作为下界。',
    explain({computeUs, memoryUs}) {
      if (computeUs && memoryUs) return 'Roofline · 计算与带宽'
      return computeUs ? 'Roofline · 仅计算' : 'Roofline · 仅带宽'
    },
    estimate({computeUs, memoryUs, workload}) {
      // Informational MFU/MBU alone do not establish the measured scope.
      if (!workload.referenceEligible) return null
      if (computeUs == null) return memoryUs
      return memoryUs == null ? computeUs : Math.max(computeUs, memoryUs)
    }
  }
}
