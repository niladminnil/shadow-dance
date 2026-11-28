# OSSA 骨匠 — 对标核查与缺陷修复报告

日期：2026-11-22　范围：`.` 全仓（核心/渲染/编辑器状态/导入导出/无头/MCP/内置 AI）
方法：静态审读 + 无头实例出帧 + 真实工程语料回归（不占用桌面鼠标）

## 0. 结论

- **数据层已经很硬**：12 个真实工程字段级往返，3.8.75 全 0 差异；导 4.2.0 只差 `skeleton.spine` 版本号。
- **短板在“工程化”而不是“理解 Spine”**：图集打包、运行时 SDK、4.x 新特性、动画混合状态机。
- 本轮定位并修复 **15 个缺陷**，其中 5 个属于“功能看起来能用、实际静默错误”（裁剪栈、PSD 换皮拖入、删骨骼、bone.delete 假成功、内置 AI 工具定义）。
- 把“无头 + MCP”从文档口号落成了可跑的实现：`mcp/ossa-mcp.mjs`（26 个工具，自动起实例），并补了 `--allow` 让无头实例能读工程目录外的素材库。
- 回归证据：核心回归 8/8、MCP 自检通过、60 个真实工程 0 NaN、裁剪修复前后像素哈希可对比、aisha 基线像素哈希不变。

## 1. 与主流工具的功能差距

图例：✅ 有且可用　⚠️ 部分/近似　❌ 无

| 维度 | OSSA | Spine | Spriter | Animate |
|---|---|---|---|---|
| 骨骼 / 插槽 / 皮肤 | ✅ 多皮肤、绘制顺序、混合模式 | ✅ | ⚠️ 无皮肤概念 | ⚠️ 图层父子 |
| 网格与蒙皮 | ✅ 加权网格、FFD、权重刷、自动权重/平滑/镜像、轮廓建网 | ✅ 更成熟（权重拆分、影响上限、顶点锁定） | ❌ 无网格 | ⚠️ 骨骼工具较浅 |
| 约束 | ⚠️ IK（1/2 骨）、变换、路径（闭合精确/开放近似） | ✅ + 物理约束、路径更完整 | ❌ | ⚠️ IK 基础 |
| 时间轴 / 曲线 | ✅ 读写 3.8/4.x、贝塞尔/阶梯、摄影表、曲线图 | ✅ 逐通道曲线、预设库、洋葱皮 | ⚠️ 基础 | ✅ 帧/形状/运动补间、缓动预设 |
| 动画混合与状态机 | ❌ 仅预览叠层；mix 模式/事件回调未做 | ✅ AnimationState | ⚠️ 简单 | ⚠️ 时间轴为主 |
| 裁剪 / 双色染色 | ⚠️ 裁剪已可用；双色只插值、渲染未做 dark 相乘 | ✅ | ❌ | ⚠️ 遮罩 |
| 图集打包 | ❌ 无打包器，独立图片一图一页 | ✅ TexturePacker（旋转/trim/多页/POT） | ⚠️ 基础 | ✅ 精灵表 |
| 运行时 | ❌ 只出数据，无各引擎 SDK | ✅ 官方 20+ runtime | ⚠️ 第三方插件 | ✅ HTML5/WebGL 直接发布 |
| 矢量 / 逐帧素材 | ⚠️ SVG/AI/PDF 路径、PSD 分层、FLA(XFL)、GIF | ⚠️ 需外部出图 | ⚠️ 需外部出图 | ✅ 原生矢量绘制、逐帧、声音 |
| 音频 / 事件 | ⚠️ 事件数据可读写，无音频 | ✅ 事件+音轨 | ⚠️ | ✅ 音轨同步 |
| 自动化 / AI | ✅ 无头 HTTP + **MCP** + 内置 Agent + 像素哈希 | ⚠️ CLI 导出为主 | ⚠️ | ⚠️ 脚本/发布 |
| 协作 / 生态 / 成熟度 | ⚠️ 单人本地工程、文档自洽 | ✅ 10+ 年生态 | ⚠️ | ✅ 生态成熟 |

**差距定级**

