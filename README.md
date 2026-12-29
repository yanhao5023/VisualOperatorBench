# VisualOperatorBench · 昇腾算子性能工作台（静态版）

本仓库托管 **昇腾算子性能工作台** 的 GitHub Pages 纯静态站点：

- **工作台主页**：https://yanhao5023.github.io/VisualOperatorBench/
- **Linear 内核实测页**：https://yanhao5023.github.io/VisualOperatorBench/a5-linear.html
- **硬件流水与架构对比工作台**：https://yanhao5023.github.io/VisualOperatorBench/npu-workbench.html

所有曲线投影、理论模型切换（MFU / MBU / 理论达成率）、总览热力图、A5 分片按需加载均在浏览器端完成；RSI 逐轮优化对比数据从静态文件 `data/rsi.json` 读取。

## 代码布局和加载方式

页面代码按职责放在 `src/` 下：

- `src/app/` 负责页面启动和运行时脚本加载
- `src/core/` 负责设备模型、工作量、利用率和指标计算
- `src/domain/` 负责算子语义、场景、曲线数据变换和 A5 领域映射
- `src/data/` 负责数据访问适配
- `src/ui/` 负责工作台、图表、A5、热力图、RSI 和计时复核界面
- `src/pages/` 保存独立页面控制器

浏览器首先加载 HTML、样式和 `src/app/loader.js`，页面骨架完成首次绘制后再并行加载曲线数据与基础脚本，最后启动工作台和热力图控制器。可发布数据统一放在 `data/` 下，生成的 shape 目录、计时标记和 Linear 页面数据也在该目录中。

---

## 协作者如何更新 RSI 数据

本仓库全量静态资源约 **322 MB**（主要为 `data/a5/` 下的 600+ 分片文件）。协作者更新 RSI 时**不需要下载全量文件**，使用稀疏检出（Sparse Checkout）只拉取 `data/rsi.json`、`README.md` 和校验脚本即可。

### 1. 首次稀疏检出（推荐，仅下载几十 KB）

```bash
git clone --filter=blob:none --no-checkout https://github.com/yanhao5023/VisualOperatorBench.git
cd VisualOperatorBench
git sparse-checkout init --no-cone
git sparse-checkout set /README.md /data/rsi.json /scripts/
git checkout main
```

之后每次更新前先拉取最新改动，避免覆盖他人刚提交的实验：

```bash
git pull --rebase origin main
```

### 2. 编辑 `data/rsi.json`

在 `rounds` 数组中追加或更新自己的实验轮次，**保留原有其他实验（如 `linear-a5-kernel`）不要删除**。详细字段与 `record_id` 规范见下文。

### 3. 本地校验并自动刷新 `version`

修改完成后，任选 **Node.js** 或 **Python 3** 运行校验脚本（`--update-version` 会自动重算 `version` 字段）：

```bash
# Node.js（推荐，零依赖）
node scripts/validate_rsi.mjs data/rsi.json --update-version

# 或 Python 3（零依赖）
python3 scripts/validate_rsi.py data/rsi.json --update-version
```

> 如果你是完整检出整个仓库，还可以追加 `--check-ids`，脚本会逐一核对每个 `record_id` 是否真实存在于 `data/a5/` 或 `data/curves.js` 中，防止拼写错误。

### 4. 提交并推送

```bash
git add data/rsi.json
git commit -m "Update RSI: <实验名> round <轮次>"
git push origin main
```

推送到 `main` 后，GitHub Pages 通常会在 **30–50 秒内**自动重新部署生效。

---

## `data/rsi.json` 字段规范

前端 `rsi-overlay.js` 会严格校验 `data/rsi.json`，任何语法错误或必填字段缺失都会导致页面无法加载 RSI 叠加层。

### 顶层结构

```json
{
  "mode": "real",
  "version": "b2f789489bdfb3594ecc",
  "errors": [],
  "baseline": "105e180f7a618ddfe575fb81753d56a0cf0ba5cd518d7a24873aa8726d76e64e",
  "rounds": [
    [
      "my-exp-run-01",
      1,
      {
        "T0458-M14": 3.42,
        "T0458-M16": 3.51,
        "T0458-M30": "pending",
        "T0458-M32": "failed"
      }
    ],
    [
      "my-exp-run-01",
      2,
      {
        "T0458-M14": 3.18,
        "T0458-M16": 3.25
      }
    ]
  ]
}
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mode` | `string` | 是 | 固定填 `"real"`（实测模式） |
| `version` | `string` | 是 | 非空版本标识字符串，每次更新数据必须变化；建议用校验脚本 `--update-version` 自动生成 |
| `errors` | `string[]` | 是 | 顶部错误提示列表，无异常时固定填 `[]` |
| `baseline` | `string` | 否 | 对应的基线快照签名，保留原值即可 |
| `rounds` | `Array` | 是 | 逐轮结果数组，每项为三元组 `[run_id, round_number, points]` |

### `rounds` 三元组说明

每条记录格式为 `[run_id, round_number, points]`：

1. **`run_id`（`string`）**：实验名称，非空字符串（建议使用字母、数字、连字符或下划线，如 `qkv-opt-v2`）。
   - 同一曲线存在多个实验时，界面会自动出现实验下拉框供切换。
   - 同一实验若有多个轮次（`>= 2` 轮），界面会自动显示「播放」按钮，按轮次递增顺序每 2 秒自动播放。
