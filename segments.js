// Missing model names stay null in data. This label is for selectors only.
function modelLabel(row){return row.model_name||'未标注模型'}
function curvePart(c){
 if(c.op==='KDA 线性注意力'||c.op==='Qwen GatedDeltaNet'){
  if(/chunk/i.test(c.api))return 'Chunk · 分块计算';
  if(/recurrent/i.test(c.api))return 'Recurrent · 递归更新';
  return '其他实现';
 }
 if(c.op==='短卷积 Conv1d'&&/KDA/i.test(c.sub_scenario))return 'KDA 短卷积';
 if(c.op==='DeepSelect TopK'&&/sampler/i.test(c.sub_scenario))return 'Sampler · 采样';
 const p=/prefill/i.test(c.sub_scenario),d=/decode/i.test(c.sub_scenario);
 return p&&d?'混合标注':p?'Prefill · 预填充':d?'Decode · 解码':'其他场景';
}