- **P0（影响直接交付）**：图集打包器缺失 → 分层 PNG/PSD 工程导出后在引擎里页数爆炸；各引擎 runtime 缺失 → 只能给数据，接入要自己写。
- **P1（影响专业制作）**：4.x `physics / sequence / modifiers` 未支持；AnimationState mix 模式与事件回调；双色染色渲染；网格权重工程化工具（影响上限/拆分/锁定）。
- **P2（体验）**：洋葱皮、曲线预设、音频预览、APNG/WebP、`skel` 二进制导出；FLA 仅 XFL、SWF 结构、CDR 矢量、PDF 文字/Form XObject。

对 Spriter：技术上 OSSA 全面超出（网格、IK、皮肤、混合模式 Spriter 都没有）；Spriter 的优势只剩“对象式动画足够简单”和 SCML 生态，而 OSSA 已双向兼容 SCML（区域工程关键帧级精确）。
对 Animate：不该硬碰。Animate 的护城河是矢量绘制、逐帧、声音同步、一键发布；OSSA 的正确定位是**给游戏引擎产骨骼数据**，用“PSD 换皮 + 无头/MCP + 多格式拖入”打差异化。

## 2. 已修复缺陷（含复现与影响）

| # | 缺陷 | 影响 | 修法 |
|---|---|---|---|
| 1 | 裁剪栈层级只增不减（`renderer.js`） | 第二个裁剪结束后 `STENCIL_TEST` 仍挂在 ref=1，后续所有插槽被裁掉；多蒙版角色“越画越少” | 层级改为 `clips.length+1`，关闭时 DECR 并回落到父层 ref，深度 0 才关模板测试 |
| 2 | 掩膜三角形混入正常批次 | 掩膜几何没 flush 就恢复 colorMask，后续绘制会把掩膜当内容画出来（(0,0) 纹素不透明时出现整块色块） | 掩膜独立 pass，写完立即 flush |
| 3 | 约束状态跨动画残留（`skeleton.js`） | 播过带 IK 轨道的动画后，切到没有 IK 轨道的动画，`mix/softness/stretch` 仍停在上一个动画的值 | 构建时保存约束 setup，`resetPose` 每帧还原 |
| 4 | 删骨骼破坏加权网格（`state.js`） | 网格权重用骨骼数组下标；删中间骨骼后所有后续下标前移 → 顶点绑到错误骨骼，且无任何提示 | 删前记录“只被该骨骼驱动”的顶点世界位置；删后重映射下标、丢弃指向已删骨骼的影响、孤立顶点改绑插槽骨骼并反算局部坐标 |
| 5 | `bone.delete` 假成功 | 有子骨骼时只弹 toast，命令仍返回 ok → agent/MCP 误判“已删除” | 返回结构化失败并抛错（`HAS_CHILDREN` / `NOT_FOUND`） |
| 6 | 加权顶点解码越界（`spine.js`） | 边界判断写成 `i+3 < len+1`，允许读到 `undefined` → 权重 NaN、网格炸开 | 严格边界 + 截断告警 + 计数与实际影响一致 |
| 7 | 嵌套 `beginEdit/endEdit` | 内层 `endEdit` 清掉外层 `pendingEdit`，一次操作被拆成多步撤销 | 编辑深度计数，只有最外层 end 才落快照 |
| 8 | PSD 换皮包拖入失效（`io.js`） | PSD 分支在前，一律当“分层工程”导入，`ossa-frame-psd` 参数永远读不到 → 文档里的换皮工作流实际不可用 | 先识别参数文件再决定走换皮还是分层 |
| 9 | 多张 PNG 拖入不进工程 | 空白工程里多选图片只塞进资源库；菜单路径却会建分层工程 | 空白工程 + 多图 → 分层工程；否则保持“加入资源库” |
| 10 | 无头实例读不到工程目录外素材 | `animsrv` 不转发 `--allow/--desktop`，`./local-corpus` 全部 403，无头/MCP 只能玩自带 samples | CLI `--allow` / `--desktop` 透传到 `serve.mjs` 挂载 |
| 11 | `sceneQuery` 返回无名骨骼 | 用了运行时 Bone（无 `name/parent`），返回一堆 `{parent:null}` 垃圾 | 改用文档骨骼构层级，带 `depth` |
| 12 | 内容哈希不稳定 | `projectInfo` 里 `sha256()` 没 `await`（序列化成 `{}`）；快照含渲染注解 `__name`，哈希随“有没有渲染过”漂移 | `await` + 快照/稳定序列化过滤 `__` 字段 |
| 13 | 内置 AI 工具定义非法（`runtime.js`） | 把 `name:'string?'` 直接当 `parameters` 交给模型，真实 provider 会 400，只有 mock 能跑 | 转成 JSON Schema，并补工具描述 |
| 14 | SCML 导出动画长度错误 | 长度取“最后一个关键帧时间”，无关键帧的动画变 1ms 瞬间循环 | 用时间轴时长（`animationDuration`）兜底 |
| 15 | `test_core` 误报差异 | 采样后没 `resetPose` 就比对，把“末帧隐藏的插槽”算成丢失附件（annv 报 2） | 比对前回 setup；annv/aisha 差异 2 → 0 |

