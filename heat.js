function initHeat(){
A5Heat.start()
const prior=[...$('hm').querySelectorAll('select')].map(node=>[node,node.value])
$('hmDims').replaceChildren()
const el=id=>document.getElementById('hm'+id),fmt=n=>n.toLocaleString('en-US'),pct=n=>n==null?'—':n.toFixed(1)+'%',attr=esc
const types=displayDtypes
const ops=new Map(),models=new Set()
const basisMenu=el('Basis')
basisMenu.replaceChildren(new Option('全部理论口径',''))
for(const [id,name] of Object.entries(VOB.method.categories||{}))basisMenu.add(new Option(name,id))
basisMenu.hidden=basisMenu.options.length===1
function entry(r){
 const name=Semantics.rowName(r)
 if(!ops.has(name))ops.set(name,{name,original:r.op,cat:sceneDirectory.category(name),api:new Set(),cells:new Map()})
 const op=ops.get(name)
 op.api.add(Semantics.apiName(r.api))
 if(!op.cells.has(r.dtype))op.cells.set(r.dtype,{points:[],total:0})
 const cell=op.cells.get(r.dtype)
 if(!r.links){
  const measured=r.points.reduce((n,p)=>n+Number(p.npu>0),0)
  ;(cell.history??=[]).push({model:modelLabel(r),measured})
 }
 return cell
}

const dimMax=new Map()
for(const c of DevicePanel.current.curves){
 if(!types.has(c.dtype)||!Semantics.listed(Semantics.rowName(c)))continue
 const e=entry(c)
 models.add(modelLabel(c))
 for(const [i,p] of c.points.entries()){
  e.total++
  if(!(p.theo>0&&p.npu>0))continue
  p.util=MetricCoverage.complete(c,p,c.device,p.util||{})
  const {d,extra,family}=ShapeAxes.describe(c,p)
  // Keep native dimensions for filtering and sample links. The automatic
  // coordinate groups vision rows, routed rows and attention query tokens.
  const elements=p.vector?.elements??p.util?.elements
  const m=elements??(family==='attention'?d.B*d.S_q:p.x)
  const autoLabel=elements?'元素数':family==='attention'?'B × S_q':c.x_label
  for(const [key,value] of Object.entries(d))dimMax.set(key,Math.max(dimMax.get(key)||0,value))
  e.points.push({c,p,autoLabel,元素数:elements,cid:c.curve_id+':'+(p.rawIndex??i),m,k:d.K,n:d.N,...d,...extra,rate:p.rate})
 }
}
A5Heat.add(entry,dimMax,models,types)
for(const key of dimMax.keys())el('Dims').append(new Option('横轴 · '+key,key))
// Keep worksheet entries with no local measurements visible without
// inventing precision, implementation or timing records.
for(const name of catalog.keys())if(!ops.has(name))ops.set(name,{name,cat:sceneDirectory.category(name),api:new Set(),cells:new Map()})
const all=[...ops.values()].sort((a,b)=>Semantics.compare(a.name,b.name))
const options=(arr,title)=>'<option value="">'+esc(title)+'</option>'+arr.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('')
el('Cat').innerHTML=options([...new Set(all.map(o=>o.cat))],'全部算子域')
el('Model').innerHTML=options([...models].sort(),'曲线 · 全部模型')
el('Type').innerHTML=options([...types],'全部数据类型')
const median=vals=>{
 if(!vals.length)return null
 const a=vals.slice().sort((a,b)=>a-b),i=a.length>>1
 return a.length%2?a[i]:(a[i-1]+a[i])/2
}
const schemes={
 blue:['#bde5ff','#7fc8fd','#4096ee','#205ac6','#11296f'],
 sea:['#b9f2e4','#6ed6c2','#27ac9a','#087970','#06463f'],
 warm:['#d75323','#fba74c','#f7e498','#62b4d7','#16489d'],
 old:['#df554d','#f69755','#f5d563','#98ce8a','#12956e']
}
let stops=[]
function paint(){
 const colors=schemes[el('Palette').value]
 stops=colors.map(x=>[1,3,5].map(i=>parseInt(x.slice(i,i+2),16)))
 $('hm').querySelector('.hm-grad').style.background='linear-gradient(90deg,'+colors.join(',')+')'


}
function color(v,tint=0){

 const t=Math.min(4,Math.max(0,v/25)),i=Math.min(3,Math.floor(t))
 return 'rgb('+stops[i].map((x,j)=>Math.round((x+(stops[i+1][j]-x)*(t-i))*(1-tint)+255*tint)).join(',')+')'
}
const vEdges=Array.from({length:12},(_,i)=>4**(i+5))
const mEdges=Array.from({length:11},(_,i)=>4**i)
const ranges=new Map()
 for(const [key,max] of dimMax){
  const factor=max<2048?2:4
  const edges=[1]
  while(edges.at(-1)<=max)edges.push(edges.at(-1)*factor)
  ranges.set(key,edges)
 }
 for(const key of ['计算量','搬运量','元素数']){
  let lo=Infinity,hi=0
  for(const o of all)for(const c of o.cells.values())for(const s of c.points)if(s[key]>0){
   lo=Math.min(lo,s[key]);hi=Math.max(hi,s[key])
  }
  const edges=[lo<Infinity?10**Math.floor(Math.log10(lo)):1]
  while(edges.at(-1)<=hi)edges.push(edges.at(-1)*10)
  if(edges.length===1)edges.push(10)
  ranges.set(key,edges)
 }
let axis,rows=[],cols=[],sort='',asc=true
const short=n=>n>=1e15?n/1e15+'P':n>=1e12?n/1e12+'T':n>=1e9?n/1e9+'G':n>=1e6?n/1e6+'M':n>=1000?n/1000+'k':String(n)
function label(i,edges){
 const lo=edges[i],hi=edges[i+1]
 if(axis==='m'&&i===0&&lo>1)return '<'+fmt(hi)
 if(axis==='m'&&i===edges.length-2)return '≥'+fmt(lo)
 if(hi===lo+1)return fmt(lo)
 return axis==='m'||dimMax.has(axis)?fmt(lo)+' – '+fmt(hi-1):short(lo)+' – <'+short(hi)
}
function summary(cell){
 const model=el('Model').value,basis=el('Basis').value
 const refs=(cell?.refs||[]).filter(c=>!model||c.links.some(x=>x[0]===model))
 const old=(cell?.history||[]).filter(x=>(!model||x.model===model))
 const measured=refs.reduce((n,s)=>n+s.measured,0)+old.reduce((n,x)=>n+x.measured,0)
 const points=(cell?.points||[]).filter(s=>s[axis]>0&&(s.v?
   (!model||s.c.links.some(x=>x[0]===model))&&(!basis||basis===s.category):
   (!model||modelLabel(s.c)===model)&&(!basis||basis===VOB.method.category(s.p))))
 const vector=points.length>0&&points.every(s=>s.元素数>0)
 const edges=ranges.get(axis)||(vector?vEdges:mEdges)
 const labels=new Set(points.map(s=>s.autoLabel||(s.元素数?'元素数':'M')))
 const axisName=axis==='m'?(labels.size===1?[...labels][0]:'采样规模'):ShapeAxes.label(axis)
 const bins=edges.slice(1).map(()=>[])
 for(const s of points){
  let i=edges.findIndex(x=>x>s[axis])-1
  if(i<0)i=s[axis]<edges[0]?0:bins.length-1
  bins[i].push(s)
 }
 const v=median(points.map(s=>s.rate))
 const registered=refs.length||old.length
 const reason=!registered?'':!measured?'待测':basis||axis!=='m'?'筛选无匹配':'仅有耗时'
 return {vector,edges,axisName,points,bins,v,registered,total:cell?.total||0,refs,measured,reason,hasA5:points.some(s=>s.v)}
}
function strip(a){
 const values=a.bins.map(bin=>median(bin.map(s=>s.rate)))
 const ramp=[]
 const add=(x,c)=>ramp.push(c+' '+(100*x/values.length)+'%')
 values.forEach((v,i)=>{
   if(v==null){
     add(i,'#e8edf3');add(i+1,'#e8edf3')
     return
   }
   const prev=values[i-1]
   if(prev==null)add(i,color(v))
   else {
     const lo=Math.min(100,prev),hi=Math.min(100,v)
     for(const t of (lo<hi?[25,50,75]:[75,50,25])){
       if((t-lo)*(t-hi)<0)add(i-.5+(t-lo)/(hi-lo),color(t))
     }
   }
   add(i+.5,color(v))
   if(values[i+1]==null)add(i+1,color(v))
 })
 const hits=a.bins.map((_,i)=>'<i data-bin="'+i+'"></i>').join('')
 return '<span class="hm-strip" style="background:linear-gradient(90deg,'+ramp.join(',')+')">'+hits+'</span>'
}
const val=v=>v==null?'<span class="hm-miss">—</span>':'<span class="hm-value" style="background:'+color(v,.69)+'">'+pct(v)+'</span>'
function cellHTML(a,j){
 if(!a.points.length&&a.reason)return '<td><button class="hm-cell hm-reason" data-j="'+j+'" title="已测 '+fmt(a.measured)+' 条，点击核对测量范围">'+a.reason+'</button></td>'
 if(!a.registered)return '<td class="hm-miss" title="当前条件下未收录此数据类型">—</td>'
 return '<td><button class="hm-cell" data-j="'+j+'"'+(!a.points.length?' title="查看已有耗时或算子信息"':'')+'>'+val(a.v)+(a.points.length?strip(a):'')+'</button></td>'
}
function draw(){
 paint()
 axis=el('Axis').value
 const t=el('Type').value,q=el('Search').value.trim().toLowerCase(),cat=el('Cat').value,coverage=el('Coverage').value
 cols=types.has(t)?[t]:[...types]
 if(sort!=='name'&&!cols.includes(sort))sort=''
 const filtered=(axis!=='m'&&coverage!=='missing')||!!el('Basis').value
 rows=[]
 for(const o of all){
  if((cat&&o.cat!==cat)||(q&&![o.name,...(sceneDirectory.aliases.get(o.name)||[]),...o.api,...[...o.cells.values()].flatMap(c=>(c.refs||[]).flatMap(s=>[s.rule,...s.links.map(x=>x[1])]))].some(x=>String(x).toLowerCase().includes(q))))continue
  const cells=cols.map(d=>summary(o.cells.get(d))),count=cells.reduce((n,a)=>n+a.points.length,0)
  if(el('Model').value&&!cells.some(a=>a.registered))continue
  if((filtered&&!count)||(coverage==='bar'&&!count)||(coverage==='missing'&&count))continue
  rows.push({o,cells,count})
 }
 const si=cols.indexOf(sort)
 if(sort)rows.sort((a,b)=>{
  if(sort==='name')return (asc?1:-1)*a.o.name.localeCompare(b.o.name,'zh')
  const x=a.cells[si].v,y=b.cells[si].v
  return x==null?(y==null?0:1):y==null?-1:(asc?1:-1)*(x-y)
 })
 const seen=new Set()
 let legacyCount=0,legacyOps=0
 for(const row of rows){
  let hits=0
  for(const a of row.cells)for(const s of a.points){if(s.v)seen.add(s.v);else hits++}
  legacyCount+=hits
  if(hits)legacyOps++
 }
 const n=legacyCount+seen.size
 const message=A5Heat.status()
 el('Stats').innerHTML='<b>'+rows.length+'</b> 个算子　有达成率 <b>'+rows.filter(r=>r.count).length+'</b> 个　有效采样 <b>'+fmt(n)+'</b> 点'+(message?' · '+esc(message):'')
 el('Stats').dataset.a5=seen.size
 el('Stats').dataset.legacy=legacyCount
 el('Stats').dataset.legacyOps=legacyOps
 el('Table').dataset.ready=message?'0':'1'
 const span=ranges.get(axis)
 el('Scale').textContent=span?ShapeAxes.label(axis)+' '+fmt(span[0])+' 至 <'+fmt(span.at(-1))+' · 每格 ×'+(span[1]/span[0]):'矩阵行数 / 查询 token 数 / 采样规模 · 每格 ×4 · 两端含区间外采样'
 const table=el('Table')
 table.style.minWidth=(218+cols.length*116)+'px'
 const header=(k,title)=>'<th><button data-sort="'+esc(k)+'">'+esc(title)+(sort===k?(asc?' ↑':' ↓'):'')+'</button></th>'
 function opHeader(r,i){
  const library=r.o.name.startsWith('DeepGEMM M-Grouped')&&[...r.o.api].some(api=>api?.startsWith('deep_gemm.'))?' · deep_gemm':''
  const label=esc(r.o.name)+'<small>'+esc(r.o.cat+library+(r.o.cells.size?'':' · 总览无数据'))+'</small>'
  return '<th><button class="hm-op" data-open="'+i+'">'+label+'</button></th>'
 }
 table.innerHTML='<thead><tr>'+header('name','算子 / 算子域　查看详情 ›')+cols.map(d=>header(d,d)).join('')+'</tr></thead><tbody>'+rows.map((r,i)=>'<tr data-row="'+i+'">'+opHeader(r,i)+r.cells.map(cellHTML).join('')+'</tr>').join('')+'</tbody>'
 if(!rows.length)table.innerHTML+='<tfoot><tr><td colspan="'+(cols.length+1)+'" style="padding:24px">'+(all.length?'没有匹配项，请调整筛选条件。':'当前设备暂无数据。')+'</td></tr></tfoot>'
 table.parentNode.scrollTop=0
}
function info(a,i){
 const bin=a.bins[i]
 if(!bin)return ''
 const vals=bin.map(s=>s.rate)
 return '\n'+a.axisName+' '+label(i,a.edges)+'　'+(bin.length?bin.length+' 点\n中位数 '+pct(median(vals))+'　范围 '+pct(Math.min(...vals))+' – '+pct(Math.max(...vals)):'无采样')
}
function tip(e){
 const b=e.target.closest('[data-j]'),tip=el('Tip')
 if(!b){tip.style.display='none';return}
 const j=+b.dataset.j,r=rows[b.closest('tr').dataset.row],a=r.cells[j]
 tip.textContent=!a.points.length?r.o.name+' · '+cols[j]+'\n'+(a.reason?(a.reason==='仅有耗时'?'已有 '+fmt(a.measured)+' 条计时，当前模型暂无可用理论值，请核对计算范围、Shape 和读写量。':a.reason)+' 点击查看算子。':'暂无达成率，点击查看耗时或算子信息。'):r.o.name+' · '+cols[j]+(a.vector&&a.points[0]?.c.theoryModel?' · '+a.points[0].c.theoryModel:'')+'\n达成率中位数 '+pct(a.v)+'　有效采样 '+fmt(a.points.length)+' 点\n单点达成率 = 理论耗时 ÷ 实测耗时 × 100%（上限 100%）'+info(a,Number(e.target.dataset.bin))+ (a.hasA5?'\nA5 '+fmt(a.points.filter(s=>s.v).length)+' 点 · ':'\n')+'点百分比看详情 · 点色条看采样'
 tip.style.display='block'
 tip.style.left=Math.max(0,Math.min(innerWidth-tip.offsetWidth-10,e.clientX+14))+'px'
 tip.style.top=Math.max(0,Math.min(innerHeight-tip.offsetHeight-8,e.clientY+16))+'px'
}
el('Table').onmousemove=tip
const hideTip=()=>el('Tip').style.display='none'
el('Table').onmouseleave=hideTip
el('Table').parentNode.onscroll=hideTip

// Keep the original sample identity across sorting, binning and pagination.
function measuredTime(s,formatter=fmtNum){
 const us=s.v?s.v[1]:s.p.npu
 const hit=s.v?timingFlags[s.c.key+':'+s.v[0]]:TimingReview.find(s.c,s.p,s.cid)
 return TimingReview.timing(us,hit?.[0]===us?hit:null,formatter)
}
function sampleLinks(s,names=[modelLabel(s.c)]){
 const c=s.c,series=s.v?c.key:c.curve_id,id=s.v?s.v[0]:s.cid
 return names.map(model=>{
  const params=new URLSearchParams({op:Semantics.rowName(c),api:Semantics.apiFilter(c.api),dtype:c.dtype,model,series,case:id})
  return '<a data-sample href="#'+esc(params)+'" title="在算子详情中定位 '+esc(id)+'">'+esc(model)+'</a>'
 }).join('<br>')
}
el('Inside').onclick=e=>{
 if(e.target.closest('a[data-sample]')&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey)el('Detail').close()
}
function measuredDetail(r,j,bin){
 const a=r.cells[j],d=cols[j],model=el('Model').value,op=r.o.name
 const curves=new Map(a.points.map(s=>[String(s.c.curve_id),s.c]))
 const opts=[...curves].map(([key,c])=>'<option value="'+esc(key)+'">'+esc(['#'+key,c.model_name,c.dtype,Semantics.apiName(c.api)].filter(Boolean).join(' · '))+'</option>').join('')
 const more=a.hasA5?A5.href({...A5Heat.target(a.refs,model,d,op),list:1}):''
 el('Inside').innerHTML='<div class="hm-line"><strong>'+esc(op)+' · '+esc(d)+'</strong>'+
  '<button id="hmGo" class="hm-link">进入算子详情 →</button>'+(more?'<a id="hmCases" href="'+esc(more)+'">查看 A5 用例 →</a>':'')+'<button id="hmClose" class="hm-close" aria-label="关闭">×</button></div>'+
  '<div class="hm-line">本格中位数 '+val(a.v)+'　'+fmt(a.points.length)+' 个有效点 <select id="hmCurve" class="ctrl" aria-label="筛选采样组"><option value="">全部曲线</option>'+opts+'</select><select class="ctrl" id="hmRange" aria-label="筛选区间"><option value="">全部区间</option>'+a.bins.map((_,i)=>'<option value="'+i+'"></option>').join('')+'</select></div>'+
  '<div id="hmBand"></div><div class="hm-line"><span id="hmSelected"></span><button class="hm-link" id="hmPrev">上一页</button><span id="hmPage"></span><button class="hm-link" id="hmNext">下一页</button></div>'+
  '<div class="hm-scroll"><table class="mc-table"><thead><tr>'+['模型',a.axisName,'Shape / 用例','理论 μs','实测 μs','达成率','MFU','MBU','实现 API'].map(k=>'<th>'+esc(k)+'</th>').join('')+'</tr></thead><tbody id="hmRows"></tbody></table></div>'
 const close=()=>el('Detail').close()
 el('Close').onclick=close
 if(more)el('Cases').onclick=close
 el('Go').onclick=()=>{close();openOp(op,d,curves.get(el('Curve').value))}
 const range=el('Range'),select=el('Curve')
 const size=80
 let data=[],page=0
 function sample(s){
  const c=s.c
  const {models,dims,e}=s.v?A5Heat.sample(s,model):{}
  const cols=s.v?[sampleLinks(s,models),fmt(s[axis]),esc(s.v[0])+'<br><small>'+esc(dims)+'</small>',fmtNum(e.theoryUs)+modelDetail({modelDetails:e.details}),measuredTime(s),pct(s.rate),TimingReview.percent(e.mfu,pct(e.mfu)),TimingReview.percent(e.mbu,pct(e.mbu)),esc(Semantics.apiName(c.api))]:
   [sampleLinks(s),fmt(s[axis]),esc(shapeText(s))+caseCell(s.p),fmtNum(s.p.theo)+modelDetail(s.p),measuredTime(s),pct(s.rate),TimingReview.percent(s.p.util?.mfu,pct(s.p.util?.mfu)),TimingReview.percent(s.p.util?.mbu,pct(s.p.util?.mbu)),esc(Semantics.apiName(c.api))]
  return '<tr>'+cols.map(t=>'<td>'+t+'</td>').join('')+'</tr>'
 }
 function renderPage(n){
  page=n
  const pages=Math.max(1,Math.ceil(data.length/size))
  el('Page').textContent=(page+1)+' / '+pages
  el('Prev').disabled=!page;el('Next').disabled=page+1>=pages
  const body=el('Rows')
  body.dataset.total=data.length
  body.innerHTML=data.slice(n*size,(n+1)*size).map(sample).join('')||'<tr><td colspan="9">该区间没有采样。</td></tr>'
  body.closest('.hm-scroll').scrollTop=0
 }
 function refresh(){
  const pick=arr=>select.value?arr.filter(s=>String(s.c.curve_id)===select.value):arr
  const active={...a,bins:a.bins.map(pick)}
  el('Band').innerHTML=strip(active)+'<div class="hm-bin">'+a.edges.slice(0,-1).map(x=>'<span>'+short(x)+'</span>').join('')+'</div>'
  el('Band').querySelectorAll('i').forEach((b,i)=>{
   b.title=info(active,i);b.style.cursor='pointer'
   if(range.value===String(i))b.style.boxShadow='inset 0 0 0 2px #1e293b'
   range.options[i+1].textContent=label(i,a.edges)+' · '+fmt(active.bins[i].length)+' 点'
  })
  data=(range.value===''?pick(a.points):active.bins[+range.value]).slice().sort((x,y)=>x[axis]-y[axis])
  el('Selected').textContent='已选 '+fmt(data.length)+' 点 · 中位数 '+pct(median(data.map(s=>s.rate)))+'　点击模型在算子详情中定位采样点'
  renderPage(0)
 }
 range.value=bin!=null&&a.bins[bin]?.length?bin:''
 range.onchange=refresh
 select.onchange=()=>{range.value='';refresh()}
 el('Prev').onclick=()=>renderPage(page-1)
 el('Next').onclick=()=>renderPage(page+1)
 el('Band').onclick=e=>{if(e.target.dataset.bin!=null){range.value=e.target.dataset.bin;refresh()}}
 refresh()
 el('Detail').showModal()
}
function detail(r,j,bin){
 if(r.cells[j].hasA5||(!r.cells[j].vector&&r.cells[j].points.length>80))return measuredDetail(r,j,bin)
 const edges=r.cells[j].edges
 const brief=n=>n==null?'—':n<1?n.toPrecision(4):fmtNum(n)
 const vrow=s=>{
   const v=s.p.vector||s.p.util
   return '<tr><td>'+sampleLinks(s)+'<br><small>'+esc(VOB.describe(s.c))+' · '+esc(s.p.referenceBasis)+' · #'+s.c.curve_id+'</small></td><td>'+esc(shapeText(s))+caseCell(s.p)+'</td><td>'+fmt(v.bytes)+'<br><small>'+(s.p.util?.ops==null?'—':fmt(s.p.util.ops))+'</small></td><td>'+brief(s.p.util?.mfuUs??null)+'</td><td>'+brief(v.memoryUs)+'</td><td>'+brief(s.p.theo)+modelDetail(s.p)+'</td><td>'+measuredTime(s,brief)+'</td><td>'+pct(s.rate)+'</td><td>'+TimingReview.percent(s.p.util?.mfu,Utilization.fmt(s.p.util?.mfu))+'</td><td>'+TimingReview.percent(s.p.util?.mbu,Utilization.fmt(s.p.util?.mbu))+'</td><td style="max-width:210px">'+esc(s.p.util?.basis||v.basis)+'<br><small>'+esc(Semantics.apiName(s.c.api))+'</small></td></tr>'
 }
 const a=r.cells[j],d=cols[j]
 const inner=el('Inside')
 inner.innerHTML='<div class="hm-line"><strong>'+esc(r.o.name)+' · '+esc(d)+'</strong><button class="hm-link" id="hmGo">进入算子详情 →</button><button class="hm-close" aria-label="关闭" id="hmClose">×</button></div>'+
 (a.points.length?'<div class="hm-line">本格中位数 '+val(a.v)+'　'+a.points.length+' 个有效点　<select id="hmCurve" aria-label="筛选固定形状曲线" class="ctrl"><option value="">全部曲线</option>'+[...new Map(a.points.map(s=>[s.c.curve_id,s])).values()].map(s=>'<option value="'+s.c.curve_id+'">#'+s.c.curve_id+' · '+esc([s.c.model_name,s.c.dtype,Semantics.apiName(s.c.api)].filter(Boolean).join(' · '))+'</option>').join('')+'</select><select id="hmRange" class="ctrl"><option value="">全部区间</option>'+a.bins.map((b,i)=>'<option value="'+i+'">'+esc(label(i,edges))+' · '+b.length+' 点</option>').join('')+'</select></div><div id="hmBand">'+strip(a)+'<div class="hm-bin">'+edges.slice(0,-1).map(x=>'<span>'+esc(a.vector&&axis==='m'?(x===edges[0]?'1':Number(x.toPrecision(3)).toExponential(1)):axis==='m'||dimMax.has(axis)?fmt(x):short(x))+'</span>').join('')+'</div></div><div class="hm-notice">'+a.axisName+' 区间下界 · 点击色带筛选　<span id="hmSelected"></span></div><div class="hm-scroll"><table class="mc-table"><thead><tr><th>模型 / 曲线</th><th>'+esc(axis==='m'?a.axisName:'采样规模')+'</th><th>Shape</th><th>理论 μs</th><th>实测 μs</th><th>达成率</th><th>MFU 估算</th><th>MBU 估算</th><th>实现 API</th></tr></thead><tbody id="hmRows"></tbody></table></div>':'<div class="empty-box">'+(a.total?'当前口径无有效点。请检查理论与实测耗时、模型和横轴选择。':'暂无多 Shape 曲线。')+'</div>')
 el('Close').onclick=()=>el('Detail').close()
 el('Go').onclick=()=>{
  const id=el('Curve')?.value
  el('Detail').close()
  openOp(r.o.name,d,id?a.points.find(s=>String(s.c.curve_id)===id)?.c:null)
 }
 if(a.points.length){
  if(a.vector){
    el('Rows').closest('table').querySelector('thead').innerHTML='<tr><th>模型 / 曲线</th><th>Shape</th><th>字节 / MFU 等效次数</th><th>MFU 等效计算 μs</th><th>访存 μs</th><th>理论 μs</th><th>实测 μs</th><th>达成率</th><th>MFU 估算</th><th>MBU 估算</th><th>估算依据 / API</th></tr>'
    el('Band').insertAdjacentHTML('beforebegin','<div class="hm-notice">'+esc(DevicePanel.current.id+' · '+VOB.method.label)+' · '+esc(VOB.method.description)+' 等效计算耗时用于 MFU，理论耗时由模型给出。</div>')
  }
  const range=el('Range')
  function refresh(){
    const id=el('Curve').value
    const pick=arr=>arr.filter(s=>!id||String(s.c.curve_id)===id)
    const active={bins:a.bins.map(pick),edges,axisName:a.axisName}
    el('Band').querySelector('.hm-strip').outerHTML=strip(active)
    el('Band').querySelectorAll('i').forEach((b,i)=>{b.title=info(active,i);b.style.cursor='pointer';if(range.value===String(i)){b.style.outline='2px solid #1e293b';b.style.outlineOffset='-2px'}})
    active.bins.forEach((bin,i)=>range.options[i+1].textContent=label(i,edges)+' · '+bin.length+' 点')
    const chosen=range.value===''?pick(a.points):active.bins[+range.value]
    const data=chosen.slice().sort((x,y)=>x[axis]-y[axis])
    el('Selected').textContent='已选 '+fmt(data.length)+' 点 · 中位数 '+pct(median(data.map(s=>s.rate)))+'　点击模型在算子详情中定位采样点'
    el('Rows').innerHTML=data.map(s=>a.vector?vrow(s):'<tr><td>'+sampleLinks(s)+caseCell(s.p)+'<br><small>'+esc(VOB.describe(s.c))+' · '+esc(s.p.referenceBasis)+' · #'+s.c.curve_id+'</small></td><td>'+fmt(s.m)+'</td><td>'+esc(shapeText(s))+'</td><td>'+(s.p.theo<1?s.p.theo.toFixed(4):fmtNum(s.p.theo))+modelDetail(s.p)+'</td><td>'+measuredTime(s)+'</td><td>'+pct(s.rate)+'</td><td>'+TimingReview.percent(s.p.util?.mfu,Utilization.fmt(s.p.util?.mfu))+'</td><td>'+TimingReview.percent(s.p.util?.mbu,Utilization.fmt(s.p.util?.mbu))+'</td><td style="max-width:230px">'+'<small>'+esc(Semantics.apiName(s.c.api))+'</small></td></tr>').join('')||'<tr><td colspan="10">该区间没有匹配的采样点。</td></tr>'
    if(axis!=='m'){
     const head=el('Rows').closest('table').querySelector('thead tr')
     if(!head.querySelector('[data-axis]'))head.insertAdjacentHTML('afterbegin','<th data-axis>'+esc(a.axisName)+'</th>')
     Array.from(el('Rows').rows).forEach((tr,i)=>{if(data[i])tr.insertCell(0).textContent=fmt(data[i][axis])})
    }
    el('Rows').closest('.hm-scroll').scrollTop=0
  }
  range.value=bin!=null&&a.bins[bin]?.length?bin:''
  el('Curve').onchange=()=>{range.value='';refresh()}
  range.onchange=refresh
  el('Band').onclick=e=>{if(e.target.dataset.bin!=null){range.value=e.target.dataset.bin;refresh()}}
  
  refresh()
 }
 el('Detail').showModal()
}
// Choose from the same implementations as the sidebar, including timed
// measurements without a theoretical rate. Group raw signatures by API.
const picker=el('ApiPicker')
el('ApiClose').onclick=()=>picker.close()
picker.onclick=e=>{
 if(e.target!==picker)return
 const r=picker.getBoundingClientRect()
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)picker.close()
}
async function openOp(name,dtype,curve){
 const model=el('Model').value,opts={dtype,model,axis:axis==='m'?'auto':axis}
 // The API directory can be ready before the larger heatmap payload.
 if(A5.onDevice()&&indexedA5!==A5.directory){
  try{await A5.ensure()}catch{} // Historical data is still usable offline.
  if($('hm').hidden||picker.open)return
  includeA5Directory()
 }
 const choices=new Map()
 let unlabelled=false
 for(const c of curve?[curve]:catalog.get(name)||[]){
  if(dtype&&c.dtype!==dtype)continue
  if(model&&!(c.links?c.links.some(([m])=>m===model):modelLabel(c)===model))continue
  const api=Semantics.apiFilter(c.api)
  if(!api){unlabelled=true;continue}
  if(!choices.has(api))choices.set(api,new Set())
  choices.get(api).add(c.dtype)
 }
 // Keep unlabelled profiler readings available through the aggregate view.
 if(choices.size<2)return openBoard(name,{...opts,api:unlabelled?'':choices.keys().next().value})
 const labels=apiTree.get(sceneDirectory.category(name))?.labels
 el('ApiContext').textContent=[name,dtype,model].filter(Boolean).join(' · ')
 const buttons=[]
 for(const [api,precisions] of choices){
  const label=labels?.get(api)||api
  const hints=[...displayDtypes].filter(t=>precisions.has(t))
  const button=document.createElement('button')
  button.type='button'
  button.dataset.api=api
  const subtitle=[label!==api?api:'',dtype?'':hints.join(' / ')].filter(Boolean).join(' · ')
  button.innerHTML='<span><strong>'+esc(label)+'</strong>'+(subtitle?'<small>'+esc(subtitle)+'</small>':'')+'</span>'
  button.onclick=()=>{picker.close();openBoard(name,{...opts,api})}
  buttons.push(button)
 }
 el('ApiOptions').replaceChildren(...buttons)
 picker.showModal()
}
el('Table').onclick=e=>{
 hideTip()
 const b=e.target.closest('button')
 if(!b)return
 if(b.dataset.sort){asc=sort===b.dataset.sort?!asc:true;sort=b.dataset.sort;draw();return}
 if(b.dataset.open!=null){const row=rows[b.dataset.open],dt=el('Type').value
  openOp(row.o.name,dt&&row.o.cells.has(dt)?dt:undefined);return}
 const row=rows[b.closest('tr').dataset.row],j=+b.dataset.j
 const a=row.cells[j]
 if(!row.cells[j].points.length||e.target.closest('.hm-value')){openOp(row.o.name,cols[j]);return}
 detail(row,j,e.target.dataset.bin)
}

