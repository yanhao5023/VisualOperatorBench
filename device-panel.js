// A device selects one set of records. Its metrics were computed at ingestion.
const DevicePanel=(()=>{
 const el=id=>document.getElementById(id)
 const number=n=>n.toLocaleString('en-US',{maximumFractionDigits:5})
 const {devices,defaultDevice}=VOB.config
 const picker=el('profileSelect')
 const theory=el('theorySelect')
 for(const [key,method] of Object.entries(VOB_MODELS))theory.add(new Option(method.label,key))
 theory.value=VOB.config.model
 const byDevice=new Map()
 for(const id of Object.keys(devices)){
  byDevice.set(id,{id,curves:[]})
  const title=devices[id].cube_cores?id+' · '+devices[id].cube_cores+' 核':id
  picker.add(new Option(id===defaultDevice&&Object.keys(devices).length>1?title+'（默认）':title,id))
 }
 for(const c of OP_CURVES_DATA)byDevice.get(c.device).curves.push(c)
 for(const c of LibraryCurves)byDevice.get(c.device)?.curves.push(c)
 let current
 function select(id){
  current=byDevice.get(id) || byDevice.get(defaultDevice)
  // Standalone worksheet GEMMs have no database row. Re-evaluate on model changes too.
  Utilization.apply(LibraryCurves.filter(c=>c.device===current.id&&c.shape.M&&c.shape.K&&c.shape.N))
  picker.value=current.id
  const hw=devices[current.id]
  const ref=hw.peak_ops_per_second_e12?.Vector?.[hw.vector_equivalent_dtype]
  const specs=current.id+' 显存带宽 '+number(hw.memory_bandwidth_gb_s)+' GB/s'+(ref?'，Vector 等效峰值 '+number(ref)+' TOPS':'')
  const provisional=VOB.config.model==='cannbench'&&hw.l2_bandwidth_note
  el('profileBadge').textContent=VOB.method.label+(provisional?' · L2 暂估':'')
  for(const node of document.querySelectorAll('[data-profile-summary]'))
   node.textContent=VOB.method.label+'。'+(VOB.method.description||'')+specs+'。'+(provisional?'L2 写带宽'+hw.l2_bandwidth_note+'。':'')
  const table=el('profileRows')
  table.replaceChildren()
  function row(key,value){
   const entry=table.insertRow()
   for(const name of [current.id,key,value])entry.insertCell().textContent=name
  }
  if(hw.soc)row('实测型号',[hw.soc,hw.revision].filter(Boolean).join(' · '))
  if(hw.cube_cores)row('计算核心',hw.cube_cores+' Cube · '+hw.vector_cores+' Vector')
  if(hw.nominal_mhz)row('额定频率',number(hw.nominal_mhz)+' MHz')
  if(hw.memory_gib)row('显存容量',number(hw.memory_gib)+' GiB')
  row('显存带宽',number(hw.memory_bandwidth_gb_s)+' GB/s')
  if(hw.l2_bandwidth_gb_s)row('L2 带宽',number(hw.l2_bandwidth_gb_s)+' GB/s'+(hw.l2_bandwidth_note?'（'+hw.l2_bandwidth_note+'）':''))
  if(hw.l2_capacity_bytes!=null)row('L2 容量',number(hw.l2_capacity_bytes/1024**2)+' MiB')
  for(const [name,value] of VOB.method.parameters?.(hw)||[])row(name,value)
  for(const [unit,peaks] of Object.entries(hw.peak_ops_per_second_e12||{}))
   for(const [type,rate] of Object.entries(peaks))
    row(unit+' · '+type,number(rate)+(/INT/.test(type)?' TOPS':' TFLOPS'))
  el('profileNote').textContent='当前仅展示 '+current.id+' 的数据，所有性能指标使用同一设备的参数。'
 }
 el('profileInfo').onclick=()=>el('profileDialog').showModal()
 const a5Device=VOB.config.assignments?.bySource?.[VOB.config.a5Source]
 select(new URLSearchParams(location.hash.slice(1)).has('a5')&&a5Device||new URLSearchParams(location.search).get('device'))
 return {select,get current(){return current}}
})()
