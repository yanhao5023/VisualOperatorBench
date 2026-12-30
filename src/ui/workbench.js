'use strict'
const $=id=>document.getElementById(id)
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fmtNum=n=>n==null?'—':Number(n.toPrecision(5)).toLocaleString('en-US',{maximumFractionDigits:6})
const online=location.protocol!=='file:'
const staticSite=Boolean(window.VOB_STATIC)
const catalog=new Map(),byId=new Map(),categories=new Map(),apiTree=new Map()
const sceneDirectory=Semantics.createDirectory(OP_CURVES_DATA)
// Shared by the overview and the detail selector. “全部” keeps all detail records.
const displayDtypes=new Set(['BF16','FP16','W8A8','MXFP8','W4A8','MXFP4','W4A4'])
const deepInferApis=['deep_gemm.bf16_gemm_nt','deep_gemm.fp8_fp4_gemm_nt']
let indexedA5
function includeA5Directory(){
 if(A5.directory.length&&indexedA5!==A5.directory){
  indexDevice()
  if(!A5.active())nav(pendingOptions?.api||$('api').value)
 }
}
function indexDevice(){
 indexedA5=A5.onDevice()?A5.directory:null
 catalog.clear();byId.clear();categories.clear();apiTree.clear()
 if(!DevicePanel.current.curves.length&&!A5.onDevice()){
  $('switch').disabled=true
  return
 }
 for(const name of Semantics.operators)catalog.set(name,[])
 for(const m of [...DevicePanel.current.curves,...(A5.onDevice()?A5Board.directory():[])]){
  const name=Semantics.rowName(m)
  if(!catalog.has(name))continue
  if(m.links){
   catalog.get(name).push(m)
   if(!sceneDirectory.aliases.has(name))sceneDirectory.aliases.set(name,new Set())
   for(const [,step] of m.links)sceneDirectory.aliases.get(name).add(step)
  }
  else if(m.points){catalog.get(name).push(m);byId.set(String(m.curve_id),m)}
 }
 for(const [name,items] of catalog){
  if(!items.length){catalog.delete(name);continue}
  const cat=sceneDirectory.category(name)
  if(!categories.has(cat))categories.set(cat,[])
  categories.get(cat).push(name)
 }
 for(const [cat,names] of categories){
  const apis=new Map()
  for(const name of names){
   const records=catalog.get(name)
   for(const api of new Set(records.map(r=>Semantics.apiFilter(r.api)))){
    if(!apis.has(api))apis.set(api,[])
    apis.get(api).push(name)
   }
  }
  if(cat==='依赖库'||cat==='DeepInfer'){
   const keys=cat==='DeepInfer'?deepInferApis.filter(api=>apis.has(api)):[...apis.keys()]
   const labels=new Map(keys.map(api=>[api,api||'API 未标注']))
   apiTree.set(cat,{apis,labels})
   continue
  }
  // Once an operator is nested under a shared API, its direct link is
  // suppressed. Give its other named implementations a branch as well.
  const nested=new Set()
  for(const [api,list] of apis)if(api&&list.length>1)for(const n of list)nested.add(n)
  // Resolve collisions before filtering so a branch keeps its name in search.
  const labels=new Map(),seen=new Set(),ambiguous=new Set()
  for(const [api,list] of apis){
   if(!api||!list.some(n=>nested.has(n)))continue
   const short=api.split('.').pop().replace(/^npu_/,'')
   if(seen.has(short))ambiguous.add(short)
   seen.add(short)
   labels.set(api,short)
  }
  for(const [api,short] of labels)if(ambiguous.has(short))labels.set(api,api)
  apiTree.set(cat,{apis,labels})
 }
 $('switch').disabled=false
}
indexDevice()
let boardCurves=[],pendingOptions={}
const filters={api:c=>Semantics.apiFilter(c.api),dtype:c=>c.dtype,model:modelLabel}
const metrics=[...PlotData.curves.filter(m=>['time_us','mfu_pct','mbu_pct','reference_us'].includes(m.key)),{key:'rate',label:'理论达成率',unit:'%',color:'#d97904',axis:'right'}]
const metricByKey=new Map(metrics.map(m=>[m.key,m]))
const metricControls=metrics.map(m=>{
 const label=document.createElement('label'),box=document.createElement('input'),text=document.createTextNode('')
 box.type='checkbox'
 box.dataset.metric=m.key
 label.append(box,text)
 if(m.key==='reference_us'){
  const pair=document.createElement('span')
  pair.className='referenceMetrics'
  pair.append($('theorySelect').closest('label'),label)
  $('metrics').append(pair)
 }else $('metrics').append(label)
 return {m,box,text}
})
const defaults=()=>new Set(['time_us','mfu_pct','mbu_pct'])
let op=Semantics.projection,groups=[],chosen=new Set(),enabled=defaults(),hidden=new Set(),solitary=null,limit=30,only=false,seq=0,controller,chart,visible=[],curBounds={},axis='auto',rawCount=0
const modelFamilies=[
 ['DeepSeek',/^(?:deepseek|dsv\d)/i],['Gemma',/^gemma/i],['GLM',/^glm/i],
 ['HunyuanImage',/^hunyuanimage/i],['Kimi',/^kimi/i],['MiniMax',/^minimax/i],
 ['Qwen',/^qwen/i],['Step',/^step/i],['Wan',/^wan/i]
]
// Membership is global. Linked filters only decide which members can be selected.
function globalFamilies(names){
 const unique=[...new Set(names.filter(Boolean))]
 return modelFamilies.filter(([,pattern])=>unique.filter(name=>pattern.test(name)).length>1)
}
const historicalModels=OP_CURVES_DATA.filter(c=>Semantics.listed(Semantics.rowName(c))).map(c=>c.model_name)
let families=globalFamilies(historicalModels),familiesReady=false
async function includeA5Models(){
 if(familiesReady||!VOB.config.a5Source)return
 const data=await A5.ensure()
 const extra=data.stats.flatMap(s=>s.links.map(([model])=>model))
 families=globalFamilies(historicalModels.concat(extra))
 familiesReady=true
}
function modelOptions(names){
 const options=[],other=new Set(names)
 other.delete('未标注模型')
 function addGroup(label,items){
  const group=document.createElement('optgroup')
  group.label=label
  for(const name of items)group.append(new Option(name,name))
  options.push(group)
 }
 for(const [family,pattern] of families){
  const members=names.filter(name=>pattern.test(name))
  if(!members.length)continue
  addGroup(family+' 系列',members)
  for(const name of members)other.delete(name)
 }
 if(other.size)addGroup('其他',other)
 if(names.includes('未标注模型'))options.push(new Option('未标注模型','未标注模型'))
 return options
}
function showOnlyApi(api){
 const select=$('api')
 if(select.length!==1||select.value!==api)select.replaceChildren(new Option(api,api))
 select.title=api
}
function replaceChoices(select,values){
 if(select.id==='api')select.removeAttribute('title')
 const options=select.id==='model'?modelOptions(values):values.map(v=>new Option(select.id==='subtype'?Semantics.caption(v):v,v))
 select.replaceChildren(new Option('全部',''),...options)
}
const filterKeys=[...Object.keys(filters),'subtype','scene']
// Apply only to the scanned dimension. A Decode point with B=1 can have
// M=1 too. Filtering both would silently drop valid small batches.
const ShapeSampling=(()=>{
 const supported=key=>/^(M|M_in|M_vis|M_routed|B)$/.test(key)
 const dimension=(scan,axis)=>supported(axis)?axis:scan
 function matches(key,x){
  if(!supported(key))return true
  return Number.isSafeInteger(x)&&x>0&&(key==='B'?Number.isInteger(Math.log2(x)):x%8===0)
 }
 function configure(scans,axis){
  const keys=new Set(scans.map(k=>dimension(k,axis)).filter(supported))
  const enabled=keys.size>0
  const labels=[]
  if([...keys].some(k=>k.startsWith('M')))labels.push('M 每 8')
  if(keys.has('B'))labels.push('B 取 2 的幂')
  if(enabled)$('shapeStep').options[0].textContent='对齐 · '+labels.join('，')
  $('shapeSampling').hidden=!enabled
  return enabled&&$('shapeStep').value==='aligned'
 }
 return {dimension,matches,configure}
})()
// Retain the original model/step pairs of shared measurements. A rule may
// have several labels but the same measured points count once per row.
function modelSteps(c){
 if(c.links)return c.models.map(m=>[m,''])
 return [[modelLabel(c),Semantics.hasSteps(Semantics.rowName(c))?'':Semantics.subtype(c)]]
}
function filterRows(curves){
 const bounds=Object.entries(curBounds)
 const rows=[]
 for(const c of curves){
  const values=Object.fromEntries(Object.entries(filters).map(([k,get])=>[k,get(c)]))
  const scenes=new Set()
  for(const p of c.points){
   if(!(p.npu>0))continue
   if(axis!=='auto'||bounds.length){
    const {d,extra}=ShapeAxes.describe(c,p)
    if(axis!=='auto'&&!((d[axis]??extra[axis])>0))continue
    if(!bounds.every(([k,b])=>d[k]>0&&(!b.eq||d[k]===b.eq)&&(!b.min||d[k]>=b.min)&&(!b.max||d[k]<=b.max)))continue
   }
   if(c.links){
    for(const phase of c.phase.split(' / '))scenes.add(phase)
    break
   }
   scenes.add(Semantics.scene(c,p))
  }
  for(const [model,subtype] of modelSteps(c))for(const scene of scenes)rows.push({...values,model,subtype,scene})
 }
 return rows
}
function orderedChoices(key,values){
 if(key==='dtype')return [...displayDtypes].filter(v=>values.has(v))
 if(key==='scene')return Semantics.phases.filter(v=>values.has(v))
 return [...values].sort()
}
function linkedFilters(rows,requested){
 const active=filterKeys.filter(k=>requested[k])
 const choices={}
 for(const key of filterKeys){
  const others=active.filter(k=>k!==key)
  const values=new Set()
  for(const row of rows){
   if(row[key]&&others.every(k=>row[k]===requested[k]))values.add(row[key])
  }
  choices[key]=orderedChoices(key,values)
 }
 return choices
}
function syncFilters(){
 const requested=Object.fromEntries(filterKeys.map(k=>[k,$(k).value]))
 const choices=linkedFilters(filterRows(boardCurves),requested)
 for(const key of filterKeys){
  const select=$(key),values=choices[key],value=requested[key]
  // The navigation entry scopes the API. Linked model/precision/shape
  // filters must not add back alternative implementations or "全部".
  if(key==='api'&&value){
   showOnlyApi(value)
   continue
  }
  const missing=value&&!values.includes(value)
  const selected=missing?select.selectedOptions[0]:null
  if(select.length===values.length+1&&!missing){
   const shown=Array.from(select.options,o=>o.value).slice(1)
   if(key==='model')shown.sort()
   if(values.every((v,i)=>shown[i]===v))continue
  }
  replaceChoices(select,values)
  if(selected)select.add(selected)
  select.value=value
 }
}
function menu(id,vals,initial){
 const select=$(id)
 const choices=orderedChoices(id,new Set(vals.filter(Boolean)))
 replaceChoices(select,choices)
 select.value=choices.includes(initial)?initial:''
}
function configureScenes(curves){
 const types=Semantics.hasSteps(op)?[]:curves.flatMap(c=>modelSteps(c).map(([,step])=>step))
 menu('subtype',types,'')
 $('subtype').closest('label').hidden=!types.some(Boolean)||new Set(types).size<2
 const seen=new Set()
 for(const c of curves){
  if(c.links){for(const phase of c.phase.split(' / '))seen.add(phase)}
  else for(const p of c.points)seen.add(Semantics.scene(c,p))
 }
 const phases=Semantics.phases.filter(n=>seen.has(n))
 $('scene').replaceChildren(new Option('全部',''),...phases.map(n=>new Option(n,n)))
 $('scene').closest('label').hidden=!phases.length
 $('stageNote').hidden=!phases.length
 $('stageNote').textContent=curves.some(c=>PhaseBands.kind(c)==='m')?'优先使用已标注的运行阶段。无标注且适用时，按 M 粗分为 Decode（≤768）、Prefill（769–8,192）和拓展测试（>8,192）。':'按标注的运行阶段筛选。'
 if(seen.has(''))$('stageNote').textContent+=' 无法判定的采样仅在“全部”中展示。'
}
function showResults(on){
 for(const section of document.querySelectorAll('#main section'))section.hidden=!on
}
function saveLocation(name,opts,push){
 const params=new URLSearchParams({op:name})
 for(const k of ['api','dtype','model','axis','scene','subtype','series','case'])if(opts[k])params.set(k,opts[k])
 if(push)history.pushState(null,'','#'+params)
}
function singleApi(rows){
 const apis=new Set(rows.map(c=>Semantics.apiFilter(c.api)).filter(Boolean))
 return apis.size===1?[...apis][0]:''
}
function nav(activeApi=$('api').value){
 const q=$('navSearch').value.trim().toLowerCase()
 const matches=v=>v.toLowerCase().includes(q)
 const leaf=(name,api,current)=>'<button type="button" data-op="'+esc(name)+'" data-api="'+esc(api)+'" aria-current="'+current+'">'+esc(name)+'</button>'
 $('ops').innerHTML=Array.from(apiTree,([cat,{apis,labels}])=>{
  const names=categories.get(cat),all=!q||matches(cat)
  const deep=cat==='DeepInfer',fullApi=deep||cat==='依赖库'
  const grouped=new Set(),direct=new Map(),shared=[]
  const otherMatches=new Set(deep?[...apis].filter(([api])=>!labels.has(api)&&matches(api)).flatMap(([,list])=>list):[])
  for(const [api,list] of apis){
   const items=all||matches(api)||fullApi&&labels.has(api)&&matches(labels.get(api))?list:list.filter(n=>matches(n)||otherMatches.has(n))
   if(!items.length)continue
   if(labels.has(api)){
    shared.push([api,items])
    for(const n of items)grouped.add(n)
   }else{
    for(const n of items)direct.set(n,deep||direct.has(n)?'':api)
   }
  }
  // A raw kernel with no known API (e.g. GatherV2) must never create a
  // second Token Embedding leaf next to the embedding branch.
  if(deep)shared.sort(([a],[b])=>deepInferApis.indexOf(a)-deepInferApis.indexOf(b))
  for(const n of grouped)direct.delete(n)
  const count=grouped.size+direct.size
  if(!count)return ''
  const selected=shared.filter(([,list])=>list.includes(op))
  // Never highlight a different implementation if search hides the selected API.
  const active=activeApi?selected.find(([a])=>a===activeApi):selected[0]
  const branches=shared.map(([api,items])=>{
   const current=active?.[0]===api
   const label=esc(labels.get(api))
   const caption=fullApi?'<span>'+label.replace(/[._]/g,'$&<wbr>')+'</span>':label
   return '<details class="apiBranch" '+(q||current?'open':'')+'><summary title="'+esc(api)+'">'+caption+'</summary>'+
    items.map(n=>leaf(n,api,current&&op===n)).join('')+'</details>'
  }).join('')
  const singles=names.filter(n=>direct.has(n)).map(n=>{
   const api=deep?singleApi(catalog.get(n)):direct.get(n)
   return leaf(n,api,op===n&&!active&&(!api||!activeApi||api===activeApi))
  }).join('')
  return '<details '+(q||names.includes(op)?'open':'')+'><summary><span class="domainDot"></span>'+esc(cat)+'<small>'+count+' 算子</small></summary>'+branches+singles+'</details>'
 }).join('')||'<small class="navEmpty">没有匹配的算子</small>'
}
function overview(){
 seq++;controller?.abort();$('main').removeAttribute('aria-busy')
 RsiOverlay.stopAll()
 A5.leave()
 $('hm').hidden=false;$('shell').hidden=true;$('crumbOp').textContent='';$('switch').textContent='算子详情 →'
 document.body.dataset.mode='overview';$('plotTip').hidden=true
}
function showHeat(){history.pushState(null,'','#heat');overview()}
async function openBoard(name,opts={},push=true){
 // Accept old links without retaining hidden source or step filters.
 if(!Semantics.listed(name))name=Semantics.linkedRow(Semantics.sceneName(name,opts.model),opts.model)
 if(!Semantics.listed(name)){
  history.replaceState(null,'','#heat')
  overview()
  return
 }
 // A scene can appear under several APIs. Resolve Linear bookmarks before building the sidebar.
 const linearRule=opts.rsiRule||opts.case?.split('-')[0]
 if(!opts.api&&A5.onDevice()&&RsiOverlay.linearTarget(linearRule)?.name===name){
  opts={...opts,api:'torch.nn.functional.linear'}
 }
 opts={...opts,api:opts.api?Semantics.apiFilter(opts.api):'',subtype:Semantics.hasSteps(name)?'':opts.subtype}
 // Retired precision filters must not reappear as unmatched device options.
 if(opts.dtype&&!displayDtypes.has(opts.dtype)){
  delete opts.dtype
  if(!push){
   const params=new URLSearchParams(location.hash.slice(1))
   if(params.has('op')&&params.has('dtype')){
    params.delete('dtype')
    history.replaceState(null,'','#'+params)
   }
  }
 }
 const request=++seq
 controller?.abort()
 const current=()=>request===seq
 RsiOverlay.stopAll()
 ShapeSource.reset()
 A5.leave()
 op=name
 pendingOptions=opts
 saveLocation(op,opts,push)
 if(name!==$('opname').textContent)enabled=defaults()
 document.body.dataset.mode='detail';$('hm').hidden=true;$('shell').hidden=false;$('switch').textContent='← 总览'
 $('opname').textContent=op;$('crumbOp').textContent='/ '+op
 $('navSearch').value='';nav(opts.api)
 groups=[];chosen.clear();visible=[];rawCount=0;boardCurves=[]
 $('status').textContent='正在读取采样…';$('main').setAttribute('aria-busy','true')
 $('shapeSampling').hidden=true
 $('count').textContent='';$('filters').hidden=$('fallback').hidden=$('retry').hidden=$('reset').hidden=true
 showResults(false)
 if(A5.onDevice())byId.clear()
 try{
  // The A5 index is shared with the overview. Historical curves work without it.
  if(!familiesReady){
   try{await includeA5Models()}catch(error){if(!catalog.has(name))throw error}
   if(!current())return
  }
  if(A5.onDevice())includeA5Directory()
  if(!catalog.has(name)){
   $('status').textContent=DevicePanel.current.id+' · '+name+' 在本设备暂无记录。'
   $('main').removeAttribute('aria-busy');return
  }
  const entries=catalog.get(name)
  const rules=entries.filter(c=>c.links)
  const history=entries.filter(c=>!c.links)
  const measured=rules.length?await A5Board.curves(rules,current):[]
  const data=history.concat(measured)
  if(!current())return
  boardCurves=data
  for(const c of data)byId.set(String(c.curve_id),c)
 }catch(e){
  if(!current())return
  $('status').textContent='加载失败，'+e.message;$('retry').hidden=false
  $('main').removeAttribute('aria-busy');return
 }
 const curves=boardCurves
 if(!opts.api&&!opts.case&&['DeepInfer','依赖库'].includes(sceneDirectory.category(name))){
  const api=singleApi(curves)
  if(api){
   opts.api=api
   const url=new URL(location.href)
   const params=new URLSearchParams(url.hash.slice(1))
   if(params.has('op')){
    params.set('api',api)
    url.hash=params
    history.replaceState(null,'',url)
   }
   nav(api)
  }
 }
 for(const [k,f] of Object.entries(filters)){
  const values=curves.flatMap(c=>k==='model'&&c.models?c.models:[f(c)])
  // Keep the aggregate view intact when it includes unlabelled readings.
  if(k==='api'&&(opts.api||values[0]&&values.every(v=>v===values[0]))){
   showOnlyApi(opts.api||values[0])
  }else menu(k,values,opts[k])
 }
 configureScenes(curves)
 for(const k of ['scene','subtype'])if(opts[k]&&Array.from($(k).options).some(o=>o.value===opts[k]))$(k).value=opts[k]
 // Never widen a device switch to a different model, precision or phase.
 for(const key of ['api','model','dtype','scene']){
  if(!opts[key]||$(key).value===opts[key])continue
  $(key).add(new Option(Semantics.caption(opts[key])+'（本设备无匹配）',opts[key]))
  $(key).value=opts[key]
  $(key).closest('label').hidden=false
 }
 const infoOnly=!curves.length
 $('filters').hidden=infoOnly
 showResults(!infoOnly)
 $('status').textContent='';$('fallback').hidden=true;$('retry').hidden=true
 if(infoOnly){
  seq++;controller?.abort();chart?.finalize();chart=null;groups=[];chosen.clear();visible=[];rawCount=0
  $('main').removeAttribute('aria-busy');$('main').scrollTop=0;$('plotTip').hidden=true
  $('status').textContent=DevicePanel.current.id+' · 本设备在当前条件下暂无匹配记录。'
  $('reset').hidden=false;$('reset').textContent='重置筛选'
  return
 }
 $('reset').hidden=false;$('reset').textContent='重置筛选'
 const meta=ShapeAxes.project(curves,{}).meta
 if(A5.onDevice()){
  meta.measures=meta.measures.filter(key=>curves.some(c=>c.points.some(p=>ShapeAxes.describe(c,p).extra[key]>0)))
  meta.keys=[...meta.measures,...Object.keys(meta.dims)]
 }
 $('axis').replaceChildren(new Option(meta.original.length?'自动（'+meta.original.join('/')+'）':'自动','auto'))
 for(const [label,names] of [['运算量',meta.measures],['Shape 维度',Object.keys(meta.dims)]]){
  if(!names.length)continue
  const g=document.createElement('optgroup');g.label=label
  for(const key of names)g.append(new Option(ShapeAxes.label(key),key))
  $('axis').append(g)
 }
 $('axis').value=meta.keys.includes(opts.axis)?opts.axis:'auto'
 $('dimsBtn').hidden=!Object.keys(meta.dims).length
 $('dims').innerHTML=Object.entries(meta.dims).map(([k,vals])=>'<label data-dim="'+esc(k)+'">'+esc(k)+'<select><option value="">不限</option>'+vals.map(n=>'<option>'+n+'</option>').join('')+'</select><input type="number" min="1" placeholder="最小"><input type="number" min="1" placeholder="最大"></label>').join('')
 $('bounds').hidden=true;$('dimsBtn').setAttribute('aria-expanded',false);curBounds={}
 $('dimsBtn').textContent='固定维度 / 范围'
 $('main').scrollTop=0
 if(opts.case||opts.rsiRule){
  // A direct link can target a non-aligned point, including M=1.
  $('shapeStep').value='all'
  enabled=opts.rsiRule?new Set(['time_us']):defaults()
  $('ops').querySelector('button[aria-current=true]')?.scrollIntoView({block:'nearest'})
 }
 load(false,opts.case||opts.rsiRule?opts:null)
}
function offlineData(curves,idx=0){
 const bounds=Object.fromEntries(Object.entries(curBounds).map(([k,v])=>[k,{eq:v.eq,lo:v.min,hi:v.max}]))
 const key=new WeakMap()
 for(const c of curves)c.points.forEach((p,i)=>key.set(p,c.curve_id+':'+(p.rawIndex??i)))
 const seen=new Map()
 const linked=curves.map(c=>({...c,points:c.points.map(p=>({...p,origin:key.get(p)}))}))
 const a=ShapeAxes.project(linked,{axis,bounds}).curves
 const readings=[]
 const groups=a.map((c,i)=>({device:c.device,model_name:c.model_name,series_id:'off'+i,points:c.points.map(p=>{
   const id=++idx,x=String(p.x),v=[p.npu,p.util?.mfu??null,p.util?.mbu??null]
   readings.push([x,id,p.origin,v,p.theo,0,null,c.device])
   return [x,p.npu,id,p.origin,p.theo,0]
 })}))
 return {point_metric:'time_us',reference_metric:'time_us',groups,readings,metrics:{time_us:[],mfu_pct:[],mbu_pct:[]}}
}
function origin(cid){
 const [id,i]=cid.split(':'),c=byId.get(id)
 if(!c)return []
 const point=c.points[0]?.rawIndex==null?c.points[+i]:c.points.find(p=>p.rawIndex===+i)
 return [c,point]
}
async function load(preserveSelection=false,target=null){
 if(preserveSelection===true&&selected().some(g=>g.list.some(r=>r.linked)))target=pendingOptions
 RsiOverlay.stopAll()
 const keep=preserveSelection===true?new Set(selected().map(g=>g.list[0].cid)):null
 const req=++seq
 controller?.abort();controller=new AbortController()
 axis=$('axis').value
 syncFilters()
 const scene=$('scene').value,subtype=$('subtype').value
 $('fallback').hidden=true;$('retry').hidden=true
 const args=Object.fromEntries(Object.keys(filters).map(k=>[k,$(k).value]).filter(e=>e[1]))
 const matchesStep=([m,t])=>(!subtype||t===subtype)&&(!args.model||m===args.model)
 const curves=boardCurves.filter(c=>
  (!subtype&&!args.model||modelSteps(c).some(matchesStep))&&
  Object.entries(args).every(([k,v])=>k==='model'||filters[k](c)===v))
 $('plotTip').hidden=true;$('status').textContent='正在读取采样…';$('main').setAttribute('aria-busy','true')
 $('groupSearch').value='';only=false;limit=30;hidden.clear();solitary=null
 const raw={groups:[],readings:[],point_metric:'time_us',metrics:{time_us:[],mfu_pct:[],mbu_pct:[]}}
 try{
  let data=raw
  if(A5.onDevice())A5Board.evaluate(curves.filter(c=>c.links),scene)
  if(curves.length){
    const remote=curves.filter(c=>!c.sheetRow)
    if(online&&!staticSite&&remote.length&&remote.every(c=>!c.links&&c.op===remote[0].op)){
     const operator=remote[0].op
     const opts=new URLSearchParams({operator,axis,shape:JSON.stringify(curBounds),...args})
     // SQL matches raw API strings exactly. When several signatures share
     // a menu entry, use the selected curve IDs and the client-side guard.
     if(args.api&&remote.some(c=>c.api!==args.api))opts.delete('api')
     if(remote.length<=512)opts.set('curve_ids',remote.map(c=>c.curve_id).join(','))
     opts.set("device",DevicePanel.current.id)
     opts.set("reference_model",VOB.config.model)
     const session=controller,timer=setTimeout(()=>session.abort(),10000)
     try{
      const res=await fetch('/api/overlay?'+opts,{signal:session.signal})
      if(!res.ok)throw Error('查询失败 '+res.status)
      data=await res.json()
      if(data.reference_model!==VOB.config.model||data.device!==DevicePanel.current.id)throw Error('估算配置已更新，请刷新页面')
      if(!Array.isArray(data.readings)||!Array.isArray(data.groups))throw Error('响应异常')
      if(remote.length!==curves.length){
       const lastId=data.readings.reduce((max,r)=>Math.max(max,r[1]),0)
       const sheet=offlineData(curves.filter(c=>c.sheetRow),lastId)
       data.groups.push(...sheet.groups)
       data.readings.push(...sheet.readings)
      }
     }catch(e){
      if(seq!==req)return
      data=offlineData(curves)
      $('fallback').hidden=false
     }finally{clearTimeout(timer)}
    }else data=offlineData(curves)
  }
  if(seq!==req)return
  const scans=curves.filter(c=>!scene||!c.links||A5Scenes.phaseMatch(c,scene)).map(c=>c.x_label)
  const align=ShapeSampling.configure(scans,axis)
  let omitted=0
  // An older server may ignore curve_ids. Ignore results from other worksheet rows.
  if(data.readings.length){
   const allowed=new Set(curves)
   const ids=new Set()
   data.readings=data.readings.filter(([x,id,cid])=>{
    const [c,p]=origin(cid)
    if(!p||!allowed.has(c)||(scene&&!(p.a5?A5Scenes.phaseMatch(c,scene):Semantics.scene(c,p)===scene)))return false
    if(align){
     const key=ShapeSampling.dimension(c.x_label,axis)
     if(!ShapeSampling.matches(key,key===axis?Number(x):p.x)){omitted++;return false}
    }
    ids.add(id);return true
   })
   for(const g of data.groups)g.points=g.points.filter(p=>ids.has(p[2]))
   data.groups=data.groups.filter(g=>g.points.length)
  }
  rawCount=data.readings.length
  const full=PlotData.decode(data)
  const projected=PlotData.project(full,'time_us',full.levels.length)
  const rows=new Map(projected.rows.map(r=>[r.id,r]))
  groups=[]
  for(const src of projected.groups){
    const seen=new Map(),lanes=[]
    for(const item of src.points){
     const n=seen.get(item.x)||0;seen.set(item.x,n+1)
     const r=rows.get(item.id),[c,p]=origin(item.cid)
     const lane=lanes[n]??=[]
     const values=r.values
     const util=p.a5?p.util:MetricCoverage.complete(c,p,c.device,{mfu:values[1],mbu:values[2]})
     lane.push({id:r.id,cid:p.a5?.id||r.cid,x:+r.x,c,p,shapeSource:p.a5?ShapeSource.classifyA5(c,p.a5,c.links.filter(matchesStep)):ShapeSource.classify(c,p),time_us:values[0],mfu_pct:util.mfu,mbu_pct:util.mbu,metricNote:util.metricNote,reference_us:r.referenceUs,rate:VOB.percent(r.referenceUs,values[0])})
    }
    for(const list of lanes){
      const {c,p}=list[0],ids=new Set(list.map(r=>r.c.curve_id))
      const label=axis==='auto'?c.x_label:ShapeAxes.label(axis)
      const dims=ShapeAxes.describe(c,p).d
      const fixed=Object.keys(dims).filter(k=>k!==axis&&list.every(r=>ShapeAxes.describe(r.c,r.p).d[k]===dims[k])).map(k=>k+'='+dims[k])
      const models=c.links?args.model||c.models.join('、'):c.model_name
      const title=c.sheetRow?c.source+' · '+c.shapeText:[models||'未标注模型',...fixed].join(' · ')
      const subTag=c.links?[c.phase,c.branch].filter(Boolean).join(' · '):(c.phase||c.sub_scenario||'')
      const about=[c.dtype,Semantics.apiName(c.api),subTag].filter(Boolean).join(' · ')
      const batch=c.rule||Array.from(ids).slice(0,3).join(', ')+(ids.size>3?'…':'')
      groups.push({list,c,title,about,batch,label,idx:groups.length,search:[title,about,...Array.from(ids,id=>'C'+id),...list.map(r=>shapeText(r)+" "+(r.p.ds?.task||""))].join(' ').toLowerCase()})
    }
  }
  if(axis!=='auto')groups.sort((a,b)=>b.list.length-a.list.length)
  groups.forEach((g,i)=>g.idx=i)
  chosen=keep?new Set(groups.filter(g=>keep.has(g.list[0].cid)).map(g=>g.idx)):new Set(groups.length?[0]:[])
  if(keep?.size&&!chosen.size&&groups.length)chosen.add(0)
  // Resolve after grouping. Local numeric row IDs and X coordinates are not stable identifiers.
  let located
  if(target?.rsiRule){
   located=groups.find(g=>g.batch===target.rsiRule&&g.list.some(r=>r.p.a5))
   if(located){
    chosen=new Set([located.idx])
    located.rsiAuto=true
    limit=Math.max(limit,located.idx+1)
   }
  }else if(target){
   for(const group of groups){
    const point=group.list.find(r=>r.cid===target.case&&
     (!target.series||String(r.p.a5?r.c.key:r.c.curve_id)===target.series))
    if(!point)continue
    located=group
    point.linked=true
    if(!keep)chosen.clear()
    chosen.add(group.idx)
    limit=Math.max(limit,group.idx+1)
    break
   }
  }
  $('count').textContent=groups.length.toLocaleString()+' 组 · '+rawCount.toLocaleString()+' 个采样点'
  if(omitted)$('count').textContent+=' · 已筛去 '+omitted.toLocaleString()+' 个非对齐点'
  $('status').textContent=groups.length?'':omitted?'当前条件没有对齐点，选择 Shape「全部」可查看原始实测。':!$('a5Missing').hidden?'本设备暂无有效计时。':DevicePanel.current.id+' · 本设备在当前条件下暂无匹配记录，请调整筛选。'
  if(target&&!located){
   chosen.clear()
   $('status').textContent=target.rsiRule?'当前筛选没有对应的 RSI 组。':'未找到采样点 '+target.case+'，请核对链接或重新选择测试组。'
  }
  showResults(groups.length>0)
  if(groups.length)render()
  else{chart?.finalize();chart=null;visible=[]}
 }catch(e){if(req!==seq)return;groups=[];chosen.clear();showResults(false);$('status').textContent='加载失败，'+e.message;$('count').textContent='';$('retry').hidden=false}
 finally{if(req===seq)$('main').removeAttribute('aria-busy')}
}