el('Help').onclick=()=>{
 const notes=el('Notes')
 notes.hidden=!notes.hidden
 el('Help').setAttribute('aria-expanded',String(!notes.hidden))
}
el('Reset').onclick=()=>{for(const s of $('hm').querySelectorAll('select'))s.selectedIndex=0;el('Search').value='';sort='';draw()}
$('hm').querySelectorAll('select').forEach(s=>s.onchange=()=>{
 if(s===el('Palette')){
   const panel=el('Table').parentNode,y=panel.scrollTop,x=panel.scrollLeft
   draw();panel.scrollTop=y;panel.scrollLeft=x;return
 }
 draw()
})
el('Search').oninput=draw
el('Export').onclick=()=>{
 const labels=r=>[...new Set(r.cells.flatMap(a=>a.points.flatMap(s=>s.v?s.c.links.map(x=>x[0]).filter(m=>!el('Model').value||el('Model').value===m):[modelLabel(s.c)])))].sort().join('、')
 const data=[['算子','算子域','模型',...cols],...rows.map(r=>[r.o.name,r.o.cat,labels(r),...r.cells.map(a=>a.v==null?'':pct(a.v))])]
 const csv=data.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')
 const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}))
 const a=document.createElement('a');a.href=url;a.download=DevicePanel.current.id+'-'+VOB.method.label+'-理论达成率-采样中位数-'+(axis==='m'?'自动':axis)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
for(const [node,value] of prior)if(value&&Array.from(node.options).some(o=>o.value===value&&!o.disabled))node.value=value
draw()
}
initHeat()