修复文件：`src/render/renderer.js`、`src/core/skeleton.js`、`src/core/spine.js`、`src/core/scml.js`、`src/editor/state.js`、`src/editor/io.js`、`src/headless/commands.js`、`src/headless/page-api.js`、`src/agent/runtime.js`、`cli/animcli.mjs`、`host/animsrv.mjs`。
新增：`mcp/ossa-mcp.mjs`、`tools/audit_regression.mjs`、`tools/mcp_selftest.mjs`、`tools/agent_selftest.mjs`、`docs/MCP.md`。

## 3. 验证记录

| 项目 | 命令 | 结果 |
|---|---|---|
| 核心回归（新增） | `node tools\audit_regression.mjs` | 8/8：加权解码、约束复位、删骨骼重映射/改绑、嵌套撤销、采样稳定性、导出结构 |
| 往返（真实资产） | `node tools\test_core.mjs samples\annv\annv.json` | 146 骨/49 槽/12 动画，3.8 与 4.2 差异 0，0 NaN |
| 字段级往返 | `node tools\diff_docs.mjs <12 个工程>` | 3.8.75 全 0 差异；4.2.0 仅 `skeleton.spine` 版本号 |
| 语料批量出帧 | 无头实例 60 工程 × 3 帧 | 60/60 通过，0 NaN，平均 136ms（含打开 + 3 帧） |
| 裁剪回归 | 双裁剪 + 末尾插槽 | 修复前末尾插槽消失；修复后可见，像素哈希变化 |
| 非裁剪基线 | aisha idle 0.4s | 修复前后 pixelHash 完全一致（`923075e3…`） |
| 无头可读范围 | `server start --allow "./local-corpus"` | `./local-corpus` 工程由 403 变为可打开 |
| MCP | `node tools\mcp_selftest.mjs` | initialize / 26 工具 / 打开 / 出帧落盘 / 建删骨骼 / 错误上报 |
| 内置 AI | `node tools\agent_selftest.mjs` | 工具 schema 合法；readonly 拦截写操作 |

## 4. 优势与放大路线

**已经成立的优势**

1. **拖入即用**：Spine json+atlas、SCML、SVG、AI/PDF、PSD（分层/换皮包）、FLA(XFL)、GIF、zip、CDR 整图、分层 PNG —— 一个入口识别，不需要命令行。
2. **无头 + MCP**（本轮落地）：隐藏 Edge + WebGL，出帧带 `pixelHash/contentHash`，可进 CI 做像素回归；MCP 让任意 agent 直接改骨骼、打关键帧、出帧自检。
3. **换皮工作流**：当前帧导出 PSD + 参数 → PS 改像素 → 拖回替换切片，几何/权重/动画不动；这是 Spine/Spriter/Animate 都没有的路径。
4. **零依赖 + 单文件工程**：核心全自研（无第三方运行库），`.ossa.json` 图片内嵌，分发和备份成本极低。
5. **数据保真**：真实解包工程字段级往返 0 差异，网格/UV/曲线语义能对上 Spine 运行时。

**放大建议（按投入产出排序）**

