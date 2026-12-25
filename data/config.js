// One trusted configuration shared by the browser, offline page and database build.
// Each sample belongs to one device. Its profile is the only input to modeling.
window.VOB_CONFIG = {
  defaultDevice: '950DT_9572',
  model: 'roofline',
  modelOptions: {},
  devices: {
    // A5-20261219. Measured SKU and core count from the delivery, peaks from
    // Ascend 950 NPU architecture white paper, Table 3-1, 28 Cube cores.
    '950DT_9572': {
      soc: 'Ascend950DT_9572', revision: 'A5 V120',
      cube_cores: 28, vector_cores: 56, nominal_mhz: 1650, memory_gib: 96,
      memory_bandwidth_gb_s: 4000,
      l2_capacity_bytes: 128 * 1024 ** 2,
      // Provisional for CANN-Bench writeback only. Roofline does not use L2.
      l2_bandwidth_gb_s: 5900,
      l2_bandwidth_note: '暂沿用通用 950DT 的估值，待核实',
      cannbench: {vector_mode: 'equivalent'},
      peak_ops_per_second_e12: {
        Cube: {FP16: 378, BF16: 378, FP8: 756, FP4: 1513, INT8: 756, TF32: 189},
        Vector: {FP16: 47, BF16: 47, FP32: 23, INT8: 47, INT16: 23, INT32: 11, INT64: 5}
      },
      vector_equivalent_dtype: 'FP16'
    }
  },
  // Data without an explicit assignment belongs to defaultDevice.
  a5Source: 'A5-20261219',
  assignments: {bySource: {'A5-20261219': '950DT_9572'}, byCurve: {}, byRecord: {}}
}
