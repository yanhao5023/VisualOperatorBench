// CANN-Bench raw resource bound. No task-specific clip, baseline or HAP score.
// Reference: cann/cann-bench docs/hap_thw_model at d3228d1.
window.VOB_MODELS.cannbench = (() => {
  const label = 'CANN-Bench'
  const unsupported = {theoryUs:null, basis:label + ' · 未建立资源计数', details:{reason:'未建立资源计数'}}
  const factors = {cast_e12:'Cast 吞吐', sfu_factor:'SFU 系数', div_factor:'除法系数'}
  const vectorMode = hw => hw.cannbench?.vector_mode ?? 'equivalent'
  const vectorPeak = hw => hw.peak_ops_per_second_e12?.Vector?.[hw.vector_equivalent_dtype]
  const validate = (hw, id, check) => {
    const cfg = hw.cannbench || {}
    if (vectorMode(hw) === 'equivalent') return
    check(vectorMode(hw) === 'instruction', id + ' 的 Vector 计时模式')
    for (const [key, value] of Object.entries(cfg.basic_e12 || {}))
      check(Number.isFinite(value) && value > 0, id + ' 的 Vector basic · ' + key)
    for (const key of Object.keys(factors))
      if (cfg[key] != null) check(Number.isFinite(cfg[key]) && cfg[key] > 0, id + ' 的 ' + factors[key])
  }
  function parameters(hw) {
    const cfg = hw.cannbench || {}
    const rows = []
    if (hw.l2_capacity_bytes == null) rows.push(['L2 容量', '待配置'])
    if (hw.l2_capacity_bytes !== 0 && !hw.l2_bandwidth_gb_s) rows.push(['L2 带宽', '待配置'])
    if (vectorMode(hw) === 'equivalent') {
      const rate = vectorPeak(hw)
      rows.push(['Vector 计数', '每个元素每次操作计 1 OP'], ['Vector 等效吞吐', rate ? rate + ' TOPS' : '待配置'])
      return rows
    }
    for (const dtype of new Set(['FP32', ...Object.keys(cfg.basic_e12 || {})])) {
      const rate = cfg.basic_e12?.[dtype]
      rows.push(['Vector basic · ' + dtype, rate ? rate + ' T元素/s' : '待配置'])
    }
    for (const [key, name] of Object.entries(factors))
      rows.push([name, cfg[key] == null ? '待配置' : cfg[key] + (key === 'cast_e12' ? ' T元素/s' : '')])
    return rows
  }
  function instructionTime(vectorOps, cfg, missing) {
    let vector = 0
    for (const {kind, dtype, count} of vectorOps) {
      let rate = cfg.cast_e12
      if (kind === 'cast') {
        if (!rate) missing.add(factors.cast_e12)
      } else {
        rate = cfg.basic_e12?.[dtype] ?? cfg.basic_e12?.FP32
        if (!rate) missing.add('Vector basic ' + dtype)
        if (kind !== 'basic') {
          const key = kind + '_factor'
          if (!Object.hasOwn(factors, key)) throw Error('未知 Vector 指令类型 ' + kind)
          if (!cfg[key]) missing.add(factors[key])
          rate *= cfg[key]
        }
      }
      vector = vector != null && rate ? vector + count / (rate * 1e6) : null
    }
    return vector
  }
  function estimate({workload, hardware: hw, peak}) {
    const work = workload.resources
    if (!work) return unsupported
    const {readBytes, writeBytes, cubeOps = 0, vectorOps = [], note} = work
    const cfg = hw.cannbench || {}
    const missing = new Set()
    const hbm = hw.memory_bandwidth_gb_s * 1e3
    const cap = hw.l2_capacity_bytes
    const read = readBytes / hbm
    let write = null
    if (cap == null) missing.add('L2 容量')
    else if (cap && !hw.l2_bandwidth_gb_s) missing.add('L2 带宽')
    else {
      const resident = Math.min(writeBytes, cap)
      write = (resident ? resident / (hw.l2_bandwidth_gb_s * 1e3) : 0) + (writeBytes - resident) / hbm
    }
    const cube = cubeOps ? (peak ? cubeOps / (peak * 1e6) : null) : 0
    if (cube == null) missing.add('Cube ' + workload.precision + ' 峰值')
    const vectorOpCount = vectorOps.reduce((sum, op) => sum + op.count, 0)
    let vector = 0
    if (vectorOpCount) {
      if (vectorMode(hw) === 'equivalent') {
        const rate = vectorPeak(hw)
        vector = rate ? vectorOpCount / (rate * 1e6) : null
        if (!rate) missing.add('Vector 等效峰值')
      } else {
        vector = instructionTime(vectorOps, cfg, missing)
      }
    }
    const components = {Cube:cube, Vector:vector, 'HBM 读':read, '写回':write}
    const theoryUs = missing.size ? null : Math.max(...Object.values(components))
    const bottleneck = missing.size ? null : Object.keys(components).find(k => components[k] === theoryUs)
    const basis = label + ' · ' + (bottleneck || '缺少参数')
    return {theoryUs, basis, details:{
      components, bottleneck, missing:[...missing], readBytes, writeBytes, cubeOps, vectorOps, vectorOpCount, note
    }}
  }
  return {
    label, validate, parameters, estimate,
    categories:{Cube:'瓶颈 · Cube',Vector:'瓶颈 · Vector','HBM 读':'瓶颈 · HBM 读','写回':'瓶颈 · 写回'},
    category:p=>p.modelDetails.bottleneck,
    description:'按 Cube、Vector、HBM 冷读和分段写回四项的最大值估算，不设题集最低耗时。缺参时仅展示已知分量，不计入达成率。'
  }
})()