- **P0 图集打包器**：shelf/天际线装箱 + trim + 旋转 90° + 2 的幂多页 + 1px 白边，写回 atlas 与所有附件 UV。这一项直接决定“导入分层 PNG 后能不能交给引擎”。
- **P0 运行时导出胶水**：先做 pixi / Phaser / Unity 三个最小 runtime 示例（读同一份 JSON），把“数据可用”变成“接上就能跑”。
- **P1 MCP 进阶**：`ossa_render` 支持序列帧/精灵表一次出完；加 `ossa_watch`（监听工程文件变化自动出帧）；把 `resources/list` 暴露工程文件与预览图，客户端可直接预览。
- **P1 内置 AI 补上下文**：工具描述补全 + 场景摘要（骨骼层级、当前动画关键帧分布）+ 写操作确认 UI；再加“按描述补间/重定向”两个高层工具。
- **P1 双色染色渲染**：`slot.dark` 已解析并插值，渲染端按 Spine tint 公式逐顶点相乘即可补齐。
- **P2 洋葱皮 / 曲线预设 / 音频预览 / APNG·WebP**：都是编辑器体验项，可按使用频率排。

## 5. 仍存风险（未在本轮改动）

- **`framePsd.js` 图层定位**：导出层按内容裁剪框居中，回导按图层中心做反变换；偏心切片（头发、武器）可能有 1–数像素错位。建议把“切片中心在图层中的偏移”写进参数并在回导时使用。
- **变换约束**：`shear` 只叠加 offset，未叠加目标骨骼的旋转剪切；`scale` 只取 X 轴，非等比父级会有偏差。
- **裁剪**：掩膜用 setup 顶点，网格形变后的剪影不跟随。
- **4.x 特性**：`physics / sequence / modifiers` 读取保留但不参与运算；导入这类工程时动画表现会和 Spine 不一致。
- **路径约束**：开放路径走折线近似，长链骨骼在急弯处会有偏差。

## 6. 复现方式

```bat
:: 无头实例（允许读真实素材库）
node cli\animcli.mjs server start --app . --allow "./local-corpus"

:: 回归
node tools\audit_regression.mjs
node tools\test_core.mjs samples\annv\annv.json
node tools\diff_docs.mjs <若干工程.json>
node tools\mcp_selftest.mjs
node tools\agent_selftest.mjs

:: 出帧对照
node cli\animcli.mjs project open samples\aisha\aisha.json
node cli\animcli.mjs render frame --anim idle --time 0.4 --out before.png
```

审计用的临时脚本与对照图在 `.audit/`（`corpus_result.json` 为 60 工程批量结果，`clip_before/after.png` 为裁剪对照），可随时删除。

## 7. 第二轮：逐项补齐结果

第一轮列出的 P0/P1/P2 与“仍存风险”，本轮按“能验证的先落地”推进，每一批都单独 git 提交并跑全套回归（当前 **12/12**）。

### 已补齐

| 项 | 级别 | 落地内容 | 证据 |
|---|---|---|---|
| 图集打包器 | P0 | `src/core/pack.js` 改为 shelf 装箱：只重排“独立页”，真实多区域图集页原样保留；支持 90° 旋转、padding、maxSize、POT；网格 UV 同步重映射（只改导出副本） | `tools/pack_test.mjs` 7/7；`tools/pack_e2e.mjs` 导出→解压→重开→出帧，2 页合 1 页，差异 0.86% 且方向自检通过 |
| 导出链路接线 | P0 | `exportSpine` 支持 `pack: auto/true/false` 及打包参数；atlas/json 同名 base，修掉 `-spine38` 后缀导致重开找不到图集 | 同上 e2e |
| 无头打包命令 | P0 | `project.exportPackage` 返回 zipBase64，host 直接落盘 `out` | `headless_selftest` 覆盖实例链路 |
| 运行时 SDK | P0 | `runtime/ossa-runtime.js`：`AnimationState`（setAnimation/addAnimation 队列、交叉淡入、事件、timeScale）+ `buildDrawList` 输出引擎无关绘制列表 | `tools/runtime_test.mjs` 10/10 |
| 双色染色渲染 | P1 | 片元着色器加 `u_dark`，`slot.dark` 参与状态比对与绘制；半透明区按 `dark·(1-a)` 叠加 | `tools/tint_test.mjs`：不透明区不变、半透明区 40,40,40,64 → 104,40,40,64 |
| 网格权重工程化 | P1 | `mesh.js` 新增影响上限（保留前 N 并归一）、顶点拆分（解共享顶点修接缝）、顶点锁；配 `mesh.*` 三条无头命令 | `tools/mesh_tools_test.mjs` 5/5 |
| PSD 图层偏心落点 | P1 | `frameLayerRect` 按图层包围盒真实偏心计算，meta 增 `offX/offY/boxR`，回导按偏移还原 | `tools/risk_test.mjs` 5/5 中纯函数断言 |
| 变换约束缩放/剪切 | P1 | 缩放按行列式符号分解并除以父级世界缩放；剪切从目标世界矩阵解 Y 轴偏角，折成本骨骼 `shearY` | 同上，世界矩阵口径断言 |
| 约束重复调用累积 | P1 | `updateWorldTransform` 约束后把 pose 还原为采样值，只把世界矩阵留给渲染，多次重建不再越刷越偏 | 同上，同一帧连调两次结果一致 |
| 裁剪蒙版跟随网格变形 | P1 | 掩膜写入带 `slot.deform`（同附件名时生效） | 代码路径 + 裁剪回归未变化 |

