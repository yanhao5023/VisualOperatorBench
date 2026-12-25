// Reference ranges for a single call on the target model. These are not device limits.
window.OP_PHASE_CONFIG = {
  decodeMax: 768,
  prefillMax: 8192,
  tokenOps: [
    'QKV 投影','Attention 输出投影','V4.1 Q 上投影','V4.1 KV 下投影','V4.1 Attention 输出投影',
    'Indexer 投影','稠密 MLP gate/up','稠密 MLP down','MoE 共享专家','MoE 路由打分','V4.1 MoE 路由打分',
    'RMSNorm（非融合）','AddRMSNorm','SwiGLU 激活','RoPE 旋转位置编码','Partial RoPE','YaRN RoPE',
    'Token Embedding','KV Cache 写入','MoE Top-K 路由','V4.1 mHC prenorm'
  ]
}

