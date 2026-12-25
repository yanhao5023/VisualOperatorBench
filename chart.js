"use strict";
const PerformanceChart = (() => {
  const fallbackFont = '"Segoe UI Variable Text", "PingFang SC", "DengXian", "Microsoft YaHei UI", sans-serif';
  const activeFont = () => {
    try { return getComputedStyle(document.body).fontFamily || fallbackFont; }
    catch { return fallbackFont; }
  };

  function niceStep(range, count) {
    const raw=range/Math.max(1,count);
    const magnitude=10**Math.floor(Math.log10(raw));
    return [1,2,2.5,5,10].map(n=>n*magnitude)
      .reduce((best,step)=>Math.abs(step-raw)<Math.abs(best-raw)?step:best);
  }

  function verticalTicks(maximum, cap){
    const target=Math.min(maximum*1.04||1,cap);
    const step=niceStep(target,4);
    const steps=Math.max(1,Math.ceil(target/step));
    return Array.from({length:steps+1},(_,i)=>Math.min(i*step,cap));
  }
  // Fits use the original horizontal coordinate; logarithmic display affects only projection.
  function fitSegment(points,mode,amount) {
    // Repeats contribute one median per coordinate to the visual fit.
    const unique=[];
    for(let i=0;i<points.length;){
      const x=points[i][0],ys=[];
      while(i<points.length && points[i][0]===x)ys.push(points[i++][1]);
      ys.sort((a,b)=>a-b);
      const mid=Math.floor(ys.length/2);
      unique.push([x,ys.length%2?ys[mid]:(ys[mid-1]+ys[mid])/2]);
    }
    points=unique;
    const n=points.length;
    if(n<3)return [];
    const first=Number(points[0][0]),span=Number(points[n-1][0])-first;
    if(!(span>0))return [];
    const xs=points.map(p=>(Number(p[0])-first)/span), ys=points.map(p=>p[1]);
    function regression(x,from,to,radius){
      let wsum=0,xsum=0,ysum=0,xxsum=0,xysum=0;
      for(let j=from;j<=to;j++){
        const dx=xs[j]-x;
        const w=radius===null?1:Math.max(0,1-(Math.abs(dx)/radius)**3)**3;
        wsum+=w;xsum+=w*dx;ysum+=w*ys[j];xxsum+=w*dx*dx;xysum+=w*dx*ys[j];
      }
      const det=wsum*xxsum-xsum*xsum;
      return det>Number.EPSILON*wsum*xxsum?(ysum*xxsum-xsum*xysum)/det:ysum/wsum;
    }
    const asPoint=(x,y)=>[first+x*span,y];
    if(mode==="line"){
      const a=regression(0,0,n-1,null),b=regression(1,0,n-1,null);
      // Include intermediate samples so a straight model is projected correctly on a log axis.
      const line=[];
      for(let i=0;i<n-1;i++)for(let j=0;j<5;j++){
        const x=xs[i]+(xs[i+1]-xs[i])*j/5;line.push(asPoint(x,a+(b-a)*x));
      }
      line.push(asPoint(1,b));return line;
    }
    if(amount===0)return points.map(p=>[Number(p[0]),p[1]]);
    const fraction=amount/100,half=Math.min(n-1,Math.ceil(1+fraction*(n-2)));
    const smooth=xs.map((x,i)=>{
      const from=Math.max(0,i-half),to=Math.min(n-1,i+half);
      const radius=Math.max(x-xs[from],xs[to]-x)*(1+fraction);
      const estimate=regression(x,from,to,radius);
      return ys[i]+fraction*(estimate-ys[i]);
    });
    const slopes=xs.slice(1).map((x,i)=>(smooth[i+1]-smooth[i])/(x-xs[i]));
    // Limit tangents at turning points to avoid oscillations between observations.
    const tangents=xs.map((_,i)=>{
      if(i===0)return slopes[0];if(i===n-1)return slopes[n-2];
      const l=slopes[i-1],r=slopes[i];return l*r>0?Math.sign(l)*Math.min(Math.abs(l),Math.abs(r)):0;
    });
    const path=[];
    for(let i=0;i<n-1;i++){
      const step=xs[i+1]-xs[i];
      for(let j=0;j<5;j++){
        const t=j/5,u=1-t;
        path.push(asPoint(xs[i]+t*step,u*u*(1+2*t)*smooth[i]+t*t*(3-2*t)*smooth[i+1]+step*t*u*(u*tangents[i]-t*tangents[i+1])));
      }
    }
    path.push(asPoint(1,smooth[n-1]));return path;
  }

  // Keep plotted coordinates numeric and preserve the exact source text for drill-down.
  function axes(view){
    let lo=Infinity,hi=-Infinity;
    const sides={left:{high:0,mfu:false},right:{high:0,mfu:false}};
    for(const g of view.series){
      const side=sides[g.axis||"left"];
      side.mfu ||= ["mfu_pct","mfu_roofline_pct","ideal_mm"].includes(g.key);
      for(const p of g.points){
        const x=Number(p.x),y=g.reference?p.bound:p.y;
        if(Number.isFinite(x)&&Number.isFinite(y)){lo=Math.min(lo,x);hi=Math.max(hi,x)}
      }
    }
    if(lo===Infinity)return null;
    const log=view.xAxis.scale==="log"&&lo>0;
    const transform=log?Math.log10:Number, invert=log?v=>10**v:v=>v;
    const [start,end]=view.xAxis.range||[0,100];
    const base=transform(lo),span=transform(hi)-base;
    const lower=invert(base+span*start/100);
    const upper=end===Infinity?lower:Math.min(Number.MAX_VALUE,invert(base+span*end/100));
    const tol=Math.max(1,Math.abs(upper))*Number.EPSILON*8;
    const zoom=start>0||end<100;
    for(const g of view.series){
      const side=sides[g.axis||"left"];
      for(const p of g.points){
        if(zoom&&(Number(p.x)<lower-tol||Number(p.x)>upper+tol))continue;
        const value=g.reference?p.bound:p.y;
        if(Number.isFinite(value))side.high=Math.max(side.high,value);
      }
    }
    if(!zoom)sides.left.high=Math.max(sides.left.high,view.threshold||0);
    for(const side of Object.values(sides)){
      side.ticks=verticalTicks(side.high,Infinity);
      side.domain=[0,side.ticks.at(-1)];
    }
    if(view.rightAxis&&!zoom&&sides.right.high<=view.rightAxis.max){
      sides.right.ticks=view.rightAxis.ticks;
      sides.right.domain=[view.rightAxis.min,view.rightAxis.max];
    }
    // A single coordinate needs a non-degenerate screen domain.
    const domain=lower===upper?(log?[lower/1.1,upper*1.1]:[lower-0.5,upper+0.5]):[lower,upper];
    return {sides,domain,log,collapsed:end===Infinity,first:lo};
  }

  function plotRows(view,limits,width){
    const rows=[];
    // Use local spacing on the displayed axis: log-scaled tails can be
    // crowded even when the first samples are far apart.
    const project=limits.log?Math.log:Number;
    const [xmin,xmax]=limits.domain.map(project);
    const pxPerUnit=Math.max(1,width-100)/(xmax-xmin);
    const groups=[...view.series].sort((a,b)=>Number(!!a.highlighted)-Number(!!b.highlighted));
    groups.forEach((g,index)=>{
      const side=g.axis||"left", [low,high]=limits.sides[side].domain;
      const style={side,key:g.key,device:g.device,groupLabel:g.groupLabel,label:g.label,
        color:g.color||"#206bc4",bold:!!g.highlighted,dash:(g.dash||(g.reference?[6,4]:[])).join(",")};
      const line=view.chartType!=="scatter"||g.scatterBaselineFor||g.modelLine;
      const fit=line&&!g.modelLine&&view.chartType!=="scatter"&&["line","smooth"].includes(view.fit);
      let section=0,segment=[],previousBasis,previousPoint;
      const displayX=x=>limits.collapsed?limits.first:Number(x);
      function flush(){
        if(fit&&segment.length){
          for(const [x,y] of fitSegment(segment,view.fit,view.smooth)){
            rows.push({...style,role:"line",path:index+"-"+section,x:displayX(x),y,order:rows.length});
          }
        }
        section++;segment=[];
      }
      for(const p of g.points){
        const value=g.reference?p.bound:p.y,x=displayX(p.x);
        if(!Number.isFinite(value)||!Number.isFinite(x)){flush();continue}
        if(g.reference&&previousBasis!==p.basis)flush();
        previousBasis=p.basis;
        if(p.breakLine)flush();
        else if(fit)segment.push([p.x,value]);
        else if(line)rows.push({...style,role:"line",path:index+"-"+section,x,y:value,order:rows.length});
        if(!g.modelLine||g.points.length===1){
          const overflow=side==="right"?(value>high?"triangle-up":value<low?"triangle-down":"circle"):"circle";
          const over=(g.key==="mfu_pct"||g.key==="mbu_pct")&&value>100;
          const point={...style,warning:p.breakLine||over,role:"point",id:p.id,caseId:p.cid,exactX:String(p.x),x,dense:false,
            color:p.breakLine?"#ce3349":over?"#ad5500":p.pointColor||style.color,
            y:side==="right"?Math.min(high,Math.max(low,value)):value,value,shape:p.breakLine?"diamond":over?"triangle-up":overflow,
            selected:p.id!=null&&p.id===view.selected};
          if(previousPoint&&Math.abs(project(x)-project(previousPoint.x))*pxPerUnit<6){
            previousPoint.dense=point.dense=true;
          }
          rows.push(point);
          previousPoint=point;
        }
      }
      flush();
    });
    return rows;
  }

  function encoding(field,type="nominal"){return {field,type,scale:null,legend:null}}
  function axisLayer(side,view,limits,anyDimmed=false,standalone=false){
    const {domain,ticks}=limits.sides[side], right=side==="right";
    const axis={title:right?view.rightAxis.label:view.yAxis.label,orient:standalone?"left":side,values:ticks,grid:standalone||!right,
      labelExpr:right?"format(datum.value, '~g') + '%'":"format(datum.value, '~s')"};
    const y={field:"y",type:"quantitative",scale:{domain,nice:false,zero:false},axis};
    const dashKeys=[...new Set(view.series.map(g=>(g.dash||(g.reference?[6,4]:[])).join(",")))];
    const lineOpacity=anyDimmed?{condition:{test:"datum.bold",value:1},value:0.22}:{value:1};
    const scatter=view.chartType==="scatter";
    const pointOpacity=anyDimmed?{condition:[{test:"datum.selected",value:1},{test:"datum.bold",value:1}],value:0.26}
      :{condition:{test:"datum.dense && !datum.selected",value:scatter?0.85:0.65},value:1};
    const layers=[
      {transform:[{filter:"datum.role === 'line'"}],mark:{type:"line",clip:true},
        encoding:{detail:{field:"path",type:"nominal"},order:{field:"order",type:"quantitative"},
          opacity:lineOpacity,
          strokeWidth:{condition:{test:"datum.bold",value:2.6},value:1.4},
          strokeDash:{field:"dash",type:"nominal",legend:null,scale:{domain:dashKeys,range:dashKeys.map(k=>k?k.split(",").map(Number):[1,0])}}}},
      {transform:[{filter:"datum.role === 'point'"}],mark:{type:"point",filled:true,clip:view.clipPoints!==false,cursor:"pointer"},
        encoding:{shape:encoding("shape"),opacity:pointOpacity,
          // Symbol size is area. Transparent strokes keep a ~10 px hit
          // target without covering adjacent points or the underlying line.
          size:{condition:[{test:"datum.selected",value:49},{test:"datum.warning && datum.dense",value:12},{test:"datum.warning",value:36},{test:"datum.dense",value:scatter?9:4},
            {test:"datum.shape !== 'circle' || datum.bold",value:25}],value:16},
          stroke:{condition:{test:"datum.selected",value:"#0f172a"},value:"transparent"},
          strokeWidth:{condition:[{test:"datum.selected",value:1.5},{test:"datum.dense",value:scatter?7:8}],value:6}}}
    ];
    if(!right&&view.threshold!=null&&view.threshold<=domain[1]){
      layers.unshift({data:{values:[{y:view.threshold}]},mark:{type:"rule",color:"#dc2626",strokeDash:[6,4]},encoding:{y}});
    }
    // Keep color and x on the data layers: a threshold rule spans the plot width.
    for(const l of layers.filter(l=>l.transform))l.encoding={x:{field:"x",type:"quantitative",
      title:view.xAxis.label,
      axis:{format:"~s",grid:false,labelOverlap:true},
      scale:{type:limits.log?"log":"linear",domain:limits.domain,nice:false,...(limits.log?{}:{zero:false})}},
      color:encoding("color"),...l.encoding};
    return {data:{name:"plotRows"},transform:[{filter:{field:"side",equal:side}}],encoding:{y},layer:layers};
  }

  function prepareBottleneck(view,width,height){
    const pts=view.bottleneckPoints||[];
    if(!pts.length)return {empty:"当前范围没有同时包含理论计算与搬运耗时的观测"};
    let minR=0.25,maxR=4,maxEff=105;
    for(const p of pts){
      if(p.ratio>0){minR=Math.min(minR,p.ratio*0.7);maxR=Math.max(maxR,p.ratio*1.4)}
      if(p.eff>maxEff)maxEff=Math.min(160,Math.ceil(p.eff/10)*10+5);
    }
    const xScale={type:"log",domain:[minR,maxR],nice:false};
    const yScale={domain:[0,maxEff],nice:false};
    const zones=[
      {role:"zone",x1:minR,x2:Math.min(1,maxR),y1:0,y2:maxEff,zone:"memory"},
      {role:"zone",x1:Math.max(1,minR),x2:maxR,y1:0,y2:maxEff,zone:"compute"}
    ].filter(z=>z.x2>z.x1);
    const rows=[...zones,...pts.map(p=>({...p,role:"point",yPlot:Math.min(maxEff,p.eff)}))];
    const spec={
      width:Math.max(160,width),height:Math.max(200,height),
      autosize:{type:"fit",contains:"padding"},padding:10,background:"white",
      data:{name:"plotRows"},
      layer:[
        {transform:[{filter:"datum.role === 'zone' && datum.zone === 'memory'"}],
          mark:{type:"rect",color:"#f0fdfa",opacity:0.8},
          encoding:{x:{field:"x1",type:"quantitative",scale:xScale},x2:{field:"x2"},y:{field:"y1",type:"quantitative",scale:yScale},y2:{field:"y2"}}},
        {transform:[{filter:"datum.role === 'zone' && datum.zone === 'compute'"}],
          mark:{type:"rect",color:"#eef2ff",opacity:0.65},
          encoding:{x:{field:"x1",type:"quantitative",scale:xScale},x2:{field:"x2"},y:{field:"y1",type:"quantitative",scale:yScale},y2:{field:"y2"}}},
        {data:{values:[{x:1}]},mark:{type:"rule",color:"#475569",strokeDash:[5,4],strokeWidth:1.5},
          encoding:{x:{field:"x",type:"quantitative",scale:xScale}}},
        {data:{values:[{y:100}]},mark:{type:"rule",color:"#059669",strokeDash:[6,4],strokeWidth:1.4},
          encoding:{y:{field:"y",type:"quantitative",scale:yScale}}},
        {data:{values:[{y:50}]},mark:{type:"rule",color:"#cbd5e1",strokeDash:[3,3],strokeWidth:1},
          encoding:{y:{field:"y",type:"quantitative",scale:yScale}}},
        {transform:[{filter:"datum.role === 'point'"}],
          mark:{type:"point",filled:true,clip:true,cursor:"pointer",opacity:0.88},
          encoding:{
            x:{field:"ratio",type:"quantitative",scale:xScale,
              title:"计算 / 搬运耗时比（< 1 访存受限 · 1.0 拐点 · > 1 算力受限）",
              axis:{format:"~g",grid:false,labelOverlap:true}},
            y:{field:"yPlot",type:"quantitative",scale:yScale,
              title:"Roofline 达成率（理论下界 ÷ 实测耗时 %）",
              axis:{grid:true,labelExpr:"format(datum.value, '~g') + '%'"}},
            color:encoding("color"),
            size:{condition:{test:"datum.selected",value:140},value:64},
            stroke:{condition:{test:"datum.selected",value:"#0f172a"},value:"white"},
            strokeWidth:{condition:{test:"datum.selected",value:2.2},value:1}
          }}
      ],
      config:{view:{stroke:null},axis:{labelFont:activeFont(),titleFont:activeFont(),titleFontWeight:"normal",labelFontSize:12,titleFontSize:12.5,
        gridColor:"#f1f3f4",domainColor:"#dadce0",tickColor:"#dadce0",labelColor:"#5f6368",titleColor:"#202124",titlePadding:10}}
    };
    return {spec,rows};
  }

  function prepare(view,width,height){
    if(view.chartType==="speedup")return SpeedupChart.prepare(view,width,height);
    if(view.chartType==="bottleneck")return prepareBottleneck(view,width,height);
    const limits=axes(view);
    if(!limits)return {empty:view.emptyMessage||(view.series.length?"当前范围无有效观测":"请选择要显示的曲线")};
    let sides=["left","right"].filter(side=>view.series.some(g=>(g.axis||"left")===side));
    if(view.onlySide)sides=sides.filter(s=>s===view.onlySide);
    if(!sides.length)return {empty:view.emptyMessage||"当前范围无有效观测"};
    const hasBold=view.series.some(g=>g.highlighted), hasMuted=view.series.some(g=>!g.highlighted);
    const anyDimmed=hasBold&&hasMuted;
    const f=activeFont();
    const config={view:{stroke:null},axis:{labelFont:f,titleFont:f,titleFontWeight:"normal",labelFontSize:12,titleFontSize:12.5,
      gridColor:"#f1f3f4",domainColor:"#dadce0",tickColor:"#dadce0",labelColor:"#5f6368",titleColor:"#202124",titlePadding:10}};
    if(view.splitPanels&&sides.length===2){
      const innerW=Math.max(200,Math.floor(width-92));
      const panelH=Math.max(260,Math.round(height*0.62));
      const topPanel={...axisLayer("left",view,limits,anyDimmed,true),width:innerW,height:panelH};
      const botPanel={...axisLayer("right",view,limits,anyDimmed,true),width:innerW,height:panelH};
      const spec={background:"white",padding:{left:8,right:12,top:8,bottom:8},spacing:26,
        vconcat:[topPanel,botPanel],resolve:{scale:{x:"shared",y:"independent"}},config};
      return {spec,rows:plotRows(view,limits,innerW)};
    }
    const standalone=Boolean(view.onlySide);
    const spec={width:Math.max(140,width),height:Math.max(160,height),autosize:{type:"fit",contains:"padding"},
      padding:8,background:"white",layer:sides.map(side=>axisLayer(side,view,limits,anyDimmed,standalone)),resolve:{scale:{y:"independent"}},config};
    const viewState={
      log:limits.log,
      xDomain:limits.domain.slice(),
      yDomains:sides.map(s=>limits.sides[s].domain.slice()),
      yTicks:sides.map(s=>limits.sides[s].ticks.slice())
    };
    const structuralKey=JSON.stringify(spec,(k,v)=>(k==="domain"&&Array.isArray(v)&&v.length===2&&typeof v[0]==="number")||(k==="values"&&Array.isArray(v)&&typeof v[0]==="number")?null:v);
    return {spec,rows:plotRows(view,limits,width),viewState,structuralKey};
  }

  function hasLineOrArea(mark){
    if(!mark)return false;
    if(mark.type==="line"||mark.type==="area")return true;
    return mark.type==="group"&&Array.isArray(mark.marks)&&mark.marks.some(hasLineOrArea);
  }
  function modulateEncode(rule,revealExpr){
    if(!rule)return rule;
    const wrap=entry=>{
      if(!entry||typeof entry!=="object")return entry;
      if(typeof entry.value==="number"){
        const {value,...rest}=entry;
        return {...rest,signal:`growProgress >= 1 ? ${value} : (${value}) * (${revealExpr})`};
      }
      if(typeof entry.signal==="string"){
        return {...entry,signal:`growProgress >= 1 ? (${entry.signal}) : (${entry.signal}) * (${revealExpr})`};
      }
      return entry;
    };
    return Array.isArray(rule)?rule.map(wrap):wrap(rule);
  }
  function attachLineGrow(compiled){
    if(!compiled||!Array.isArray(compiled.marks)||!compiled.marks.some(hasLineOrArea))return false;
    compiled.signals=compiled.signals||[];
    if(!compiled.signals.some(s=>s.name==="growProgress")){
      compiled.signals.push({name:"growProgress",value:1});
    }
    compiled.marks=compiled.marks.map(mark=>{
      if(hasLineOrArea(mark)){
        return {
          type:"group",
          name:(mark.name||"series")+"_grow_clip",
          clip:true,
          interactive:false,
          encode:{
            update:{
              x:{value:0},
              y:{value:0},
              width:{signal:"growProgress >= 1 ? width : max(0, width * growProgress)"},
              height:{signal:"height"}
            }
          },
          marks:[mark]
        };
      }
      if(mark.type==="symbol"&&mark.encode?.update?.x?.scale&&mark.encode?.update?.x?.field){
        const xScale=mark.encode.update.x.scale, xField=mark.encode.update.x.field;
        const revealExpr=`clamp((growProgress * 1.08 - (scale('${xScale}', datum['${xField}']) / max(1, width))) / 0.08, 0, 1)`;
        const upd={...mark.encode.update};
        if(upd.size)upd.size=modulateEncode(upd.size,revealExpr);
        upd.opacity=upd.opacity
          ? modulateEncode(upd.opacity,revealExpr)
          : {signal:`growProgress >= 1 ? 1 : (${revealExpr})`};
        return {...mark,encode:{...mark.encode,update:upd}};
      }
      return mark;
    });
    return true;
  }

  function attachDynamicDomains(compiled){
    if(!compiled||!Array.isArray(compiled.scales))return null;
    compiled.signals=compiled.signals||[];
    const xBindings=[], yBindings=[], tickBindings=[];
    for(const s of compiled.scales){
      if(!s||!["linear","log"].includes(s.type)||!Array.isArray(s.domain)||s.domain.length!==2)continue;
      if(!s.domain.every(v=>typeof v==="number"&&Number.isFinite(v)))continue;
      const sigName="dom_"+s.name;
      const init=s.domain.slice();
      if(!compiled.signals.some(sig=>sig.name===sigName)){
        compiled.signals.push({name:sigName,value:init});
      }
      s.domain={signal:sigName};
      const entry={scaleName:s.name,signalName:sigName,type:s.type,init};
      if(s.name==="x")xBindings.push(entry);
      else yBindings.push(entry);
    }
    if(Array.isArray(compiled.axes)){
      let idx=0;
      for(const a of compiled.axes){
        if(!a||a.scale==="x"||!Array.isArray(a.values)||!a.values.length)continue;
        if(!a.values.every(v=>typeof v==="number"&&Number.isFinite(v)))continue;
        const sigName="ticks_"+(a.scale||"y")+"_"+(idx++);
        const init=a.values.slice();
        if(!compiled.signals.some(sig=>sig.name===sigName)){
          compiled.signals.push({name:sigName,value:init});
        }
        a.values={signal:sigName};
        tickBindings.push({scaleName:a.scale,signalName:sigName,init});
      }
    }
    if(!xBindings.length&&!yBindings.length)return null;
    return {x:xBindings[0]||null,ys:yBindings,ticks:tickBindings};
  }

  function create(spec,host,renderer="canvas",options={}){
    const compiled=vegaLite.compile(spec).spec;
    const growEnabled=Boolean(options?.grow&&!spec?.vconcat&&attachLineGrow(compiled));
    const domainBindings=!spec?.vconcat&&options?.dynamicDomains?attachDynamicDomains(compiled):null;
    const runtime=vega.parse(compiled);
    const view=new vega.View(runtime,{renderer}).initialize(host);
    view._hasLineGrow=growEnabled;
    view._domainBindings=domainBindings;
    if(domainBindings){
      view._liveDomains={
        x:domainBindings.x?domainBindings.x.init.slice():null,
        ys:domainBindings.ys.map(b=>b.init.slice())
      };
    }
    return view;
  }
  function update(runtime,rows){
    runtime.change("plotRows",vega.changeset().remove(()=>true).insert(rows)).run();
  }
  function interpDomain(from,to,t,isLog){
    if(isLog&&from[0]>0&&from[1]>0&&to[0]>0&&to[1]>0){
      const a0=Math.log10(from[0]), a1=Math.log10(from[1]);
      const b0=Math.log10(to[0]), b1=Math.log10(to[1]);
      return [10**(a0+(b0-a0)*t), 10**(a1+(b1-a1)*t)];
    }
    return [from[0]+(to[0]-from[0])*t, from[1]+(to[1]-from[1])*t];
  }
  function domainsEqual(a,b){
    if(!a||!b||a.length!==b.length)return false;
    return Math.abs(a[0]-b[0])<=1e-9*Math.max(1,Math.abs(a[0]),Math.abs(b[0]))&&
           Math.abs(a[1]-b[1])<=1e-9*Math.max(1,Math.abs(a[1]),Math.abs(b[1]));
  }
  function animateDomains(runtime,viewState,{duration=220}={}){
    const bindings=runtime?._domainBindings;
    if(!bindings||!viewState)return ()=>{};
    const live=runtime._liveDomains;
    // Update Y-axis tick values immediately so ticks remain clean during zoom.
    if(Array.isArray(viewState.yTicks)){
      bindings.ticks.forEach((tb,i)=>{
        const targetTicks=viewState.yTicks[i];
        if(Array.isArray(targetTicks)){
          try{runtime.signal(tb.signalName,targetTicks.slice())}catch{}
        }
      });
    }
    const startX=live.x?live.x.slice():null;
    const targetX=bindings.x&&viewState.xDomain?viewState.xDomain.slice():null;
    const startYs=live.ys.map(d=>d.slice());
    const targetYs=bindings.ys.map((b,i)=>(viewState.yDomains?.[i]||startYs[i]).slice());
    const xChanged=Boolean(startX&&targetX&&!domainsEqual(startX,targetX));
    const yChanged=bindings.ys.some((_,i)=>!domainsEqual(startYs[i],targetYs[i]));
    if(!xChanged&&!yChanged){
      try{runtime.run()}catch{}
      return ()=>{};
    }
    const reduced=typeof window!=="undefined"&&window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if(reduced||duration<=0){
      try{
        if(bindings.x&&targetX){runtime.signal(bindings.x.signalName,targetX);live.x=targetX.slice()}
        bindings.ys.forEach((b,i)=>{runtime.signal(b.signalName,targetYs[i]);live.ys[i]=targetYs[i].slice()});
        runtime.run();
      }catch{}
      return ()=>{};
    }
    let rafId=0, alive=true, startTime=0;
    const easeOut=t=>1-Math.pow(1-t,3);
    function step(now){
      if(!alive)return;
      if(!startTime)startTime=now;
      const t=Math.min(1,(now-startTime)/duration);
      const e=t>=1?1:easeOut(t);
      try{
        if(xChanged){
          const cur=t>=1?targetX.slice():interpDomain(startX,targetX,e,bindings.x.type==="log");
          runtime.signal(bindings.x.signalName,cur);
          live.x=cur;
        }
        bindings.ys.forEach((b,i)=>{
          const cur=t>=1?targetYs[i].slice():interpDomain(startYs[i],targetYs[i],e,b.type==="log");
          runtime.signal(b.signalName,cur);
          live.ys[i]=cur;
        });
        runtime.run();
      }catch{alive=false;return}
      if(t<1)rafId=requestAnimationFrame(step);
    }
    rafId=requestAnimationFrame(step);
    return ()=>{alive=false;if(rafId)cancelAnimationFrame(rafId)};
  }
  function animateGrow(runtime,{duration=680,delay=0}={}){
    if(!runtime||!runtime._hasLineGrow)return ()=>{};
    const reduced=typeof window!=="undefined"&&window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if(reduced||duration<=0){
      try{runtime.signal("growProgress",1).run()}catch{}
      return ()=>{};
    }
    let rafId=0, alive=true, startTime=0;
    const easeOut=t=>1-Math.pow(1-t,3.2);
    try{runtime.signal("growProgress",0).run()}catch{return ()=>{}}
    function step(now){
      if(!alive)return;
      if(!startTime)startTime=now+delay;
      if(now<startTime){rafId=requestAnimationFrame(step);return}
      const t=Math.min(1,(now-startTime)/duration);
      const progress=t>=1?1:easeOut(t);
      try{runtime.signal("growProgress",progress).run()}
      catch{alive=false;return}
      if(t<1)rafId=requestAnimationFrame(step);
    }
    rafId=requestAnimationFrame(step);
    return ()=>{alive=false;if(rafId)cancelAnimationFrame(rafId)};
  }
  async function savePNG(view,factor){
    const {spec,rows,empty}=prepare(view,1160,455);
    if(empty)throw Error(empty);
    const notes=(view.notes||[]).filter(Boolean).flatMap(s=>String(s).match(/.{1,84}/gu)||[]);
    const f=activeFont();
    spec.title={text:view.title,subtitle:[view.legend,...notes],anchor:"start",font:f,subtitleFont:f,
      fontSize:22,subtitleFontSize:14,subtitleLineHeight:20,offset:16};
    if(typeof spec.height==="number")spec.height+=notes.length*20;
    const runtime=create(spec);
    try{
      update(runtime,rows);
      const a=document.createElement("a");a.href=await runtime.toImageURL("png",factor);a.download=view.filename;a.click();
    }finally{runtime.finalize()}
  }
  return {prepare,create,update,animateGrow,animateDomains,savePNG};
})();
