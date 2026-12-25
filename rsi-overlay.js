'use strict'
const RsiOverlay=(()=>{
 const gains=[0,.085,.16,.14,.215,.27]
 const colors={time_us:'#eb5a17',mfu_pct:'#d22b72',mbu_pct:'#007f9a',rate:'#6645c5'}
 const names={time_us:'耗时',mfu_pct:'MFU',mbu_pct:'MBU',rate:'理论达成率'}
 const players=new Map(), options=new Map()
 let measuredIds=new Set()
 let mode='pending',version='',records=new Map(),busy=false,realSeen=false

 // The server decides the mode for the entire site before any operator is filtered.
 function apply(data){
   if(data.version===version)return
   if(realSeen&&data.mode==='demo')throw Error('unexpected demo fallback')
   const index=new Map(),ids=new Set()
   if(data.mode==='real'){
     realSeen=true
     for(const [run,n,points] of data.rounds)for(const [cid,value] of Object.entries(points)){
       if(Number.isFinite(value)&&value>0)ids.add(cid)
       if(!index.has(cid))index.set(cid,new Map())
       const runs=index.get(cid)
       if(!runs.has(run))runs.set(run,new Map())
       runs.get(run).set(n,value)
     }
   }
   stopAll()
   measuredIds=ids;records=index;mode=data.mode;version=data.version
   const note=$('rsiNotice')
   note.hidden=!data.errors.length
   note.textContent=data.errors.length?'RSI · '+data.errors.join('；'):''
   for(const g of groups){g.rsiRound=0;g.rsiPaused=false;g.rsiRun=null}
   if(solitary?.endsWith('-rsi'))solitary=null
   for(const key of hidden)if(key.endsWith('-rsi'))hidden.delete(key)
   if(groups.length&&!$('shell').hidden&&!$('main').hasAttribute('aria-busy'))render()
 }
 async function refresh(){
   if(busy||document.hidden||!online)return
   busy=true
   try{
     const url=staticSite?'data/rsi.json':'/api/rsi?known='+encodeURIComponent(version)
     const response=await fetch(url,{cache:staticSite?'default':'no-store',signal:AbortSignal.timeout(8000)})
     if(staticSite&&response.status===404)return
     if(!response.ok)throw Error('RSI unavailable')
     const data=await response.json()
     if(data.unchanged&&version&&data.version===version)return
     if(!['demo','real'].includes(data.mode)||!data.version||!Array.isArray(data.errors)||!Array.isArray(data.rounds))throw Error('RSI invalid')
     apply(data)
   }catch{
     apply({version:'unavailable',mode:'error',errors:['暂时无法读取优化结果，仅显示原始数据。']})
   }finally{busy=false}
 }
 // Preserve bookmarks from the Linear launcher without adding another navigation bar.
 function linearTarget(rule){
   if(!online||!rule)return
   if(['T0458','T0459'].includes(rule))return {model:'glm-5.1',name:'MoE 共享专家'}
   if(['T0577','T0578','T0579'].includes(rule))return {model:'qwen3.5-35b-a3b',name:'MoE 共享专家'}
   if(rule==='T0562')return {model:'qwen3.5-35b-a3b',name:'Attention 输出投影'}
 }
 function hasData(g){
   return mode==='real'&&g.list.some(r=>measuredIds.has(r.cid))
 }
 function init(){
   if(!online)return
   refresh()
   if(!staticSite)setInterval(refresh,5000)
   document.addEventListener('visibilitychange',()=>{if(document.hidden)stopAll();else if(!staticSite)refresh()})
   window.addEventListener('pagehide',stopAll)
 }
 function demoPoint(r){
   return mode==='demo'&&r.c.device==='950DT_9572'&&r.c.op==='QKV 投影'&&String(r.c.curve_id)==='16230'&&String(r.cid).startsWith('16230:')
 }
 function timeline(g){
   const runs=new Map()
   if(mode==='demo'&&g.list.length&&g.list.every(demoPoint))runs.set('',new Set([1,2,3,4,5]))
   if(mode==='real')for(const r of g.list){
     for(const [run,rounds] of records.get(r.cid)||[]){
       for(const [n,us] of rounds)if(Number.isFinite(us)){
         if(!runs.has(run))runs.set(run,new Set())
         runs.get(run).add(n)
       }
     }
   }
   const source=groups[g.idx]
   if(!runs.has(source.rsiRun))source.rsiRun=runs.keys().next().value
   if(source.rsiAuto&&runs.has('linear-a5-kernel')){
     source.rsiRun='linear-a5-kernel'
     source.rsiRound=Math.max(...runs.get(source.rsiRun))
     source.rsiAuto=false
   }
   const rounds=[...(runs.get(source.rsiRun)||[])].sort((a,b)=>a-b)
   if(!rounds.includes(source.rsiRound)){
     source.rsiRound=0;source.rsiPaused=false
     pause(source)
   }
   g.rsiRound=source.rsiRound;g.rsiRun=source.rsiRun
   return {runs:[...runs.keys()],rounds}
 }
 function prune(active){
   options.clear()
   for(const g of active)options.set(g.idx,timeline(g))
   for(const g of players.keys())if(groups[g.idx]!==g||!options.has(g.idx))pause(g)
 }
 function measured(g,r){
   return records.get(r.cid)?.get(g.rsiRun)?.get(g.rsiRound)
 }
 function sample(g,r){
   if(!g.rsiRound||!(r.time_us>0))return null
   let us=measured(g,r)
   if(demoPoint(r)){
     let seed=0
     for(const c of String(r.cid))seed=(seed*31+c.charCodeAt(0))>>>0
     us=r.time_us*(1-gains[g.rsiRound]*(.88+.12*Math.sin(seed*1.29+g.rsiRound*.7)))
   }
   if(!Number.isFinite(us)||us<=0)return null
   if(r.p.a5){
     const p=r.p.a5
     const v=MetricCoverage.complete(r.c,{...p,us},r.c.device,p.work?VOB.evaluate(p.work,r.c.device,us):{})
     return {time_us:us,mfu_pct:v.mfu,mbu_pct:v.mbu,rate:v.rate}
   }
   const work=Utilization.workload(r.c,r.p)
   const v=MetricCoverage.complete(r.c,{...r.p,npu:us},r.c.device,VOB.evaluate(work,r.c.device,us),work)
   return {time_us:us,mfu_pct:v.mfu,mbu_pct:v.mbu,rate:v.rate}
 }
 function button(g){
   const rounds=options.get(g.idx)?.rounds||[]
   if(rounds.length<2)return ''
   const playing=players.has(g)
   const action=playing?'暂停':g.rsiRound===rounds.at(-1)?'重播':g.rsiPaused?'继续':'播放'
   const icon=playing?'<path d="M4 3h3v12H4zM11 3h3v12h-3z"/>':'<path d="M4 2.5v13L15 9z"/>'
   const hint=playing?'暂停在当前轮次':'每 2 秒切换一次，播到第 '+rounds.at(-1)+' 轮后停止'
   return '<button type="button" class="rsiPlay" data-play="'+g.idx+'" aria-label="'+groupName(g)+' '+action+' RSI 轮次" title="'+hint+'" aria-pressed="'+playing+'"><svg viewBox="0 0 18 18" aria-hidden="true">'+icon+'</svg>'+action+'</button>'
 }
 function pause(g){
   if(!players.has(g))return
   clearInterval(players.get(g));players.delete(g)
   g.rsiPaused=g.rsiRound>0&&g.rsiRound!==options.get(g.idx)?.rounds.at(-1)
   const el=$('legend').querySelector('[data-play="'+g.idx+'"]')
   if(el&&groups[g.idx]===g)el.outerHTML=button(g)
 }
 function stopAll(){for(const g of players.keys())pause(g)}
 function select(g,round,control='rsi'){
   if(control!=='play')pause(g)
   g.rsiRound=round;g.rsiPaused=false;solitary=null
   for(const m of metrics)hidden.delete(g.idx+'-'+m.key+'-rsi')
   const scroll=$('legend').scrollTop
   render()
   $('legend').scrollTop=scroll
   $('legend').querySelector('[data-'+control+'="'+g.idx+'"]')?.focus({preventScroll:true})
 }
 function toggle(g){
   if(players.has(g)){pause(g);return}
   const rounds=options.get(g.idx).rounds
   if(rounds.length<2)return
   const start=!g.rsiRound||g.rsiRound===rounds.at(-1)?rounds[0]:g.rsiRound
   players.set(g,setInterval(()=>{
     if(groups[g.idx]!==g||!chosen.has(g.idx)||$('shell').hidden||document.hidden){pause(g);return}
     const list=options.get(g.idx).rounds
     const next=list.find(n=>n>g.rsiRound)
     if(!next){pause(g);return}
     g.rsiRound=next
     if(next===list.at(-1))pause(g)
     for(const r of g.list){
       const cell=$('r'+r.id)?.querySelector('.rsiCell')
       if(cell)fillCell(cell,g,r)
     }
     plot(true)
   },2000))
   select(g,start,'play')
 }
 function experimentName(g){
   return g.rsiRun==='linear-a5-kernel'?'Linear · 冻结版':esc(g.rsiRun)
 }
 function picker(g){
   const {runs=[],rounds=[]}=options.get(g.idx)||{}
   const emptyId='rsi-empty-'+g.idx
   const description=rounds.length?'':' aria-describedby="'+emptyId+'"'
   const control=rounds.length?button(groups[g.idx]):'<span id="'+emptyId+'" class="rsiEmpty">无迭代数据</span>'
   const opts=[0,...rounds].map(i=>'<option value="'+i+'" '+(g.rsiRound===i?'selected':'')+'>'+(i?'第 '+i+' 轮':'不展示')+'</option>').join('')
   const experiment=runs.length>1?'<select aria-label="RSI 实验" data-run="'+g.idx+'">'+runs.map(run=>'<option '+(run===g.rsiRun?'selected':'')+'>'+esc(run)+'</option>').join('')+'</select>':''
   return '<div class="rsiPlayer"><div class="rsiPicker"><span>RSI</span>'+experiment+'<select data-rsi="'+g.idx+'" aria-label="'+groupName(g)+' RSI 优化轮次"'+description+'>'+opts+'</select></div>'+control+'</div>'
 }
 function expand(s,j){
   const g=s.g,round=g.rsiRound
   if(!round||!colors[s.key])return [s]
   const points=s.points.map((p,i)=>({...p,breakLine:false,y:sample(g,g.list[i])?.[s.key]??null}))
   if(!points.some(p=>Number.isFinite(p.y)))return [s]
   const label=groupName(g)+' · RSI 第 '+round+' 轮（'+(mode==='demo'?'模拟':'实测 · '+experimentName(g))+'） · '+names[s.key]
   return [s,{...s,uid:s.uid+'-rsi',round,label,short:names[s.key],points,
     color:colors[s.key],dash:[[7,4],[3,3],[9,3,2,3]][j%3],shape:['diamond','square','triangle-up'][j%3]}]
 }
 function legend(g,lines,key){
   const base=lines.filter(s=>!s.round),extra=lines.filter(s=>s.round)
   const head='<div class="groupTitle"><b>'+groupName(g)+'</b> '+esc(g.title)+'<small>'+esc(g.c.dtype)+' · #'+esc(g.batch)+'</small></div>'
   const top='<div class="rsiRow">'+head+picker(g)+base.map(key).join('')+'</div>'
   const valid=mode==='real'&&g.rsiRound?g.list.filter(r=>Number.isFinite(measured(g,r))).length:0
   const badge=mode==='demo'?'<small>模拟数据</small>':'<small class="rsiReal">实测 · '+experimentName(g)+' · '+valid+'/'+g.list.length+' 点</small>'
   const comparison=g.rsiRound?'<div class="rsiRow rsiExtra"><span class="rsiCaption"><b aria-live="polite">RSI 第 '+g.rsiRound+' 轮</b> '+badge+'</span>'+extra.map(key).join('')+'</div>':''
   return '<div class="keyrow rsiGroup">'+top+comparison+'</div>'
 }
 function detail(s,r){
   if(!s.round)return ''
   const row=sample(s.g,r)
   return row?'<br>原始值 '+format(r[s.key],s.unit)+'　耗时加速比 '+(r.time_us/row.time_us).toFixed(2)+'×':''
 }
 function addCells(active){
   const table=$('samples')
   if(!active.some(g=>g.rsiRound))return
   const header=table.tHead.rows[0],th=document.createElement('th')
   th.textContent=mode==='demo'?'RSI 对比（模拟）':'RSI 对比（实测）'
   header.insertBefore(th,header.cells[6])
   let i=0
   for(const g of active)for(const r of g.list)fillCell(table.tBodies[0].rows[i++].insertCell(6),g,r)
 }
 function fillCell(cell,g,r){
   cell.className='rsiCell'
   const d=sample(g,r)
   if(!d){
     const status=measured(g,r)
     cell.textContent=g.rsiRound?'— '+(status==='failed'?'失败':status==='pending'?'待测':'缺测'):'—'
     return
   }
   cell.innerHTML=(mode==='real'?experimentName(g)+' · ':'')+'第 '+g.rsiRound+' 轮 · '+fmtNum(d.time_us)+' µs · '+(r.time_us/d.time_us).toFixed(2)+'×<small>MFU '+TimingReview.percent(d.mfu_pct,format(d.mfu_pct))+'　MBU '+TimingReview.percent(d.mbu_pct,format(d.mbu_pct))+'</small>'
 }
 return {init,linearTarget,hasData,refresh,expand,legend,detail,addCells,toggle,pause,stopAll,prune,select,get mode(){return mode}}
})()
