'use strict'
// Every link is a pair from one series. A rule can have different pairs at different lengths.
const A5Scenes=(()=>{
 const distinct=items=>[...new Set(items)]
 const order=(a,b)=>a.localeCompare(b,'zh-CN')
 const models=(s,scene='',model='')=>distinct(s.links.filter(([m,c])=>(!scene||scene===c)&&(!model||model===m)).map(x=>x[0]))
 const partMatch=(s,part)=>part==='DSV'?s.part.startsWith('DSV'):s.part===part
 const phaseMatch=(s,phase)=>!phase||s.phase.split(' / ').includes(phase)
 // Legacy operators may contain several scenarios. Never infer associations from API or matrix shape.
 function legacy(rows,model=''){
  const result=new Set()
  for(const r of rows){
   if(model&&modelLabel(r)!==model)continue
   if(r.scene_name)result.add(Semantics.rowName(r))
  }
  return result
 }
 // Resolve exact pairs once per series. A shared measurement may belong
 // to different operations for different models. Keep the series key intact.
 function normalizeLinks(s){
  const pairs=new Map()
  for(const [model,label] of s.links){
   const scene=Semantics.sceneName(label,model,s.op)
   pairs.set(model+'\0'+scene,[model,scene])
  }
  return {...s,links:[...pairs.values()]}
 }
 function directory(stats,allParts=false){
  const rows=[]
  for(const s of stats){
   if(!allParts&&s.part!=='主清单')continue
   const owners=new Map()
   for(const pair of s.links){
    const scene=Semantics.linkedRow(pair[1],pair[0])
    if(!owners.has(scene))owners.set(scene,[])
    owners.get(scene).push(pair)
   }
   // A single timing with conflicting QKV labels is not proof of a pure
   // projection. Keep both labels for filtering, but count the timing once.
   if(owners.has(Semantics.projection)&&owners.has(Semantics.unclassified)){
    owners.get(Semantics.unclassified).push(...owners.get(Semantics.projection))
    owners.delete(Semantics.projection)
   }
   // Drop a non-sheet association only after resolving ambiguous QKV pairs.
   for(const name of owners.keys())if(!Semantics.listed(name))owners.delete(name)
   if(owners.size)rows.push({series:s,owners})
  }
  return rows
 }
 // The case browser uses worksheet names. Keep the exact raw links for
 // shape matching and never count a shared measurement twice in one row.
 function sheetStats(entries){
  return entries.map(({series,owners})=>{
   const links=[]
   for(const [name,pairs] of owners){
    for(const model of distinct(pairs.map(pair=>pair[0])))links.push([model,name])
   }
   return {...series,links}
  })
 }
 function group(stats,{part,model,scene,allowed,phase,dtype,scope,state,metric,query=''}){
  const scenes=new Map(),series=new Map()
  const q=query.toLowerCase()
  for(const s of stats){
   if(!partMatch(s,part)||!phaseMatch(s,phase)||dtype&&dtype!==s.dtype||scope&&scope!==s.scope)continue
   if(state==='rate'&&!metric(s)?.n||state==='gap'&&s.measured||state==='measured'&&!s.measured)continue
   const matches=!q||[s.rule,s.api,s.op,s.dtype,s.scope,s.branch,...Object.keys(s.gaps)].join(' ').toLowerCase().includes(q)
   for(const [m,c] of s.links){
    if(model&&model!==m||scene&&scene!==c||allowed&&!allowed.has(c))continue
    if(!matches&&![m,c].some(x=>x.toLowerCase().includes(q)))continue
    if(!scenes.has(c))scenes.set(c,{name:c,models:new Set(),rows:new Map()})
    const g=scenes.get(c)
    g.models.add(m)
    if(!g.rows.has(s.key))g.rows.set(s.key,{s,models:new Set()})
    g.rows.get(s.key).models.add(m)
    series.set(s.key,s)
   }
  }
  return {scenes:[...scenes.values()].sort((a,b)=>order(a.name,b.name)),series:[...series.values()]}
 }
 function counts(series){
  let times=0,gaps=0
  const rules=new Set()
  for(const s of series){times+=s.measured;gaps+=s.n-s.measured;rules.add(s.rule)}
  return {times,gaps,rules:rules.size}
 }
 return {normalizeLinks,directory,sheetStats,group,counts,models,legacy,partMatch,phaseMatch,distinct,order}
})()
