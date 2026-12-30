'use strict'
const $=id=>document.getElementById(id),base=location.protocol==='file:'?'http://80.48.37.140:18769/':'./';
$('home').href=base+'#a5';
const med=a=>{a.sort((a,b)=>a-b);return a.length?(a[a.length>>1]+a[(a.length-1)>>1])/2:NaN};
const pct=n=>isNaN(n)?'—':(n>0?'+':'')+n.toFixed(2)+'%';
const param=new URLSearchParams(location.search).get('case'),target=A5_LINEAR_DATA.filter(r=>r.case===param).pop();
let round=target?.round||10;
if(target){$('q').value=target.case;if(target.role==='blind')$('metric').value='outside'}
const group={train:'训练',guard:'保护',blind:'域外留出'};
function sceneMeta(r){
 return window.OperatorCatalog?OperatorCatalog.resolveCaseMeta({caseId:r.case,shape:{M:r.m,K:r.k,N:r.n}}):{model:'',operator:'Linear',scene:'Linear',phase:r.m<=768?'Decode':'Prefill'}
}
function wbHref(r,page){
 const m=sceneMeta(r),params=new URLSearchParams();
 params.set('case',r.case);
 params.set('model',m.model);
 params.set('op',m.operator);
 params.set('scene',m.scene);
 params.set('phase',m.phase);
 params.set('shape',`M=${r.m}, K=${r.k}, N=${r.n}`);
 params.set('dtype','BF16');
 params.set('nativeUs',r.native.toFixed(4));
 params.set('us',r.custom.toFixed(4));
 params.set('from','#a5='+r.case.split('-')[0]+'&case='+r.case);
 return page+'?'+params.toString();
}
function families(){
 const groups=new Set(A5_LINEAR_DATA.filter(r=>r.round===round&&(r.role==='blind')===($('metric').value==='outside')).map(r=>r.k+' × '+r.n))
 $('family').length=1
 for(const k of [...groups].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})))$('family').add(new Option(k,k))
}
function select(i){round=i;$('metric').value='gain';$('role').value='';$('q').value='';families();draw()}
A5_LINEAR_LABELS.forEach((name,j)=>{
 const btn=document.createElement('button');
 btn.innerHTML='第 '+(j+1)+' 批'+'<b>'+pct(med(A5_LINEAR_DATA.filter(r=>r.round===j+1&&r.role!=='blind').map(r=>r.gain)))+'</b>'+name;
 btn.onclick=()=>select(j+1);$('rounds').append(btn)
});
function draw(){
 [...$('rounds').children].forEach((b,j)=>b.classList.toggle('on',j+1===round));
 const outside=$('metric').value==='outside',host=$('metric').value==='host_gain',field=host?'host_gain':'gain';
 $('role').disabled=outside;
 const find=$('q').value.trim().toLowerCase().replace(/×/g,'x').replace(/\s+/g,'');
 const a=A5_LINEAR_DATA.filter(r=>{
  if(($('family').value&&$('family').value!==r.k+' × '+r.n)||r.round!==round)return false;
  if(outside?r.role!=='blind':(r.role==='blind'||($('role').value&&r.role!==$('role').value)))return false;
  if(!find)return true;
  const m=sceneMeta(r);
  return (/^t[0-9]+-m[0-9]+$/.test(find)?r.case.toLowerCase()===find:r.case.toLowerCase().includes(find))||
   [r.m,r.k,r.n].join('x').includes(find)||
   (m.model+' '+m.operator+' '+m.scene).toLowerCase().replace(/\s+/g,'').includes(find);
 }).sort((a,b)=>Number($('sort').value)*(a[field]-b[field]));
 const gains=a.map(r=>r[field]);
 $('stats').innerHTML=[['提速点数',gains.filter(g=>g>0).length+' / '+a.length],['降幅中位数',pct(med(gains))],['最差降幅',pct(gains[0])],['逐位一致',a.filter(r=>r.exact).length+' / '+a.length]].map(([k,v])=>'<div>'+k+'<b>'+v+'</b></div>').join('');
 $('context').textContent='第 '+round+' 批'+' · '+A5_LINEAR_LABELS[round-1]+'　'+(outside?'K=128、N=12288（Kimi-K3 · KDA F 域外留出），强制运行自研内核。':host?'含输入检查、分派、分配、ctypes 调用及同步。':'同频内核配对，未计入主机调用成本。点击右侧「流水 / 核内」可直接带入硬件工作台。');
 $('rows').innerHTML=a.map(r=>{
  const m=sceneMeta(r);
  return '<tr><td><a target="_blank" rel="noopener" href="'+base+'#a5='+r.case.split('-')[0]+'&case='+r.case+'">'+r.case+'</a></td><td style="text-align:left"><strong>'+m.model+'</strong> <small>· '+m.operator+'</small></td><td>'+group[r.role]+'</td><td>'+[r.m,r.k,r.n].join(' × ')+'</td><td>'+r[host?'host_native':'native'].toFixed(3)+'</td><td>'+r[host?'host_custom':'custom'].toFixed(3)+'</td><td class="'+(r[field]>0?'up':'down')+'">'+pct(r[field])+'</td><td>'+(r.exact?'是':'仅容差')+'</td><td><a href="'+wbHref(r,'pipeline-workbench.html')+'">流水 ↗</a> · <a href="'+wbHref(r,'core-workbench.html')+'">核内 ↗</a></td></tr>';
 }).join('')||'<tr><td colspan="9">没有匹配的实测点</td></tr>';
 document.querySelector('.box').scrollTop=0
}
$('metric').onchange=()=>{round=10;$('q').value='';$('role').value='';families();draw()};
$('family').onchange=$('role').onchange=$('sort').onchange=$('q').oninput=draw;$('reset').onclick=()=>{$('sort').value='1';select(10)};families();draw();
