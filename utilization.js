// Compute on the original shape, before ShapeAxes replaces x or splits a series.
const Utilization=(()=>{
 const widths={FP16:2,BF16:2,FP32:4,W8A8:1,A8W8:1,W4A8:1,FP8:1,MXFP8:1,W4A4:.5,MXFP4:.5}
 const valid=n=>Number.isFinite(n)&&n>0
 const fmt=n=>valid(n)?(n<.1?Number(n.toPrecision(2)):Number(n.toFixed(2)))+'%':'—'
 const count=n=>n.toLocaleString('en-US',{maximumFractionDigits:2})
 const vec=(ops,bytes,basis,writeBytes,elements)=>({ops,bytes,basis,vector:true,writeBytes,elements})
 const denseApi=/^(torch\.nn\.functional\.linear|torch\.mm|linear|deep_gemm\.bf16_gemm_nt|deep_gemm\.bf16_mega_gate|torch_npu\.npu_quant_matmul|deep_gemm\.fp8_fp4_gemm_nt|MatMulV3|QuantBatchMatmulV[34])$/
 const transfer=new Set(['纯拷贝','Token Embedding','可学习位置编码','KV Cache 写入','Paged KV Gather'])
 function singleMatrix(c,d){
  if(d.E&&!(d.E===d.N&&/^(torch\.mm|deep_gemm\.bf16_mega_gate)$/.test(c.api)))return false
  if(denseApi.test(c.api))return true
  if(c.op==='ViT Patch Embedding'&&c.api==='torch.nn.functional.conv2d')return true
  return /^torch_npu\.npu_grouped_matmul \((single-group|ND fallback)\)$/.test(c.api)&&c.x_label==='M'
 }
 function estimate(c,p){
  const {op,dtype,card_title:t}=c,x=p.x,w=widths[dtype],v=p.vector
  if(v){
   let ops=v.ops,basis=v.basis
   if(op==='Cast'){ops=v.elements;basis+=' · 每元素一次类型转换'}
   if(op==='ALiBi 位置偏置'){ops=34*x-1;basis+=' · 累加、减偏移和逐头乘斜率'}
   return vec(ops,v.bytes,basis)
  }
  const h=Number(t.match(/(?:H=| · |宽|token×)(\d+)(?:\b|$)/)?.[1])
  if(op==='精度转换 Cast'){
   const shape=t.match(/Shape=\(\{M\},(\d+),(\d+)\)/)
   const n=shape?x*shape[1]*shape[2]:x*h,[a,b]=dtype.split('→')
   return vec(n,n*(widths[a]+widths[b]),'每元素一次类型转换，按输入输出位宽计读写')
  }
  if(['纯拷贝','Token Embedding','可学习位置编码'].includes(op))
   return vec(null,2*x*h*w,'单次读写有效数据，不计索引',x*h*w,x*h)
  if(['KV Cache 写入','Paged KV Gather'].includes(op)){
   const dims=t.match(/ · (\d+)x(\d+)/)
   const size=x*w*(dims?2*dims[1]*dims[2]:h)
   return vec(null,2*size,'K/V 有效数据各读写一次，压缩 KV 按合并宽度，不计索引',size,size/w)
  }
  if(['激活量化','权重量化/反量化','KV Cache 量化'].includes(op)){
   const n=x*h,anti=op==='权重量化/反量化',dynamic=op==='激活量化'
   const size=anti&&dtype==='W4A8' ? 0.5 : w
   return vec(n*(dynamic?4:2),n*(2+size),(dynamic?'按绝对值、最大值归约、缩放和转换各一次':'每元素一次缩放、一次转换')+'，假定浮点侧 2 字节，忽略 scale 与零点',n*(anti?2:size),n)
  }
  if(/^V4\.1 mHC (pre 混合|post 回写)/.test(op)){
   const hidden=h||Number(t.match(/\(4x(\d+)\)/)?.[1]),n=x*hidden
   return op.includes('pre ')?vec(7*n,5*n*w+4*x*4,'4 路加权求和，按每输出 4 乘 3 加估算，权重按 FP32'):
     vec(36*n,9*n*w+20*x*4,'4 路输出，每路按 5 乘 4 加估算，权重按 FP32')
  }
  const row=ShapeAxes.describe(c,p),d=row.d,extra=row.extra
  if(op==='MoE Token Unpermute'&&/top\d+/.test(t)){
   const top=Number(t.match(/top(\d+)/)?.[1])
   return vec(x*h*(2*top-1),x*(h*(top+1)*w+4*top),'按每行 '+top+' 个专家加权求和，权重按 FP32，忽略索引',x*h*w,x*h)
  }
  if(op==='MoE Top-K 路由'||op==='DeepSelect TopK'){
   const top=Number(t.match(/top-?(\d+)/)?.[1])
   const rows=c.x_label==='V'?1:x,cols=c.x_label==='V'?x:(h||Number(t.match(/[EV]=(\d+)/)?.[1]))
   if(!top||!(cols>=top))return
   const route=op==='MoE Top-K 路由'
   return vec(rows*(cols-1+(route?5*cols-2:0)),rows*(cols*w+top*(route?w+4:4)),
     '按每行一次线性筛选的比较下界估算，忽略额外排序'+(route?'，含 Softmax 和权重、索引输出':'，仅计索引输出'),rows*top*(route?w+4:4),rows*cols)
  }
  if(c.source==='汇总/FIA'&&row.family==='attention'&&extra['计算量']){
   const {B,Hq,S_q,D}=d
   return {ops:extra['计算量'],bytes:extra['搬运量'],basis:row.basis,writeBytes:op==='FlashAttention (GQA)'?2*B*Hq*S_q*D:undefined}
  }
  if(op==='FlashAttention (GQA)'&&row.family==='attention'){
   const {B:b,S_q:q,S_kv:k,Hq:hq,Hkv:hk,D}=d
   if(![b,q,k,hq,hk,D].every(valid)||hq%hk!==0)return
   const mixed=dtype.includes('KV-'),writeBytes=b*q*hq*D*2
   return {ops:4*b*q*k*hq*D,bytes:writeBytes+b*D*(q*hq*(mixed?2:w)+2*k*hk*(mixed?1:w)),
    writeBytes,basis:'稠密等效 QKᵀ + PV，读取 Q/K/V，输出按 2 字节，忽略掩码、Softmax 和缓存'}
  }
  if(extra['计算量']||extra['搬运量'])return {ops:extra['计算量'],bytes:extra['搬运量'],basis:row.basis}
  if(d.K&&d.N&&/^(MoE 专家|DeepGEMM M-Grouped)/.test(op)){
   const rows=c.x_label==='M_in'?Number(p.note?.match(/^M=(\d+),/)?.[1]):x
   if(!valid(rows))return
   const e=d.E||Number(p.note?.match(/\bE=(\d+)/)?.[1])
   const weight=dtype==='W4A8' ? 0.5 : w
   const bytes=e?rows*d.K*w+Math.min(rows,e)*d.K*d.N*weight+2*rows*d.N:null
   return {ops:2*rows*d.K*d.N,bytes,writeBytes:2*rows*d.N,basis:'分组矩阵乘按总行数 '+rows+' 计算 2MNK，按最多 '+(e?Math.min(rows,e):'未知')+' 个活跃专家各读一次权重估算，输出按 2 字节'}
  }
 }
 // A measurement source alone cannot establish a workload. Require a recognized
 // operation, a complete logical transfer and, except for copies, an operation count.
 function covered(c,p,row,u){
  if(!valid(u.bytes))return false
  if(u.vector)return valid(u.writeBytes)&&(valid(u.ops)||transfer.has(c.op))
  if(!valid(u.ops))return false
  if(row.family==='attention')return c.op==='FlashAttention (GQA)'&&valid(u.writeBytes)
  if(row.family!=='matrix')return false
  const {K,N}=row.d
  if(!valid(K)||!valid(N))return false
  if(/^(MoE 专家|DeepGEMM M-Grouped)/.test(c.op)&&valid(u.writeBytes))return ['M','M_in','M_routed'].includes(c.x_label)
  if(!['M','M_vis'].includes(c.x_label)||u.ops!==2*p.x*K*N)return false
  const shape=p.note?.match(/^M=(\d+),K=(\d+),N=(\d+)/)
  if(shape&&(+shape[1]!==p.x||+shape[2]!==K||+shape[3]!==N))return false
  const legacy=c.source==='自测/28核Profiler'&&(
   c.dtype==='W4A8'&&c.api==='torch_npu.npu_grouped_matmul'||
   c.op==='V4.1 mHC prenorm'&&c.api==='deep_gemm.tf32_hc_prenorm_gemm')
  return singleMatrix(c,row.d)||legacy
 }
 // Split traffic only where the operator's I/O contract is known.
 function resourceWork(c,p,row,u,eligible){
  const {M,K,N,H}=row.d, {op,dtype}=c
  const bytes=u.bytes
  if(!valid(bytes))return
  const split=(writeBytes,work)=>valid(writeBytes)&&bytes>writeBytes
    ? {readBytes:bytes-writeBytes,writeBytes,...work} : undefined
  if(!eligible)return
  if(!p.ds&&!p.vector&&valid(u.writeBytes)){
   const work=u.vector?(u.ops?{vectorOps:[{kind:'basic',count:u.ops,dtype}]}:{}):{cubeOps:u.ops}
   return split(u.writeBytes,{...work,note:u.basis})
  }
  const rows=M??row.d.M_vis
  if(singleMatrix(c,row.d)&&rows&&K&&N&&u.ops===2*rows*K*N&&widths[dtype]){
   const output=rows*N*Math.max(2,widths[dtype])
   return split(output,{cubeOps:u.ops,note:p.ds?'单次矩阵乘，表内总搬运量扣除 16 位输出得到读取量':
    '单次矩阵乘，逻辑 A、B 各读一次，输出至少 16 位，不含额外量化元数据'})
  }
  if(!p.ds&&(op==='Transpose'||op==='纯拷贝'))
   return split(bytes/2,{note:'按纯搬运估算，输入与输出等长，各一次'})
  const {elements:n,writeBytes,inputElements}=p.vector||{}
  const inst=(kind,count,dtype='FP32')=>({kind,count,dtype})
  if(!p.ds&&valid(n)&&valid(writeBytes)){
   const dt=dtype==='W8A8'?'INT8':dtype
   if(op==='Cast')return split(writeBytes,{vectorOps:[inst('cast',n,dt)],note:u.basis})
   if(inputElements){
    const divide=op.startsWith('RealDiv')
    const promote=divide&&/^(INT|UINT)/.test(dt)
    const vectorOps=[inst(divide?'div':'basic',n,promote?'FP32':dt)]
    if(promote)vectorOps.push(inst('cast',inputElements,dt))
    return split(writeBytes,{vectorOps,note:u.basis})
   }
   if(op.startsWith('ReduceMean')&&widths[dtype]){
    const outputs=writeBytes/widths[dtype]
    const vectorOps=[inst('basic',n),inst('div',outputs)]
    if(dt!=='FP32')vectorOps.push(inst('cast',n+outputs,dt))
    return split(writeBytes,{vectorOps,note:'按 FP32 归约，每个输出一次除法，低精度输入和输出各转一次'})
   }
  }
  if(!['FP16','BF16','FP32'].includes(dtype))return
  const w=widths[dtype]
  if(op==='SwiGLU 激活'){
   // DSV H describes the packed input. Legacy curves give the output width.
   const out=p.ds?M*H/2:n
   if(!valid(out)||bytes!==3*out*w)return
   const vectorOps=[inst('sfu',out),inst('basic',2*out)]
   if(dtype!=='FP32')vectorOps.push(inst('cast',3*out,dtype))
   return split(out*w,{vectorOps,note:'SwiGLU 两路输入，FP32 sigmoid 和两次乘法，输出减半'})
  }
  if(op==='Softmax'&&valid(n)&&bytes===2*n*w){
   const vectorOps=[inst('basic',3*n),inst('sfu',n),inst('div',n)]
   if(dtype!=='FP32')vectorOps.push(inst('cast',2*n,dtype))
   return split(n*w,{vectorOps,note:'FP32 最大值归约、减法、指数、求和归约、除法'})
  }
 }
 function workload(c,p){
  const ds=!!p.ds
  const u=(ds?dsvWorkload(c,p):estimate(c,p))||{}
  const row=ShapeAxes.describe(c,p)
  const referenceEligible=ds||!!p.vector||covered(c,p,row,u)
  return {
    op:c.op, dtype:c.dtype, api:c.api, source:c.source, scenario:c.sub_scenario, shape:row.d,
    resources:resourceWork(c,p,row,u,referenceEligible),elements:u.elements,
    unit:u.vector?'Vector':'Cube',
    precision:u.precision||(/tf32/i.test(c.api+c.card_subtitle+' '+c.dtype)?'TF32':c.dtype),
    ops:valid(u.ops)?u.ops:null, bytes:valid(u.bytes)?u.bytes:null, basis:u.basis,
    dtypeBound:!ds&&!!p.vector, referenceEligible
  }
 }
 function apply(curves=OP_CURVES_DATA){
  for(const c of curves){
   c.device=VOB.resolve(c)
   const labels=new Set()
   for(const p of c.points){
    const w=workload(c,p)
    const result=VOB.evaluate(w,c.device,p.npu)
    p.theo=result.theoryUs
    p.rate=result.rate
    p.referenceBasis=result.basis
    p.modelDetails=result.details
    if(p.theo!=null)labels.add(result.basis)
    if(p.vector)Object.assign(p.vector,{computeUs:result.computeUs,memoryUs:result.memoryUs})
    if(result.mfu==null&&result.mbu==null&&!p.ds){p.util=null;continue}
    p.util={mfu:result.mfu,mbu:result.mbu,mfuUs:result.mfuUs,peak:result.peak,vector:result.vector,
      basis:w.basis,ops:w.ops,bytes:w.bytes,elements:w.elements,memoryUs:result.memoryUs,bw:VOB.config.devices[c.device].memory_bandwidth_gb_s}
   }
   c.theoryModel=[...labels].join(' / ')
  }
 }
 apply()
 function tip(p){
  const u=p.util
  if(!u)return ''
  const row=(label,color,text,v)=>'<div class="tt-row"><span style="color:'+color+'">'+label+' · '+text+'</span><b>'+fmt(v)+'</b></div>'
  return (u.mfu!=null?row('MFU'+(u.vector?' 估算':''),'#d8b4fe',count(u.ops)+' 次 / '+u.peak+(u.vector?' TFLOPS 等效':' T/s'),u.mfu):'')+
    (u.mbu!=null?row('MBU','#86efac',count(u.bytes)+' B / '+count(u.bw)+' GB/s',u.mbu):'')+
    '<div class="util-basis">'+esc(u.basis)+'</div>'
 }
 return {fmt,tip,apply,workload}
})()

