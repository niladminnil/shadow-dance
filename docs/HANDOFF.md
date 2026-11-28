# 历史交接（2026-11-23 14:45）

这份记录对应 `21b4b0d` 前后的内测状态。后续修复、验证与发布见 [审查修复记录](REVIEW-FIXES-2026-11-23.md)。

## 当前状态

- 主线「AI AIPrivateData + CDR 矢量 + CDR 两种导入方式」已完成并提交，工作区干净。
- 最近提交：
  - `086c7fc` 切片编辑器修正：外扩后保持笔画坐标，会话摘要补原尺寸
  - `e0bba9c` 切片编辑器 MVP（画笔/橡皮/压感/ACO 色板/轴心锁定外扩）
  - `39792d6` 饥荒 DST：不裁透明边，按原始帧矩形与顶点 1:1 导出
  - `43e11e1` 饥荒 DST：KTEX DXT5 编码，并保持 build 帧序与动画名
- 全套回归：`node tools\test_all.mjs` → **28/28 通过**。
- 桌面版 `dist\萤火.exe` 已用当前源码重打包（2026-11-23 14:46，33,880,064 字节）。

## CDR 目前能力与边界

- 已解析：`2.cdr` 1552 条路径 / 36942 点 / 1000×999；`tree.cdr` 103 条 / 2211 点；`椭圆矩形.cdr` 走旧版矩形/椭圆分支。
- 输出：白底 + `#1a1a1a` 描边，纯矢量；曲线按 libcdr 的 `0x08/0x40/0x80` 位语义重建为 M/L/C/Z。
- 未解析：填充色、渐变填充、位图填充、图层顺序。当前所有对象 `loda` 的 `0x14`（fill id）都是 0，说明这份样本的矢量层本身只有描边；颜色应在缩略图/其他资源里。

## 下一步建议（按优先级）

1. **确认缩略图与矢量是否同一内容**
   - 已生成 `.audit/cdr_511.png`（矢量按 511×511 渲染）。
   - 待比较对象：`.audit/cdr_thumb.bmp`（`metadata/thumbnails/thumbnail.bmp`，511×508，整册缩略图）。
   - 方法：BMP→PNG 后用深色像素掩膜算 IoU；若 >0.9，说明缩略图就是同页合成图，可用来补色。
2. **若对齐：做“颜色底层 + 矢量线”混合**
   - 方案 A（最稳）：把 `thumbnail.bmp` 解码成 RGBA，用 `src/core/postscript.js` 的 `pngFromRGBA` 转 PNG data URL，作为 SVG `<image>` 底层；矢量描边叠在上面。需要补一个最小 BMP 解码器（24/32 位、未压缩）和 base64 编码。
   - 方案 B（纯矢量）：按每条路径 bbox 到缩略图采样主色，`fill` 用采样色、`stroke` 保持深灰；色彩会近似，但仍是纯 SVG。
3. **若不对齐：继续啃填充表**
   - `LIST stlt`（偏移约 15082，长 2962）是样式表，当前解析器把它当 LIST 但子记录不是标准 RIFF 帧；需要按 `stlt` 原始结构手工读。
   - `filc/fild` 49 组填充已有 id/类型/颜色线索；`fild` 头为 `id(4) + 8 + fillType(2)`，solid 分支在 `readFild` 里 `seek(13)` 后读颜色。
   - 对象 `loda` 的 `0xc8` 是样式 id（本样本全为 `0x0ec5cd30`），需通过 `stlt` 映射到 `fild`。
4. **验收**
   - 新增 `tools/cdr_color_e2e.mjs`：矢量+颜色出帧，检查调色板覆盖/与缩略图颜色直方图接近；两次 pixelHash 一致。
   - 每步先 `node tools\test_all.mjs`，再 `git add -A && git commit`。

## 环境与命令

```powershell
cd .
node cli\animcli.mjs server start --app "." --allow "./local-samples,./local-corpus"
node cli\animcli.mjs project open "./local-samples\cdr\2.cdr"
node cli\animcli.mjs render frame --width 700 --height 700 --out ".\.audit\cdr_true.png"
```

- 无头实例若报旧代码，先 `server stop` 再 `start`；`.svg`/`.cdr` 分支在 `src/editor/io.js`。
- 当前 `.audit` 关键文件：`cdr_true.png`（700）、`cdr_511.png`（511）、`cdr_thumb.bmp`（511×508）、`cdr_page1.bmp`（181×256，另一页）。
- 相关源码：`src/core/cdr.js`（`parseCdrVector`）、`src/editor/io.js`（`.cdr` 打开/拖入）、`src/core/postscript.js`（`pngFromRGBA`）。

## 饥荒（DST）动画格式