2. **`round_number`（`integer`）**：轮次编号，必须是 `>= 1` 的正整数（允许跳轮，例如只有第 1、3 轮）。
3. **`points`（`object`）**：`{ "<record_id>": <value> }` 映射表。
   - **实测成功**：填大于 `0` 的有限浮点数，单位为 **微秒（µs）**（严禁 `NaN` / `Infinity` / `<= 0`）。
   - **待测 / 失败**：可填字符串 `"pending"`（页面明细显示 `— 待测`）或 `"failed"`（页面明细显示 `— 失败`），或直接省略该点（显示 `— 缺测`）。未测/失败点在曲线上断开，不插值、不回填基线。
   - 同一 `(run_id, round_number)` 可以拆成多条三元组写入 `rounds`（例如按不同序列分条），但同一个 `(run_id, round_number, record_id)` 不可重复出现。

### 页面自动计算规则

写入 `data/rsi.json` 只需要提供优化后的实测耗时（µs），页面会基于原始基线的工作量自动完成其余计算，且**不会修改原始基线数据**：

- **耗时加速比**：`原始耗时 ÷ 优化后耗时`
- **MFU / MBU / 理论达成率**：使用原始采样点的工作量与硬件参数，结合优化后耗时通过浏览器端建模引擎自动重算

---

## `record_id` 对照规则

`points` 中的 key（`record_id`）必须与工作台页面的采样点 ID 精确一致，否则页面无法匹配到曲线上。

### 1. A5 实测曲线（`950DT_9572`）

- **格式**：`<规则号>-<用例后缀>`，例如 `T0458-M14`、`T0562-M96`。
- **如何查找**：
  1. 在工作台页面打开对应算子详情，悬停采样点或查看底部「采样明细」表中的用例编号；
  2. 点击某个采样点后查看浏览器地址栏中的 `case=...` 参数（如 `#...&case=T0458-M14`）；
  3. 查看仓库内对应分片文件 `data/a5/<规则号>.txt` 中各序列下 `points[*].id`。

### 2. 历史实测曲线

- **格式**：`<curve_id>:<rawIndex>`，其中 `rawIndex` 为该曲线的原始点索引（从 `0` 开始），例如 `16230:0`、`1315:4`。
- **注意**：不要使用排序后的表格行号或单独的 `M` 值作为 `record_id`。
- **如何查找**：
  1. 在工作台页面点击目标采样点，查看浏览器地址栏中的 `case=...`（URL 解码后即为 `1315:4` 这类形式）；
  2. 查看仓库内 `data/curves.js` 中对应 `curve_id` 下各点的 `rawIndex`（若点对象无 `rawIndex` 字段，则取其在 `points` 数组中的 0-based 下标）。

---

## 从内网服务器同步或全量重建（维护者参考）

### 仅同步服务器最新 RSI 快照

当内网服务器（`80.48.37.140`）上的 `vob-rsi-reader` 生成了新的 `/home/s30083169/web-op-workbench/rsi_state/index.json` 时，可直接拉取并覆盖 `data/rsi.json`：

```bash
scp root@80.48.37.140:/home/s30083169/web-op-workbench/rsi_state/index.json ./data/rsi.json
node scripts/validate_rsi.mjs data/rsi.json
git add data/rsi.json
git commit -m "Sync RSI snapshot from server"
git push origin main
```

### 全量重新导出静态站点

当上游仓库 `VisualOperatorBench`（分支 `feat/github-pages-static`）的前端页面或算子数据更新时，在服务器上执行：

```bash
python3 tools/export_static.py --output /tmp/vob-gh-pages
```

将 `/tmp/vob-gh-pages` 覆盖到本仓库根目录（注意保留本仓库的 `README.md` 和 `scripts/`），运行校验后推送至 `main` 即可。

## RSI Shape provenance

The RSI MatMulV3 snapshot is being mapped to the upstream VisualOperatorBench source. See [Shape provenance and mapping](docs/rsi-shape-provenance.md) and [mapping policy](docs/rsi-shape-mapping.md). Existing RSI records remain unchanged until a row-level mapping is reviewed and frozen.

## RSI MatMulV3 workbench integration

`data/matmul-rsi.json` is the first operator-level integration. It contains the 11-round MatMulV3 optimization summary and the exact/ambiguous source mapping candidates that can be derived from the current VisualOperatorBench A5 shards. `src/pages/npu-workbench.js` loads the file into the existing hardware summary drawer under `RSI MatMulV3`.

The integration deliberately keeps two measurements separate. VisualOperatorBench `points[*].us` is an end-to-end scenario time. RSI MatMulV3 timings are isolated operator measurements. The workbench displays the latter only when an exact occurrence mapping and an operator measurement are available. Unmapped or ambiguous rows remain in the JSON provenance section and are not presented as precise operator timing.

Rebuild the mapping with the frozen RSI snapshot using the helper below.

```bash
python3 scripts/build_matmul_rsi_mapping.py \
  --repository . \
  --shapes /path/to/operator-rsi/tasks/a5-linear-78703/shapes.csv \
  --operator-csv /path/to/operator-rsi/dist/mat_mul_v3/performance/10.01.tail_stream.l2.csv \
  --output data/matmul-rsi.json
```
