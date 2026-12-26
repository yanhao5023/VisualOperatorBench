'use strict'
// One compact index, then one rule at a time. Reuse the workbench's plot, legend and sample table.
const A5=(()=>{
 const source=VOB.config.a5Source
 const device=source&&VOB.config.assignments?.bySource?.[source]
 const onDevice=()=>!!device&&DevicePanel.current.id===device
 let index,shard,rule='',token=0,sort=0,returnTop=0,opened=false
 const el=id=>document.getElementById('a5'+id)
 const value=id=>el(id).value
 const fmt=n=>n.toLocaleString('en-US')
 const pct=n=>n==null?'—':n.toFixed(1)+'%'
 const label=s=>[s.scope,s.branch].filter(Boolean).join(' · ')
 let loading,origin='',focus='',navScene=null
 const {group,counts,models,partMatch,phaseMatch,distinct}=A5Scenes
 const names=s=>models(s,focus,value('Model'))
 const scene=s=>focus||distinct(s.links.filter(([m])=>!value('Model')||m===value('Model')).map(x=>x[1])).join('、')
 const matchPart=s=>partMatch(s,value('Part'))
 const fields=['Model','Scene','Phase','Dtype','Scope','State','Query']
 const href=opts=>{
  const p=new URLSearchParams({a5:''})
  for(const [k,v] of Object.entries(opts))if(v)p.set(k,v)
  return '#'+p
 }
 const link=(opts,text,title='')=>'<a href="'+esc(href(opts))+'" title="'+esc(title)+'">'+esc(text)+'</a>'
 async function ensure(){
  if(index)return index
  loading??=read('index').then(data=>{
   if(!device||data.source!==source||data.device!==device)throw Error('实测设备和索引不一致，请校验数据并重建')
   const raw=data.stats.map(A5Scenes.normalizeLinks)
   data.rawByKey=new Map(raw.map(s=>[s.key,s]))
   const entries=A5Scenes.directory(raw,true)
   data.directory=entries.filter(e=>e.series.part==='主清单')
   data.stats=A5Scenes.sheetStats(entries)
   data.byKey=new Map(data.stats.map(s=>[s.key,s]))
   index=data
   return data
  }).catch(e=>{loading=null;throw e})
  return loading
 }
 const isId=t=>/^(?:T\d{4}-[MBQ]|[DP]_\d{5})/i.test(t)
 function options(id,values,title,selected=''){
  const opts=[...new Set(values.filter(x=>x!=null&&x!==''))]
  if(typeof opts[0]==='number')opts.sort((a,b)=>a-b)
  else opts.sort()
  const box=el(id)
  box.replaceChildren(new Option(title,''),...opts.map(x=>new Option(id==='Scene'?Semantics.caption(x):x,x)))
  box.value=opts.includes(selected)?selected:''
 }
 async function read(key){
  if(window.A5_OFFLINE){
   const bytes=Uint8Array.from(atob(A5_OFFLINE[key]),c=>c.charCodeAt(0))
   return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
  }
  if(!online)throw Error('请打开 client 中的离线分享版，或访问工作台服务')
  const res=await fetch('data/a5/'+encodeURIComponent(key)+'.txt?v=20261226b')
  if(!res.ok)throw Error('读取失败 '+res.status)
  return res.json()
 }
 function init(){
  el('Exit').onclick=showHeat
   if(typeof location!=='undefined'&&location.protocol!=='file:'&&!document.getElementById('linearResults')){
    const link=document.createElement('a')
    Object.assign(link,{id:'linearResults',className:'hm-link',href:'a5-linear.html',textContent:'Linear · 内核实测 ↗',target:'_blank',rel:'noopener'})
    el('Exit').after(link)
   }
  for(const s of $('a5').querySelectorAll('select'))s.onchange=()=>{
   if(s===el('Part'))setup({part:value('Part'),model:value('Model'),scene:value('Scene')})
   if(s===el('Model'))sceneMenu(value('Scene'))
   update()
  }
  el('Query').oninput=update
  el('Query').onkeydown=e=>{if(e.key==='Enter')el('Rows').querySelector('button')?.click()}
  el('Reset').onclick=()=>{setup();sort=0;update()}
  el('Back').onclick=()=>{el('Scene').value='';update()}
  el('Origin').onclick=()=>{origin='';sceneMenu('');update()}
  el('Rows').onclick=e=>{
   const row=e.target.closest('tr[data-scene]')
   if(!row)return
   const {scene,key}=row.dataset
   returnTop=el('Table').parentElement.scrollTop
   if(!key){returnTop=0;navigate({...filters(),scene});return}
   const s=index.byKey.get(key),q=value('Query').trim()
   go(s.rule,isId(q)?'':s.key,isId(q)?q:'',scene)
  }
  el('Sort').onclick=()=>{sort=sort===1?-1:1;list()}
  for(const id of ['Range','Stage','Axis'])el(id).onchange=()=>draw()
  for(const id of ['Scale','Kind'])el(id).onchange=()=>{ $(id.toLowerCase()).value=value(id);if(groups.length)plot() }
  el('Find').oninput=()=>draw()
  el('CSV').onclick=download
 }
 // A raw step can occur in two rows. Restrict the drilldown by the exact
 // series and its original links, including when filtering by a case ID.
 function scopedStats(rows){
  if(!origin)return rows
  return rows.map(s=>({...s,links:s.links.filter(([,name])=>name===origin)})).filter(s=>s.links.length)
 }
 function sceneMenu(selected){
  const model=value('Model')
  options('Scene',scopedStats(index.stats).filter(matchPart).flatMap(s=>s.links.filter(([m])=>!model||m===model).map(x=>x[1])),'全部算子',selected)
 }
 function setup(opts={}){
  el('Part').value=opts.part||'主清单'
  if(!value('Part'))el('Part').selectedIndex=0
  origin=opts.from&&catalog.has(opts.from)?opts.from:''
  const a=scopedStats(index.stats).filter(matchPart)
  options('Model',a.flatMap(s=>s.links.map(x=>x[0])),'全部模型',opts.model)
  sceneMenu(opts.scene)
  options('Scope',a.map(x=>x.scope),'全部测量范围',opts.scope)
  options('Phase',a.flatMap(x=>x.phase.split(' / ')),'全部阶段',opts.phase)
  options('Dtype',a.map(x=>x.dtype),'全部精度',opts.dtype)
  el('Query').value=opts.query||''
  const state=el('State')
  const main=value('Part')==='主清单'
  state.querySelector('[value="gap"]')?.remove()
  if(!main)state.add(new Option('无有效读数','gap'),state.querySelector('[value="rate"]'))
  state.value=main&&opts.state==='gap'?'':opts.state||''
  el('SceneHead').cells[6].hidden=main
 }
 function filters(){
  return Object.fromEntries([['part',value('Part')],['from',origin],...fields.map(k=>[k.toLowerCase(),value(k)])])
 }
 function update(){
  if(!index)return
  history.replaceState(null,'',href(filters()))
  returnTop=0;list()
 }
 function strip(summary){
  if(!summary?.n)return '暂无理论值'
  const colors=['#bde5ff','#7fc8fd','#4096ee','#205ac6','#11296f']
  const paint=v=>{
   if(v==null)return '#e8edf3'
   const i=Math.min(3,Math.floor(v/25)),t=v/25-i
   const rgb=s=>[1,3,5].map(j=>parseInt(s.slice(j,j+2),16))
   const y=rgb(colors[i+1])
   return 'rgb('+rgb(colors[i]).map((x,j)=>Math.round(x+t*(y[j]-x))).join(',')+')'
  }
  const bins=summary.bins
  const ramp=bins.flatMap((v,i)=>{
   const c=paint(v),at=u=>c+' '+(u/bins.length*100)+'%'
   return [v==null||bins[i-1]==null?at(i):'',at(i+.5),v==null||bins[i+1]==null?at(i+1):''].filter(Boolean)
  })
  return '<b>'+pct(summary.median)+'</b><div class="hm-strip" style="background:linear-gradient(90deg,'+ramp.join(',')+')">'+bins.map((v,i)=>'<i title="M '+(4**i)+(i===6?' 及以上':' – '+(4**(i+1)-1))+' · '+pct(v)+'"></i>').join('')+'</div>'
 }
 function shortList(items){
  const all=Array.from(items)
  return '<span title="'+esc(all.join('、'))+'">'+esc(all.slice(0,2).join('、')+(all.length>2?' 等 '+all.length+' 个':''))+'</span>'
 }
 function overviewRow({name,models,rows},metric){
  const series=[...rows.values()].map(r=>r.s)
  const {times,gaps,rules}=counts(series)
  const rates=series.map(s=>metric(s)?.median).filter(v=>v!=null)
  const low=Math.min(...rates),high=Math.max(...rates)
  const range=!rates.length?(times?'暂无理论值':'待测'):pct(low)+(pct(low)===pct(high)?'':' – '+pct(high))
  const bar=!rates.length?'':'<div class="a5-span"><i style="left:'+low+'%;width:'+(high-low)+'%"></i></div>'
  return '<tr data-scene="'+esc(name)+'"><td><button>'+esc(Semantics.caption(name))+' ›</button></td><td>'+shortList(models)+'</td><td>'+
   esc(distinct(series.flatMap(s=>s.phase.split(' / '))).sort().join(' / '))+'</td><td>'+shortList(distinct(series.map(s=>s.dtype)).sort())+'</td><td>'+
   rules+' 条</td><td>'+(times?fmt(times):'待测')+'</td>'+(value('Part')==='主清单'?'':'<td class="'+(gaps?'gap':'')+'">'+fmt(gaps)+'</td>')+'<td>'+range+bar+'</td></tr>'
 }
 function ruleRow({s,models,name},metric){
  const gap=Object.keys(s.gaps).join('、')
  return '<tr data-scene="'+esc(name)+'" data-key="'+esc(s.key)+'"><td><button>'+esc(Semantics.caption(name))+'</button><small>'+esc(s.rule)+' · '+esc(Semantics.apiName(s.api||s.op||s.part))+'</small></td><td>'+shortList(models)+'</td><td>'+esc(s.phase)+'</td><td>'+esc(s.dtype)+'</td><td class="'+(gap?'gap':'')+'">'+esc(label(s))+(gap?'<small>'+esc(gap)+'</small>':'')+'</td><td>'+fmt(s.n)+'</td><td>'+fmtNum(s.time)+'</td><td>'+(s.measured?strip(metric(s)):'待测')+'</td></tr>'
 }
 // Shape membership can change within a rule. Resolve a case ID in its shard before grouping.
 let searchVersion=0,lastRule,reading
 function readRule(id){
  if(lastRule!==id){
   lastRule=id
   reading=read(id).then(rows=>rows.filter(s=>index.byKey.has(s.key))).catch(e=>{if(lastRule===id)lastRule=null;throw e})
  }
  return reading
 }
 const exactID=(p,id)=>[p.id,p.id.split(':')[0],p.planId].includes(id)
 async function exactSeries(query,part){
  const id=query.toUpperCase()
  const target=index.stats.find(s=>partMatch(s,part)&&(s.ids?s.ids.includes(id):s.rule===id.slice(0,5)))
  if(!target)return []
  const entries=[]
  for(const c of await readRule(target.rule)){
   const points=c.points.filter(p=>exactID(p,id))
   if(!points.length)continue
   const stats=index.byKey.get(c.key),times=[],rates=[],gaps={},bins=Array.from({length:7},()=>[])
   for(const p of points){
    if(!p.us){gaps[p.reason]=(gaps[p.reason]||0)+1;continue}
    times.push(p.us)
    const w=A5Model.workload(c,p)
    const rate=w&&VOB.evaluate(w,index.device,p.us).rate
    if(rate==null)continue
    rates.push(rate)
    bins[Math.min(6,Math.floor(Math.log(p.dim.M)/Math.log(4)))].push(rate)
   }
   const {median}=A5Model
   entries.push({...stats,n:points.length,time:median(times),measured:times.length,gaps,
    summary:{[VOB.config.model]:{n:rates.length,median:median(rates),bins:bins.map(median)}}})
  }
  return entries
 }
 async function list(){
  if(!index)return
  const opts=filters(),query=opts.query.trim(),main=opts.part==='主清单'
  const ready=JSON.stringify(VOB.config.devices[index.device])===JSON.stringify(index.hardware)&&JSON.stringify(index.modelOptions)===JSON.stringify(VOB.config.modelOptions)
  const metric=s=>ready?s.summary[VOB.config.model]:null
  const request=++searchVersion
  let stats=index.stats
  if(isId(query)){
   el('Rows').replaceChildren()
   el('Selected').textContent='正在核对用例…'
   try{stats=await exactSeries(query,opts.part)}
   catch(e){if(searchVersion===request)el('Selected').textContent=e.message;return}
   if(request!==searchVersion)return
  }
  const {scenes,series}=group(scopedStats(stats),{...opts,query:isId(query)?'':query,metric})
  const {rules,times,gaps}=counts(series)
  const expanded=!!opts.scene||!!query
  const total=counts(index.stats.filter(matchPart))
  el('Stats').innerHTML='<b>'+fmt(total.times)+'</b> 条计时'+(total.gaps?' · '+fmt(total.gaps)+' 个缺口　<a href="#a5" id="a5Gaps">查看缺口</a>':'')
  if(el('Gaps'))el('Gaps').onclick=e=>{e.preventDefault();setup({state:'gap'});update()}
  el('Selected').textContent=fmt(scenes.length)+' 个算子 · '+fmt(rules)+' 条规则 · '+fmt(times)+' 条计时'+(gaps?' · '+fmt(gaps)+' 个缺口':'')+(ready?'':' · 配置已变化，请重建汇总')
  el('Origin').hidden=!origin
  el('Origin').textContent=origin+' ×'
  el('Back').hidden=!opts.scene
  el('Other').replaceChildren()
  if(opts.scene&&(!opts.model||opts.model==='DSV4.1-Flash')){
   const part=main?'DSV':'主清单'
   const other=group(index.stats,{part,model:'DSV4.1-Flash',scene:opts.scene})
   if(other.series.length)el('Other').innerHTML=link({part,scene:opts.scene,model:'DSV4.1-Flash'},(main?'DSV 补充':'DSV 主清单')+' · '+fmt(counts(other.series).times)+' 条计时 ›')
  }
  el('Legend').hidden=!expanded
  el('Hint').textContent=expanded?'点击规则查看 Shape 和曲线。':'点击算子查看各组实测。蓝线表示各组达成率中位数的最小值到最大值。'
  el('SceneHead').hidden=expanded
  el('RuleHead').hidden=!expanded
  el('Info').textContent='同一个用例可以用于多个模型和算子，筛选合计只计一次。各算子的计时数不能直接相加。不同阶段、精度、测量范围和分支分别计算中位数。范围只包含可建模的组。'+[index.hardware.soc||index.device,index.hardware.revision].filter(Boolean).join(' · ')+' · msprof op Task Duration，复合入口取设备任务之和。主清单按 ID 去重，T0361 的 C1 和 C2 共用 ID，分开保留 7,937 对读数。DSV 补充单列，统计仅含已匹配到目录的用例。假设单测仅适用于补齐的参数。逐行召回没有设定统一阈值，通信只看 rank 0。达成率只对有建模依据的实测点计算，按 100% 封顶。灰格表示该区间无有效达成率。'
  el('Sort').textContent='达成率 '+(sort===1?'↑':sort?'↓':'↕')
  let html
  if(!expanded)html=scenes.map(g=>overviewRow(g,metric)).join('')
  else{
   const rows=scenes.flatMap(g=>[...g.rows.values()].map(r=>({...r,name:g.name})))
   if(sort)rows.sort((x,y)=>{
    const a=metric(x.s)?.median,b=metric(y.s)?.median
    return a==null?(b==null?0:1):b==null?-1:sort*(a-b)
   })
   html=rows.map(r=>ruleRow(r,metric)).join('')
  }
  el('Rows').innerHTML=html||'<tr><td colspan="8">没有匹配记录，请调整筛选条件。</td></tr>'
  el('Table').parentElement.scrollTop=0
 }
 function leave(){
  token++;searchVersion++;focus='';navScene=null
  $('navSearch').placeholder='筛选算子或 API'
  $('a5').hidden=el('Controls').hidden=el('Missing').hidden=true
  $('navOverview').textContent='← 理论达成率总览'
  document.body.classList.remove('a5-detail')
  if(opened){$('scale').value='log';$('kind').value='line';enabled=defaults();opened=false}
  rule='';shard=null
 }
 function navigate(opts){
  const url=href(opts)
  history.pushState(null,'',url)
  route(new URLSearchParams(url.slice(1)))
 }
 function go(id='',key='',point='',scene=''){
  const opts=filters()
  if(id){
   opts.scene=scene
   if(!scene)opts.from=''
  }
  navigate({...opts,a5:id,series:key,case:point})
 }
 async function route(params){
  seq++;controller?.abort();leave()
  const request=token
  chart?.finalize();chart=null;visible=[];groups=[];chosen.clear()
  $('main').removeAttribute('aria-busy')
  $('hm').hidden=$('shell').hidden=$('plotTip').hidden=true;$('hmTip').style.display='none'
  $('a5').hidden=false
  document.body.dataset.mode='overview'
  $('switch').textContent='← 总览'
  $('crumbOp').textContent='/ A5 实测'
  const opts=Object.fromEntries(params),id=opts.a5
  for(const key of ['scene','from'])if(opts[key]&&!Semantics.listed(opts[key]))opts[key]=Semantics.linkedRow(Semantics.sceneName(opts[key],opts.model),opts.model)
  try{
   if(!index)await ensure()
   if(request!==token)return
   const item=id&&index.stats.find(s=>s.rule===id)
   if(id&&!item)throw Error('未找到该规则')
   if(id&&!partMatch(item,opts.part||'主清单'))opts.part=item.part.startsWith('DSV')?'DSV':item.part
   setup(opts)
   if(opts.model&&value('Model')!==opts.model||opts.scene&&value('Scene')!==opts.scene)throw Error('该模型或算子不在当前清单中')
   if(!id){
    await list();if(request===token)el('Table').parentElement.scrollTop=returnTop;return
   }
   el('Stats').textContent='正在读取 '+id+'…'
   const raw=await readRule(id)
   if(request!==token)return
   const all=scopedStats(raw.map(s=>({...s,links:index.byKey.get(s.key).links})))
   focus=value('Scene')
   const data=all.filter(s=>names(s).length)
   if(!data.length||opts.series&&!data.some(s=>s.key===opts.series))throw Error('当前规则不适用于所选模型和算子')
   const scenes=distinct(data.flatMap(s=>s.links.filter(([m])=>!opts.model||m===opts.model).map(x=>x[1])))
   if(!focus&&scenes.length===1)focus=scenes[0]
   rule=id;shard=data;opened=true
   $('a5').hidden=true;$('shell').hidden=el('Controls').hidden=false
   $('filters').hidden=$('fallback').hidden=$('retry').hidden=true
   $('reset').hidden=false;$('reset').textContent='重置筛选'
   document.body.dataset.mode='detail'
   document.body.classList.add('a5-detail')
   $('crumbOp').textContent='/ A5 · '+rule
   $('navOverview').textContent=$('switch').textContent='← A5 实测'
   $('navSearch').placeholder='筛选算子、规则或 API'
   $('navSearch').value=''
   resetDetail(opts.series,opts.case)
  }catch(e){
   if(request!==token)return
   leave();$('a5').hidden=false;$('shell').hidden=true
   el('Rows').replaceChildren();el('Selected').textContent=''
   el('Stats').textContent=e.message+' · 请重置筛选或刷新重试'
  }
 }
 function nav(){
  const query=$('navSearch').value.trim(),model=value('Model')
  const {scenes}=group(scopedStats(index.stats),{part:value('Part'),model,query})
  $('ops').innerHTML=scenes.map(g=>{
   const rules=new Map()
   for(const {s} of g.rows.values())if(!rules.has(s.rule))rules.set(s.rule,s)
   const current=rules.has(rule)&&navScene===g.name
   return '<details '+(current||query?'open':'')+'><summary>'+esc(Semantics.caption(g.name))+' <small>'+rules.size+'</small></summary>'+
    [...rules.values()].map(s=>'<button data-scene="'+esc(g.name)+'" data-rule="'+esc(s.rule)+'" aria-current="'+(current&&s.rule===rule)+'">'+esc(s.rule)+' · '+esc(s.dtype)+'<small>'+esc(Semantics.apiName(s.api||s.op||s.part))+'</small></button>').join('')+'</details>'
  }).join('')
  const current=$('ops').querySelector('[aria-current=true]')
  if(current)$('ops').scrollTop=current.offsetTop-$('ops').offsetTop
 }
 function pick(e){
  const b=e.target.closest('button[data-rule]')
  if(b)navigate({a5:b.dataset.rule,scene:b.dataset.scene,model:value('Model'),part:value('Part'),from:origin})
 }
 function associations(curves){
  const relations=new Map()
  for(const s of curves)for(const [model,scene] of index.byKey.get(s.key).links){
   if(!relations.has(scene))relations.set(scene,new Set())
   relations.get(scene).add(model)
  }
  const box=el('Links')
  box.hidden=relations.size<2&&[...relations.values()].every(v=>v.size<2)
  if(box.hidden){box.replaceChildren();return}
  box.innerHTML='<strong>同一批用例关联的算子</strong>'+[...relations].map(([scene,models])=>
   '<span>'+esc(Semantics.caption(scene))+'　'+[...models].map(model=>link({a5:rule,model,scene,part:value('Part'),case:value('Find')},model)).join(' · ')+'</span>').join('')
 }
 const axes={M:'M',B:'B',q:'q',L:'KV 长度',K:'K',N:'N',matrixM:'矩阵 M',routed:'路由行数',pages:'分页总数',ops:'运算量（次）',bytes:'搬运量（字节）'}
 const coord=(p,key)=>p.dim[key]??p.work?.[key]
 const shapeTextA5=p=>Object.entries(p.dim).map(([k,v])=>(axes[k]||k)+'='+v).join(' · ')
 function resetDetail(key,point){
  ShapeSource.reset()
  const series=shard.find(c=>c.key===key)
  const points=shard.flatMap(c=>c.points.map(p=>{
   p.work=A5Model.workload(c,p);return p
  }))
  $('main').scrollTop=0
  el('Find').value=point||''
  options('Range',shard.map(label),'全部范围',series?label(series):'')
  options('Stage',shard.map(c=>c.phase),'全部阶段',series?.phase)
  const entries=Object.entries(axes).filter(([k])=>points.some(p=>coord(p,k)>0))
  el('Axis').replaceChildren(new Option('自动','auto'),...entries.map(([k,v])=>new Option(v,k)))
  el('Scale').value=$('scale').value='log'
  el('Kind').value=$('kind').value='line'
  el('Dims').replaceChildren()
  for(const k of ['B','q','L','M']){
   const values=[...new Set(points.map(p=>p.dim[k]).filter(Boolean))].sort((a,b)=>a-b)
   if(values.length<=1)continue
   const lab=document.createElement('label'),sel=document.createElement('select')
   sel.dataset.dim=k;lab.textContent=axes[k]
   sel.replaceChildren(new Option('不限',''),...values.map(n=>new Option(n,n)))
   lab.append(sel);el('Dims').append(lab);sel.onchange=()=>draw()
  }
  enabled=defaults()
  draw()
 }
 function info(p){
  const text=[]
  if(p.planId)text.push('原编号 '+p.planId+' · '+(p.position||''))
  if(p.plan)text.push('清单 '+p.plan+' · 代表负载 '+[p.isl?'输入 '+p.isl:'',p.mtp?'MTP '+p.mtp:'',p.pos].filter(Boolean).join(' · '))
  if(p.reason)text.push(p.reason)
  if(p.device)text.push(p.device)
  if(p.batches)text.push('原表 B '+p.batches)
  if(p.input)text.push('计划输入 '+p.input)
  if(p.output)text.push('输出 '+p.output)
  if(p.actual)text.push('实测输入 '+p.actual)
  if(p.layout)text.push('布局 '+p.layout)
  if(p.params)text.push('参数 '+p.params)
  if(p.kernel)text.push('Kernel '+p.kernel)
  if(p.pmu){
   const m=p.pmu,parts=[]
   if(m.mean!=null)parts.push('mean='+m.mean+'μs')
   if(m.p90!=null)parts.push('p90='+m.p90+'μs')
   for(const [k,lbl] of [['aic_mac','aic_mac_ratio'],['aic_scalar','aic_scalar_ratio'],['aic_mte1','aic_mte1_ratio'],['aic_mte2','aic_mte2_ratio'],['aic_mte3','aic_mte3_ratio'],['aic_fixpipe','aic_fixpipe_ratio'],['aiv_vec','aiv_vec_ratio'],['aiv_mte2','aiv_mte2_ratio'],['aiv_mte3','aiv_mte3_ratio'],['aic_cycles','aic_total_cycles'],['temp','temp_c']]){
    if(m[k]!=null)parts.push(lbl+'='+m[k])
   }
   if(parts.length)text.push('PMU '+parts.join(' · '))
  }
  if(p.parts)text.push('分项 μs '+p.parts)
  if(p.note)text.push(p.note)
  if(p.validation)text.push('验证 '+p.validation)
  if(p.recall)text.push('逐行召回 · 最低 '+(100*p.recall[0]).toFixed(4)+'% · 平均 '+(100*p.recall[1]).toFixed(4)+'% · '+fmt(p.recall[2])+' 行，未设统一阈值')
  if(p.work)text.push(p.work.resources.note+(p.work.ops?' · 运算量 '+fmt(p.work.ops):'')+' · 搬运量 '+fmt(p.work.bytes)+' B')
  return text.join('\n')
 }
 const linearCases=new Set('T0012-M384 T0039-M96 T0043-M16 T0044-M304 T0066-M512 T0129-M81 T0305-M344 T0371-M4 T0372-M128 T0447-M16 T0458-M10 T0458-M100 T0458-M102 T0458-M1024 T0458-M104 T0458-M105 T0458-M106 T0458-M108 T0458-M110 T0458-M111 T0458-M112 T0458-M114 T0458-M115 T0458-M116 T0458-M117 T0458-M118 T0458-M12 T0458-M120 T0458-M122 T0458-M123 T0458-M124 T0458-M125 T0458-M126 T0458-M128 T0458-M14 T0458-M15 T0458-M16 T0458-M18 T0458-M2 T0458-M20 T0458-M21 T0458-M22 T0458-M24 T0458-M25 T0458-M26 T0458-M27 T0458-M28 T0458-M3 T0458-M30 T0458-M32 T0458-M33 T0458-M34 T0458-M35 T0458-M36 T0458-M378 T0458-M38 T0458-M384 T0458-M39 T0458-M4 T0458-M40 T0458-M42 T0458-M44 T0458-M45 T0458-M46 T0458-M48 T0458-M5 T0458-M50 T0458-M51 T0458-M52 T0458-M54 T0458-M55 T0458-M56 T0458-M57 T0458-M58 T0458-M6 T0458-M60 T0458-M62 T0458-M63 T0458-M64 T0458-M65 T0458-M66 T0458-M68 T0458-M69 T0458-M70 T0458-M72 T0458-M74 T0458-M75 T0458-M76 T0458-M78 T0458-M8 T0458-M80 T0458-M81 T0458-M82 T0458-M84 T0458-M85 T0458-M86 T0458-M87 T0458-M88 T0458-M9 T0458-M90 T0458-M92 T0458-M93 T0458-M94 T0458-M95 T0458-M96 T0458-M98 T0458-M99 T0459-M10 T0459-M100 T0459-M102 T0459-M104 T0459-M105 T0459-M106 T0459-M108 T0459-M110 T0459-M111 T0459-M112 T0459-M114 T0459-M115 T0459-M116 T0459-M117 T0459-M118 T0459-M12 T0459-M120 T0459-M122 T0459-M123 T0459-M124 T0459-M125 T0459-M126 T0459-M128 T0459-M14 T0459-M15 T0459-M16 T0459-M18 T0459-M2 T0459-M20 T0459-M21 T0459-M22 T0459-M24 T0459-M25 T0459-M26 T0459-M27 T0459-M28 T0459-M3 T0459-M30 T0459-M32 T0459-M33 T0459-M34 T0459-M35 T0459-M36 T0459-M38 T0459-M39 T0459-M4 T0459-M40 T0459-M42 T0459-M44 T0459-M45 T0459-M46 T0459-M48 T0459-M5 T0459-M50 T0459-M51 T0459-M52 T0459-M54 T0459-M55 T0459-M56 T0459-M57 T0459-M58 T0459-M6 T0459-M60 T0459-M62 T0459-M63 T0459-M64 T0459-M65 T0459-M66 T0459-M68 T0459-M69 T0459-M70 T0459-M72 T0459-M74 T0459-M75 T0459-M76 T0459-M78 T0459-M8 T0459-M80 T0459-M81 T0459-M82 T0459-M84 T0459-M85 T0459-M86 T0459-M87 T0459-M88 T0459-M9 T0459-M90 T0459-M92 T0459-M93 T0459-M94 T0459-M95 T0459-M96 T0459-M98 T0459-M99 T0507-M10 T0507-M100 T0507-M102 T0507-M104 T0507-M105 T0507-M106 T0507-M108 T0507-M110 T0507-M111 T0507-M112 T0507-M114 T0507-M115 T0507-M116 T0507-M117 T0507-M118 T0507-M12 T0507-M120 T0507-M122 T0507-M123 T0507-M124 T0507-M125 T0507-M126 T0507-M128 T0507-M14 T0507-M15 T0507-M16 T0507-M18 T0507-M2 T0507-M20 T0507-M21 T0507-M22 T0507-M24 T0507-M25 T0507-M26 T0507-M27 T0507-M28 T0507-M3 T0507-M30 T0507-M32 T0507-M33 T0507-M34 T0507-M35 T0507-M36 T0507-M38 T0507-M39 T0507-M4 T0507-M40 T0507-M42 T0507-M44 T0507-M45 T0507-M46 T0507-M48 T0507-M5 T0507-M50 T0507-M51 T0507-M52 T0507-M54 T0507-M55 T0507-M56 T0507-M57 T0507-M58 T0507-M6 T0507-M60 T0507-M62 T0507-M63 T0507-M64 T0507-M65 T0507-M66 T0507-M68 T0507-M69 T0507-M70 T0507-M72 T0507-M74 T0507-M75 T0507-M76 T0507-M78 T0507-M8 T0507-M80 T0507-M81 T0507-M82 T0507-M84 T0507-M85 T0507-M86 T0507-M87 T0507-M88 T0507-M9 T0507-M90 T0507-M92 T0507-M93 T0507-M94 T0507-M95 T0507-M96 T0507-M98 T0507-M99 T0562-M10 T0562-M100 T0562-M102 T0562-M1024 T0562-M104 T0562-M105 T0562-M106 T0562-M108 T0562-M110 T0562-M111 T0562-M112 T0562-M114 T0562-M115 T0562-M116 T0562-M117 T0562-M118 T0562-M12 T0562-M120 T0562-M122 T0562-M123 T0562-M124 T0562-M125 T0562-M126 T0562-M128 T0562-M14 T0562-M15 T0562-M16 T0562-M18 T0562-M2 T0562-M20 T0562-M21 T0562-M22 T0562-M24 T0562-M25 T0562-M26 T0562-M27 T0562-M28 T0562-M3 T0562-M30 T0562-M32 T0562-M33 T0562-M34 T0562-M35 T0562-M36 T0562-M38 T0562-M39 T0562-M4 T0562-M40 T0562-M42 T0562-M44 T0562-M45 T0562-M46 T0562-M48 T0562-M5 T0562-M50 T0562-M51 T0562-M512 T0562-M52 T0562-M54 T0562-M55 T0562-M56 T0562-M57 T0562-M58 T0562-M6 T0562-M60 T0562-M62 T0562-M63 T0562-M64 T0562-M65 T0562-M66 T0562-M68 T0562-M69 T0562-M70 T0562-M72 T0562-M74 T0562-M75 T0562-M76 T0562-M78 T0562-M8 T0562-M80 T0562-M81 T0562-M82 T0562-M84 T0562-M85 T0562-M86 T0562-M87 T0562-M88 T0562-M9 T0562-M90 T0562-M92 T0562-M93 T0562-M94 T0562-M95 T0562-M96 T0562-M98 T0562-M99 T0577-M10 T0577-M100 T0577-M102 T0577-M104 T0577-M105 T0577-M106 T0577-M108 T0577-M110 T0577-M111 T0577-M112 T0577-M114 T0577-M115 T0577-M116 T0577-M117 T0577-M118 T0577-M12 T0577-M120 T0577-M122 T0577-M123 T0577-M124 T0577-M125 T0577-M126 T0577-M128 T0577-M14 T0577-M15 T0577-M16 T0577-M18 T0577-M2 T0577-M20 T0577-M21 T0577-M22 T0577-M24 T0577-M25 T0577-M256 T0577-M26 T0577-M27 T0577-M28 T0577-M3 T0577-M30 T0577-M32 T0577-M33 T0577-M34 T0577-M35 T0577-M36 T0577-M38 T0577-M39 T0577-M4 T0577-M40 T0577-M42 T0577-M44 T0577-M45 T0577-M46 T0577-M48 T0577-M5 T0577-M50 T0577-M51 T0577-M52 T0577-M54 T0577-M55 T0577-M56 T0577-M57 T0577-M58 T0577-M6 T0577-M60 T0577-M62 T0577-M63 T0577-M64 T0577-M65 T0577-M66 T0577-M68 T0577-M69 T0577-M70 T0577-M72 T0577-M74 T0577-M75 T0577-M76 T0577-M78 T0577-M8 T0577-M80 T0577-M81 T0577-M82 T0577-M84 T0577-M85 T0577-M86 T0577-M87 T0577-M88 T0577-M9 T0577-M90 T0577-M92 T0577-M93 T0577-M94 T0577-M95 T0577-M96 T0577-M98 T0577-M99 T0578-M10 T0578-M100 T0578-M102 T0578-M1024 T0578-M104 T0578-M105 T0578-M106 T0578-M108 T0578-M110 T0578-M111 T0578-M112 T0578-M114 T0578-M115 T0578-M116 T0578-M117 T0578-M118 T0578-M12 T0578-M120 T0578-M122 T0578-M123 T0578-M124 T0578-M125 T0578-M126 T0578-M128 T0578-M14 T0578-M15 T0578-M16 T0578-M160 T0578-M18 T0578-M2 T0578-M20 T0578-M21 T0578-M22 T0578-M24 T0578-M25 T0578-M26 T0578-M27 T0578-M28 T0578-M3 T0578-M30 T0578-M32 T0578-M33 T0578-M34 T0578-M35 T0578-M36 T0578-M38 T0578-M384 T0578-M39 T0578-M4 T0578-M40 T0578-M42 T0578-M44 T0578-M45 T0578-M46 T0578-M48 T0578-M5 T0578-M50 T0578-M51 T0578-M512 T0578-M52 T0578-M54 T0578-M55 T0578-M56 T0578-M57 T0578-M58 T0578-M6 T0578-M60 T0578-M62 T0578-M63 T0578-M64 T0578-M65 T0578-M66 T0578-M68 T0578-M69 T0578-M70 T0578-M702 T0578-M72 T0578-M74 T0578-M75 T0578-M76 T0578-M78 T0578-M8 T0578-M80 T0578-M81 T0578-M82 T0578-M84 T0578-M85 T0578-M86 T0578-M87 T0578-M88 T0578-M9 T0578-M90 T0578-M92 T0578-M93 T0578-M94 T0578-M95 T0578-M96 T0578-M98 T0578-M99 T0579-M10 T0579-M100 T0579-M102 T0579-M104 T0579-M105 T0579-M106 T0579-M108 T0579-M110 T0579-M111 T0579-M112 T0579-M114 T0579-M115 T0579-M116 T0579-M117 T0579-M118 T0579-M12 T0579-M120 T0579-M122 T0579-M123 T0579-M124 T0579-M125 T0579-M126 T0579-M128 T0579-M14 T0579-M15 T0579-M16 T0579-M160 T0579-M18 T0579-M2 T0579-M20 T0579-M21 T0579-M22 T0579-M24 T0579-M25 T0579-M252 T0579-M26 T0579-M27 T0579-M28 T0579-M3 T0579-M30 T0579-M32 T0579-M33 T0579-M34 T0579-M35 T0579-M36 T0579-M38 T0579-M39 T0579-M4 T0579-M40 T0579-M42 T0579-M44 T0579-M45 T0579-M46 T0579-M48 T0579-M5 T0579-M50 T0579-M51 T0579-M510 T0579-M52 T0579-M54 T0579-M55 T0579-M56 T0579-M57 T0579-M58 T0579-M6 T0579-M60 T0579-M62 T0579-M63 T0579-M64 T0579-M65 T0579-M66 T0579-M68 T0579-M69 T0579-M70 T0579-M72 T0579-M74 T0579-M75 T0579-M76 T0579-M768 T0579-M78 T0579-M8 T0579-M80 T0579-M81 T0579-M82 T0579-M84 T0579-M85 T0579-M86 T0579-M87 T0579-M88 T0579-M9 T0579-M90 T0579-M92 T0579-M93 T0579-M94 T0579-M95 T0579-M96 T0579-M98 T0579-M99 T0599-M606'.split(' '))
  function linearLink(id){
   if(typeof location==='undefined'||location.protocol==='file:'||!linearCases.has(id))return ''
   return '<a class="hm-link" target="_blank" rel="noopener" href="a5-linear.html?case='+encodeURIComponent(id)+'">内核对比 ↗</a>'
  }
  function caseCell(p){
  return '<details class="case"><summary>'+esc(p.a5.id)+'</summary><div>'+esc(info(p.a5))+(p.referenceBasis?'<br>'+esc(p.referenceBasis):'')+'</div></details>'+linearLink(p.a5.id)
 }
 function scanAxis(c,p){
  const {B,L,M}=p.dim
  const context=!!L||/^T\d+-B/.test(p.id)
  return context&&c.phase==='Prefill'&&L?'L':context&&B?'B':M?'M':B?'B':'q'
 }
 function selectedData(){
  const q=value('Find').trim().toLowerCase()
  const bounds=Array.from(el('Dims').querySelectorAll('select')).filter(s=>s.value)
  const results=[]
  const exact=p=>exactID(p,q.toUpperCase())
  const useExact=q&&(isId(q)||shard.some(c=>c.points.some(exact)))
  for(const c of shard){
   if(value('Stage')&&c.phase!==value('Stage')&&!phaseMatch(c,value('Stage'))||value('Range')&&label(c)!==value('Range'))continue
   for(const p of c.points){
    if(useExact?!exact(p):q&&!(p.id+' '+(p.planId||'')).toLowerCase().includes(q))continue
    if(bounds.some(s=>p.dim[s.dataset.dim]!==+s.value))continue
    results.push({c,p})
   }
  }
  return results
 }
 function sampled(rows){
  const query=value('Find').trim().toUpperCase()
  // Keep explicitly requested records accessible even when M isn't aligned.
  const exact=query&&rows.some(({p})=>exactID(p,query))
  const axis=value('Axis')
  const align=ShapeSampling.configure(exact?[]:rows.map(({c,p})=>scanAxis(c,p)),axis)
  if(!align)return rows
  return rows.filter(({c,p})=>{
   const key=ShapeSampling.dimension(scanAxis(c,p),axis)
   return !(p.us>0)||ShapeSampling.matches(key,p.dim[key])
  })
 }
 function missing(rows){
  const box=el('Missing')
  box.hidden=!rows.length
  if(!rows.length){box.replaceChildren();return}
  const pages=Math.ceil(rows.length/60)
  function page(i){
   box.innerHTML='<div class="heading"><h2>无有效读数 · '+fmt(rows.length)+' 条</h2><span>保留原 Shape，不计入曲线。</span>'+
    (pages>1?'<button class="btn" id="a5Prev" '+(!i?'disabled':'')+'>上一页</button>'+(i+1)+' / '+pages+'<button class="btn" id="a5Next" '+(i+1===pages?'disabled':'')+'>下一页</button>':'')+'</div>'+
    '<div class="scroll"><table class="table"><thead><tr><th>用例</th><th>阶段</th><th>计划输入</th><th>原因</th></tr></thead><tbody>'+
    rows.slice(i*60,i*60+60).map(({c,p})=>'<tr><td>'+esc(p.id)+'</td><td>'+esc(c.phase)+'</td><td>'+esc(p.input||shapeTextA5(p))+'</td><td>'+esc(p.reason)+'</td></tr>').join('')+'</tbody></table></div>'
   if(pages>1){el('Prev').onclick=()=>page(i-1);el('Next').onclick=()=>page(i+1)}
  }
  page(0)
 }
 function draw(keep=false){
  if(!shard)return
  $('plotTip').hidden=true
  const saved=keep?new Set(selected().map(g=>g.list[0].cid)):null
  const all=selectedData()
  const rows=sampled(all),measured=rows.filter(r=>r.p.us>0)
  missing(rows.filter(r=>!r.p.us))
  const curves=new Set(rows.map(r=>r.c)),models=[...new Set([...curves].flatMap(names))]
  const subtags=[...new Set([...curves].map(s=>s.dtype+' · '+label(s)))]
  const apis=[...new Set([...curves].map(s=>Semantics.apiName(s.api)))]
  const activeScenes=distinct([...curves].flatMap(s=>s.links.filter(([m])=>!value('Model')||m===value('Model')).map(x=>x[1])))
  // A shared rule can appear under several operators. Highlight one location
  // without narrowing the measured series or changing the association list.
  const target=focus||activeScenes[0]||''
  if(target!==navScene){navScene=target;nav()}
  const title=focus||(activeScenes.length===1?activeScenes[0]:activeScenes.length?'共享用例':'用例明细')
  $('opname').textContent=Semantics.caption(title)+' · '+rule
  associations(curves)
  el('Desc').textContent=[models.join('、'),subtags.join(' / '),apis.join(' / '),
   !focus&&!el('Links').hidden?'可按下方模型与算子查看具体归属。':'',
   rule==='T0211'?'吸收式参考，单头 latent KV，Q 头数由 96 补到 128。':'',
   /^T03(59|60)$/.test(rule)?'只计压缩缓存写入。':'',
   measured.length&&!measured.some(({p})=>p.work)?'当前只展示实测耗时，未估算整算子达成率。':'',
   measured.some(({p})=>p.recall)?'展开采样编号可查看最低与平均行召回率。':''
  ].filter(Boolean).join('　')
  el('CSV').disabled=!rows.length
  const buckets=new Map()
  groups=[];hidden.clear();solitary=null;only=false;limit=30;$('groupSearch').value=''
  let next=0
  for(const {c,p} of measured){
   const {B,q,L,M}=p.dim
   const isCtx=!!L||/^T\d+-B/.test(p.id)
   const key=value('Axis')==='auto'?scanAxis(c,p):value('Axis')
   const x=coord(p,key)
   if(!(x>0))continue
   const fixed=[]
   if(isCtx){
    if(!['B','M','ops','bytes'].includes(key)&&B)fixed.push('B='+B)
    if(key!=='q'&&q)fixed.push('q='+q)
    if(!['L','pages'].includes(key)&&L)fixed.push('KV='+L)
   }
   const title=[c.rule,c.phase,c.branch,c.dtype,...fixed].filter(Boolean).join(' · ')
   const tag=[c.key,key,...fixed].join('|')
   if(!buckets.has(tag))buckets.set(tag,{title,c,key,rows:[]})
   buckets.get(tag).rows.push({p,x})
  }
  for(const {c,title,key,rows:items} of buckets.values()){
   const lanes=[],seen=new Map()
   const mod=value('Model')&&names(c).includes(value('Model'))?value('Model'):names(c).join('、')
   const links=index.rawByKey.get(c.key).links.filter(([m,step])=>
    (!value('Model')||m===value('Model'))&&(!focus||Semantics.linkedRow(step,m)===focus))
   const curve={auditKey:c.key,card_title:'',card_subtitle:'',device:index.device,op:scene(c),model_name:mod,api:c.api,dtype:c.dtype,curve_id:c.rule,sub_scenario:c.phase,x_label:axes[key]}
   for(const {x,p} of items.sort((a,b)=>a.x-b.x)){
    const lane=seen.get(x)||0;seen.set(x,lane+1)
    const estimate=MetricCoverage.complete(c,p,index.device,p.work?VOB.evaluate(p.work,index.device,p.us):{})
    const pt={a5:p,x,util:estimate,npu:p.us,note:p.id+' · '+label(c),shape:p.dim,modelDetails:estimate.details,referenceBasis:estimate.basis}
    const data={id:++next,cid:p.id,x,c:curve,p:pt,shapeSource:ShapeSource.classifyA5(c,p,links),time_us:p.us,reference_us:estimate.theoryUs??null,rate:estimate.rate??null,mfu_pct:estimate.mfu??null,mbu_pct:estimate.mbu??null}
    ;(lanes[lane]??=[]).push(data)
   }
   for(const list of lanes){
    const about=[mod,label(c),Semantics.apiName(c.api)].filter(Boolean).join(' · ')
    groups.push({list,c:curve,title:title+(lanes.length>1?' · '+list[0].cid:''),about,batch:c.rule,label:axes[key],
     search:[title,about,...list.map(r=>r.cid+' '+shapeTextA5(r.p.a5))].join(' ').toLowerCase()})
   }
  }
  groups.sort((a,b)=>b.list.length-a.list.length)
  groups.forEach((g,i)=>g.idx=i)
  chosen=new Set(saved?groups.filter(g=>saved.has(g.list[0].cid)).map(g=>g.idx):[])
  if(!chosen.size&&groups.length)chosen.add(0)
  rawCount=next
  $('count').textContent=fmt(next)+' 个采样点 · '+fmt(groups.length)+' 组'+(rows.length>measured.length?' · '+fmt(rows.length-measured.length)+' 个缺口':'')
  if(all.length!==rows.length)$('count').textContent+=' · 已筛去 '+fmt(all.length-rows.length)+' 个非对齐点'
  $('status').textContent=!measured.length&&all.length!==rows.length?'当前条件没有对齐点，选择 Shape「全部」可查看原始实测。':!rows.length?'当前筛选无匹配用例。':next<measured.length?'所选横轴只显示具有该维度和数值的采样点。':''
  showResults(!!groups.length)
  if(groups.length)render()
  else{chart?.finalize();chart=null;visible=[]}
 }
 function download(){
  const rows=[['设备','批次','用例 ID','原编号','关联模型','算子','模型与算子对应关系','阶段','精度','实测范围','API','输入','实际输入','Kernel','耗时 μs','理论 μs','达成率 %','最低行召回率','平均行召回率','原因']]
  for(const {c,p} of sampled(selectedData())){
   const e=p.work?VOB.evaluate(p.work,index.device,p.us):{}
   rows.push([index.device,index.source,p.id,p.planId,names(c).join(' / '),scene(c),JSON.stringify(c.links.filter(([m,x])=>(!value('Model')||value('Model')===m)&&(!focus||x===focus))),c.phase,c.dtype,label(c),Semantics.apiName(c.api),p.input,p.actual||p.input,p.kernel,p.us,e.theoryUs,e.rate,p.recall?.[0],p.recall?.[1],p.reason])
  }
  const text=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/^[=+\-@]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff'+text],{type:'text/csv;charset=utf-8'}))
  a.download=index.device+'-'+rule+'-'+VOB.config.model+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)
 }
 return {scanAxis,init,route,leave,read,ensure,href,missing,get directory(){return index?.directory||[]},get currentScene(){return focus||value('Scene')},device,onDevice,active:()=>opened,list,go,draw,nav,pick,resetDetail,caseCell}
})()