### 本轮明确未交付（原因写清，避免误读为“已支持”）

- **分引擎官方适配器**（Phaser / Pixi / Unity / Godot）：只有通用 `AnimationState` + `buildDrawList`，接入需宿主按 README 写 20~40 行胶水；分引擎包没做。
- **4.x `physics / sequence / modifiers`**：仍只保留数据、不参与运算；手头无带这些特性的可对照 4.x 工程样本，不敢盲写。
- **AnimationState mix 模式细分**：目前只有交叉淡入（`mix` 时长），没有 Spine 的 `mixDirection / MixBlend` 全组合。
- **事件音效联动、音频预览**：事件能派发，但没有音频资源与音轨同步。
- **编辑器体验（洋葱皮、曲线预设、音频预览）**：纯 UI 层，未改。
- **APNG / WebP 动画导出、`.skel` 二进制**：没有编码器依赖（项目零第三方运行库），`.skel` 需官方二进制规范样本，本轮不做。
- **SWF 结构 / CDR 矢量 / FLA 二进制 / PDF 文字与 Form XObject**：手头 0 个真实 `.swf/.cdr` 样本，按“缺样本不硬做”处理；FLA 仍走 XFL 解包。

### 复跑命令

```bat
node tools\test_all.mjs          :: 12/12，含打包、运行时、风险、网格工具
node tools\pack_e2e.mjs          :: 图集端到端（造工程→导出→解压→重开→比对）
```

逐批回滚点：`f258634`（打包）→ `1c6dc2a`（染色+运行时）→ `5ec9d02`（遗留风险）→ `c5edeb8`（网格权重工具）。

## 8. 第三轮：拖入识别补强与 DragonBones

### 拖入式一键识别的现状（口径更正）

- **SVG：已完整实现**（`importSvgAsImage` 整图 / `importSvgAsGroups` 按组拆层），不是“部分”。
- **CDR：只做到“整图导入”**——X4+ 的 CDR 是 zip，取 `metadata/thumbnails` 里的 BMP 预览并去白底；否则找内嵌位图。**矢量对象不解析**，所以拖进去看到一张图是预览图，不是矢量重建。
- 本轮补了文件头嗅探（`src/core/sniff.js`）：改名文件按魔数认（PNG/JPEG/GIF/WEBP/PSD/PDF/RIFF-CDR/SWF/FGUI/PK），不支持格式不再静默失败，而是说明是什么、下一步怎么做。

### 本轮新增：DragonBones（实验性，可用）

`src/core/dragonbones.js` + `io.js` 接线：拖入「骨架 JSON + 纹理图集 JSON + 贴图」即建工程。

- 坐标：DragonBones 是 Y 向下、顺时针，逐级 `y=-y`、`rotation=-skX`，父级链自然还原。
- 骨骼：按 parent 拓扑排序；`skY-skX` 折成 `shearY`。
- 插槽/皮肤：按 `displayIndex` 选当前显示，多皮肤保留；附件宽度/高度从图集回填，`trim` 偏移按 `spriteSourceSize` 计算。
- 动画：帧序列按 `frameRate` 累加成秒；`rotate/translate/scale` 写成相对 setup 的偏移（与 Spine 采样语义一致）；`tweenEasing:null` 走阶梯，其余线性；插槽 `displayFrame` 转附件切换关键帧。
- 验证：`tools/dragonbones_test.mjs` 6/6；全套 14/14。

