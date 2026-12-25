"use strict";

// Decode the wire tuples once. Rendering and range selection use named fields.
const PlotData=(()=>{
  const curves=[
    {key:"time_us",label:"实测耗时",unit:"µs",axis:"left",color:"#1a73e8"},
    {key:"mfu_pct",label:"MFU",unit:"%",axis:"right",color:"#9334e6"},
    {key:"mbu_pct",label:"MBU",unit:"%",axis:"right",color:"#1e8e3e"},
    {key:"mac_time_pct",label:"MAC 时间占比",unit:"%",axis:"right",color:"#e37400"},
    {key:"reference_us",label:"参考耗时",unit:"µs",axis:"left",color:"#d93025",reference:true},
    {key:"mfu_roofline_pct",label:"MFU Roofline",unit:"%",axis:"right",color:"#5f6368",dash:[3,3],scatterBaselineFor:"mfu_pct"},
  ];
  function restoredCurveKeys(keys,available){
    const selected=curves.filter(c=>keys.includes(c.key)&&(c.reference||available(c.key)));
    // A past view may contain only metrics subsequently retired for this operator.
    return new Set(keys.length&&!selected.length?["time_us"]:selected.map(c=>c.key));
  }
  function compareX(a,b){
    // Keep exact ordering of large integer work counts while accepting numeric metrics.
    if(typeof a==="string"&&typeof b==="string"&&/^\d+$/.test(a)&&/^\d+$/.test(b)){
      return a.length-b.length||(a<b?-1:a>b?1:0);
    }
    return Number(a)-Number(b);
  }
  function decode(data){
    const metric=data.point_metric;
    const point=([x,y,id,cid,bound=null,basis=0])=>({x,y,id,cid,bound,basis});
    const groups=data.groups.map(g=>{
      const curves=g.chart_metrics||data.chart_metrics||{};
      const byMetric=Object.fromEntries(Object.entries(curves).map(([k,v])=>[k,v.map(point)]));
      byMetric[metric]??=g.points.map(point);
      for(const points of Object.values(byMetric))points.sort((a,b)=>compareX(a.x,b.x)||a.id-b.id);
      return {device:g.device,seriesId:g.series_id,groupLabel:g.label,byMetric,points:byMetric[metric]};
    });
    const scenarios=new Map();
    for(const [name,ids] of Object.entries(data.scenario_groups||{})){
      for(const id of ids)scenarios.set(id,name);
    }
    const observations=data.readings?.map(([x,id,cid,values,bound,basis,pair,device])=>
      ({x,id,cid,values,bound,basis,pair,scenario:scenarios.get(id),device:device??data.sweep?.device}));
    if(observations){
      const byId=new Map(observations.map(r=>[r.id,r]));
      for(const {key} of curves){
        const i=Object.keys(data.metrics).indexOf(key);
        if(i<0)continue;
        for(const g of groups){
          if(g.byMetric[key])continue;
          g.byMetric[key]=g.points.map(p=>{
            const r=byId.get(p.id);
            return {...p,y:r?.values[i]??null,bound:key===data.reference_metric?r?.bound:null,basis:r?.basis};
          });
        }
      }
    }
    const groupIds=new Map(data.groups.filter(g=>g.label).map(g=>[JSON.stringify([g.device,g.label]),new Set(g.reading_ids)]));
    const {readings,chart_metrics,scenario_groups,...metadata}=data;
    return {...metadata,groups,groupIds,observations,levels:[...new Set(groups.flatMap(g=>g.points.map(p=>p.x)))].sort(compareX)};
  }
  function median(sorted){
    const middle=Math.floor(sorted.length/2);
    return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
  }
  // Rebuild sweep medians from matching observations, including repeated runs at one x.
  function durationSubset(full,min,max){
    if(min==null&&max==null)return full;
    const timeIndex=Object.keys(full.metrics).indexOf("time_us");
    const matches=t=>Number.isFinite(t)&&(min==null||t>=min)&&(max==null||t<=max);
    if(!full.observations){
      // Direct case links carry a single observation and its per-metric statistics.
      if(matches(full.stats.time_us?.[1]))return full;
      return {...full,observations:[],groups:[],levels:[]};
    }
    return observationSubset(full,full.observations.filter(r=>matches(r.values[timeIndex])));
  }
  function observationSubset(full,observations){
    const keys=Object.keys(full.metrics);
    const byId=new Map(observations.map(r=>[r.id,r])),byDevice=new Map();
    for(const r of observations){
      if(!byDevice.has(r.device))byDevice.set(r.device,[]);
      byDevice.get(r.device).push(r);
    }
    const groups=[];
    for(const g of full.groups){
      let byMetric;
      if(g.groupLabel||full.sweep||full.vector_pair){
        const ids=full.groupIds.get(JSON.stringify([g.device,g.groupLabel]));
        const members=ids?Array.from(ids,id=>byId.get(id)).filter(Boolean):byDevice.get(g.device)||[];
        const buckets=new Map();
        for(const r of members){
          const coord=JSON.stringify([r.x,r.pair]);
          if(!buckets.has(coord))buckets.set(coord,[]);
          buckets.get(coord).push(r);
        }
        byMetric=Object.fromEntries(Object.keys(g.byMetric).map(key=>[key,[]]));
        for(const records of buckets.values()){
          const refs=records.filter(r=>r.bound!=null);
          const basis=refs.length&&refs.every(r=>r.basis===refs[0].basis)?refs[0].basis:0;
          const bound=basis?median(refs.map(r=>r.bound).sort((a,b)=>a-b)):null;
          for(const key of Object.keys(byMetric)){
            const i=keys.indexOf(key),present=records.filter(r=>r.values[i]!=null);
            const y=present.length?median(present.map(r=>r.values[i]).sort((a,b)=>a-b)):null;
            const rep=present.length?present.reduce((a,b)=>Math.abs(b.values[i]-y)<Math.abs(a.values[i]-y)?b:a):records[0];
            byMetric[key].push({x:rep.x,id:rep.id,cid:rep.cid,y,bound:key==="time_us"?bound:null,basis:key==="time_us"?basis:0});
          }
        }
        for(const points of Object.values(byMetric))points.sort((a,b)=>compareX(a.x,b.x)||a.id-b.id);
      }else{
        byMetric=Object.fromEntries(Object.entries(g.byMetric).map(([key,points])=>[key,points.filter(p=>byId.has(p.id))]));
      }
      const points=byMetric[full.point_metric];
      if(points.length)groups.push({...g,byMetric,points});
    }
    return {...full,groups,observations,levels:[...new Set(observations.map(r=>r.x))].sort(compareX)};
  }
  function project(full,metric,count){
    const included=new Set(full.levels.slice(0,count));
    let groups=full.custom&&!full.compare_key?[]:full.groups.map(g=>({device:g.device,seriesId:g.seriesId,groupLabel:g.groupLabel,points:(g.byMetric[metric]||[]).filter(p=>included.has(p.x))}))
      .filter(g=>g.points.length);
    const keys=Object.keys(full.metrics),index=keys.indexOf(metric);
    let stats=full.stats,rows;
    if(full.observations){
      stats=Object.fromEntries(keys.map(k=>[k,[0,null,0,null]]));
      rows=[];
      for(const {values,...row} of full.observations){
        if(!included.has(row.x))continue;
        rows.push({...row,values,y:values[index],referenceUs:row.bound,bound:metric===full.reference_metric?row.bound:null});
        values.forEach((v,i)=>{
          if(v==null)return;
          const s=stats[keys[i]];
          s[0]++;s[1]=s[1]===null?v:Math.min(s[1],v);s[2]+=v;s[3]=s[3]===null?v:Math.max(s[3],v);
        });
      }
      for(const s of Object.values(stats))s[2]=s[0]?s[2]/s[0]:null;
    }else rows=groups.flatMap(g=>g.points.map(p=>({...p,device:g.device})));
    rows.sort((a,b)=>compareX(a.x,b.x)||a.id-b.id);
    if(full.custom&&!full.compare_key){
      const devices=new Map();
      for(const row of rows){
        if(!devices.has(row.device))devices.set(row.device,[]);
        devices.get(row.device).push(row);
      }
      groups=Array.from(devices,([device,points])=>({device,points}));
    }
    const overlay=[];
    for(const curve of curves)for(const group of full.groups){
      if(/H200/i.test(group.device)&&!["time_us","mfu_pct","mbu_pct","mfu_roofline_pct"].includes(curve.key))continue;
      if(!curve.reference && !(curve.key in full.metrics))continue;
      const values=group.byMetric[curve.reference?"time_us":curve.key]||[];
      const points=values.filter(p=>included.has(p.x));
      overlay.push({...curve,device:group.device,seriesId:group.seriesId,groupLabel:group.groupLabel,points});
    }
    return {...full,groups,rows,stats,overlay};
  }
  function horizontalScale(requested,levels){
    return requested==="log"&&levels.every(x=>Number(x)>0)?"log":"linear";
  }
  function deviceScatter(series,rows,metrics,activeMetric){
    const byDevice=new Map(),keys=Object.keys(metrics);
    for(const row of rows||[]){
      if(!byDevice.has(row.device))byDevice.set(row.device,[]);
      byDevice.get(row.device).push(row);
    }
    const result=new Map();
    for(const {groupLabel,seriesId,points,...style} of series){
      if(rows&&!byDevice.has(style.device))continue;
      const key=style.key||activeMetric,id=JSON.stringify([style.device,key]);
      if(!result.has(id)){
        const index=keys.indexOf(style.reference?"time_us":key);
        const observations=(byDevice.get(style.device)||[]).map(row=>({
          x:row.x,y:row.values[index],id:row.id,cid:row.cid,bound:row.referenceUs,basis:row.basis
        }));
        result.set(id,{...style,points:observations});
      }
      // Direct case links can carry chart points without an observations table.
      if(!rows)for(const point of points)result.get(id).points.push(point);
    }
    return Array.from(result.values());
  }
  function sampleReferenceCurve(points,model){
    if(model?.law!=="capped_power"||!(model.saturation_x>0)||!points.length)return [];
    let lo=Infinity,hi=0;
    for(const p of points){
      const x=Number(p.x);
      if(x>0){lo=Math.min(lo,x);hi=Math.max(hi,x)}
    }
    if(!hi)return [];
    const knee=model.saturation_x;
    const xs=new Set([lo,hi]);
    if(knee>lo&&knee<hi)xs.add(knee);
    const end=Math.min(hi,knee);
    if(end>lo)for(let i=1;i<96;i++)xs.add(lo*Math.pow(end/lo,i/96));
    return [...xs].sort((a,b)=>a-b).map(x=>({x,y:model.ceiling*Math.min(1,Math.pow(x/knee,model.exponent))}));
  }
  function workRoofline(template,points,model){
    if(!template||model?.law!=="capped_power"||!(model.exponent>0)||!(model.ceiling>0))return null;
    const samples=sampleReferenceCurve(points,model);
    if(!samples.length)return null;
    return {key:"ideal_mm",device:model.device||template.device,label:model.label,axis:template.axis,scatterBaselineFor:"mfu_pct",
      color:"#718095",dash:[8,4],modelLine:true,points:samples};
  }
  function scatterSeries(series,rows,metrics,axis){
    const baseline=curves.find(c=>c.scatterBaselineFor);
    const measured=baseline.scatterBaselineFor;
    const observations=series.filter(g=>g.key===measured);
    const references=series.filter(g=>g.key===baseline.key);
    if(!observations.length&&!references.length)return series;
    const result=series.filter(g=>g.key!==measured&&g.key!==baseline.key);
    const byX=new Map();
    function addLimit(p,device){
      if(!byX.has(device))byX.set(device,new Map());
      const limits=byX.get(device),old=limits.get(p.x);
      if(!old||(p.y!=null&&(old.y==null||p.y>old.y)))limits.set(p.x,{...p,device});
    }
    if(rows){
      const keys=Object.keys(metrics),m=keys.indexOf(measured),r=keys.indexOf(baseline.key);
      const devices=new Map();
      for(const row of rows){
        if(observations.length){
          if(!devices.has(row.device))devices.set(row.device,[]);
          devices.get(row.device).push({...row,y:row.values[m]??null});
        }
        if(axis!=="work"&&references.length)addLimit({...row,y:row.values[r]??null},row.device);
      }
      for(const [device,points] of devices){
        const template=observations.find(g=>g.device===device)??observations[0];
        result.push({...template,device,points});
      }
    }else{
      result.push(...observations);
      if(axis!=="work")for(const g of references)for(const p of g.points)addLimit(p,g.device);
    }
    if(references.length){
      for(const [device,limits] of byX){
        const template=references.find(g=>g.device===device)??references[0];
        result.push({...template,device,points:[...limits.values()].sort((a,b)=>compareX(a.x,b.x))});
      }
    }
    return result;
  }
  return {compareX,decode,durationSubset,observationSubset,project,horizontalScale,curves,restoredCurveKeys,deviceScatter,scatterSeries,workRoofline};
})();
