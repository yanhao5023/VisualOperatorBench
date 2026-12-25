const LibraryCurves=[
 [93,"FlashMLA 稠密 Prefill","","BF16","S4096×64头×qk576+v512",{"S":4096,"H":64,"D_qk":576,"D_v":512},10540.0],
 [94,"FlashMLA 稠密 Prefill（128 头）","","BF16","S4096×128头×qk576+v512",{"S":4096,"H":128,"D_qk":576,"D_v":512},21080.0],
 [95,"FlashMLA 稀疏 Prefill（KV 8K）","flash_mla.flash_mla_sparse_fwd","BF16","Sq4096×Skv8192×64头×D512（top-512）",{"S_q":4096,"S_kv":8192,"H":64,"D":512,"TopK":512},1480.0],
 [96,"FlashMLA 稀疏 Prefill（KV 32K）","flash_mla.flash_mla_sparse_fwd","BF16","Sq4096×Skv32768×64头×D512（top-512）",{"S_q":4096,"S_kv":32768,"H":64,"D":512,"TopK":512},1480.0],
 [97,"FlashMLA 稀疏 Decode","flash_mla.flash_mla_with_kvcache","BF16","Sq4×Skv256×64头×D512（top-128）",{"S_q":4,"S_kv":256,"H":64,"D":512,"TopK":128},13.2],
 [98,"DeepGEMM BF16 大 GEMM","deep_gemm.bf16_gemm_nt","BF16","4096×7168×16384",{"M":4096,"N":7168,"K":16384},2230.0],
 [99,"DeepGEMM FP8 大 GEMM","deep_gemm.fp8_fp4_gemm_nt","MXFP8","4096×7168×16384",{"M":4096,"N":7168,"K":16384},1120.0],
 [100,"DeepGEMM FP4 大 GEMM","deep_gemm.fp8_fp4_gemm_nt","MXFP4","4096×7168×16384",{"M":4096,"N":7168,"K":16384},589.1],
 [101,"DeepGEMM FP8 推理 2112","deep_gemm.fp8_fp4_gemm_nt","MXFP8","128×2112×7168",{"M":128,"N":2112,"K":7168},21.8],
 [102,"DeepGEMM FP8 推理 24576","deep_gemm.fp8_fp4_gemm_nt","MXFP8","128×24576×1536",{"M":128,"N":24576,"K":1536},17.7],
 [103,"DeepGEMM FP8 推理 32768","deep_gemm.fp8_fp4_gemm_nt","MXFP8","128×32768×512",{"M":128,"N":32768,"K":512},11.0],
 [104,"DeepGEMM FP8 推理 7168×16384","deep_gemm.fp8_fp4_gemm_nt","MXFP8","128×7168×16384",{"M":128,"N":7168,"K":16384},55.9],
 [105,"DeepGEMM FP8 Prefill 2112","deep_gemm.fp8_fp4_gemm_nt","MXFP8","4096×2112×7168",{"M":4096,"N":2112,"K":7168},168.1],
 [106,"DeepGEMM FP8 Prefill 24576","deep_gemm.fp8_fp4_gemm_nt","MXFP8","4096×24576×1536",{"M":4096,"N":24576,"K":1536},366.7],
 [107,"DeepGEMM M-Grouped 6144","deep_gemm.m_grouped_fp8_fp4_gemm_nt_contiguous","MXFP8","8192×6144×7168（单专家）",{"M":8192,"N":6144,"K":7168,"E":1},841.3],
 [108,"DeepGEMM M-Grouped 4096×2048","deep_gemm.m_grouped_fp8_fp4_gemm_nt_contiguous","MXFP8","8192×4096×2048（单专家）",{"M":8192,"N":4096,"K":2048,"E":1},164.0],
 [109,"DeepSelect TopK（Indexer）","deep_select.topk","BF16","M4096×V8192（top-512）",{"M":4096,"V":8192,"TopK":512},217.6],
 [110,"DeepSelect TopK（B=1）","deep_select.topk","BF16","M1×V8192（top-512）",{"M":1,"V":8192,"TopK":512},6.1],
 [111,"DeepSelect TopK（Sampler）","deep_select.topk","BF16","M128×V129280（top-512）",{"M":128,"V":129280,"TopK":512},98.0],
 [112,"DeepEP Dispatch（EP8）","deep_ep.EPBuffer.dispatch","W8A8","16384 token×top6×7168 · EP8（FP8）",{"M":16384,"TopK":6,"H":7168,"EP":8},2320.0],
 [113,"DeepEP Combine（EP8）","deep_ep.EPBuffer.combine","BF16","16384 token×top6×7168 · EP8（BF16）",{"M":16384,"TopK":6,"H":7168,"EP":8},4660.0],
 [114,"MegaMoE W4A8（Prefill）","deep_gemm.fp8_fp4_mega_moe","W4A8","M16384×H7168×I3072×384专家 · EP8",{"M":16384,"H":7168,"I":3072,"E":384,"EP":8},17760.0,853.3],
 [115,"MegaMoE W4A8（Decode）","deep_gemm.fp8_fp4_mega_moe","W4A8","M64×H7168×I3072×384专家 · EP8",{"M":64,"H":7168,"I":3072,"E":384,"EP":8},995.31,59.5],
 [116,"MegaMoE W4A8（Decode·96专家）","deep_gemm.fp8_fp4_mega_moe","W4A8","M64×H7168×I3072×96专家 · EP8",{"M":64,"H":7168,"I":3072,"E":96,"EP":8},184.5,320.8],
 [119,"MegaMoE Combine（EP8）","deep_ep.EPBuffer.combine","BF16","8192 token×top6×7168 · EP8（BF16）",{"M":8192,"TopK":6,"H":7168,"EP":8},2330.0]
].map(([sheetRow,op,api,dtype,shapeText,shape,npu,measuredTflops])=>{
 const x_label=Object.keys(shape)[0],x=shape[x_label]
 return {sheetRow,measuredTflops,op,api,dtype,shape,shapeText,x_label,device:'950DT_9572',curve_id:'XLS'+sheetRow,
  cat:'依赖库',source:'理论性能表实测',card_title:op,card_subtitle:dtype,sub_scenario:op,scene_name:op,model_name:null,
  points:[{x,xt:String(x),npu,theo:null}]}
})