- 原生材质目录：`./steam-library\Don't Starve Together\data\anim`。文件名不一定带 `anim`，而是按角色/物件命名；同一个动画经常拆包：
  - `xxx_basic.zip` / `xxx_action.zip`：只有 `anim.bin`
  - `xxx_build.zip`：只有 `build.bin` + `atlas-*.tex`
  - CLI `project open` 会按去掉 `_basic/_action/_build/_item/_fx/_swap` 等后缀的词干，在同目录自动找配套包并合成临时 zip；UI 拖入需要把两半一起拖。
- `build.bin` 真实布局：所有 symbol/frame 的头部先连续写完，再写一个 `alphaverts` 总数，然后是全部顶点（每顶点 `xyz` + `uvw`，UV 顺序为 `u,v,depth`），最后才是 hash 表。顶点数据不是逐帧内联，早期按内联写会导致原生包读崩/导出空图。
- `anim.bin` 读法：`facing` 是 u8；元素矩阵 6 个 float + z；bank/frameRate/frames；末尾 hash 表必须包含 symbol 与 layer 名称。
- `.dyn`：非 DLC 的 .dyn 实际是 zip（67/3532），可直接按 zip 读；DLC 的 .dyn 是 Klei 加密格式，当前无法解包。dynamic 目录里未加密 .dyn 常常只有 `atlas-0.tex`，build 在 `data\databundles\anim_dynamic.zip`。
- 导出：只有饥荒动画包是 `.zip`（内部 `anim.bin` / `build.bin` / `atlas-*.tex`），UI 或 `project export-dst --name <包名> --out <路径>` 产出；KTEX 默认 DXT5（compression=2，单 mip），可用 `encodeKtex(..., { format: 'rgba8888' })` 退回未压缩。
- DXT5 编码：每 4×4 块 16 字节（8 字节 alpha 端点/索引 + 8 字节 RGB565 端点/索引），块数据按 KTEX 存储方向纵向翻转；alpha 端点取块内最大/最小，颜色端点按非透明像素的 RGB 包围盒取，索引按解码后的 4 色调色板最近距离选。`tools/dst_dxt5_test.mjs` 覆盖非 4 倍尺寸、alpha、颜色误差。
- Spine 导出（`exportSpine`）和 Spriter SCML 导出不再打包 zip：UI 先选目录，直接写 `json / atlas / png` 或 `scml / png`；不支持目录写入的环境降级为逐文件下载。`exportSpine` 内部仍返回 zip bytes 仅供无头/自动化兼容。
- 重命名：UI 插槽右键“重命名…”；无头 `slot.rename`；动画用 `anim.rename`。导出包名与 build 内部 name 同步。
- 已验证：`ltw_warehouse.zip` 导入 / 导出 / 重读画面一致；`antlion_basic.zip` 能自动配对 `antlion_build.zip` 并读出 5 个动画、11 个符号；导出包名和插槽改名能回读。
- 裁切点位：不能把 build 帧当成轴对齐矩形裁切。build 的每一帧是**逐顶点 `xy` + `uv` + 三角形**，参考工具（DST Mod Tool）按真实网格绘制，矩形裁切无法表达顶点朝下、UV 朝上的帧。现单符号和多符号都直接建 `type:'mesh'` 附件：单符号顶点用 `x=xy-pivotX, y=-(xy-pivotY)`；多符号保留绝对顶点再乘 anim 元素矩阵 `X=a*x+c*y+tx, Y=-(b*x+d*y+ty)`。区域只用于缩略图/素材预览。
- 缩略图裁切：先取 `u0/u1`，y 取 `(1-v1)H` 与 `(1-v0)H` 的并集，再按 alpha（>8）收紧到真实像素包围盒。这只用于缩略图/素材预览，不再决定导出帧尺寸。
- 1:1 帧导出：单符号 DST 附件保留 `dstFrameBox`（原始帧 `x/y/w/h`）、`dstExportRect`（原始 UV 矩形，**不按 alpha 收紧**）和原始顶点/UV。导出时 build 帧写回原始 `x/y/w/h` 与原始顶点顺序，纹理按原始帧矩形打包并重映射 UV。透明边因此不会在重打包时被裁掉，`barnacle` 导出/参考工具再导出均为 142×132，内容 bbox 都在 `x=4 y=4 134×124`，不再有裁边造成的 4px 偏移或邻帧采样。
- KTEX：`parseKtex` 返回**未翻转**的存储方向；DXT5 alpha 的 48 位索引必须按两个 24 位小端块读取，不能对 32 位 JS 移位，否则每 3 行 alpha 错乱并出现横向扫描线。
- 导出 build 顶点布局不能写 `z,x,y`：必须是 `x,y,z`。同时图集 `v` 从底部算：`v1=1-y/H`、`v0=1-(y+h)/H`。普通工程单符号帧枢轴居中时 `frame.x/y=0`；从 DST 导入的帧则写回 `dstFrameBox` 的原始 `x/y`。
- 动画帧序/命名：导出时按附件 `dstFrame` 排序，保证原始 build frame 号不变（否则 `raw`/`cooked` 会互换）；动画名写入时去掉 `bank/` 前缀，bank 沿用导出包名。`barn_full2.zip` 已用参考工具重新导入，`raw` 正确显示青色，帧画布 142×132。
- 已知限制：原生多符号/网格动画在工程里的自渲染仍有部件位置偏差；`antlion idle` 的脸、眼、鼻、钳、鬃毛、身体、腿已对齐参考，但 `antlers` 仍是顶部横条/细条而非参考的斜向长角，需继续核对多符号图集页选择与元素矩阵旋转中心。导出给游戏使用的包结构已按 ktools 布局写，`barn_full2.zip` 已完成导出→重导入→渲染→参考工具导入验证，尚未在游戏内实测。多符号 baked 附件尚未走“原始帧矩形+顶点回写”这条路径。

