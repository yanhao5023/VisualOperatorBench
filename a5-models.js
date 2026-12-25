// The browser and the summary builder share the same workload adapter and VOB engine.
window.A5Model=(()=>{
 function fromTotals(unit,ops,readBytes,writeBytes,note,precision){
   const bytes=readBytes+writeBytes
   if(!Number.isFinite(bytes)||bytes<=0||!Number.isFinite(ops)||ops<0)return null
   const resources={readBytes,writeBytes,note}
   if(unit==='Cube')resources.cubeOps=ops
   else if(ops)resources.vectorOps=[{kind:'basic',dtype:precision,count:ops}]
   return {unit,precision,ops,bytes,resources,referenceEligible:true}
  }
 function workload(c,p){
  if(!p.us || !['独立基线','假设单测'].includes(c.scope))return null
  const {matrixM:m,K:k,N:n,B:b,q,L}=p.dim,t=c.dtype,a=c.op
  const make=(unit,ops,read,write,note,precision=t)=>fromTotals(unit,ops,read,write,note,precision)
  if(m&&k&&n&&['torch.nn.functional.linear','torch_npu.npu_quant_matmul','QuantBatchMatmulV3','QuantBatchMatmulV4','分组 GEMM 参考','GroupedMatmul'].includes(a)){
   const size={BF16:2,FP16:2,FP32:4,MXFP8:1,W8A8:1,W4A8:1,MXFP4:.5,W4A4:.5}[t]
   const gr=p.input.match(/\bcounts\[(\d+)\]/)
   const active=gr?Math.min(m,+gr[1]):1
   const w=t==='W4A8'?.5:size
   const scales=t==='W8A8'?4*(m+n):size<=1?(m*k+active*k*n)/32:0
   const read=m*k*size+active*k*n*w+scales+(gr?8*Number(gr[1]):0)
   return make('Cube',2*m*k*n,read,m*n*Math.max(2,size),
    (gr?'均匀路由，'+m+' 物理行、'+active+' 个有输入的专家':'单次矩阵乘')+'，按 2 × 矩阵 M × K × N 和逻辑读写量估算'+(scales?'，计入量化 scale':''))
  }
  if(a==='GQA 全量因果参考'||a==='GQA 滑窗参考'||a==='注意力历史头型'||a==='torch_npu.npu_fused_infer_attention_score'){
   const shapes=Array.from(p.input.matchAll(/\[(\d+),(\d+),(\d+),(\d+)\]/g),r=>r.slice(1).map(Number))
   const [Q,K,V=K]=shapes
   if(!Q||!K||!V||Q[0]!==b||Q[2]!==q||K[2]!==L||K[3]!==Q[3]||t!=='BF16')return null
   const w=a==='GQA 滑窗参考'?Number(p.params.match(/可见窗口\s*(\d+)/)?.[1]):L
   const h=Q[1],kv=K[1],d=Q[3],v=V[3],past=L-q
   const upto=x=>x<=w?x*(x+1)/2:w*(w+1)/2+(x-w)*w
   const pairs=b*(upto(L)-upto(past))
   return make('Cube',2*h*pairs*(d+v),2*b*(q*h*d+Math.min(L,w+q-1)*kv*(d+v)),2*b*q*h*v,
    '右下因果可见范围的 QKᵀ 和 PV，按访问的 Q、K、V 和输出计字节，忽略掩码与 Softmax'+(w<L?'，窗口 '+w:''))
  }
  const first=p.input.match(/\[([\d,]+)\]/)
  if(!first)return null
  const shape=first[1].split(',').map(Number),h=shape.at(-1),e=shape.reduce((x,y)=>x*y,1)
  const vec=(ops,r,w,why)=>make('Vector',ops,r,w,why)
  if(a==='torch.nn.functional.embedding')return vec(0,e*8+2*e*nOut(p),2*e*nOut(p),'按 INT64 索引与所选 BF16 行读写，带宽下界')
  if(['torch.add','torch.mul','torch.div'].includes(a))return vec(e,4*e,2*e,'逐元素二元计算，读两份 BF16，写一份')
  if(a==='torch.mean')return vec(e,2*e,2*e/h,'末维求均值，每元素一次等效运算')
  if(a==='Cast')return vec(e,(t==='FP32'?4:2)*e,(t==='FP32'?2:4)*e,'BF16 和 FP32 逐元素转换')
  if(['torch.nn.functional.rms_norm','torch_npu.npu_add_rms_norm','GemmaRmsNorm'].includes(a)){
   const add=a==='torch_npu.npu_add_rms_norm'
   return vec((add?5:4)*e+3*e/h,(add?4:2)*e+2*h,add?4*e+4*e/h:2*e,'BF16 归一化，每元素 4 OP、每行 3 OP，残差相加另计')
  }
  if(a==='torch_npu.npu_swiglu'||a==='GELU × up')return vec((a==='GELU × up'?10:5)*e/2,2*e,e,'逻辑门控与激活，每输出元素估算 '+(a==='GELU × up'?10:5)+' OP')
  if(a==='cap*tanh(X/cap)')return vec(3*e,2*e,2*e,'缩放、tanh、回乘各计 1 OP')
  if(a==='DynamicMxQuant'||a==='DynamicQuantV2'||a==='RmsNormDynamicMxQuant'){
   const norm=a==='RmsNormDynamicMxQuant'
   return vec((norm?8:4)*e+(norm?3*e/h:0),2*e+(norm?2*h:0),e+(a==='DynamicQuantV2'?4*e/h:e/32),'量化每元素约 4 OP，计入输出和 scale，融合归一化另计')
  }
  return null
 }
 function nOut(p){return Number(p.output.match(/,(\d+)\]/)?.[1])}
 const median=list=>{
  if(!list.length)return null
  const a=list.slice().sort((a,b)=>a-b),i=a.length>>1
  return a.length%2?a[i]:(a[i-1]+a[i])/2
 }
 return {workload,median,fromTotals}
})()