function shapeText({c,p}){
 if(c.sheetRow)return c.shapeText
 const fields={...ShapeAxes.describe(c,p).d,...c.shape}
 return Object.entries(fields).map(([k,v])=>k+'='+JSON.stringify(v)).join(' · ')||c.x_label+'='+p.x
}
const format=(n,unit='%')=>Number.isFinite(n)?fmtNum(n)+unit:'—'
const selected=()=>Array.from(chosen,i=>groups[i])
const groupName=g=>'组 '+(g.idx+1)
const patterns=[[],[7,4],[2,3],[8,3,2,3],[12,5]]
const marks=['circle','square','diamond','triangle-up','cross']
function groupTable(){
 const q=$('groupSearch').value.toLowerCase().trim()
 const list=groups.filter(g=>(!only||chosen.has(g.idx))&&(!q||g.search.includes(q)||String(g.idx+1)===q))
 // Sort only the filtered display list. Group IDs, plot colors and selections stay stable.
 const measured=new Set(list.filter(RsiOverlay.hasData))
 if(measured.size)list.sort((a,b)=>Number(measured.has(b))-Number(measured.has(a)))
 const first=selected()[0]
 $('selection').textContent='已选 '+chosen.size+' / '+groups.length+' 组'
 $('selectedOnly').textContent=only?'显示全部':'仅看已选'
 $('groups').innerHTML=list.slice(0,limit).map(g=>{
  const incompatible=first&&first.label!==g.label
  return '<label class="testGroup '+(chosen.has(g.idx)?'picked':'')+'"><input type="checkbox" data-group="'+g.idx+'" '+(chosen.has(g.idx)?'checked':'')+(incompatible?' disabled':'')+'><b>'+groupName(g)+'</b><span>'+esc(g.title)+'<small>'+esc(g.about)+' · 曲线 #'+esc(g.batch)+(measured.has(g)?' · RSI':'')+'</small></span><span>'+(incompatible?'横轴不同，请先取消已选组':esc(g.label)+' · '+g.list.length+' 点')+'</span></label>'
 }).join('')||'<p>没有匹配的测试组</p>'
 $('more').hidden=list.length<=limit
}
function caseCell(p){
 if(p.a5)return A5.caseCell(p)
 const d=p.ds
 return d?'<details class="case"><summary>'+esc(d.task)+'</summary><div>'+esc(p.note)+'<br>'+esc(d.shape)+'<br>'+esc(d.kernel)+'<br>'+esc(d.basis)+' · '+fmtNum(d.bytes)+' B</div></details>':''
}
function modelDetail(p){
 const d=p.modelDetails
 if(!d)return ''
 if(d.reason)return '<small>'+esc(d.reason)+'</small>'
 const rows=Object.entries(d.components).map(([name,us])=>
   '<div'+(name===d.bottleneck?' class="limit"':'')+'>'+esc(name)+'<b>'+fmtNum(us)+(us==null?'':' μs')+'</b></div>')
 const counts=d.vectorOps.map(v=>v.kind+' '+v.dtype+' × '+v.count.toLocaleString('en-US'))
 if(d.vectorOpCount)counts.unshift('Vector 合计 '+d.vectorOpCount.toLocaleString('en-US')+' OP')
 if(d.cubeOps)counts.push(d.cubeOps.toLocaleString('en-US')+' FLOP')
 const summary=d.bottleneck||'缺少参数'
 return '<details class="modelDetail"><summary>'+esc(summary)+'</summary>'+
   (d.missing.length?'<p>待配置 · '+esc(d.missing.join('、'))+'</p>':'')+rows.join('')+
   '<small>读 '+d.readBytes.toLocaleString('en-US')+' B · 写 '+d.writeBytes.toLocaleString('en-US')+' B<br>'+
   esc(d.note)+(counts.length?'<br>'+esc(counts.join(' · ')):'')+'</small></details>'
}
const hwRowById=new Map()
function buildHardwareWorkbenchHref(r,view='pipeline'){
 const opTitle=($('opname')?.textContent||op||'Operator').trim()
 const ob=r?extractOnboardFields(r):{shape:'',kernel:'',pmu:null}
 const model=r?((r.p.a5&&!A5.active()&&$('model').value)||r.c.model_name||''):($('model')?.value||'')
 const dtype=r?.c?.dtype||$('dtype')?.value||'BF16'
 const phase=r?(r.c.phase||PhaseBands.describe(r.c,r.p)||''):''
 const caseId=r?.cid||r?.p?.a5?.id||''
 const measuredUs=r&&Number.isFinite(r.time_us)?r.time_us:null
 const params=new URLSearchParams()
 params.set('op',opTitle)
 if(caseId)params.set('case',caseId)
 if(ob.shape)params.set('shape',ob.shape)
 if(dtype)params.set('dtype',dtype)
 if(phase&&phase!=='—')params.set('phase',phase)
 if(measuredUs!=null)params.set('us',measuredUs.toFixed(4))
 if(ob.kernel&&ob.kernel!=='—')params.set('kernel',ob.kernel)
 if(model&&model!=='—')params.set('model',model)
 if(view==='core')params.set('view','core')
 if(location.hash)params.set('from',location.hash)
 try{
  const key='vob_hw_ctx_'+Date.now()+'_'+Math.random().toString(36).slice(2,6)
  sessionStorage.setItem(key,JSON.stringify({
   op:opTitle,caseId,shape:ob.shape,dtype,phase:phase==='—'?'':phase,measuredUs,kernel:ob.kernel==='—'?'':ob.kernel,
   model:model==='—'?'':model,pmu:ob.pmu||null,sourceNote:'VisualOperatorBench 算子详情下钻'
  }))
  params.set('pmuKey',key)
 }catch(_){}
 return (view==='core'?'core-workbench.html?':'pipeline-workbench.html?')+params.toString()
}
function openHardwareWorkbenchForSample(r,view='pipeline'){
 location.href=buildHardwareWorkbenchHref(r,view)
}
function hwActionButtons(id){
 return '<span class="hwActions"><button type="button" class="btn-hw" data-hw-id="'+id+'" data-hw-view="pipeline" title="携带本条实测数据进入指令流水视图">流水 ↗</button> <button type="button" class="btn-hw" data-hw-id="'+id+'" data-hw-view="core" title="携带本条实测数据进入核内微架构视图">核内 ↗</button></span>'
}
function render(){
 groupTable()
 const selection=selected()
 ShapeSource.sync(selection)
 const active=ShapeSource.filter(selection)
 RsiOverlay.prune(active)
 $('sampleCount').textContent=active.reduce((s,g)=>s+g.list.length,0)+' 个采样点'
 const shown=active.flatMap(g=>g.list)
 hwRowById.clear()
 for(const r of shown)hwRowById.set(String(r.id),r)
 for(const r of shown)r.timingFlag=TimingReview.find(r.c,r.p,r.cid)
 TimingReview.status(shown)
 const details=shown.map(r=>r.p.modelDetails).filter(Boolean)
 const missing=new Set(details.flatMap(d=>d.missing||[]))
 const reasons=new Set(details.map(d=>d.reason).filter(Boolean))
 const notes=[...reasons]
 if(missing.size)notes.push('待配置 · '+[...missing].join('、'))
 $('modelStatus').hidden=!details.length
 $('modelStatus').textContent=[VOB.method.label+' · '+shown.filter(r=>r.reference_us>0).length+'/'+shown.length+' 点有理论耗时',
   ...notes,details.some(d=>d.components)?'展开采样明细中的理论耗时可查看各分量。':''].filter(Boolean).join('　')
 $('samples').innerHTML='<thead><tr><th>测试组</th><th>曲线</th><th>模型</th><th>'+esc(active[0]?.label||'横轴')+'</th><th>Shape</th><th>实测 µs</th><th>MFU</th><th>MBU</th><th>理论 µs</th><th>达成率</th><th>运行阶段</th><th>硬件工作台</th></tr></thead><tbody>'+active.map(g=>g.list.map(r=>'<tr id="r'+r.id+'"><td>'+groupName(g)+'</td><td>#'+esc(r.c.curve_id)+'</td><td>'+esc((r.p.a5&&!A5.active()&&$('model').value)||r.c.model_name||'—')+'</td><td>'+esc(r.x)+'</td><td>'+ShapeSource.badge(r)+esc(shapeText(r))+caseCell(r.p)+'</td><td>'+TimingReview.timing(r.time_us,r.timingFlag)+'</td><td>'+TimingReview.percent(r.mfu_pct,format(r.mfu_pct))+'</td><td>'+TimingReview.percent(r.mbu_pct,format(r.mbu_pct))+'</td><td>'+fmtNum(r.reference_us)+modelDetail(r.p)+'</td><td>'+format(r.rate)+'</td><td>'+esc(r.c.phase||PhaseBands.describe(r.c,r.p)||'—')+'</td><td>'+hwActionButtons(r.id)+'</td></tr>').join('')).join('')+'</tbody>'
 RsiOverlay.addCells(active)
 const linked=shown.find(r=>r.linked),button=$('linkedSample')
 button.hidden=!linked
 const hwBtn=$('openHardwareWorkbench')
 if(hwBtn){
  const targetSample=linked||shown.find(r=>Number.isFinite(r.time_us))||shown[0]||null
  hwBtn.onclick=()=>openHardwareWorkbenchForSample(targetSample,'pipeline')
 }
 if(linked){
  const group=active.find(g=>g.list.includes(linked))
  button.textContent='已定位 '+linked.cid+' · '+group.label+' = '+linked.x+' · '+fmtNum(linked.time_us)+' μs　查看明细 ↓'
  const row=$('r'+linked.id)
  row.classList.add('picked')
  button.onclick=()=>row.scrollIntoView({block:'center'})
  // Centre both selections in their own scroll areas, keeping the chart in view.
  for(const [box,item] of [[$('groups'),$('groups').querySelector('.picked')],[row.closest('.scroll'),row]]){
   if(item)box.scrollTop+=item.getBoundingClientRect().top-box.getBoundingClientRect().top-(box.clientHeight-item.offsetHeight)/2
  }
 }else button.onclick=null
 plot()
}
function series(g,m,j){
 const k=patterns.length,i=j%k
 return {key:m.key,uid:g.idx+'-'+m.key,axis:m.axis,unit:m.unit,device:g.c.device,label:groupName(g)+' · '+m.label,groupLabel:g.title,g,
   color:j===0?m.color:'hsl('+(([212,273,145,2,33][metrics.indexOf(m)]+(j%2?1:-1)*(12+(j%5)*3))%360)+' 78% '+(30+((j-1)%5)*5)+'%)',dash:patterns[i],shape:marks[i],
   points:g.list.map(r=>({x:r.x,y:r[m.key],id:r.id,cid:r.cid,breakLine:!!r.timingFlag,pointColor:ShapeSource.colors[r.shapeSource]}))}
}
function focusLine(label){
 for(const el of $('legend').querySelectorAll('[data-line]'))el.classList.toggle('lit',el.dataset.line===label)
 for(const el of $('chart').querySelectorAll('.mark-line path,.mark-symbol path')){
   const d=el.__data__?.datum
   if(d?.label)el.style.opacity=label&&label!==d.label?'.14':''
 }
}
function unhover(){focusLine('');$('plotTip').hidden=true}
function pointAt(e,item){
 const d=item?.datum,s=visible.find(s=>s.label===d?.label)
 if(!s)return null
 const frame=$('chart').querySelector('.role-frame .background').getBoundingClientRect()
 const px=e.clientX-frame.left,py=e.clientY-frame.top
 const x=chart.scale('x')
 // Transparent hit areas overlap. Use screen distance within the hovered
 // series, including when multiple measurements have the same X value.
 let id=d.id
 if(d.dense){
  let best=Infinity
  for(const hit of item.mark.items){
   if(hit.datum.label!==d.label)continue
   const distance=(hit.x-px)**2+(hit.y-py)**2
   if(distance<best){best=distance;id=hit.datum.id}
  }
 }
 const p=s.points.find(p=>p.id===id)||s.points.filter(p=>Number.isFinite(p.y)).reduce((a,b)=>Math.abs(x(a.x)-px)<Math.abs(x(b.x)-px)?a:b)
 return {s,r:s.g.list.find(r=>r.id===p.id),value:p.y}
}
function hover(e,item){
 const point=pointAt(e,item)
 if(!point)return unhover()
 const {s,r}=point,t=$('plotTip')
 focusLine(s.label)
 t.innerHTML='<strong>'+esc(s.label)+'　'+format(point.value,s.unit)+'</strong><br>'+esc(s.g.title)+' · #'+esc(r.c.curve_id)+'<br>'+esc([r.c.dtype,Semantics.apiName(r.c.api)].filter(Boolean).join(' · '))+'<br>'+esc(s.g.label)+' = '+r.x+'<br>'+ShapeSource.badge(r)+esc(shapeText(r))+'<br>'+esc(PhaseBands.describe(r.c,r.p))+(r.p.note?'<br>'+esc(r.p.note):'')
 const metricNote=r.metricNote||r.p.util?.metricNote
 if(metricNote)t.innerHTML+='<br>'+esc(metricNote)
 if(!s.round)t.innerHTML+=TimingReview.hint(r)
 t.innerHTML+=RsiOverlay.detail(s,r)
 t.hidden=false
 t.style.left=Math.min(innerWidth-t.offsetWidth-10,e.clientX+16)+'px'
 t.style.top=Math.max(8,Math.min(innerHeight-t.offsetHeight-10,e.clientY+16))+'px'
}
const PMU_COLS=[
 ['mean','mean µs',v=>fmtNum(v),'pipe'],
 ['p90','p90 µs',v=>fmtNum(v),'pipe'],
 ['blk','Block Num',v=>String(v),'pipe'],
 ['mblk','Mix Block',v=>String(v),'pipe'],
 ['cube_u','cube_util %',v=>fmtNum(v)+'%','pipe'],
 ['aic_mac','aic_mac_ratio',v=>String(v),'pipe'],
 ['aic_vec','aic_vec_ratio',v=>String(v),'pipe'],
 ['aic_scalar','aic_scalar_ratio',v=>String(v),'pipe'],
 ['aic_mte1','aic_mte1_ratio',v=>String(v),'pipe'],
 ['aic_mte2','aic_mte2_ratio',v=>String(v),'pipe'],
 ['aic_mte3','aic_mte3_ratio',v=>String(v),'pipe'],
 ['aic_fixpipe','aic_fixpipe_ratio',v=>String(v),'pipe'],
 ['aiv_vec','aiv_vec_ratio',v=>String(v),'pipe'],
 ['aiv_scalar','aiv_scalar_ratio',v=>String(v),'pipe'],
 ['aiv_mte2','aiv_mte2_ratio',v=>String(v),'pipe'],
 ['aiv_mte3','aiv_mte3_ratio',v=>String(v),'pipe'],
 ['bank_cflt','aiv_vec_bank_cflt_ratio',v=>String(v),'cflt'],
 ['resc_cflt','aiv_vec_resc_cflt_ratio',v=>String(v),'cflt'],
 ['aic_ic_miss','aic_icache_miss',v=>String(v),'cflt'],
 ['aiv_ic_miss','aiv_icache_miss',v=>String(v),'cflt'],
 ['aic_l2_r_pct','aic_l2_read_hit %',v=>fmtNum(v)+'%','mem'],
 ['aic_l2_w_pct','aic_l2_write_hit %',v=>fmtNum(v)+'%','mem'],
 ['aiv_l2_r_pct','aiv_l2_read_hit %',v=>fmtNum(v)+'%','mem'],
 ['aiv_l2_w_pct','aiv_l2_write_hit %',v=>fmtNum(v)+'%','mem'],
 ['aic_l1_r','aic_l1_read_bw (GB/s)',v=>fmtNum(v),'mem'],
 ['aic_l1_w','aic_l1_write_bw (GB/s)',v=>fmtNum(v),'mem'],
 ['aic_hbm_r','aic_hbm_read_bw (GB/s)',v=>fmtNum(v),'mem'],
 ['aic_hbm_w','aic_hbm_write_bw (GB/s)',v=>fmtNum(v),'mem'],
 ['aiv_ub_r','aiv_ub_read_bw (GB/s)',v=>fmtNum(v),'mem'],
 ['aiv_ub_w','aiv_ub_write_bw (GB/s)',v=>fmtNum(v),'mem'],
 ['aiv_hbm_r','aiv_hbm_read_bw (GB/s)',v=>fmtNum(v),'mem'],
 ['aiv_hbm_w','aiv_hbm_write_bw (GB/s)',v=>fmtNum(v),'mem'],
 ['l0a_r','aic_l0a_read_bw (GB/s)',v=>fmtNum(v),'l0ub'],
 ['l0a_w','aic_l0a_write_bw (GB/s)',v=>fmtNum(v),'l0ub'],
 ['l0b_r','aic_l0b_read_bw (GB/s)',v=>fmtNum(v),'l0ub'],
 ['l0b_w','aic_l0b_write_bw (GB/s)',v=>fmtNum(v),'l0ub'],
 ['l0c_r','aic_l0c_read_bw (GB/s)',v=>fmtNum(v),'l0ub'],
 ['l0c_w','aic_l0c_write_bw (GB/s)',v=>fmtNum(v),'l0ub'],
 ['ub_vec_r','aiv_ub_vec_read_bw',v=>fmtNum(v),'l0ub'],
 ['ub_vec_w','aiv_ub_vec_write_bw',v=>fmtNum(v),'l0ub'],
 ['ub_sca_r','aiv_ub_sca_read_bw',v=>fmtNum(v),'l0ub'],
 ['ub_sca_w','aiv_ub_sca_write_bw',v=>fmtNum(v),'l0ub'],
 ['fixp2ub','aic_fixp2ub_write_bw',v=>fmtNum(v),'l0ub'],
 ['mac_fp16','aic_mac_fp16_ratio',v=>String(v),'arith'],
 ['mac_int8','aic_mac_int8_ratio',v=>String(v),'arith'],
 ['cube_fops','aic_cube_fops',v=>Number(v).toLocaleString('en-US'),'arith'],
 ['aic_cycles','aic_total_cycles',v=>Number(v).toLocaleString('en-US'),'pipe'],
 ['temp','temp °C',v=>String(v),'pipe'],
]
let chartPmuGroup='all'
let lastShownGroups=[]
function extractOnboardFields(r){
 const a5=r.p.a5
 const pmu=a5?.pmu||r.p.pmu||null
 const note=String(a5?.note||r.p.note||'')
 const mSh=note.match(/Shape=([^·]+)/)
 const shape=mSh?mSh[1].trim():shapeText(r)
 const mLay=note.match(/layout=([^·]+)/)
 const layout=(a5?.actual||r.p.actual||a5?.layout||(mLay?mLay[1].trim():'')||(note.includes('· NZ')?'NZ':note.includes('· ND')?'ND':''))||'—'
 let kernel=a5?.kernel||r.p.kernel||r.p.ds?.kernel||''
 if(!kernel&&r.p.note){
  const parts=String(r.p.note).split('·').map(s=>s.trim()).filter(Boolean)
  if(parts.length>=4&&/^[A-Za-z_][A-Za-z0-9_]+/.test(parts[parts.length-1]))kernel=parts[parts.length-1]
 }
 return {shape,layout,pmu,kernel:kernel||'—'}
}
let chartTableRows=[]
function renderChartDataTable(shownGroups){
 lastShownGroups=shownGroups
 const wrap=$('chartDataWrap'),table=$('chartDataTable'),meta=$('chartDataMeta'),tabs=$('chartPmuTabs')
 if(!wrap||!table)return
 if(!shownGroups.length){wrap.hidden=true;table.replaceChildren();chartTableRows=[];return}
 const colorByGroup=new Map()
 for(const s of visible)if(!colorByGroup.has(s.g))colorByGroup.set(s.g,s.color)
 const xLabel=shownGroups[0]?.label||'横轴'
 const availPmu=PMU_COLS.filter(([k])=>shownGroups.some(g=>g.list.some(r=>{
  const pmu=r.p.a5?.pmu||r.p.pmu
  return pmu&&pmu[k]!=null&&pmu[k]!==''
 })))
 const hasExtra=availPmu.some(([,,,grp])=>grp!=='pipe')
 if(tabs){
  tabs.hidden=!hasExtra
  if(!hasExtra)chartPmuGroup='all'
  for(const b of tabs.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.pmu===chartPmuGroup))
 }
 const activePmu=chartPmuGroup==='all'?availPmu:availPmu.filter(([,,,grp])=>grp===chartPmuGroup||(chartPmuGroup==='pipe'&&grp==='cflt'))
 const headers=['测试组','模型','精度',xLabel,'Shape','实测 µs','理论 µs','达成率','MFU','MBU',...activePmu.map(([,h])=>h),'权重布局','Kernel','运行阶段','硬件工作台']
 const plainRows=[headers.slice(0,-1)]
 const bodyHtml=[]
 for(const g of shownGroups){
  const dotColor=colorByGroup.get(g)||'#1967d2'
  for(const r of g.list){
   const model=(r.p.a5&&!A5.active()&&$('model').value)||r.c.model_name||'—'
   const dtype=r.c.dtype||'—'
   const phase=r.c.phase||PhaseBands.describe(r.c,r.p)||'—'
   const ob=extractOnboardFields(r)
   const tTxt=fmtNum(r.time_us),refTxt=fmtNum(r.reference_us),rateTxt=format(r.rate),mfuTxt=format(r.mfu_pct),mbuTxt=format(r.mbu_pct)
   const pmuTxts=activePmu.map(([k,,fn])=>(ob.pmu&&ob.pmu[k]!=null&&ob.pmu[k]!=='')?fn(ob.pmu[k]):'—')
   plainRows.push([groupName(g),model,dtype,String(r.x),ob.shape,tTxt,refTxt,rateTxt,mfuTxt,mbuTxt,...pmuTxts,ob.layout,ob.kernel,phase])
   bodyHtml.push(
    '<tr id="cd'+r.id+'"'+(r.linked?' class="picked"':'')+'>'+
    '<td><i class="groupDot" style="background:'+dotColor+'"></i>'+groupName(g)+'</td>'+
    '<td>'+esc(model)+'</td>'+
    '<td>'+esc(dtype)+'</td>'+
    '<td>'+esc(r.x)+'</td>'+
    '<td>'+ShapeSource.badge(r)+esc(ob.shape)+'</td>'+
    '<td>'+TimingReview.timing(r.time_us,r.timingFlag)+'</td>'+
    '<td>'+refTxt+'</td>'+
    '<td>'+rateTxt+'</td>'+
    '<td>'+TimingReview.percent(r.mfu_pct,mfuTxt)+'</td>'+
    '<td>'+TimingReview.percent(r.mbu_pct,mbuTxt)+'</td>'+
    pmuTxts.map(v=>'<td>'+esc(v)+'</td>').join('')+
    '<td>'+esc(ob.layout)+'</td>'+
    '<td class="kernCell" title="'+esc(ob.kernel)+'">'+esc(ob.kernel)+'</td>'+
    '<td>'+esc(phase)+'</td>'+
    '<td>'+hwActionButtons(r.id)+'</td></tr>'
   )
  }
 }
 chartTableRows=plainRows
 meta.textContent=shownGroups.length+' 组 · '+(plainRows.length-1)+' 个上板实测点'+(availPmu.length?' · '+activePmu.length+'/'+availPmu.length+' 项硬件 PMU':'')
 table.innerHTML='<thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+bodyHtml.join('')+'</tbody>'
 wrap.hidden=false
}
function plot(frame=false){
 const playback=frame===true
 const active=ShapeSource.filter(selected()),host=$('chart')
 chart?.finalize();chart=null
 host.replaceChildren();$('phase').replaceChildren()
 $('plotTip').hidden=true
 const all=active.flatMap((g,j)=>metrics.filter(m=>g.list.some(r=>Number.isFinite(r[m.key]))).flatMap(m=>RsiOverlay.expand(series(g,m,j),j)))
 if(!playback)for(const {m,box,text} of metricControls){
  const ok=all.some(s=>s.key===m.key)
  box.disabled=!ok
  if(m.key==='mfu_pct'||m.key==='mbu_pct'){
   box.parentElement.title=ok?'':m.key==='mfu_pct'?'缺少可核算的运算量或对应精度的峰值算力，纯搬运不计 MFU':'缺少可核算的读写字节数或设备带宽'
  }
  box.checked=ok&&enabled.has(m.key)
  text.data=' '+m.label+(ok?' ('+m.unit+')':' · 无数据')
 }
 const available=all.filter(s=>enabled.has(s.key))
 if(!available.some(s=>s.uid===solitary))solitary=null
 visible=available.filter(s=>solitary?solitary===s.uid:!hidden.has(s.uid))
 const key=s=>'<div class="lineKey" data-line="'+esc(s.label)+'" style="--ink:'+s.color+'"><label><input data-show="'+s.uid+'" type="checkbox" '+(visible.includes(s)?'checked':'')+' aria-label="'+esc(s.label)+'"><i style="border-top-style:'+(s.dash.length?'dashed':'solid')+'"></i>'+(s.short||metricByKey.get(s.key).label)+'</label><button data-solo="'+s.uid+'" aria-pressed="'+(s.uid===solitary)+'">'+(s.uid===solitary?'还原':'只看')+'</button></div>'
 const scroll=$('legend').scrollTop
 const playing=playback?document.activeElement?.dataset.play:null
 $('legend').innerHTML=active.map(g=>RsiOverlay.legend(g,available.filter(s=>s.g===g),key)).join('')
 $('legend').scrollTop=scroll
 if(playing)$('legend').querySelector('[data-play="'+playing+'"]')?.focus({preventScroll:true})
 const left=visible.some(s=>s.axis==='left'),right=visible.some(s=>s.axis==='right')
 $('axesNote').textContent=left&&right?'左轴 · 耗时 (µs)　右轴 · 百分比 (%)':left?'耗时 (µs)':right?'百分比 (%)':''
 if(!visible.length){RsiOverlay.stopAll();renderChartDataTable([]);host.textContent=active.length?'勾选指标或图例显示曲线，也可以恢复默认曲线。':'请在下方选择测试组。';return}
 const linked=$('linkedSample').hidden?null:active.flatMap(g=>g.list).find(r=>r.linked)
 const view={series:visible,selected:linked?.id,clipPoints:$('shapeSource').hidden,chartType:$('kind').value,fit:'raw',xAxis:{scale:$('scale').value,label:active[0].label},yAxis:{label:'耗时 (µs)'},rightAxis:{label:'百分比 (%)',min:0,max:100,ticks:[0,25,50,75,100]}}
 const prepared=PerformanceChart.prepare(view,Math.max(260,host.clientWidth-4),335)
 if(prepared.empty){RsiOverlay.stopAll();renderChartDataTable([]);host.textContent=prepared.empty;return}
 const {spec,rows}=prepared
 for(const d of rows)if(d.role==='point'&&!d.warning)d.shape=visible.find(s=>s.label===d.label).shape
 chart=PerformanceChart.create(spec,host,'svg')
 PerformanceChart.update(chart,rows)
 const shown=new Set(visible.map(s=>s.g))
 renderChartDataTable([...shown])
 if(shown.size===1){
   const [g]=shown
   const curve={...g.c,x_label:g.label,points:g.list.map(r=>({...r.p,tokenM:ShapeAxes.describe(r.c,r.p).d.M,x:r.x}))}
   $('phase').innerHTML=PhaseBands.legend([curve])
   const run=chart
   requestAnimationFrame(()=>{
    if(chart!==run||!$('phase').textContent)return
    const bg=host.querySelector('.role-frame .background')
    if(!bg)return
    const bands=PhaseBands.paint(curve,chart.scale('x'),0,chart.width(),3,chart.height()-3)
    bg.insertAdjacentHTML('afterend',bands.replace(/<text.*?<\/text>/g,''))
   })
 }
 chart.addEventListener('mousemove',hover)
 chart.addEventListener('click',(e,item)=>{
   const p=pointAt(e,item)
   if(!p)return
   unhover()
   if(linked&&linked!==p.r){
    delete linked.linked
    $('linkedSample').hidden=true
    plot()
   }
   $('samples').querySelector('.picked')?.classList.remove('picked')
   const row=$('r'+p.r.id)
   row?.classList.add('picked')
   const cdTable=$('chartDataTable')
   cdTable?.querySelector('.picked')?.classList.remove('picked')
   const cdRow=$('cd'+p.r.id)
   if(cdRow){
    cdRow.classList.add('picked')
    const box=cdRow.closest('.chartDataScroll')
    if(box)box.scrollTop+=cdRow.getBoundingClientRect().top-box.getBoundingClientRect().top-(box.clientHeight-cdRow.offsetHeight)/2
   }else row?.scrollIntoView({block:'center'})
 })
}

