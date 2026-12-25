'use strict'
const ShapeSource=(()=>{
 const panel=document.getElementById('shapeSource')
 const buttons=panel.querySelectorAll('button')
 const colors={real:'#00856c',extra:'#e36a16'}
 for(const [key,color] of Object.entries(colors))
  document.documentElement.style.setProperty('--shape-'+key,color)
 let mode='all'
 const roles={
  'Q 下投影':'qDown','KV 下投影':'kvDown','Q 上投影':'qUp','QKV 联合下投影':'joint',
  'MLA Q':'qDown qUp','MLA KV':'kvDown','MLA KV / O':'kvDown out outA outB','MLA 门控':'mlaGate',
  'KDA 合并投影':'kda','KDA F':'kdaF','GDN':'gdn','QSA':'gqa','GQA 门控':'gqa',
  'Attention 输出投影 A':'outA','Attention 输出投影 B':'outB','Attention 输出投影':'out outA outB',
  'Indexer 投影':'index','Indexer 权重投影':'index','专家路由打分':'router',
  '共享专家（步骤未标注）':'sharedGate sharedDown','共享专家':'sharedGate sharedDown','共享专家 Gate / Up':'sharedGate','共享专家 Down':'sharedDown',
  '稠密 MLP gate/up':'denseGate','稠密 MLP down':'denseDown','词表投影':'lm',
  'LatentMoE 上投影':'latentUp','LatentMoE 下投影':'latentDown','AttnRes 跨块残差':'attnRes',
  'mHC prenorm':'prenorm','Engram 门控投影':'engram',
  '路由专家 Gate / Up':'gate','专家 Gate / Up + SwiGLU 量化':'gate','路由专家 Down':'down',
  '分组矩阵乘（用途未标注）':'gate down',GroupMatmul:'gate down',
  'AddRMSNorm':'norm','RMSNorm（非融合）':'norm','Gemma RMSNorm':'norm','Residual Add':'norm',
  '激活量化':'quant','RMSNorm + MX 量化':'quant','Indexer 量化':'indexQuant','Attention 输出量化':'outQuant',
  '精度转换':'cast','MoE Top-K 路由':'top','MoE Hash Top-K':'top','Token Embedding':'embed',
  'mHC pre 混合':'pre','mHC pre + Sinkhorn':'pre','mHC post 回写':'post',
  '逐元素乘法':'multiply','Q/K per-head Norm':'headNorm','SwiGLU 激活':'swiglu','短卷积 Conv1d':'conv',
  'KDA 线性注意力':'linear','Qwen GatedDeltaNet':'linear',
  '融合 MLA Prolog':'prolog','KV 压缩 C1':'compress1','KV 压缩 C2':'compress2','Engram 查表':'lookup',
  'Partial RoPE':'partial','KV Cache 写入':'cache','稀疏注意力主体':'mla',
  '稀疏索引选择':'sparse','MLA 注意力':'mla','Kimi Gated MLA':'mla','Kimi Gated DSA':'mla','分组查询注意力':'attention'
 }
 const dsRules={
  'Token Embedding':[12],'mHC pre 混合':[13],'mHC pre + Sinkhorn':[13],'mHC post 回写':[14],
  'RMSNorm（非融合）':[15,35,51],'Gemma RMSNorm':[15,35,51],'AddRMSNorm':[15,35,51],
  '激活量化':[17,19,21,25,33,44,47],'RMSNorm + MX 量化':[17,19,21,25,33,44,47],
  'Q 下投影':[18],'KV 下投影':[20],'Q 上投影':[22],'Indexer 量化':[25],'Indexer 投影':[26],
  'Indexer 权重投影':[27],'KV Cache 写入':[28],'稀疏索引选择':[29],'Attention 输出量化':[31],
  'Attention 输出投影 A':[32],'Attention 输出投影 B':[34],'精度转换':[36],'专家路由打分':[37],
  'MoE Hash Top-K':[38],'专家 Gate / Up + SwiGLU 量化':[41],'路由专家 Down':[42],
  '共享专家 Gate / Up':[45],'SwiGLU 激活':[46],'共享专家 Down':[48],'词表投影':[52],'Partial RoPE':[55]
 }
 const numericShapes=text=>Array.from(text.matchAll(/\[([\d,]+)\]/g),m=>m[1])
 const number=(s,re)=>Number(re.exec(s)?.[1])
 function match(model,scene,c,p){
  const catalog=ShapeCatalog[model==='qwen3.5-397b'?'qwen3.5-397b-a17b':model]
  if(!catalog)return false
  if(catalog.exactIds||catalog.exactShapes){
   catalog._idSet??=new Set(catalog.exactIds||[])
   catalog._shSet??=new Set(catalog.exactShapes||[])
   if(p.id&&catalog._idSet.has(p.id))return true
   const mSh=(p.note||'').match(/Shape=([^·]+)/)
   if(mSh&&catalog._shSet.has(mSh[1].trim()))return true
   return false
  }
  const phase=(p.phase||c.phase||'')[0]
  if(catalog.inputs&&(p.ds||c.part==='DSV 单卡')){
   const signature=numericShapes(p.ds?.shape||p.input||'').join('/')
   const rule=number(c.rule,/-R(\d+)$/)
   const allowed=p.ds?dsRules[scene]:[rule]
   const entries=catalog.inputs.filter(([ph,,r])=>ph===phase&&allowed?.includes(r))
   if(!signature||!entries.length)return false
   return entries.some(([,,,values])=>values.includes(signature))
  }
  let role=roles[scene]
  if(!role)return false
  const s={...c.shape,...p.shape,...p.dim}
  const note=[c.sub_scenario,p.note].join(' ')
  const shapes=numericShapes(p.input||'').map(a=>a.split(',').map(Number))
  const [x=[],w=[]]=shapes
  const tp=p.tp||number(c.sub_scenario,/TP(\d+)/)
  let m=s.matrixM||s.M_routed||s.M||s.S||s.B*s.S_q
  const h=s.H||number(note,/H[=]?(\d+)/)||(x.length===3?x[1]*x[2]:x[1])
  let fixed
  switch(role){
   case 'gate':case 'down':case 'gate down':
    if(s.M_in)m=number(p.note,/^M=(\d+)/)
    if(p.input)m=x[0]
    fixed=[s.K||x[1],s.N||w[1],s.E||number(note,/E(?:_local)?=(\d+)/)||(w.length===3?w[0]:undefined)]
    break
   case 'prolog':
    fixed=[x[1],...shapes.slice(1,5).flat()]
    break
   case 'lookup':
    fixed=[x[1]]
    break
   case 'partial':
    fixed=[...x.slice(1),w[3]]
    break
   case 'cache':
    if(x.length!==3||x[1]!==1||x[2]!==128)return false
    fixed=[x[2]]
    break
   case 'compress1':case 'compress2':
    if(!shapes[2])return false
    fixed=[x[1],w[1],...shapes[2]]
    break
   case 'norm':case 'quant':case 'indexQuant':case 'outQuant':case 'cast':case 'post':
    fixed=[h||s.K||s.D1*s.D2]
    break
   case 'top':
    fixed=[s.E||number(note,/E=(\d+)/)||x[1]]
    break
   case 'pre':
    fixed=[s.N||x[1],s.K||x[2]]
    break
   case 'multiply':
    if(!p.input&&!note.includes('Q门控乘'))return false
    fixed=[h||s.D1*s.D2]
    break
   case 'headNorm':
    if(x.length===3)m=x[0]*x[1]
    fixed=[s.H||x[x.length-1]]
    break
   case 'embed':
    fixed=[s.V||w[0]||number(note,/EVL=(\d+)/)||null,h||w[1]]
    break
   case 'swiglu':
    if(note.includes('MoE路由后'))role='routedAct'
    if(note.includes('MoE/Shared'))role='routedAct swiglu'
    fixed=[x[1]||2*s.H]
    break
   case 'conv':
    fixed=[w[0]||number(note,/CONVC=(\d+)/),w[1]||number(note,/k=(\d+)/),s.B||null]
    break
   case 'linear':{
    const heads=s.H||x[2]||number(note,/(\d+)K?头/)
    const v=scene==='Qwen GatedDeltaNet'?w[2]||number(note,/(\d+)V\//):heads
    fixed=[heads,s.D||x[3]||number(note,/D(\d+)/),v,s.B||null]
    break
   }
   case 'sparse':case 'attention':case 'mla':{
    const sparse=role==='sparse'
    const b=s.B||number(note,/B(\d+)×Sq/)||(note.includes('Shape=Sq')?1:0)
    const q=s.q||s.S_q||number(note,/Sq(\d+)/)
    const heads=s.Hq||x[1]||number(note,/(\d+)头/)
    const d=s.D||x[x.length-1]||number(note,/(?:[dD]|qk)(\d+)/)
    const kv=scene==='稀疏注意力主体'?1:s.Hkv||(!sparse&&w[1])||number(note,/KV(\d+)/)||1
    m=s.L||s.S_kv||s.Skv||number(note,/Skv(\d+)/)
    fixed=[b,q,heads,d,kv]
    break
   }
   default:fixed=[s.K,s.N]
  }
  if(!Number.isInteger(m)||m<1||fixed.some(v=>v!==null&&(!Number.isInteger(v)||v<1)))return false
  const entries=role.split(' ').flatMap(key=>catalog[key]||[])
  if(!entries.length)return false
  return entries.some(row=>(!phase||phase===row[0])&&(!tp||tp===row[1])&&
   row.length===fixed.length+3&&fixed.every((v,i)=>v===null||v===row[i+2])&&row[row.length-1].includes(m))
 }
 function classify(c,p){
  return match(c.model_name,c.scene_name,c,p)?'real':'extra'
 }
 function classifyA5(c,p,links){
  return links.some(([model,scene])=>match(model,scene,c,p))?'real':'extra'
 }
 function sync(groups){
  const counts={all:0,real:0,extra:0}
  for(const g of groups)for(const r of g.list){
   counts.all++
   if(r.shapeSource)counts[r.shapeSource]++
  }
  panel.hidden=!counts.real&&!counts.extra
  if(!counts[mode])mode='all'
  if(panel.hidden)return
  for(const button of buttons){
   const key=button.dataset.source
   button.querySelector('b').textContent=counts[key]
   button.disabled=!counts[key]
   button.setAttribute('aria-pressed',String(key===mode))
  }
 }
 function filter(groups){
  if(mode==='all')return groups
  return groups.map(g=>({...g,list:g.list.filter(r=>r.shapeSource===mode)}))
   .filter(g=>g.list.length)
 }
 function badge(r){
  if(!r.shapeSource)return ''
  return '<span class="shapeBadge" data-source="'+r.shapeSource+'">'+(r.shapeSource==='real'?'模型采集':'扩展采集')+'</span>'
 }
 panel.onclick=e=>{
  const button=e.target.closest('button')
  if(!button||button.disabled||button.dataset.source===mode)return
  mode=button.dataset.source
  render()
 }
 return {classify,classifyA5,sync,filter,badge,colors,reset(){mode='all'}}
})()