**实验性限制（照实说）**：① 无真实 DragonBones 工程样本可对照，只用合成夹具验证了数据映射与采样；② 图集里 `rotated` 的区域只标了 `degrees:90`、按未旋转画，会错位（有警告）；③ 骨骼时间轴按“相对 setup 的偏移”解释，若某个导出器写的是绝对值，动作会整体偏移；④ DragonBones 的 `Additive` 混合、网格变形（Deform）、IK 约束本轮未映射。

### 仍未实现（本轮评估后仍不建议硬做）

- **Spine 二进制 `.skel`**：素材库里 27 个 `.skel` 实际是 **FairyGUI 包**（魔数 `FGUI`），0 个真 Spine 二进制样本；格式是官方私有二进制，无样本无法验收，硬写风险大于收益。
- **SWF**：只有 1 个 60 字节的静态测试样本（DefineShape2+PlaceObject2+ShowFrame）。要“还原动画”需实现完整 shape/edge/样式/精灵/时间轴渲染，工作量远超本轮，且样本覆盖为零，故仍只给“导出 GIF/PNG 序列”的引导。
- **Live2D `.moc3`、FairyGUI 包**：私有二进制 + 无样本/无规范，保持“识别并提示”，不假装支持。

## 9. 第四轮：用 ./local-samples 真样本验收

`./local-samples` 里有 211 个 Spine 工程（`3.8.97` 191 个 / `3.8.99` 19 个 / `3.8.84` 1 个，每个都带 `.skel` + `.spine` + `.atlas` + 贴图），另有 AI、CDR、PDF 样本。

### 已交付：Spine 3.8 二进制 `.skel` 原生解析

- `src/core/skel.js`：按 spine-ts 3.8 `SkeletonBinary` 的读取顺序实现——头部、字符串表、骨骼、插槽、IK/变换/路径约束、默认皮肤与多皮肤、区域/网格/linkedmesh/包围盒/路径/点/裁剪附件、事件、动画（插槽附件/颜色/双色、骨骼 rotate/translate/scale/shear、约束时间轴、deform、drawOrder、events）。
- **坑 1（端序）**：这批样本的浮点是大端写的（`1.0` 存成 `3F 80 00 00`）。解析器按“小端试解析 → 结构校验（骨骼有限、网格权重和为 1）→ 失败换大端重试”自动判定。
- **坑 2（linkedmesh）**：二进制里 linkedmesh 只给父名，解析后要把父网格的 uvs/vertices/triangles 复制过来，否则渲染空。
- **坑 3（非必要字段）**：个别工程网格 `width/height` 是异常值，只影响编辑器显示，超范围直接丢弃。
- 接入：拖入（`importFiles`）与按路径打开（`loadLocalBundle`）都支持 `.skel`，同目录 `.atlas` + 贴图自动配对。
- 验证：211/211 工程解析通过（8,069 个附件、3,438 个网格、1,122 条动画，附件 path 与图集区域 0 失配）；`tools/skel_test.mjs` 7 项；端到端把 `hero0001` 渲染帧与官方预览做归一化轮廓比对 **IoU 97.1%**（`tools/skel_e2e.mjs`）。全套 17/17。

### 部分改善：AI / CDR / PDF

- **PDF 过滤器**：原来只认单个 `FlateDecode`，Illustrator/CorelDRAW 常见的 `[/ASCIIHexDecode /FlateDecode]`、`[/ASCII85Decode /FlateDecode]` 会直接抛 `Z_DATA_ERROR`。已按 `/Filter` 数组顺序解码（新增 ASCIIHex、ASCII85），4/4 个真实 PDF 样本继续正常出路径。
- **AI（已可出图）**：`图形1.ai` 是 PDF 1.5 容器，页面内容流只有 34 字节，真正矢量在 `/AIPrivateData` 的 **PostScript**（解压后 840KB、`%!PS-Adobe-3.0 … Exported from CorelDRAW`）。新增 `src/core/postscript.js`：栈机 + 过程/变量（`def`/`exec`/`if`/`repeat`）+ 路径算子（`m`/`L`/`C`/`v`/`y`/`re`/`fill`/`stroke`）+ 颜色（`rg`/`k`/`g`/`Xa`）+ CTM（`translate`/`scale`/`rotate`/`cm`/`gsave`/`grestore`），未知算子跳过并计数。`pdfToSvg` 会自动跟入 `PieceInfo → AIPrivateData` 私有流，解出 PostScript 后优先用它；整份样本 **2019 条填充路径、45 种填充色、1058×1058**，无头打开并出帧覆盖率 38.1%。仍不支持：文字/图像/渐变/图案，裁剪只记录不参与几何求交。
- **CDR**：三个样本都是 X4+ 的 zip（`content/riffData.cdr` + `metadata/thumbnails/page1.bmp`，缩略图 181×256）。现有策略=取缩略图整图导入（去白底），可用；矢量仍不解析。
- **`.spine`**：这批工程的 `.spine` 是私有二进制（非 JSON），无公开规范，本轮不解析，导入以 `.skel`/`.json` 为准。

