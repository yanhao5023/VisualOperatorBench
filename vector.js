(()=>{
 const widths={fp16:2,bf16:2,fp32:4,fp8_e4m3:1,fp8_e5m2:1,int64:8,int32:4,int16:2,int8:1,uint8:1,bool:1,double:8,w8a8:1}
 const width=t=>widths[t?.toLowerCase()]
 const prod=ds=>ds.reduce((a,b)=>a*b,1)
 function work(c,x){
   const op=c.op,t=c.card_title,w=width(c.dtype),sc=c.sub_scenario
   if(!w||!Number.isFinite(x)||x<=0)return
   const triple=t.match(/\((\d+),\s*(\d+),\s*D2\)$/),pair=t.match(/\((\d+),\s*D1\)$/)
   const flat=t.match(/Shape=\(\{M\},(\d+),(\d+)\)/)
   const h=Number(t.match(/(?:H=| · |Shape=\{M\}×)(\d+)(?: \([a-z0-9_]+\))?$/)?.[1])
   const shape=triple?[+triple[1],+triple[2],x]:pair?[+pair[1],x]:flat?[x,+flat[1],+flat[2]]:[x,h]
   const n=prod(shape)
   const result=(bytes,ops,basis,dims=shape)=>({bytes,ops,basis,shape:dims.join('×'),elements:prod(dims)})
   if(op==='Transpose')return result(2*n*w,null,'输入和输出各一次')
   if(op==='Cast'){
     const [src,dst]=sc.split('->')
     return {...result(n*(width(src)+width(dst)),null,sc+' · 按源和目标位宽'),writeBytes:n*width(dst)}
   }
   if(['Residual Add','Mul','RealDiv','Elementwise Mul (门控/残差)','RealDiv (归一化/缩放)'].includes(op)){
     const dim=sc.match(/(?:dim|第)([012])/)?.[1]
     const scalar=op==='RealDiv (归一化/缩放)'&&/Divs/.test(c.card_subtitle)
     const second=scalar?0:dim!=null?n/shape[+dim]:n
     const output=op==='RealDiv'&&/^(INT|UINT|W8A8)/.test(c.dtype)?4:w
     const basis=(scalar?'标量缩放':dim!=null?'广播前读取第二输入':'同形状双输入')+' · 每元素一次运算'+(output!==w?' · 假定真除输出 FP32':'')
     return {...result((n+second)*w+n*output,n,basis),writeBytes:n*output,inputElements:n+second}
   }
   if(op==='ReduceMean'||op==='ReduceMean (均值归约)'){
     const axes=t.match(/dim=(\[[\d, ]+\]|-?\d+)/)?.[1]
     if(!axes)return
     const dims=[].concat(JSON.parse(axes)).map(i=>i<0?shape.length+i:i)
     const count=prod(shape.filter((_,i)=>!dims.includes(i)))
     return {...result((n+count)*w,n,'归约 '+axes+' · 输出 '+count+' 个元素'),writeBytes:count*w}
   }
   if(op==='GroupNorm'||op==='GroupNorm (DiT/VAE)'){
     const match=t.match(/N=(\d+), C=(\d+), G=(\d+) \((\w+?)_(\w+?)_(\w+?)\)/)||t.match(/N(\d+)·C(\d+)·G(\d+)/)
     if(!match)return
     const N=+match[1],C=+match[2],G=+match[3],size=N*C*x
     const params=C*((width(match[5])||w)+(width(match[6])||w))
     return result(2*size*w+params+8*N*G,7*size+2*N*G,'G='+G+' · γ、β 与 FP32 统计量',[N,C,x])
   }
   if(op==='RmsNormGrad'||op==='RMSNorm（非融合）'||op==='AddRMSNorm'||op==='Q/K per-head Norm'){
     const gamma=width(t.match(/\((?:bf16|fp16|fp32)_(\w+)\)/)?.[1])||w
     const head=Number(t.match(/(?:固定D=|头×D)(\d+)/)?.[1])||h
     const rows=n/head
     if(op==='RmsNormGrad')return result(3*n*w+h*(gamma+4)+4*x,9*n-h,'X、dY、dX、γ、FP32 rstd 与 dγ')
     const add=op==='AddRMSNorm'
     return result((add?4:2)*n*w+head*gamma+4*rows,(add?5:4)*n+2*rows,(add?'残差读写、':'')+'X、Y、γ、FP32 rstd · 归一化长度 '+head)
   }
   if(op==='LayerNorm')return result(2*n*w+2*h*w+8*x,7*n+2*x,'含 γ、β 和 FP32 均值、逆标准差')
   if(op==='ALiBi 位置偏置'&&t.endsWith('1×32×S'))return result((x+32+32*x)*w,null,'位置序列和各头斜率读一次，写偏置，不含中间张量',[1,32,x])
   if(op==='Softmax'&&t.endsWith('128×32×S'))return result(2*4096*x*w,4096*(5*x-2),'稳定 Softmax · 比较和 exp 各计一次',[128,32,x])
   if(op==='SwiGLU 激活'||op==='GeGLU 激活')return result(3*n*w,(op.startsWith('Swi')?5:6)*n,'门控两路输入、一路输出 · 非线性函数按一次估算')
   if(op==='GELU 激活'||op==='Logit Softcap')return result(2*n*w,(op==='GELU 激活'?5:3)*n,'单次输入输出 · 非线性函数按一次估算')
   if(['RoPE 旋转位置编码','Partial RoPE','mRoPE 多模态位置编码','YaRN RoPE'].includes(op)){
     const dims=/64头·rope64/.test(sc)?[x,64,64]:/24头·D256/.test(sc)?[x,24,256]:shape
     return result(2*prod(dims)*w,3*prod(dims),'旋转区输入输出下界，不含 sin / cos 缓存',dims)
   }
   if(op==='Embedding Pooling')return result((n+h)*w,n,'按 M 维均值池化估算')
 }
 // Shape and logical traffic are independent of the hardware.
 for(const c of window.OP_CURVES_DATA){
   for(const p of c.points){
     const v=work(c,p.x)
     if(v&&[v.bytes,v.elements].every(x=>Number.isFinite(x)&&x>0))p.vector=v
   }
 }
})()
