const MetricCoverage=(()=>{
 const positive=n=>Number.isFinite(n)&&n>0
 const width={BF16:2,FP16:2,FP32:4,MXFP8:1,FP8:1,MXFP4:.5,W4A8:1,W8A8:1,INT8:1,W4A4:.5}
 const product=d=>d?.reduce((n,x)=>n*x,1)
 const cube=(ops,bytes,basis,precision)=>({ops,bytes,basis,precision,unit:'Cube'})
 const vector=(ops,bytes,basis)=>({ops,bytes,basis,unit:'Vector'})
 const traffic=(bytes,basis)=>vector(null,bytes,basis)
 const dims=(s,key)=>s?.match(new RegExp('(?:^|\\s)'+key+'\\[([\\d,]+)\\]'))?.[1].split(',').map(Number)
 function tensors(p){
  if(p.actual?.startsWith('[[[')){
   try{return JSON.parse(p.actual).map(t=>t[0])}catch{return []}
  }
  return Array.from((p.actual||'').matchAll(/\[([\d, ]+)\]/g),m=>m[1].split(',').map(Number))
 }
 function matrix(m,k,n,t,e=1,out=n){
  if(![m,k,n,e,out].every(positive)||!width[t])return
  const weights=Math.min(m,e)*k*n*(t==='W4A8'?.5:width[t])
  return cube(2*m*k*n,m*k*width[t]+weights+m*out*(out===n?Math.max(2,width[t]):1),
   '矩阵乘按 2MNK，输入、活跃权重和输出各计一次，不含量化元数据'+(e>1?'，按均匀路由估算':''))
 }
 function attention(b,q,l,h,hk,d,v,w,top,causal=false){
  if(![b,q,l,h,hk,d,v,w].every(positive)||causal&&q>l)return
  const limit=Math.min(top??l,l)
  const sum=x=>x<=limit?x*(x+1)/2:limit*(x-(limit-1)/2)
  const pairs=causal?sum(l)-sum(l-q):q*limit
  const keys=top?Math.min(l,pairs):l
  return cube(2*b*h*pairs*(d+v),b*w*(q*h*(d+v)+keys*hk*(d+v)),
   (causal?'右下因果':'等效矩形')+' QKᵀ 与 PV，按 Q/K/V 和输出估算'+(top?'，按 TopK 限制配对数，KV 去重读取按上界估算':''))
 }
 function topk(m,n,k,w,values){
  if(!(n>=k&&k>0&&m>0))return
  return vector(m*(n-1),m*(n*w+k*(values?w+8:4)),'每行线性比较下界，读取分数并写出'+(values?'值及 INT64 索引':'INT32 索引'))
 }
 function recurrent(b,q,h,d,hk=h,gated=false){
  if(![b,q,h,d,hk].every(positive))return
  const state=b*h*d*d,rows=b*q
  return vector(6*q*state,8*state+rows*(4*d*(h+hk)+h*(gated?6:4*d+4)),
   '递推等效估算，状态读写各一次，按每步两次矩阵向量积和一次外积更新计，不含分块额外开销')
 }
 function conv(m,h,k){
  return vector(2*m*h*k,2*h*(2*m+k),'按 BF16 逐通道卷积估算，不含历史缓存')
 }
 function historical(c,p){
  const d=ShapeAxes.describe(c,p).d
  const {M,N,K,S,S_q:q,S_kv:l,H,D,B,Hq,Hkv,TopK}=d
  const {op='',api='',dtype:t,card_title:title=''}=c,w=width[t]
  if(/^(deep_gemm\.(bf16_mega_gate|bf16_gemm_nt|fp8_fp4_gemm_nt|m_grouped_fp8_fp4_gemm_nt_contiguous)|torch\.mm|torch\.nn\.functional\.linear|MatMulV3|QuantBatchMatmulV[34])$/.test(api)&&M&&K&&N)
   return matrix(M,K,N,t,api.includes('m_grouped')?d.E||0:1)
  if(/DeepSelect TopK/.test(op)){
   const k=TopK||+title.match(/top-?(\d+)/i)?.[1]
   return topk(M||1,d.V||+title.match(/V[=]?(\d+)/)?.[1],k,w||(t==='BF16 / FP32'?2:undefined))
  }
  if(c.sheetRow){
   if(api==='deep_gemm.fp8_fp4_mega_moe'&&positive(c.measuredTflops))return cube(c.measuredTflops*p.npu*1e6,3*M*H,'按表内实测吞吐量换算，搬运仅计 8 位输入和 BF16 输出下界，未计专家权重')
   if(/^deep_ep\.EPBuffer\.(dispatch|combine)$/.test(api))return traffic(2*M*H*TopK*w,'按路由后的有效载荷各读写一次估算，不含网络传输和索引')
   if(op.startsWith('FlashMLA'))return attention(1,S||q,S||l,H,1,d.D_qk||D,d.D_v||D,w,TopK)
  }
  if(op==='ViT Patch Embedding'&&d.M_vis&&K&&N)return matrix(d.M_vis,K,N,t)
  if(op==='V4.1 mHC prenorm'&&M&&N&&K&&t==='BF16 / TF32')return traffic(2*M*K+4*N*K+4*M*N,'按 BF16 输入和 FP32 权重与结果估算')
  if(/Token (Unpermute|Permute)/.test(op)&&M){
   const h=+title.match(/ · (\d+)$/)?.[1]
   return traffic(2*w*M*h,'按单路有效输入和输出估算搬运下界，忽略路由扩展')
  }
  if(op.startsWith('KV Cache 读取'))return traffic(w*l*Number(title.match(/ · (\d+)$/)?.[1]),'按有效缓存宽度读取一次估算下界')
  if(op==='Patch Merge')return traffic(w*S*Number(title.match(/H=(\d+)/)?.[1]),'仅计输入特征读取下界')
  if(op.includes('音频 Mel')&&title.includes('1×80×T'))return traffic(w*80*d.T,'仅计梅尔特征矩阵一次搬运下界')
  if(op==='MLA 注意力'){
   const a=p.note?.match(/B(\d+)×Sq(\d+)×Skv(\d+)×(\d+)头×qk(\d+)\+v(\d+)/)
   if(a)return attention(+a[1],+a[2],+a[3],+a[4],+a[4],+a[5],+a[6],w)
  }
  if(op==='MLA 注意力'&&Hq&&Hkv&&l){
   const v=({192:128,576:512})[D]
   if(v)return attention(B,q,l,Hq,Hkv,D,v,w)
  }
  const hd=title.match(/H(\d+)xD(\d+)/)
  if(op.includes('Indexer')){
   const a=p.note?.match(/(?:B(\d+)×)?Sq(\d+)×Skv(\d+)×(\d+)头×d(\d+)/i)
   const [b,query,length,h,dim]=a?[+a[1]||1,+a[2],+a[3],+a[4],+a[5]]:[1,S,S,+hd?.[1],+hd?.[2]]
   const precision=t.includes('FP8')?'FP8':t
   return cube(2*b*h*query*length*dim,b*dim*(query*h*width[precision]+length*(t.includes('FP4')?.5:width[precision])),
    '按等效全长 QK 点积估算，搬运仅计查询和键，不含筛选与缩放',precision)
  }
  if(S){
   const mla=title.match(/H(\d+)xqk(\d+)\+v(\d+)/)
   if(mla)return attention(1,S,S,+mla[1],+mla[1],+mla[2],+mla[3],w)
   const pad=title.match(/pad(\d+)\)xD(\d+) \(top-(\d+)/)
   if(pad&&op.includes('DSA'))return attention(1,S,S,+pad[1],1,+pad[2],+pad[2],w,+pad[3])
   const gqa=title.match(/H(\d+)xKV(\d+)xD(\d+)/)
   if(gqa)return attention(1,S,S,+gqa[1],+gqa[2],+gqa[3],+gqa[3],w)
   if(hd&&/Multi-Head Attention|Attention Sink/.test(op))return attention(1,S,S,+hd[1],+hd[1],+hd[2],+hd[2],w)
   const window=+title.match(/\(W=(\d+)\)/)?.[1]
   if(hd&&window&&op==='Sliding Window Attention')return attention(1,S,S,+hd[1],+hd[1],+hd[2],+hd[2],w,window,true)
  }
  if(/Attention|自注意力/.test(op)){
   const vit=title.match(/×(\d+)头×D(\d+)/)
   if(vit&&op.includes('自注意力'))return attention(1,d.M_vis||S,d.M_vis||S,+vit[1],+vit[1],+vit[2],+vit[2],w)

   if(Hq&&Hkv&&D&&q&&/fusion_attention/.test(api))return attention(B,q,l||q,Hq,Hkv,D,D,w)
   const a=p.note?.match(/Sq(\d+)×Skv(\d+)×(\d+)头×KV(\d+)×D(\d+)/)
   if(a&&t.startsWith('BF16 / KV-')){
    const [,sq,sk,h,hk,dim]=a.map(Number)
    return cube(4*sq*sk*h*dim,(4*sq*h+2*sk*hk)*dim,'按单批稠密等效计算，Q 和输出 BF16，KV 按 8 位估算','BF16')
   }
   if(a)return attention(B||1,+a[1],+a[2],+a[3],+a[4],+a[5],+a[5],w)
  }
  if(hd&&S&&/自注意力|Cross Attention/.test(op))return attention(1,S,S,+hd[1],+hd[1],+hd[2],+hd[2],w)
  if(/FlashMLA|DSA 稀疏|V4\.1 MLA/.test(op)&&hd){
   const top=+title.match(/top-(\d+)/)?.[1]
   return attention(B||1,S||q,S||l||+title.match(/Skv(\d+)/)?.[1],+hd[1],1,+hd[2],+hd[2],w,top)
  }
  if(/KDA 线性|GatedDeltaNet/.test(op)){
   const g=title.match(/(\d+)V\/(\d+)K头·D(\d+)/)
   return recurrent(B||1,q||S,H||+g?.[1]||+hd?.[1],D||+g?.[3]||+hd?.[2],+g?.[2]||undefined,op.includes('Delta'))
  }
  if(/Conv1d/.test(op))return conv(S||M,+title.match(/(?:CONVC=|1×|×D)(\d+)/)?.[1],+title.match(/k=(\d+)/)?.[1])
  if(/AllReduce|AllGather|ReduceScatter|P2P Send/.test(op)){
   const h=+title.match(/(?:H|宽|×)(\d{3,})/)?.[1]
   return traffic(2*M*h*w,'按本端有效载荷一次读写估算，不含链路流量')
  }
  if(/Pixel Shuffle/.test(op))return traffic(2*S*(+title.match(/H=(\d+)/)?.[1])*w,'按输入与重排输出各计一次')
 }
 function a5(c,p){
  const {M:m,B:b,q,L:l,K:k,N:n,matrixM:r}=p.dim
  const {input:i,output:o,actual='',note='',params=''}=p,t=c.dtype,a=c.measurementOp||c.op||c.api||'',api=c.api||''
  const x=dims(i,'X'),els=product(x),w=width[t]
  if(api.startsWith('decomposed linear + npu_rms_norm')){
   const [X,...weights]=tensors(p)
   if(X&&weights.length>=4){
    const weight=weights.slice(0,4).reduce((s,t)=>s+product(t),0)
    return cube(2*X[0]*weight,2*(product(X)+weight),'分解投影仅计三次线性层和一次 BMM，字节仅计输入和权重下界','BF16')
   }
  }
  if(a==='torch.Tensor.sum + torch.stack + torch.div')return vector(els,w*(els+product(dims(o,'Y'))),'按单块求和与均值估算')
  if(api.includes('quant_lightning_indexer')&&actual.startsWith('[[[')&&l>=q){
   const [Q]=tensors(p)
   if(Q&&Q.length===3&&Q[0]===m&&actual.includes('uint8'))
    return cube(4*Q[2]*m*Q[1]*(l-(q-1)/2),product(Q)+Q[2]*b*l,'按压缩 FP4 查询和键点积估算，不含筛选','FP4')
  }
  if(a==='MLA 吸收式参考'){
   const Q=dims(i,'Q'),kv=dims(i,'KV')
   if(Q&&kv)return attention(b,q,l,Q[1],kv[1],Q[3],kv[3],w,undefined,/因果/.test(note))
  }
  if(a==='torch_npu.npu_sparse_flash_attention'){
   const [Q,K,,index,,,,rope]=tensors(p)
   if(Q&&K&&rope&&index&&Q[0]===b*q)
    return attention(b,q,l,Q[1],K[2],Q[2]+rope[2],Q[2],w,index[2],true)
  }
  if(a==='MixedQuantSparseFlashMla'||api.includes('mixed_quant_sparse_flash_mla')){
   const [Q,local,compressed]=tensors(p)
   let cfg
   try{cfg=JSON.parse(note.match(/独立双缓存配置 (\{[^}]+\})/)?.[1]||params)}catch{return}
   if(!Q||!local||!compressed||!cfg?.topk||!cfg.window||!(cfg.ratio>0))return
   const seq=l||+note.match(/合成 L=(\d+)/)?.[1],rows=q||Q[0]/b
   if(!positive(seq)||!positive(rows)||rows>seq){
    if(actual.includes('bfloat16'))return traffic(4*product(Q),'缺少有效历史长度，仅计 BF16 查询与等宽输出的搬运下界')
    return
   }
   const prefix=x=>{
    const u=Math.min(x,cfg.window),v=Math.min(Math.floor(x/cfg.ratio),cfg.topk)
    return u*(x-(u-1)/2)+v*(x+1)-cfg.ratio*v*(v+1)/2
   }
   const pairs=prefix(seq)-prefix(seq-rows),batch=Q[0]/rows
   const bytes=4*product(Q)+batch*(Math.min(seq,cfg.window+rows-1)*local.at(-1)+Math.min(Math.floor(seq/cfg.ratio),cfg.topk+rows-1)*compressed.at(-1))
   return cube(4*batch*Q[1]*Q[2]*pairs,bytes,'双缓存按可见窗口与压缩索引估算，按 BF16 等效矩阵运算和物理缓存行宽计，排除元数据','BF16')
  }
  if(a==='稀疏 Indexer'||a==='QuantLightningIndexerV2'){
   const Q=dims(i,'Q'),limit=+o?.match(/,(\d+)\]/)?.[1]
   if(!Q||!limit||!(l>=q))return
   const [,h,d]=Q,fp4=t==='MXFP4',s=fp4?.5:1
   return cube(2*m*h*d*(l-(q-1)/2),s*d*(m*h+b*l)+m*h*(fp4?4:2)+4*m*limit,
    '按因果可见 QK 点积估算，计 Q、K、头权重与 INT32 索引，不计排序与量化参数',fp4?'FP4':'FP8')
  }
  if(/KvCompressEpilog|kv_compress_epilog/.test(a)){
   const [cache,X,slots]=tensors(p)
   if(cache&&X&&slots)return traffic(2*product(X)+X[0]*cache.at(-1)+8*product(slots),'仅计 BF16 输入、槽位索引与压缩行写回')
  }
  if(/scatter_pa|ScatterPaCache/.test(a))return traffic(2*w*product(x||dims(i,'K')),'写入有效 K/V 各读写一次，忽略页表')
  if(/gather_pa/.test(a))return traffic(2*w*product(dims(o,'Y')),'按有效输出元素各读写一次')
  if(a==='torch.topk'||a==='deep_select.topk'){
   const [rows,cols]=dims(i,'logits')||x||[]
   const count=dims(o,'values')?.[1]||+note.match(/\bk=(\d+)/)?.[1]
   return topk(rows,cols,count,w,a==='torch.topk')
  }
  if(a==='causal_conv1d')return conv(x?.[0]*x?.[2],x?.[1],dims(i,'W')?.[1])
  if(a==='KDA recurrent / chunk'||a==='GatedDeltaRule'){
   const [Q,,V]=tensors(p)
   if(Q&&V)return recurrent(Q[0],Q[1],V[2],V[3],Q[2],a==='GatedDeltaRule')
  }
  if(a==='GroupedMatmulSwigluQuantV2'&&r&&k&&n)return matrix(r,k,n,t,dims(i,'counts')?.[0]||0,n/2)
  if(a==='Engram gate')return matrix(r,k,n,t)
  if(a==='deep_gemm.m_grouped_fp8_fp4_gemm_nt_contiguous'){
   const [X,,W]=tensors(p)
   if(X&&W&&actual.startsWith('float8'))return matrix(X[0],X[1],W[1],'W4A8',W[0])
  }
  if(a==='npu_moe_token_unpermute'){
   const [rows,h]=x||[],k=dims(i,'probs')?.[1]
   return vector(m*h*(2*k-1),2*(rows+m)*h+6*rows,'按每行专家加权求和，含索引与概率')
  }
  if(a==='KV Quant'||api.includes('dynamic_mx_quant')){
   const e=els||product(tensors(p)[0])
   return vector(4*e,3*e,'每元素按 4 次量化运算和 BF16 输入、8 位输出估算，不计 scale')
  }
  if(a==='torch_npu.npu_anti_quant'){
   const e=product(dims(i,'W'))
   return vector(2*e,3*e,'按每元素缩放与转换各一次，8 位输入、BF16 输出')
  }
  if(a==='InplacePartialRotaryMul'||a==='mRoPE'||a.includes('rotary_embedding')){
   const [Q,K,,table]=tensors(p)
   const partial=a==='InplacePartialRotaryMul'
   if(!Q||!K)return
   const d=partial?K.at(-1):table?.at(-1)
   const e=d*(product(Q)/Q.at(-1)+(partial?0:product(K)/K.at(-1)))
   return vector(3*e,4*e,'旋转部分每元素两乘一加，仅计 BF16 有效读写')
  }
  if(a.startsWith('torch.distributed.'))return traffic(w*(els+(product(dims(o,'Y'))||els)),'仅计本端输入输出，不含通信链路')
  if(a==='MhcPost'&&x?.[1])return vector(36*els,18*els+80*m,'四路残差混合，每路 5 乘 4 加，权重按 FP32')
  if(/^MhcPre/.test(a)&&x?.[1]===4){
   const fn=dims(i,'fn')
   if(fn)return cube(2*m*product(fn),2*(els+els/4)+4*product(fn),'仅计门控矩阵乘和主输入输出，忽略归一化和迭代')
  }
  if(a==='MoeGatingTopK'){
   const logits=dims(i,'logits'),ids=dims(o,'experts')
   return traffic(4*product(logits)+8*product(ids),'按路由打分输入与专家、权重输出计，不含查表开销')
  }
  if(a==='Engram lookup'||api.includes('gather_dequantize')){
   const [ids,table]=tensors(p)
   if(ids&&table)return traffic(product(ids)*(8+3*table.at(-1)),'按索引和选中行逻辑读写估算，未计主机链路')
  }
  if(api==='torch.nn.functional.linear'&&actual.startsWith('[[[')){
   const [X,W]=tensors(p)
   if(X&&W&&X[1]===W[1])return matrix(X[0],X[1],W[0],t)
  }
 }
 function complete(c,p,device,known={},work){
  if(known.mfu!=null&&known.mbu!=null)return known
  const us=p.us??p.npu
  if(!positive(us)||!VOB.config.devices[device])return known
  const given=p.workload||work||p.work||p.util||p.ds
  const rule=given?.ops!=null&&given?.bytes!=null?null:p.dim?a5(c,p):historical(c,p)
  const ops=given?.ops??rule?.ops,bytes=given?.bytes??rule?.bytes
  const unit=given?.unit||(given?.vector?'Vector':rule?.unit||'Cube')
  if(!positive(ops)&&!positive(bytes))return known
  let precision=given?.precision||rule?.precision||c.dtype
  if(precision?.startsWith('BF16 / KV-'))precision='BF16'
  const equivalent=unit==='Cube'&&precision==='W4A8'&&!VOB.config.devices[device].peak_ops_per_second_e12?.Cube?.W4A8
  if(equivalent)precision='FP8'
  const estimate=VOB.evaluate({ops,bytes,unit,precision,referenceEligible:false},device,us)
  const mfu=known.mfu??estimate.mfu,mbu=known.mbu??estimate.mbu
  if(mfu==null&&mbu==null)return known
  const basis=rule?.basis||given?.resources?.note||given?.basis
  const notes=[basis,equivalent&&'W4A8 按 FP8 等效峰值估算',positive(ops)&&!estimate.peak&&precision+' 缺少对应峰值'].filter(Boolean)
  return {...known,mfu,mbu,metricNote:notes.join(' · ')}
 }
 return {complete}
})()
