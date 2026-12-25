// Subtypes identify the operation only. Keep the original labels available for inspection.
const Semantics=(()=>{
 // Keep the historical operator for modeling, RSI and the serial API.
 const projection='QKV 投影'
 const unclassified='QKV（未分类）'
 // Excel row 2 groups Q/K/V projections under GEMM. Gate, mixed output and
 // unidentified steps cannot be inferred from an API, model or matrix size.
 const projectionSteps=new Set(['Q 投影','KV 投影','Q 上投影','Q 下投影','Q 分解投影',
  'MLA Q','MLA KV','QKV 联合投影','QKV 联合下投影','视觉 QKV'])
 const uncertainSteps=new Set(['KV 门控','MLA 门控','MLA KV / O','KDA F','KDA QVO','KDA 合并投影',
  'GQA 门控','GDN','QSA','视觉注意力','QKV 投影（步骤未标注）'])
 // Workbook B2:B119 and D2:D119. Use the last category in a compound
 // label, omit review notes and rename the standalone 新模型 category.
 const sheet=new Map()
 for(const [category,operators] of Object.entries({
  'GEMM':[
   'QKV 投影','Attention 输出投影','稠密 MLP gate/up','稠密 MLP down',
   'LM Head','ViT Patch Embedding','ViT MLP','Vision-Language Projector',
   'Audio-Language Projector','Rerank Head','分类 / 奖励头','EAGLE3 草稿',
   'Medusa 头','MTP 草稿头','DSpark 草稿投影','LatentMoE 下投影',
   'LatentMoE 上投影','KV Cache Pool 传输',
   'MoE 专家 gate/up','MoE 专家 down','MoE 共享专家','MoE 路由打分',
  ],
  'Attention':[
   'FlashAttention (GQA)','Multi-Head Attention','MLA 注意力','Lightning Indexer',
   'DSA 稀疏注意力','CSA 压缩稀疏注意力','KDA 线性注意力','Sliding Window Attention',
   'Cross Attention','ViT 自注意力','音频编码器自注意力','Mamba / SSM 状态扫描',
   'KV Cache 反量化','MoonViT 视觉自注意力',
  ],
  'Vector':[
   'AddRMSNorm','Residual Add','SwiGLU 激活','RoPE 旋转位置编码',
   'Partial RoPE','mRoPE 多模态位置编码','RMSNorm（非融合）','LayerNorm',
   'Q/K per-head Norm','GeGLU 激活','GELU 激活','ALiBi 位置偏置',
   'Attention Sink','YaRN RoPE','Softmax','Logit Softcap',
   '音频 Mel 前端','Embedding Pooling','MoE Top-K 路由','MoE Token Permute',
   'MoE Token Unpermute',
   // Display classification only. These Memory rows include arithmetic
   // (convolution, norm/linear, fused attention or hash before lookup).
   '短卷积 Conv1d','Patch Merge','KV Cache 读取（decode）','N-Gram 查表',
  ],
  'Quant':[
   '激活量化','权重量化/反量化','KV Cache 量化',
  ],
  'Memory':[
   'Token Embedding','KV Cache 写入','纯拷贝',
   'Pixel Shuffle / 视觉下采样','Paged KV Gather','可学习位置编码',
  ],
  'Comm':[
   'AllReduce（TP）','All2All Dispatch（EP）','All2All Combine（EP）','AllGather（TP/CP）',
   'ReduceScatter（TP）','P2P Send/Recv（PP）',
  ],
  '模型结构类':[
   'Kimi Gated DSA','Kimi Gated MLA','Qwen GatedDeltaNet',
  ],
  'DeepInfer':[
   'V4.1 MLA','V4.1 Lightning Indexer','V4.1 DSA 稀疏注意力','V4.1 Q 上投影',
   'V4.1 KV 下投影','V4.1 Attention 输出投影','V4.1 MoE 路由打分','V4.1 KV 压缩器（C2）',
   'V4.1 mHC prenorm','V4.1 mHC pre 混合','V4.1 mHC post 回写','V4.1 Engram 查表',
  ],
  '依赖库':[
   'FlashMLA 稠密 Prefill','FlashMLA 稠密 Prefill（128 头）','FlashMLA 稀疏 Prefill（KV 8K）','FlashMLA 稀疏 Prefill（KV 32K）',
   'FlashMLA 稀疏 Decode','DeepGEMM BF16 大 GEMM','DeepGEMM FP8 大 GEMM','DeepGEMM FP4 大 GEMM',
   'DeepGEMM FP8 推理 2112','DeepGEMM FP8 推理 24576','DeepGEMM FP8 推理 32768','DeepGEMM FP8 推理 7168×16384',
   'DeepGEMM FP8 Prefill 2112','DeepGEMM FP8 Prefill 24576','DeepGEMM M-Grouped 6144','DeepGEMM M-Grouped 4096×2048',
   'DeepSelect TopK（Indexer）','DeepSelect TopK（B=1）','DeepSelect TopK（Sampler）','DeepEP Dispatch（EP8）',
   'DeepEP Combine（EP8）','MegaMoE W4A8（Prefill）','MegaMoE W4A8（Decode）','MegaMoE W4A8（Decode·96专家）',
   'MegaMoE（分组 GEMM 代理）','MegaMoE Dispatch（EP8）','MegaMoE Combine（EP8）',
  ],
 }))for(const name of operators)sheet.set(name,category)
 const operators=Object.freeze([...sheet.keys()])
 const listed=name=>sheet.has(name)
 // Normalize labels for menus, navigation and display only. Never mutate
 // measurement metadata used for model evaluation and serial queries.
 // Profiler names are display aliases, not replacement measurement metadata.
 // Do not infer a frontend call for ambiguous kernels such as MatMulV3 or GatherV2.
 const apiAliases=new Map(Object.entries({
  GroupedMatmul:'torch_npu.npu_grouped_matmul',
  QuantBatchMatmulV3:'torch_npu.npu_quant_matmul',
  QuantBatchMatmulV4:'torch_npu.npu_quant_matmul',
  AddRmsNorm:'torch_npu.npu_add_rms_norm',
  SwiGlu:'torch_npu.npu_swiglu',
  RmsNorm:'torch_npu.npu_rms_norm',
  InplacePartialRotaryMul:'cann_ops_transformer.ops.inplace_partial_rotary_mul',
  DynamicMxQuant:'torch_npu.npu_dynamic_mx_quant',
  DynamicQuantV2:'torch_npu.npu_dynamic_quant',
  Embedding:'torch.nn.functional.embedding',
  ScatterPaCache:'torch_npu.npu_scatter_pa_cache',
  QuantLightningIndexerV2:'cann_ops_transformer.ops.quant_lightning_indexer',
  MhcPre:'torch_npu.npu_mhc_pre',
  MhcPost:'torch_npu.npu_mhc_post'
 }))
 function apiName(value){
  let label=value||''
  while(/[(（][^()（）]*[)）]/.test(label))label=label.replace(/[(（][^()（）]*[)）]/g,'')
  label=label.trim()
  return apiAliases.get(label)||label||'待补充'
 }
 function apiFilter(value){
  const name=apiName(value)
  // Unresolved profiler-only rows remain accessible through 全部.
  return /^[A-Z][a-zA-Z0-9_]*$/.test(name)||name==='待补充'?'':name
 }
 const order=new Map([...sheet.keys()].map((name,i)=>[name,i]))
 const compare=(a,b)=>(order.get(a)??Infinity)-(order.get(b)??Infinity)||a.localeCompare(b,'zh-CN')
 // Library inventory rows share short names. Require exact family + shape
 // (and precision when the shape is shared) to recover the worksheet row.
 const inventory=[
  ['Sq4096×Skv8192×64头×D512（top-512）', '', 'FlashMLA 稀疏 Prefill（KV 8K）'],
  ['Sq4096×Skv32768×64头×D512（top-512）', '', 'FlashMLA 稀疏 Prefill（KV 32K）'],
  ['Sq4×Skv256×64头×D512（top-128）', '', 'FlashMLA 稀疏 Decode'],
  ['4096×7168×16384', 'BF16', 'DeepGEMM BF16 大 GEMM'],
  ['4096×7168×16384', 'MXFP8', 'DeepGEMM FP8 大 GEMM'],
  ['4096×7168×16384', 'MXFP4', 'DeepGEMM FP4 大 GEMM'],
  ['128×2112×7168', '', 'DeepGEMM FP8 推理 2112'],
  ['128×24576×1536', '', 'DeepGEMM FP8 推理 24576'],
  ['128×32768×512', '', 'DeepGEMM FP8 推理 32768'],
  ['128×7168×16384', '', 'DeepGEMM FP8 推理 7168×16384'],
  ['4096×2112×7168', '', 'DeepGEMM FP8 Prefill 2112'],
  ['4096×24576×1536', '', 'DeepGEMM FP8 Prefill 24576'],
  ['8192×6144×7168（单专家）', '', 'DeepGEMM M-Grouped 6144'],
  ['8192×4096×2048（单专家）', '', 'DeepGEMM M-Grouped 4096×2048'],
  ['M4096×V8192（top-512）', '', 'DeepSelect TopK（Indexer）'],
  ['M1×V8192（top-512）', '', 'DeepSelect TopK（B=1）'],
  ['M128×V129280（top-512）', '', 'DeepSelect TopK（Sampler）'],
  ['M16384×H7168×I3072×384专家 · EP8', '', 'MegaMoE W4A8（Prefill）'],
  ['M64×H7168×I3072×384专家 · EP8', '', 'MegaMoE W4A8（Decode）'],
  ['M64×H7168×I3072×96专家 · EP8', '', 'MegaMoE W4A8（Decode·96专家）'],
  ['M57600×H7168×I3072×384专家（EP8，routed+shared）', '', 'MegaMoE（分组 GEMM 代理）'],
 ]
 function libraryRow(c){
  const {op,shape,dtype,card_title:title=''}=c
  if(typeof shape==='string'){
   const hit=inventory.find(([spec,precision,name])=>shape===spec&&(!precision||dtype===precision)&&name.split(/[ （]/)[0]===op.split(' ')[0])
   if(hit)return hit[2]
  }
  // Sweeps have no single representative M. Don't infer Prefill vs inference
  // from a shared K,N, or use API alone to classify a generic matrix multiply.
  if(op==='DeepGEMM M-Grouped GEMM'){
   if(title.includes('K=2048, N=4096 (E=1)'))return 'DeepGEMM M-Grouped 4096×2048'
   if(title.includes('K=7168, N=6144 (E=1)'))return 'DeepGEMM M-Grouped 6144'
  }
  if(op==='DeepGEMM Dense GEMM'&&title.endsWith('K=16384, N=7168')){
   if(dtype==='BF16')return 'DeepGEMM BF16 大 GEMM'
   if(dtype==='MXFP4')return 'DeepGEMM FP4 大 GEMM'
  }
  if(op==='DeepGEMM Dense GEMM'&&dtype==='MXFP8'&&title.endsWith('K=512, N=32768'))return 'DeepGEMM FP8 推理 32768'
  if(op==='DeepSelect TopK'){
   if(title.includes('Sampler TopK')||title.endsWith('129280 (top-512)'))return 'DeepSelect TopK（Sampler）'
   if(title.endsWith('B=1, top-512'))return 'DeepSelect TopK（B=1）'
  }
  if(op==='FlashMLA 稀疏注意力'){
   if(title.endsWith('Skv8192xH64xD512 (top-512)'))return 'FlashMLA 稀疏 Prefill（KV 8K）'
   if(title.endsWith('Skv32768xH64xD512 (top-512)'))return 'FlashMLA 稀疏 Prefill（KV 32K）'
   if(c.api==='flash_mla.flash_mla_with_kvcache'&&title.includes('(top-128)'))return 'FlashMLA 稀疏 Decode'
  }
  return op
 }
 const stepRows=new Set([projection,unclassified,'Attention 输出投影','V4.1 Attention 输出投影','V4.1 KV 下投影','MoE 共享专家'])
 const hasSteps=name=>stepRows.has(name)
 const common={
  'Attention 输出投影 A':'Attention 输出投影','Attention 输出投影 B':'Attention 输出投影',
  '共享专家 Gate / Up':'MoE 共享专家','共享专家 Down':'MoE 共享专家','共享专家':'MoE 共享专家',
  '共享专家（步骤未标注）':'MoE 共享专家','共享门控':'MoE 共享专家',
  '路由专家 Gate / Up':'MoE 专家 gate/up','路由专家 Down':'MoE 专家 down','专家路由打分':'MoE 路由打分',
  '词表投影':'LM Head','分组查询注意力':'FlashAttention (GQA)','多头注意力':'Multi-Head Attention',
  '稀疏索引选择':'Lightning Indexer','稀疏注意力主体':'DSA 稀疏注意力','KV Cache 读取':'KV Cache 读取（decode）',
  'GroupMatmul':'DeepGEMM M-Grouped','逐元素乘法':'Mul','逐元素除法':'RealDiv','均值归约':'ReduceMean',
  '精度转换':'Cast','分组归一化':'GroupNorm','注意力反向传播':'FlashAttention 反向 (FAG)',
  'Indexer 权重投影':'Indexer 权重投影（局部）','Indexer 量化':'Indexer 量化（局部）',
  'Attention 输出量化':'Attention 输出量化（局部）','专家 Gate / Up + SwiGLU 量化':'MoE 专家 gate/up + SwiGLU 量化',
  '扩散/生成投影':'扩散/生成投影（汇总扩展）'
 }
 const v41={
  'Q 上投影':'V4.1 Q 上投影','Q 下投影':'V4.1 Q 下投影','KV 下投影':'V4.1 KV 下投影',
  'QKV 联合下投影':'V4.1 KV 下投影','Attention 输出投影':'V4.1 Attention 输出投影',
  'Attention 输出投影 A':'V4.1 Attention 输出投影','Attention 输出投影 B':'V4.1 Attention 输出投影',
  '专家路由打分':'V4.1 MoE 路由打分','稀疏注意力主体':'V4.1 DSA 稀疏注意力',
  '稀疏索引选择':'V4.1 Lightning Indexer','MLA 注意力':'V4.1 MLA','KV 压缩 C2':'V4.1 KV 压缩器（C2）',
  'Engram 查表':'V4.1 Engram 查表','mHC pre 混合':'V4.1 mHC pre 混合','mHC post 回写':'V4.1 mHC post 回写',
  'mHC prenorm':'V4.1 mHC prenorm','mHC pre + Sinkhorn':'V4.1 mHC pre + Sinkhorn'
 }
 // A5 links are explicit (model, step) pairs, not a cross product.
 function linkedRow(step,model){
  if(model==='DSV4.1-Flash'&&Object.hasOwn(v41,step))return v41[step]
  if(projectionSteps.has(step)||step==='KV 下投影')return projection
  if(uncertainSteps.has(step))return unclassified
  return Object.hasOwn(common,step)?common[step]:step
 }
 // Model identifiers are metadata. Only strip an exact known prefix, never infer
 // the operation from shape or assume that a legacy V4.1 record means Flash.
 function sceneName(label,model,op){
  let name=label
  if(model&&name.startsWith(model+' '))name=name.slice(model.length+1)
  name=name.replace(/^V4\.1 /,'')
  if(name==='共享专家（步骤未标注）')return '共享专家'
  if(name==='分组矩阵乘（用途未标注）')return 'GroupMatmul'
  if(name==='稀疏注意力')return '稀疏注意力主体'
  if(name==='KV 压缩器（C2）'||name==='KV 压缩'&&op==='V4.1 KV 压缩器（C2）')return 'KV 压缩 C2'
  return name
 }
 // The raw QKV step is still needed to distinguish mixed records from
 // explicit projections. Shorten its caption only, never its lookup key.
 const caption=name=>name==='QKV 投影（步骤未标注）'?projection:name
 function rowName(c){
  if(c.links)return c.scene_name
  if(c.op===projection){
   if(projectionSteps.has(c.scene_name))return projection
   // The inventory and explicitly titled measurements identify the operator
   // even if the individual projection step wasn't recorded.
   if(!c.scene_name||c.scene_name==='QKV 投影（步骤未标注）'||c.scene_name===projection){
    if(c.id!=null&&!c.points||c.card_title?.split(' · ').includes(projection)||c.scene_name===projection)return projection
   }
   return unclassified
  }
  return sheet.has(c.op)?c.op:libraryRow(c)
 }
 function createDirectory(curves){
  const aliases=new Map()
  for(const c of curves){
   const name=rowName(c)
   if(!listed(name))continue
   if(!aliases.has(name))aliases.set(name,new Set())
   aliases.get(name).add(c.op)
   if(c.scene_name)aliases.get(name).add(sceneName(c.scene_name,c.model_name,c.op))
  }
  return {category:name=>sheet.get(name)||'未分类',aliases}
 }
 const names=new WeakMap()
 const simple={
  same_shape:'同形状', '同 shape':'同形状',continuous_reduce:'连续维归约',strided_reduce:'跨步归约',
  middle_axis_reduce:'中间维归约',multi_axis_with_cont:'多维归约（含连续维）',
  multi_axis_no_cont:'多维归约（非连续维）',all_reduce:'全部维度归约',
  '2d_transpose':'二维转置','3d_tail_axis_stays':'三维转置（末轴不变）',
  '3d_tail_axis_moved':'三维转置（移动末轴）','3d_all_swapped':'三维转置（全部换轴）'
 }
 const projections={
  kv_gate:'KV 门控',q_a_q_b:'Q 分解投影',mla_kv:'MLA KV',mla_q:'MLA Q',mla_kv_o:'MLA KV / O',
  mla_g:'MLA 门控',attn_kv:'KV 投影',attn_q:'Q 投影',qkv:'QKV 联合投影',attn_qkv:'QKV 联合投影',
  fused_qkv:'QKV 联合投影',kda_f:'KDA F',kda_qvo:'KDA QVO',vis_attn:'视觉注意力',
  vis_wqkv:'视觉 QKV',vit_attn:'视觉注意力'
 }
 function classify(c){
  const t=c.sub_scenario||'',op=c.op
  if(op==='QKV 投影'){
   if(Object.hasOwn(projections,t))return projections[t]
   for(const [re,name] of [[/qkv_down/i,'QKV 下投影'],[/q_up/i,'Q 上投影'],[/KDA合并投影/i,'KDA 合并投影'],[/GQA带Q门/i,'GQA 门控'],[/GDN/i,'GDN'],[/QSA/i,'QSA']])if(re.test(t))return name
  }
  if(/^(Residual Add|Mul|RealDiv|Transpose|ReduceMean)$/.test(op)){
   if(Object.hasOwn(simple,t))return simple[t]
   if(t.includes('3D残差加'))return '三维残差加'
   if(/broadcast|广播/.test(t))return '广播'+(t.match(/(?:dim|第)(\d+)/)?.[1]!=null?'（维度 '+t.match(/(?:dim|第)(\d+)/)[1]+'）':'')
  }
  if(op==='Attention 输出投影'||op==='V4.1 Attention 输出投影'){
   if(/分组输出投影A|输出 A/.test(t))return '分组输出 A'
   if(/分组输出投影B|输出 B|^o_b$/.test(t))return '分组输出 B'
   return t.match(/KDA|MLA|GDN|GQA|QSA/i)?.[0].toUpperCase()
  }
  if(op==='MoE 共享专家'){
   if(/gate\/?up/i.test(t))return 'Gate / Up'
   if(/down/i.test(t))return 'Down'
   if(t==='shared_gate')return '共享门控'
  }
  if(op==='Indexer 投影'){
   if(t.includes('Indexer Q'))return 'Indexer Q'
   if(t==='dsa_indexer')return 'DSA Indexer'
   if(t==='indexer')return 'Indexer'
  }
  if(op==='FlashAttention 反向 (FAG)')return t.match(/MHA|MQA|GQA/)?.[0]
  if(op==='FlashAttention (GQA)'){
   if(/LLM_/i.test(t))return '文本注意力'
   if(/multimodal/i.test(t))return '多模态注意力'
  }
  if(op==='KDA 线性注意力'||op==='Qwen GatedDeltaNet'){
   if(/chunk/i.test(c.api))return 'Chunk'
   if(/recurrent/i.test(c.api))return 'Recurrent'
  }
 }
 function subtype(c){
  if(!names.has(c))names.set(c,classify(c)||'')
  return names.get(c)
 }
 const phases=['Decode','Prefill','拓展测试']
 return {operators,listed,apiName,apiFilter,rowName,compare,hasSteps,sceneName,caption,createDirectory,projection,unclassified,linkedRow,subtype,scene:PhaseBands.scene,phases}
})()
