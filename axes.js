// Project filtered observations before pagination. Never mutate source curves.
const ShapeAxes=(()=>{
 const $id=id=>document.getElementById(id)
 const cache=new WeakMap()
 const positive=n=>Number.isFinite(n)&&n>0
 const labels={'计算量':'计算量（次）','搬运量':'搬运量（字节）'}
 const label=k=>labels[k]||k
 const bytes={BF16:2,FP16:2,FP32:4,MXFP8:1,W8A8:1,W4A8:1,MXFP4:0.5,W4A4:0.5}
 function byteSizes(type){
  const a=bytes[type]
  if(!a)return null
  return [a,type==='W4A8'?0.5:a,Math.max(a,2)]
 }
 function describe(c,p){
  if(cache.has(p))return cache.get(p)
  if(p.ds){
   const s=p.ds,extra={'搬运量':s.bytes}
   if(p.vector)extra['元素数']=p.vector.elements
   if(s.ops)extra['计算量']=s.ops
   const data={d:s.dims,extra,tag:c.sub_scenario,family:'raw',model:c.model_name||'',basis:s.basis}
   cache.set(p,data);return data
  }
  const t=c.card_title,x=p.x,v=p.vector,d={}
  let basis='',family='raw',tag=c.sub_scenario,virtual={},model=c.model_name||''
  if(v){
   const shape=v.shape.split('×').map(Number)
   family='vector'
   if(c.x_label==='HW'){
    const [N,C,HW]=shape
    Object.assign(d,{N,C,HW,G:Number(t.match(/G=?(\d+)/)?.[1])})
    tag=tag.replace(/ \(G=\d+\)/,'')
   }else if(/^D[12]$/.test(c.x_label))shape.forEach((s,i)=>d['D'+i]=s)
   else if(c.x_label==='M'&&shape.length===2){
    Object.assign(d,{M:x,H:shape[1]})
    tag=tag.replace(/ · H=\d+$/,'')
   }else {
    d[c.x_label]=x;family='vector-series'
    if(c.x_label==='M'&&shape.length===3){
     if(/RoPE/.test(c.op))Object.assign(d,{H:shape[1],D:shape[2]})
     else Object.assign(d,{D0:x,D1:shape[1],D2:shape[2]})
    }
   }
   virtual={'元素数':v.elements,'搬运量':v.bytes,'计算量':v.ops};basis=v.basis
  }else{
   d[c.x_label]=x
   const kv=p.note?.match(/\bq=(\d+),kv=(\d+)/)
   const att=t.match(/B=(\d+) Hq=(\d+)\/Hkv=(\d+) D=(\d+)/)
   const shape=p.shape||c.shape||{}
   const k=Number(t.match(/\bK=(\d+)/)?.[1])||shape.K,n=Number(t.match(/\bN=(\d+)/)?.[1])||shape.N
   if(att){
    family='attention'
    Object.assign(d,{B:+att[1],Hq:+att[2],Hkv:+att[3],D:+att[4]})
    if(kv)Object.assign(d,{S_q:+kv[1],S_kv:+kv[2]})
    if(/nonuniform/.test(c.card_subtitle))family='packed'
    // Archived FIA omits the mask. Use a labelled causal estimate only on
    // LLM prefill, never infer it for multimodal or decode from lengths alone.
    if(kv&&family==='attention'&&c.source==='汇总/FIA'){
     const {B,Hq,Hkv,D,S_q:q,S_kv:s}=d
     const mla=c.op==='MLA 注意力',v=mla?({192:128,576:512})[D]:D
     const causal=/^LLM_prefill\b/.test(c.sub_scenario)&&q<=s
     const sizes=byteSizes(c.dtype)
     if(v&&sizes&&q>0&&s>0&&(mla||c.op==='FlashAttention (GQA)')){
      const pairs=q*(causal?s-(q-1)/2:s)
      virtual['计算量']=2*B*Hq*pairs*(D+v)
      virtual['搬运量']=B*((q*Hq*D+s*Hkv*(D+v))*sizes[0]+q*Hq*v*sizes[2])
      basis=(causal?'右下因果估算（历史未记录掩码）':'完整矩形估算')+' · QKᵀ + PV，Dqk='+D+'，Dv='+v+'，忽略 Softmax 和缓存复用'
     }
    }
   }else if(k&&n&&/^M/.test(c.x_label)){
    family='matrix'
    d.K=k;d.N=n
    const E=Number(t.match(/\bE=(\d+)/)?.[1])||shape.E;if(E)d.E=E
    // In a routing score projection, E is the output width, not a batch of weights.
    const gate=E===n&&/^(torch\.mm|deep_gemm\.bf16_mega_gate)$/.test(c.api)
    if((!E||gate)&&['M','M_vis'].includes(c.x_label)&&c.source!=='汇总/GMM'&&!c.op.includes('MoE 专家')&&!/GroupedMatmul/i.test(c.api+' '+p.note)&&!c.api.includes('+')){
     virtual['计算量']=2*x*k*n
     const sizes=byteSizes(c.dtype)
     if(sizes)virtual['搬运量']=Math.ceil(x*k*sizes[0])+Math.ceil(k*n*sizes[1])+x*n*sizes[2]
     basis='单次矩阵乘 2 × M × N × K，逻辑读写 A + B + 输出，量化输出按 2 字节估算'
    }
    // M is the full row count of these dense W4A8 projections. GMM may
    // read more weights. Count only one K×N weight for a traffic lower bound.
    if(!E&&c.source==='自测/28核Profiler'&&c.x_label==='M'&&c.dtype==='W4A8'&&c.api==='torch_npu.npu_grouped_matmul'){
     virtual['计算量']=2*x*k*n
     virtual['搬运量']=x*k+Math.ceil(k*n/2)+2*x*n
     basis='W4A8 投影按总行数 M 计算，搬运下界含 8 位输入、至少一份 4 位权重和 16 位输出，忽略分组元数据'
    }
    if(c.source==='汇总/GMM')tag=tag.replace(/ \(E=\d+\)/,'')
   }else if(c.op==='FlashAttention (GQA)'&&!/nonuniform/i.test(c.card_subtitle)){
    const match=p.note?.match(/B(\d+)×Sq(\d+)×Skv(\d+)×(\d+)头×KV(\d+)×D(\d+)/)
    if(match){
     const [,B,S_q,S_kv,Hq,Hkv,D]=match.map(Number)
     Object.assign(d,{B,S_q,S_kv,Hq,Hkv,D})
     family='attention'
    }
   }else if(/KDA|GatedDeltaNet/.test(c.op)){
    const heads=t.match(/×(\d+)头×D(\d+)/)
    if(heads){d.H=+heads[1];d.D=+heads[2]}
    const sq=t.match(/×Sq(\d+)×/);if(sq)d.S_q=+sq[1]
   }
  }
  for(const [key,value] of Object.entries(p.shape||c.shape||{})){
   if(key==='dim'||key==='perm'||!positive(value))continue
   if(positive(d[key])&&d[key]!==value)throw Error('Shape 不一致 · #'+c.curve_id+' '+key)
   d[key]=value
  }
  for(const k of Object.keys(d))if(!positive(d[k]))delete d[k]
  const extra={}
  for(const [k,v] of Object.entries(virtual))if(positive(v))extra[k]=v
  const data={d,extra,family,tag,model,basis}
  cache.set(p,data);return data
 }
 function project(curves,cfg){
  const dim=new Map(),extra=new Set(),axes=new Set()
  let input=0
  for(const c of curves){
   axes.add(c.x_label)
   for(const p of c.points){
    input++
    const row=describe(c,p)
    for(const [k,v] of Object.entries(row.d)){
     if(!dim.has(k))dim.set(k,new Set())
     dim.get(k).add(v)
    }
    for(const k of Object.keys(row.extra))extra.add(k)
   }
  }
  const measures=['计算量','搬运量','元素数'].filter(k=>extra.has(k))
  const keys=[...measures,...dim.keys()]
  const axis=keys.includes(cfg.axis)?cfg.axis:'auto'
  const filters=Object.entries(cfg.bounds||{}).filter(([k])=>dim.has(k))
  const meta={axis,measures,original:[...axes],dims:Object.fromEntries([...dim].map(([k,v])=>[k,[...v].sort((a,b)=>a-b)])),keys,input,shown:input,bounds:Object.fromEntries(filters)}
  if(axis==='auto'&&!filters.length)return {curves,meta}
  const groups=new Map()
  meta.shown=0
  for(const c of curves)for(const p of c.points){
   const row=describe(c,p)
   if(!filters.every(([k,b])=>positive(row.d[k])&&(!b.eq||row.d[k]===b.eq)&&(!b.lo||row.d[k]>=b.lo)&&(!b.hi||row.d[k]<=b.hi)))continue
   const x=axis==='auto'?p.x:(row.d[axis]??row.extra[axis])
   if(!positive(x))continue
   meta.shown++
   const conf=Object.entries(row.d).sort(([a],[b])=>a.localeCompare(b))
   const fixed=row.extra[axis]?c.card_title:conf.filter(([k])=>k!==axis).map(([k,v])=>k+'='+v).join(' · ')
   const separate=axis==='auto'||row.extra[axis]||['raw','vector-series','packed'].includes(row.family)
   const layout=c.card_subtitle.split(' · ').filter(u=>!u.startsWith('横轴')).join(' · ')
   const key=separate?'c'+c.curve_id:JSON.stringify([c.device,c.dtype,c.api,c.source,row.model,row.family,row.tag,layout,c.theoryModel,c.shape?.dim,c.shape?.perm,fixed])
   if(!groups.has(key))groups.set(key,{c,fixed,row,lanes:[],seen:new Map()})
   const g=groups.get(key),i=g.seen.get(x)||0
   g.seen.set(x,i+1)
   const lane=g.lanes[i]??=[]
   const shape=conf.map(([k,v])=>k+'='+v).join(', ')
   lane.push(axis==='auto'?p:{...p,tokenM:row.d.M,x,xt:String(x),note:shape+(row.extra[axis]&&row.basis?' · '+row.basis:'')+' · #'+c.curve_id+(p.note?' · '+p.note:'')})
  }
  const out=[]
  for(const g of groups.values())for(const points of g.lanes){
   const c=g.c,copy={...c,points:points.sort((a,b)=>a.x-b.x),point_count:points.length}
   if(axis!=='auto'){
    copy.x_label=label(axis)
    copy.card_title=g.row.extra[axis]?c.card_title+' · '+axis+' 扫描':[g.row.model,c.op,axis+' 扫描',g.fixed].filter(Boolean).join(' · ')
    copy.card_subtitle=[c.dtype,g.row.tag,'横轴 '+label(axis)].filter(Boolean).join(' · ')
   }
   out.push(copy)
  }
  out.sort((a,b)=>b.point_count-a.point_count)
  return {curves:out,meta}
 }
 let cfg={axis:'auto',bounds:{}}
 function reset(axis='auto'){cfg={axis,bounds:{}}}
 function render(data){
  const box=$id('sweepPanel'),select=$id('shapeAxis')
  if(!data||!data.input){box.hidden=true;select.hidden=true;$id('sweepToggle').hidden=true;return}
  box.hidden=false;select.hidden=false;$id('sweepToggle').hidden=false
  cfg={axis:data.axis,bounds:data.bounds}
  select.replaceChildren(new Option('横轴 · 自动（'+data.original.join('/')+'）','auto'))
  for(const [title,keys] of [['运算量',data.measures],['Shape 维度',Object.keys(data.dims)]]){
   if(!keys.length)continue
   const group=document.createElement('optgroup')
   group.label=title
   for(const key of keys)group.append(new Option('横轴 · '+label(key),key))
   select.append(group)
  }
  select.value=cfg.axis
  const wrap=$id('shapeDims')
  const active=Object.keys(cfg.bounds).length
  $id('sweepToggle').textContent='固定维度 / 范围'+(active?' ('+active+')':'')
  $id('axisReport').textContent=data.shown.toLocaleString()+' / '+data.input.toLocaleString()+' 个采样点'+(cfg.axis==='搬运量'?' · 逻辑读写字节，非实测流量':cfg.axis==='计算量'?' · 按算子估算运算次数，悬停查看依据':cfg.axis!=='auto'?' · 仅显示含该轴的记录':'')
  wrap.replaceChildren()
  for(const [k,nums] of Object.entries(data.dims)){
   const f=document.createElement('label');f.dataset.dim=k
   const b=cfg.bounds[k]||{}
   f.innerHTML='<b>'+esc(k)+'</b><select class="ctrl" aria-label="固定 '+esc(k)+'"></select><input type="number" min="1" class="ctrl" placeholder="最小"> – <input type="number" min="1" class="ctrl" placeholder="最大">'
   const sel=f.querySelector('select'),[lo,hi]=f.querySelectorAll('input')
   sel.add(new Option('不限',''))
   if(b.eq&&!nums.includes(b.eq))sel.add(new Option(b.eq,b.eq))
   for(const v of nums)sel.add(new Option(v,v))
   sel.value=b.eq||'';lo.value=b.lo||'';hi.value=b.hi||''
   sel.onchange=()=>{lo.value=hi.value=''}
   lo.oninput=hi.oninput=()=>sel.value=''
   wrap.append(f)
  }
 }
 function bind(){
  const form=$id('axisForm')
  $id('sweepToggle').onclick=()=>{form.hidden=!form.hidden}
  const refresh=()=>{$id('content').scrollTop=0;fetchOpData(false)}
  $id('shapeAxis').onchange=()=>form.requestSubmit()
  form.onsubmit=e=>{
   e.preventDefault()
   const bounds={}
   for(const box of $id('shapeDims').children){
    const [lo,hi]=[...box.querySelectorAll('input')].map(i=>Number(i.value)),eq=Number(box.querySelector('select').value)
    if(lo&&hi&&lo>hi){$id('axisReport').textContent=box.dataset.dim+' 的最小值不能大于最大值';return}
    if(eq||lo||hi)bounds[box.dataset.dim]={eq,lo,hi}
   }
   cfg={axis:$id('shapeAxis').value,bounds};refresh()
  }
  $id('axisReset').onclick=()=>{reset();refresh()}
  $id('axisClear').onclick=()=>{reset();refresh()}
 }
 return {project,render,reset,bind,describe,label,config:()=>cfg}
})()
