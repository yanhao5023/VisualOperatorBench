// Presentation only. Do not attach inferred phases to data or use them in rate calculations.
const PhaseBands=(()=>{
 const {decodeMax:low,prefillMax:high,tokenOps}=window.OP_PHASE_CONFIG
 const allowed=new Set(tokenOps),fmt=n=>n.toLocaleString('en-US')
 const phases=[
  {name:'Decode',ink:'#087260',fill:'#def5ec',line:'#27a28a',range:'M ≤ '+fmt(low)},
  {name:'Prefill',ink:'#2459a6',fill:'#e6efff',line:'#568bea',range:fmt(low+1)+'–'+fmt(high)},
  {name:'拓展测试',ink:'#a34b0a',fill:'#ffedd9',line:'#ed9138',range:'M > '+fmt(high)}
 ]
 const m=(c,p)=>p.tokenM??(c.x_label==='M'?p.x:null)
 const cache=new WeakMap()
 function kind(c){
  if(cache.has(c))return cache.get(c)
  const t=c.sub_scenario||''
  const decode=/decode/i.test(t),prefill=/prefill/i.test(t)
  let mode=null
  if(decode!==prefill)mode=decode?0:1
  else if(!decode&&allowed.has(c.op)&&c.points.length&&c.points.every(p=>m(c,p)>0)&&
    !/(?:vis_attn|vis_wqkv|vision|visual|vit_|image|wan-?2|diffusion|video|audio|dit[ _-]|视觉|图像|多模态|分组输出投影)/i.test([c.model_name,t,c.card_title].join(' ')))mode='m'
  cache.set(c,mode)
  return mode
 }
 const phase=n=>n<=low?0:n<=high?1:2
 function describe(c,p){
  const mode=kind(c)
  if(mode===null)return ''
  if(mode!=='m')return phases[mode].name
  const n=m(c,p),i=phase(n)
  return phases[i].name+(i===2?'':' 参考')+' · M = '+fmt(n)
 }
 function legend(curves){
  const modes=new Set(curves.map(kind)),estimate=modes.has('m')
  if(!estimate&&!modes.has(0)&&!modes.has(1))return ''
  const chips=phases.map((p,i)=>estimate||modes.has(i)?'<span style="--phase:'+p.line+'"><i></i>'+p.name+(estimate?' '+p.range:'')+'</span>':'').join('')
  return '<div class="phase-key">'+chips+'<details><summary>场景说明</summary><div>优先使用已标注的运行阶段。没有标签时，仅对按 token 行数计算的算子按 M 粗分。未着色表示依据不足。<br>以 QKV 为例，M 是这次投影处理的行数。MTP5 满额验证时，128 条请求约对应 768 行。图中每个 M 只用一种底色，实际阶段取决于调度。<br>橙色的拓展测试区表示单次处理的行数较多。128K 上下文可以分多步处理，单次 M 不一定达到 128K。底色不影响达成率。</div></details></div>'
 }
 // Share exact boundaries between filled bands and the invisible hover regions.
 function layout(c,xPos,left,right){
  const mode=kind(c),pts=c.points,bands=[]
  const xs=pts.map(p=>xPos(p.x))
  const hits=xs.map((x,j)=>[j?(xs[j-1]+x)/2:left,j+1<xs.length?(x+xs[j+1])/2:right])
  if(mode===null)return {bands,hits}
  if(mode!=='m')return {bands:[[left,right,mode]],hits}
  let begin=left
  for(let j=1;j<pts.length;j++){
   const a=pts[j-1],b=pts[j],u=m(c,a),v=m(c,b)
   if(phase(u)===phase(v))continue
   // These axes are affine in M for a fixed shape. Interpolate before log scaling.
   // If a sweep skips a phase, its unsampled band must not show a neighbouring tooltip.
   for(const k of [low,high]){
    if(u>k||v<=k)continue
    const boundary=xPos(a.x+(b.x-a.x)*(k+0.5-u)/(v-u))
    bands.push([begin,boundary,phase(k)])
    if(phase(k)===phase(u))hits[j-1][1]=boundary
    hits[j][0]=begin=boundary
   }
  }
  bands.push([begin,right,phase(m(c,pts.at(-1)))])
  return {bands,hits}
 }
 function paint(c,xPos,left,right,top,height,regions=layout(c,xPos,left,right)){
  const {bands}=regions,mode=kind(c)
  if(!bands.length)return ''
  const tag=mode==='m'?'参考':'原始场景'
  let out='<g class="phase-bands" pointer-events="none">'
  for(const [a,b,i] of bands){
   const p=phases[i],w=b-a,label=i===2?p.name:p.name+' · '+tag
   const text=w>(mode==='m'?92:120)?label:w>54?p.name:''
   out+='<rect shape-rendering="crispEdges" class="phase-fill" data-phase="'+p.name+'" x="'+a+'" y="'+top+'" width="'+w+'" height="'+height+'" fill="'+p.fill+'"/>'
   out+='<rect shape-rendering="crispEdges" x="'+a+'" y="'+(top-3)+'" width="'+w+'" height="3" fill="'+p.line+'"/>'
   if(text)out+='<text x="'+((a+b)/2)+'" y="'+(top-9)+'" fill="'+p.ink+'" font-size="11.5" font-weight="600" text-anchor="middle">'+text+'</text>'
  }
  return out+'</g>'
 }
 return {kind,describe,legend,layout,paint,scene(c,p){const k=kind(c);return k==null?'':phases[k==='m'?phase(m(c,p)):k].name}}
})()