## 切片编辑器（差异化能力）

- 入口：资源面板选中区域/图片后点“切片编辑”，插槽附件行点“编辑切片”，或在资源面板 `Alt+双击`。`Alt+双击` 不触发原来的挂附件动作。
- 核心：`src/core/sliceedit.js` 的 `createSliceSession` 把选中切片复制到独立画布，原切片居中，四周留透明可绘制区；`src/editor/slice-editor.js` 提供全屏 modal。
- 绘制：画笔/橡皮/吸管，参数含大小、硬度、不透明度、流量、间距、压感大小、压感透明；软边径向渐变、硬边实心圆，橡皮用 `destination-out`。指针事件走 `getCoalescedEvents`，笔压只对 `pointerType==='pen'` 生效。
- 色板：`src/core/palette.js` 的 `parseAco` 读 Photoshop `.aco`，支持 version 1/2、RGB/HSB/CMYK/灰度近似 sRGB；version 2 的名称是**整块第二段**统一表（4 字节字符数 + UTF-16BE），不是每条颜色后跟名称。默认提供 16 色 + 从当前切片采样色板。
- 轴心锁定：会话记录原切片矩形 `original` 和轴心 `pivot`；`expandCanvas` 向四周扩边时同时平移画布内容与 `original/pivot/used`。提交时 `dstFrameBox.x -= add.left`、`y += add.top`，原像素在帧内的坐标随画布平移，但世界坐标/轴心相对骨骼不变。参考工具重导入后可直接看到外扩的笔迹，且原内容世界位置不漂。
- 提交：`commitSliceSession` 只裁掉真正未用到的透明边，保留原切片矩形和外扩像素；切片独立成新页 `<旧页>~slice`，原页其他区域不动。再提交时清渲染缓存、`state.rebuild()` 并刷新资源面板。
- DST 外扩的特殊处理：扩边后不能继续用原 alpha 轮廓网格，因为一个任意三角化网格的顶点数不保证是 6 的倍数，`build.bin` 解析器会拒绝。现在 `applyDstAttachment` 在扩边时改为**整帧四边形**（6 顶点，UV 0/1），靠纹理 alpha 镂空；`dstFrameBox` 按外扩量改写，`dstExportRect` 指向新页。未扩边时仍保留原始顶点/UV，1:1 路径不变。
- 普通图集/独立图片：无权重 mesh 会按新 alpha 重建网格；带骨骼权重的 mesh 外扩会直接拒绝，避免新区域丢权重。普通 region 只改 `width/height`、`x/y` 和 UV。
- 无头命令：`slice.open` / `slice.stroke` / `slice.apply` / `slice.info`；`slice.stroke` 用一次性 `stampPath` 预扩整条笔画，避免分段调用重复扩边。
- 验证：`tools/palette_test.mjs`（ACO v1/v2/CMYK）；`tools/sliceedit_e2e.mjs`（打开藤壶→左侧外扩→提交→导出 zip→重开→出帧）。外扩包 `slice_edit_ref.zip` 用唯一符号 `slice_grow1` 过参考工具，帧尺寸从 163×158 变为 221×158，参考工具逐帧导出 `ref_slicegrow_f2.png` 可看到左侧洋红笔迹，透明区 alpha=0。
- 当前边界：`.abr` 笔刷尚未导入；PS 笔刷引擎闭源，只能做到“兼容参数/色板/压感”，不能承诺 Adobe 像素级一致。多符号 baked 附件、带权重 mesh 的外扩仍不支持；画布上限 4096，大画布撤销历史按尺寸降档。