## 10. 第五轮：AI 的 PostScript 解释器

- **为什么必须做这一层**：Illustrator/CorelDRAW 导出的 `.ai` 只是 PDF 外壳，页面内容流里没有图形；真矢量在 `PieceInfo → Illustrator → Private → AIPrivateDataN` 的 PostScript 里。只修 PDF 过滤器只能“读懂不崩”，画不出来。
- **实现**（`src/core/postscript.js`）：自己写的最小栈机，不依赖第三方。
  - 词法：数字/名字/字面名/字符串/数组/字典/过程体 `{...}`，`%` 注释。
  - 执行：`def`、`exec`、`if`/`ifelse`、`repeat`/`for`、算术与比较、`dup`/`exch`/`pop`/`roll`、`get`/`load`。
  - 图形：`m`/`L`/`C`/`v`/`y`/`re`、`fill`/`f`/`f*`/`stroke`/`S`/`B`、`gsave`/`grestore`、`translate`/`scale`/`rotate`/`cm`、`rg`/`k`/`g`/`setrgbcolor`/`Xa`/`XA`、`W`（只记录）。
  - 容错：未识别的扩展算子（`*u`/`Lb`/`Ln`/`XR`/`O` 等）按已知元数弹栈或直接跳过，不让单个算子毁掉整份文件；执行步数上限 800 万，防 `loop` 卡死。
- **接线**：`pdfToSvg` 在解析页面内容后，若存在 `AIPrivateData`，自动解压（ASCIIHex/ASCII85 + Flate 链）并优先采用 PostScript 结果；`loadLocalBundle` 支持按路径打开 `.ai`/`.pdf`，无头可直接 `project open`。
- **真样本结果**：`./local-samples\ai\图形1.ai` → 2019 条填充路径、45 种填充色、1058×1058；无头打开为 1 骨 1 槽的整图工程，700×700 出帧覆盖率 38.1%，两次渲染 pixelHash 一致。
- **验证**：`tools/ai_postscript_test.mjs`（8 项：词法/过程/颜色/CTM/路径变体/未知算子/空内容/真样本）；`tools/ai_e2e.mjs`（打开→出帧→覆盖率→稳定性）；`tools/vector_formats_test.mjs` 的 AI 断言从“明确无矢量”改为“2019 条路径”。全套 19/19。
- **仍未做**：文字（`show`/`Tj` 只计数不排版）、渐变的几何精确定位、专色/叠印。CDR 矢量仍未解析（只有缩略图整图导入）。

## 11. 第六轮：图像自适应、裁剪与渐变

- **图像自适应**：`image` / `imagemask` / `colorimage` / 内联 `BI…ID…EI` 全部接入。光栅解码覆盖 DeviceGray / DeviceRGB / DeviceCMYK / Indexed（含调色板）、1/2/4/8/16 位、`Decode` 数组、ASCIIHex / ASCII85 与二进制字符串；`colorimage` 支持**分平面**（非交错）读取。
  - 放置按 `ImageMatrix` × CTM 变换；`d>0` 时再乘纵向翻转矩阵（`V=[1,0,0,-1,0,1]`），数据第 0 行即顶行，RGBA 不再手工倒序。
  - 内嵌 PNG 用纯 JS 编码（CRC32 + adler32 + stored deflate + IHDR/IDAT/IEND），浏览器与 Node 通用，不依赖 canvas/Buffer。
  - 顺带修正 `setrgbcolor` / `setcmykcolor` 的参数倒序（此前 `1 0 0 setrgbcolor` 会画成蓝色）。
