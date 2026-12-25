// Task-level traffic and work already come from the validated import.
function dsvWorkload(c,p){
 const d=p.ds,vector=d.peak==='Vector'
 if(vector||['Token Embedding','MoE Hash Top-K','KV Cache 写入'].includes(c.op)){
   const {M,H}=d.dims
   p.vector={shape:M+'×'+H,elements:M*H,ops:d.ops,bytes:d.bytes,basis:d.basis}
 }
 return {ops:d.ops,bytes:d.bytes,vector,basis:d.basis,precision:vector?c.dtype:(d.peak||c.dtype)}
}