$('chartPmuTabs')?.addEventListener('click',e=>{
 const b=e.target.closest('button[data-pmu]')
 if(!b||b.dataset.pmu===chartPmuGroup)return
 chartPmuGroup=b.dataset.pmu
 renderChartDataTable(lastShownGroups)
})
const handleHwRowClick=e=>{
 const b=e.target.closest('button[data-hw-id]')
 if(!b)return
 const r=hwRowById.get(b.dataset.hwId)
 if(r)openHardwareWorkbenchForSample(r,b.dataset.hwView||'pipeline')
}
$('samples')?.addEventListener('click',handleHwRowClick)
$('chartDataTable')?.addEventListener('click',handleHwRowClick)
$('chartDataCopy')?.addEventListener('click',async()=>{
 if(chartTableRows.length<2)return
 const tsv=chartTableRows.map(r=>r.map(v=>String(v??'').replace(/\t|\r|\n/g,' ')).join('\t')).join('\n')
 try{
  await navigator.clipboard.writeText(tsv)
  const btn=$('chartDataCopy'),old=btn.textContent
  btn.textContent='已复制 ✓'
  setTimeout(()=>{btn.textContent=old},1500)
 }catch{
  const ta=document.createElement('textarea');ta.value=tsv;document.body.append(ta);ta.select();document.execCommand('copy');ta.remove()
 }
})
$('chartDataCsv')?.addEventListener('click',()=>{
 if(chartTableRows.length<2)return
 const text=chartTableRows.map(r=>r.map(v=>'"'+String(v??'').replace(/^[=+\-@]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n')
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob(['\ufeff'+text],{type:'text/csv;charset=utf-8'}))
 a.download=(op||'chart').replace(/[\\/:*?"<>|]/g,'_')+'-onboard-data.csv'
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)
})

$('chart').onmouseleave=unhover
$('legend').onmouseover=e=>focusLine(e.target.closest('[data-line]')?.dataset.line)
$('legend').onmouseleave=unhover
$('legend').onchange=e=>{
 if(e.target.matches('select[data-run]')){
   const g=groups[+e.target.dataset.run]
   g.rsiRun=e.target.value
   RsiOverlay.select(g,0,'run')
   return
 }
 if(e.target.matches('select[data-rsi]')){
   const g=groups[+e.target.dataset.rsi]
   RsiOverlay.select(g,+e.target.value)
   return
 }
 const key=e.target.dataset.show
 if(solitary){for(const a of $('legend').querySelectorAll('[data-show]'))a.checked?hidden.delete(a.dataset.show):hidden.add(a.dataset.show)}
 solitary=null
 e.target.checked?hidden.delete(key):hidden.add(key);plot()
}
function pausePicker(e){
 if(e.target.matches('select[data-rsi],select[data-run]'))RsiOverlay.pause(groups[+(e.target.dataset.rsi??e.target.dataset.run)])
}
$('legend').addEventListener('pointerdown',pausePicker)
$('legend').addEventListener('keydown',pausePicker)
$('legend').onclick=e=>{
 const play=e.target.closest('[data-play]')
 if(play){RsiOverlay.toggle(groups[+play.dataset.play]);return}
 const key=e.target.dataset.solo
 if(!key)return
 solitary=solitary===key?null:key;plot()
}
$('metrics').onchange=e=>{
 const k=e.target.dataset.metric
 if(!k)return
 solitary=null
 e.target.checked?enabled.add(k):enabled.delete(k)
 for(const g of selected()){hidden.delete(g.idx+'-'+k);hidden.delete(g.idx+'-'+k+'-rsi')}
 plot()
}
$('restore').onclick=()=>{RsiOverlay.stopAll();for(const g of groups){g.rsiRound=0;g.rsiPaused=false}solitary=null;enabled=defaults();hidden.clear();render()}
$('groups').onchange=e=>{
 const i=+e.target.dataset.group
 e.target.checked?chosen.add(i):chosen.delete(i)
 solitary=null;render()
}
$('groupSearch').oninput=()=>{limit=30;groupTable()}
$('more').onclick=()=>{limit+=50;groupTable()}
$('first').onclick=()=>{
 const first=groups.find(RsiOverlay.hasData)||groups[0]
 chosen=new Set(first?[first.idx]:[]);solitary=null;$('groupSearch').value='';only=false;hidden.clear();render()}
$('selectedOnly').onclick=()=>{only=!only;groupTable()}
$('navSearch').oninput=()=>A5.active()?A5.nav():nav()
$('ops').onclick=e=>{if(A5.active()){A5.pick(e);return}const button=e.target.closest('button[data-op]');if(button)openBoard(button.dataset.op,{api:button.dataset.api})}
$('brandHome').onclick=showHeat
$('navOverview').onclick=()=>A5.active()?A5.go():showHeat()
$('switch').onclick=()=>{
 if(A5.active())return A5.go()
 if(!$('a5').hidden||!$('shell').hidden)return showHeat()
 openBoard(catalog.has(op)||!catalog.size?op:catalog.keys().next().value)
}
$('dimsBtn').onclick=()=>{$('bounds').hidden=!$('bounds').hidden;$('dimsBtn').setAttribute('aria-expanded',!$('bounds').hidden)}
$('bounds').onsubmit=e=>{
 e.preventDefault()
 const next={}
 for(const label of $('dims').children){
  const [eq,min,max]=Array.from(label.querySelectorAll('select,input'),el=>+el.value)
  if(!eq&&min&&max&&max<min){$('status').textContent=label.dataset.dim+' 的最大值应大于等于最小值';return}
  if(eq||min||max)next[label.dataset.dim]=eq?{eq}:{min:min||undefined,max:max||undefined}
 }
 curBounds=next
 $('dimsBtn').textContent='固定维度 / 范围'+(Object.keys(next).length?' · '+Object.keys(next).length:'')
 load()
}
$('clear').onclick=()=>{$('bounds').reset();$('bounds').requestSubmit()}
$('shapeStep').onchange=()=>A5.active()?A5.draw():load()
$('reset').onclick=()=>{
 $('shapeStep').value='all'
 if(A5.active()){A5.resetDetail();return}
 const params=new URLSearchParams({op})
 const api=pendingOptions.api
 if(api&&boardCurves.some(c=>filters.api(c)===api))params.set('api',api)
 history.replaceState(null,'','#'+params)
 $('kind').value='line';$('scale').value='log';enabled=defaults()
 openBoard(op,{api:params.get('api')},false)
}
$('retry').onclick=()=>boardCurves.length?load():openBoard(op,pendingOptions,false)
$('onlineRetry').onclick=load
for(const id of [...Object.keys(filters),'axis','scene','subtype'])$(id).onchange=()=>{
 if(id==='api'){
  nav()
  const url=new URL(location.href)
  const params=new URLSearchParams(url.hash.slice(1))
  if($('api').value)params.set('api',$('api').value)
  else params.delete('api')
  url.hash=params
  history.replaceState(null,'',url)
 }
 load()
}
$('kind').onchange=$('scale').onchange=plot
let resizeTimer
window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!$('shell').hidden)plot()},150)})
$('theoryName').textContent=VOB.method.label
$('theorySelect').onchange=e=>{
 const model=e.target.value
 if(model===VOB.config.model)return
 window.VOB=createPerformanceEngine({...VOB_CONFIG,model},VOB_MODELS)
 $('theoryName').textContent=VOB.method.label
 Utilization.apply()
 DevicePanel.select(DevicePanel.current.id)
 initHeat()
 if(A5.active())A5.draw(true)
 else if(!$('a5').hidden)A5.list()
 else if(!$('shell').hidden&&!$('filters').hidden)load(true)
}
function switchDevice(id){
 if(id===DevicePanel.current.id)return
 seq++;controller?.abort()
 chart?.finalize();chart=null
 groups=[];chosen.clear();visible=[];rawCount=0
 DevicePanel.select(id)
 // Scope filters belong to one device. Keep presentation controls such as the palette.
 for(const key of ['Cat','Model','Type','Basis','Coverage','Axis'])$('hm'+key).selectedIndex=0
 $('hmSearch').value=''
 indexDevice()
 initHeat()
}
$('profileSelect').onchange=()=>{
 const ruleView=A5.active()
 const detail=!$('shell').hidden&&(!ruleView||!!A5.currentScene)
 if(ruleView&&detail)op=A5.currentScene
 const opts=ruleView?{model:$('a5Model').value}:detail&&!$('filters').hidden?Object.fromEntries(['api','model','dtype','scene','axis'].map(k=>[k,$(k).value]).filter(([,v])=>v)):pendingOptions
 const id=$('profileSelect').value
 switchDevice(id)
 const url=new URL(location.href)
 if(id===VOB.config.defaultDevice)url.searchParams.delete('device')
 else url.searchParams.set('device',id)
 const keep=detail&&(catalog.size||A5.onDevice())
 url.hash=keep?new URLSearchParams({...opts,op}):'heat'
 history.pushState(null,'',url)
 if(keep)openBoard(op,opts,false)
 else overview()
}
function route(){
 $('hmApiPicker').close()
 const url=new URL(location.href)
 const params=new URLSearchParams(location.hash.slice(1)),name=params.get('op')
 const rule=params.get('rsi'),shortcut=RsiOverlay.linearTarget(rule)
 if(shortcut){
  switchDevice(A5.device)
  openBoard(shortcut.name,{model:shortcut.model,scene:'Decode',axis:'M',rsiRule:rule},false)
  return
 }
 // Resolve bookmarked A5 hashes on their measured hardware, even without a query.
 if(params.has('a5')&&A5.device&&url.searchParams.get('device')!==A5.device){
  url.searchParams.set('device',A5.device)
  history.replaceState(null,'',url)
 }
 switchDevice(url.searchParams.get('device')||VOB.config.defaultDevice)
 if(params.has('a5')&&A5.onDevice()){
  if(!params.get('a5')&&params.get('scene')&&!params.get('part')&&!params.get('list')){
   const {scene,model,dtype,phase}=Object.fromEntries(params)
   openBoard(scene,{model,dtype,scene:phase},false)
  }else A5.route(params)
  return
 }
 if(name){
  const names=[...sceneDirectory.aliases].filter(([,aliases])=>aliases.has(name)).map(([scene])=>scene)
  const target=Semantics.listed(name)||sceneDirectory.aliases.has(name)||Semantics.linkedRow(name,params.get('model'))!==name?name:names.length===1?names[0]:Semantics.sceneName(name,params.get('model'))
  openBoard(target,Object.fromEntries(params),false)
 }
 else if(location.hash==='#ops')openBoard(op,{},false)
 else overview()
}
window.addEventListener('popstate',route)
$('engine').textContent=staticSite?'静态快照':online?'Serial · 在线':'离线数据'
A5.init()
RsiOverlay.init()
route()