- **裁剪**：`W` / `W*` / `clip` 把当前路径深拷贝进裁剪栈，`n` 只清路径不清裁剪；`gsave`/`grestore` 同步保存与恢复。每条绘制条目记录当时的裁剪栈，SVG 输出用嵌套 `<g clip-path="url(#clipN)">`，由渲染器求交，不做事先几何裁剪。画布包围盒把裁剪路径也算进去，避免只靠裁剪定范围时画布退化成一条线。
- **渐变**：`sh` 支持轴向（ShadingType 2）与径向（ShadingType 3）；函数支持 Type 2（`C0`/`C1`/`N` 指数）、Type 0（采样表，1/2/4/8/16 位）与 Type 3（拼接），未知类型回退灰阶。SVG 侧输出 `linearGradient` / `radialGradient`，端点与半径随 CTM 换算并参与包围盒，9 个采样 stop 保证视觉平滑。
- **验证**：`tools/ai_postscript_test.mjs` 扩到 16 项（新增渐变轴向/径向 + 采样函数）；新增 `tools/ai_image_e2e.mjs`（2×2 红绿蓝黄 → 四象限取色）、`tools/ai_clip_e2e.mjs`（左下 50×50 蓝 / 其余红）、`tools/ai_grad_e2e.mjs`（左红 / 中紫 / 右蓝），三者均校验两次 `pixelHash` 一致。全套 22/22。
- **说明**：文字按用户要求跳过；真样本 `图形1.ai` 中没有 `sh` 算子，渐变目前只有合成样例覆盖。

## 12. 第七轮：CDR 原生矢量

- **文件结构**：CorelDRAW X4+ 的 `.cdr` 是 zip，矢量在 `content/riffData.cdr` 的 RIFF 里；CPng 块用 zlib 压缩，第二块是记录长度表。记录按 `fourCC + 块索引` 组织，`LIST obj → lgob → loda` 才挂真正的路径。
- **路径来源**：`loda` 的参数表里，`0x9c40` 是 CDR 13+ 的点集：`uint32 点数` + `int32 x/y`（除以 254000）+ 每点 1 字节类型。旧版 `chunkType 0/1` 把 `0x1e` 当作矩形/椭圆的 `x,y,w,h`，已做兼容。
- **点类型**：按 libcdr 的位语义重建：`0x08` 闭合、`0x40` 直线、`0x80` 控制点；连续两个控制点后接终点生成 `C`，否则退化为 `L`。这样曲线是平滑的，不再是一堆折线。
- **实现**（`src/core/cdr.js`）：新增 `parseCdrVector()`，扫全部 `lgob.loda`，输出独立 SVG（白底、深灰描边、线宽随画布缩放），画布按点集包围盒 + 1% padding 计算。CPng 末尾对齐字节会让浏览器 `DecompressionStream` 报 trailing junk，已加“裁尾重试”。
- **接线**：`loadLocalBundle` 支持按路径打开 `.cdr`，拖入也优先走矢量，失败才退回缩略图整图；无头可直接 `project open ./local-samples\cdr\2.cdr`。
- **真样本**：`2.cdr` 1552 条路径 / 36942 点 / 1000×999，700×700 出帧墨迹覆盖率 9.6%，两次 `pixelHash` 一致；`tree.cdr` 103 条 / 2211 点；`椭圆矩形.cdr` 走旧版分支。
- **验证**：`tools/cdr_vector_test.mjs`（三样本路径/点数）；`tools/cdr_e2e.mjs`（真实 2.cdr→打开→出帧→覆盖率→稳定性）。
- **导入方式**：拖入 CDR 时弹窗二选一——「整图导入」走 `importSvgAsImage`，只生成 1 张图；「按对象分拆」走 `importSvgAsGroups`，每个 CDR 对象一个 `<g>`、一个图层。`loadLocalBundle` 也支持 `cdrMode:'split'`，无头用 `project open <cdr> --split` 验证。
- **验证（分拆）**：`tools/cdr_split_e2e.mjs`：`tree.cdr` 103 个对象 → 103 个图层 → 700×700 出帧覆盖率 4.4%，两次像素哈希一致；全套 25/25。
- **仍未做**：CDR 的填充色/渐变/位图填充与图层顺序；当前按黑色描边输出，几何是准的，颜色还需继续补。
