// Keep timing suspicions separate from peak-normalized estimates.
const TimingReview=(()=>{
 const flags=new WeakMap()
 function find(c,p,cid){
  if(flags.has(p))return flags.get(p)
  const key=p.a5?(c.key||c.auditKey)+':'+p.a5.id:'C'+cid
  const item=timingFlags[key]
  const hit=item&&item[0]===p.npu?item:null
  flags.set(p,hit)
  return hit
 }
 function reason(hit){
  return (hit[2]==='step'?'耗时阶跃':'疑似耗时异常')+' · 按规模折算后为前两个参考点较高值的 '+hit[1]+' 倍'
 }
 function timing(us,hit,formatter=fmtNum){
  const tag=hit?'<span class="timingFlag" title="'+reason(hit)+'">◆ '+(hit[2]==='step'?'耗时阶跃':'耗时异常待核')+'</span>':''
  return formatter(us)+tag
 }
 function percent(n,formatted){
  return n>100?'<span class="peakFlag" title="估算超过 100%，请核对工作量、峰值和计时范围">▲ '+formatted+'</span>':formatted
 }
 function status(rows){
  const box=$('timingReview')
  const bad=rows.filter(r=>r.timingFlag)
  const over=rows.filter(r=>r.mfu_pct>100||r.mbu_pct>100)
  const notes=[]
  const high=rows.filter(r=>r.time_us>=100000).length
  if(high)notes.push(high+' 个采样点耗时 ≥ 100 ms')
  if(bad.length)notes.push('◆ '+bad.length+' 处耗时跳变待核，保留原值并断开连线')
  if(over.length)notes.push('▲ '+over.length+' 个采样点利用率超过 100%，请核对估算口径')
  if(rows.some(r=>r.c.source==='汇总/FIA'&&r.p.util?.basis?.includes('右下因果估算')))
   notes.push('历史未记录掩码，按右下因果估算。悬停可对照完整矩形 MFU。')
  box.hidden=!notes.length
  box.textContent=notes.join('　')
  if(bad.length){
   const jump=document.createElement('button')
   jump.type='button';jump.className='hm-link'
   jump.textContent=bad.length>1?'逐个查看跳变点 ↓':'查看跳变点 ↓'
   let i=0
   jump.onclick=()=>{
    const row=$('r'+bad[i++%bad.length].id)
    if(!row)return
    $('samples').querySelector('.picked')?.classList.remove('picked')
    row.classList.add('picked');row.scrollIntoView({block:'center'})
   }
   box.append(jump)
  }
 }
 function hint(r){
  const notes=[]
  if(r.timingFlag)notes.push(reason(r.timingFlag))
  if(r.mfu_pct>100||r.mbu_pct>100)notes.push('利用率估算超过 100%，请核对工作量、峰值和计时范围')
  if(r.c.source==='汇总/FIA'&&r.p.util?.basis){
   notes.push(r.p.util.basis)
   if(r.p.util.basis.includes('右下因果估算')&&r.mfu_pct!=null){
    const {S_q:q,S_kv:k}=ShapeAxes.describe(r.c,r.p).d
    notes.push('完整矩形 MFU 对照值 '+format(r.mfu_pct*k/(k-(q-1)/2)))
   }
  }
  return notes.map(n=>'<br>'+esc(n)).join('')
 }
 return {find,reason,timing,percent,status,hint}
})()
