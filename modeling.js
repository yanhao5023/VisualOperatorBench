// The only conversion from a workload + device + model to VOB metrics.
// Used unchanged by the browser and Node.js during SQLite import.
window.createPerformanceEngine = function createPerformanceEngine(config, models) {
  const positive = n => Number.isFinite(n) && n > 0
  const utilization = (us, time) => positive(us) && positive(time) ? 100 * us / time : null
  const percent = (us, time) => positive(us) && positive(time) ? Math.min(100, 100 * us / time) : null
  const get = (map, key) => map && Object.hasOwn(map, key) ? map[key] : undefined
  const check = (ok, msg) => { if (!ok) throw new Error('VOB 配置异常 · ' + msg) }
  const {devices, defaultDevice, assignments, model, modelOptions} = config
  const method = get(models, model)
  check(method && typeof method.estimate === 'function' && method.label, '未知模型 ' + model)
  check(get(devices, defaultDevice), '缺少设备 ' + defaultDevice)
  for (const [id, hw] of Object.entries(devices)) {
    check(id && positive(hw?.memory_bandwidth_gb_s), id + ' 的 HBM 带宽必须大于 0')
    if (hw.l2_bandwidth_gb_s != null) check(positive(hw.l2_bandwidth_gb_s), id + ' 的 L2 带宽')
    if (hw.l2_capacity_bytes != null)
      check(Number.isSafeInteger(hw.l2_capacity_bytes) && hw.l2_capacity_bytes >= 0, id + ' 的 L2 容量')
    method.validate?.(hw, id, check)
    for (const [unit, rates] of Object.entries(hw.peak_ops_per_second_e12 || {})) {
      check(rates && typeof rates === 'object' && !Array.isArray(rates), id + ' ' + unit)
      for (const [dtype, peak] of Object.entries(rates)) check(positive(peak), id + ' ' + unit + ' ' + dtype + ' 算力')
    }
    if (hw.vector_equivalent_dtype)
      check(positive(hw.peak_ops_per_second_e12?.Vector?.[hw.vector_equivalent_dtype]), id + ' 的 Vector 等效峰值')
  }
  const cubeTypes = {MXFP8:'FP8', MXFP4:'FP4', W4A4:'FP4', A8W8:'INT8', W8A8:'INT8'}
  function resolve(record) {
    const assigned = record.curve_id != null
      ? get(assignments?.byCurve, record.curve_id)
      : get(assignments?.byRecord, record.id)
    const device = assigned ?? record.device ?? get(assignments?.bySource, record.source) ?? defaultDevice
    check(typeof device === 'string' && get(devices, device), '设备 ' + device + ' 尚未配置参数')
    return device
  }
  function evaluate(workload, device, elapsedUs) {
    const hardware = get(devices, device)
    check(hardware, '设备 ' + device + ' 尚未配置参数')
    const {unit, precision, ops, bytes} = workload
    const vector = unit === 'Vector'
    const rates = get(hardware.peak_ops_per_second_e12, unit)
    const exact = get(rates, precision) ?? (unit === 'Cube' ? get(rates, get(cubeTypes, precision)) : null)
    const equivalent = vector ? get(rates, hardware.vector_equivalent_dtype) : null
    // Historical vector curves use dtype-specific bounds. Their MFU uses equivalent FLOPs.
    const peak = (equivalent ?? exact) ?? null
    const boundPeak = vector && workload.dtypeBound ? exact : peak
    const compute = rate => positive(rate) && positive(ops) ? ops / (rate * 1e6) : null
    const computeUs = compute(boundPeak)
    const memoryUs = positive(bytes) ? bytes / (hardware.memory_bandwidth_gb_s * 1e3) : null
    const input = {workload, hardware, device, computeUs, memoryUs, peak: boundPeak ?? null, options: modelOptions}
    const estimate = method.estimate(input)
    const report = estimate !== null && typeof estimate === 'object' ? estimate : null
    const theoryUs = report ? report.theoryUs : estimate
    if (theoryUs !== null && !positive(theoryUs)) throw Error('VOB 模型 ' + model + ' 必须返回正数 μs 或 null')
    const mfuUs = compute(peak)
    return {
      theoryUs, computeUs, memoryUs, mfuUs, peak, vector,
      basis: report?.basis || method.explain?.(input) || method.label,
      details: report?.details ?? null,
      rate: percent(theoryUs, elapsedUs), mfu: utilization(mfuUs, elapsedUs), mbu: utilization(memoryUs, elapsedUs)
    }
  }
  const describe = record => '设备 ' + record.device
  return {resolve, evaluate, percent, describe, method, config}
}
window.VOB = window.createPerformanceEngine(window.VOB_CONFIG, window.VOB_MODELS)
