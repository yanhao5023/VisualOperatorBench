'use strict'
// Reuse measurements across scenario links. Deduplicate by original point in the grand total.
const A5Heat=(()=>{
 const source='A5 实测'
 let index,packed,loadError=''
 const ready=()=>!!index&&DevicePanel.current.id===index.device
 let started=false
 async function start(){
  if(!A5.onDevice()||started)return
  started=true
  try{
   const [meta,rows]=await Promise.all([A5.ensure(),A5.read('heat')])
   for(const [key,series] of Object.entries(rows)){
    if(!meta.rawByKey.has(key)||series.rows.length>meta.rawByKey.get(key).measured)throw Error('A5 索引和采样不一致')
   }
   packed=rows;index=meta
   if(A5.onDevice())includeA5Directory()
  }catch(e){loadError='A5 加载失败，请刷新重试'}
  if(A5.onDevice())initHeat()
 }
 const status=()=>!A5.onDevice()?'':ready()?'':loadError||'正在加载 A5 采样…'
 function estimate(item,v){
  const [id,us]=v,[ops,read,write]=[v[11],v[12],v[13]]
  const w=A5Model.fromTotals(item.unit,ops,read,write,'A5 · '+id,item.precision)
  const metrics=VOB.evaluate(w,index.device,us)
  return MetricCoverage.complete(item,{us},index.device,metrics,w)
 }
 function add(entry,dimMax,models,types){
  if(!ready())return
  for(const {series:s,owners} of index.directory){
   if(!types.has(s.dtype))continue
   for(const pairs of owners.values())for(const [model] of pairs)models.add(model)
   const item=packed[s.key]
   const values=[]
   for(const v of item?.rows||[]){
    const e=estimate(item,v)
    if(e.rate==null)continue
    const [,us,M,K,N,B,q,L,matrixM,routed,pages,ops,read,write,elements]=v
    const category=VOB.method.category({vector:e.vector?{computeUs:e.computeUs}:null,modelDetails:e.details})
    const d={M,K,N,B,q,L,matrixM,routed,pages,S_q:q,S_kv:L}
    for(const [k,n] of Object.entries(d))if(n>0)dimMax.set(k,Math.max(dimMax.get(k)||0,n))
    values.push({c:null,M,K,N,B,q,L,matrixM,routed,pages,S_q:q,S_kv:L,m:elements||M,计算量:ops,搬运量:read+write,元素数:elements,rate:e.rate,category,v})
   }
   for(const [op,links] of owners){
    const c={...s,op,scene_name:op,links,curve_id:s.key,model_name:A5Scenes.models({links}).join('、'),source,sub_scenario:s.phase,card_title:s.rule+' · '+s.scope,
     cat:sceneDirectory.category(op)}
    const cell=entry(c)
    ;(cell.refs??=[]).push(c)
    for(const p of values){if(!p.c){p.c=c;cell.points.push(p)}else cell.points.push({...p,c})}
   }
  }
 }
 function links(refs,model){return refs.flatMap(c=>c.links.filter(x=>!model||x[0]===model))}
 function target(refs,model,dtype,op){
  const pairs=links(refs,model)
  const models=A5Scenes.distinct(pairs.map(x=>x[0]))
  return {from:op,scene:op,model:model||models.length===1&&models[0]||'',dtype}
 }
 function sample(s,model){
  const c=s.c,v=s.v,e=estimate(packed[c.key],v)
  const names=links([c],model)
  const dims=['M','K','N','B','q','L','矩阵 M','路由行数','分页数'].flatMap((k,i)=>v[i+2]&&!(i===6&&v[8]===v[2])?[k+'='+v[i+2]]:[])
  return {models:A5Scenes.distinct(names.map(([m])=>m)),dims:dims.join(' · '),e}
 }
 return {start,ready,status,add,source,target,sample}
})()