// Materialize one scene on demand. A series can link several models and several
// scenes. Keep its exact (model, scene) pairs instead of taking their product.
const A5Board=(()=>{
 function directory(){
  return A5.directory.flatMap(({series,owners})=>
   Array.from(owners,([scene_name,links])=>({...series,scene_name,links})))
 }
 async function curves(entries,valid){
  const rules=[...new Set(entries.map(s=>s.rule))]
  const raw=new Map()
  let next=0
  async function readNext(){
   while(next<rules.length&&valid()){
    const data=await A5.read(rules[next++])
    for(const s of data)raw.set(s.key,s)
   }
  }
  await Promise.all(Array.from({length:Math.min(4,rules.length)},readNext))
  if(!valid())return []
  const out=[]
  for(const s of entries){
   const data=raw.get(s.key)
   if(!data||data.points.length!==s.n)throw Error('采样索引不一致 '+s.key)
   const models=A5Scenes.models(s)
   const buckets=new Map()
   for(const p of data.points){
    const {B,q,L,M}=p.dim
    const context=!!L||/^T[0-9]+-B/.test(p.id)
    const key=A5.scanAxis(s,p)
    const fixed=context?[B&&key!=='B'?'B='+B:'',q&&key!=='q'?'q='+q:'',L&&key!=='L'?'L='+L:''].filter(Boolean):[]
    const tag=[key,...fixed].join('|')
    if(!buckets.has(tag)){
     const title=[s.rule,s.phase,s.branch,s.dtype,...fixed].filter(Boolean).join(' · ')
     const c={...s,measurementOp:data.op,op:s.scene_name,device:A5.device,source:A5Heat.source,models,model_name:models.join('、'),
      curve_id:s.key+'-'+buckets.size,sub_scenario:s.phase,x_label:key,card_title:title,card_subtitle:s.scope,
      shape:{},points:[],gaps:[]}
     buckets.set(tag,c);out.push(c)
    }
    const c=buckets.get(tag)
    if(!(p.us>0)){c.gaps.push({c,p});continue}
    p.work=A5Model.workload(data,p)
    const x=p.dim[key]
    if(!(x>0))throw Error('缺少采样维度 '+p.id)
    // Use the existing explicit-dimensions input of ShapeAxes. Keep the raw case intact.
    const dims=Object.fromEntries(Object.entries(p.dim).filter(([,v])=>v>0))
    const ds={dims,ops:p.work?.ops,bytes:p.work?.bytes,basis:p.work?.resources.note,task:p.id}
    c.points.push({a5:p,ds,x,npu:p.us,shape:dims,note:p.id+' · '+s.scope})
   }
  }
  return out.sort((a,b)=>b.points.length-a.points.length)
 }
 function evaluate(curves,phase){
  const gaps=[]
  for(const c of curves){
   if(!phase||A5Scenes.phaseMatch(c,phase))gaps.push(...c.gaps)
   if(c.theoryModel===VOB.config.model)continue
   c.theoryModel=VOB.config.model
   for(const p of c.points){
    const m=MetricCoverage.complete(c,p.a5,c.device,p.a5.work?VOB.evaluate(p.a5.work,c.device,p.npu):{})
    p.theo=m.theoryUs??null;p.rate=m.rate??null
    p.referenceBasis=m.basis;p.modelDetails=m.details;p.util={mfu:m.mfu,mbu:m.mbu,metricNote:m.metricNote}
   }
  }
  A5.missing(gaps)
 }
 return {directory,curves,evaluate}
})()
