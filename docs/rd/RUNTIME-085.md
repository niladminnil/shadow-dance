# v0.8.5 原生骨骼运行时研发与复测

以 v0.8.4 为起点。差分基准为影舞编辑器 Skeleton 的世界矩阵和粒子采样值。这里没有使用外部 Spine 运行时代码，结果也不等同于官方运行时差分。所有夹具均由项目代码和测试自制。

[下载三套游戏端验收示例](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Engine-QA.zip) · [自动验收命令](RELEASE-085.md)

## 实装与兼容边界

- `src/core/unity-godot-fx.js` 和两端 `*-rig-fx.js` 接入素材、原色、寿命透明度、比例、条带重复和正负滚动。自制图与内置画布走同一个纹理表，先画拖尾，再画粒子。保留原色时仅粒子跳过颜色乘算。浏览器直接编码画布，避免多一次复制。无 Canvas 的 Node 进程缺少内置遮罩时回退到程序化图形并警告。柔光、精确插槽层级、部分混合、碰撞和游戏中临时偏移产生的历史尾迹未实现。Godot 自定义拖尾的重复采样器作用于两个轴，上下边缘可能与编辑器的纵向钳位略有差异。
- `unity-godot-slider.js` 中支持时间轨或骨骼局部、世界属性驱动，处理负时间循环、加法、混合、首键之前的空段，按原顺序与 IK、变换和路径交错。滑块源动作含插槽、绘制顺序、变形或复杂输入驱动时整组保留采样。
- `unity-godot-path.js`、`unity-rig-path.js` 和 `godot-rig-path.js` 中实时重算 Spine 4.x 开闭三次贝塞尔路径、加权控制点、固定长度表或弧长重参数化、切向、链和链缩放。路径切换、路径 FFD、依赖换肤的路径及非标准折线仍使用原采样方案。
- 增加分皮肤物理开关和同频组求解。每个物理步先计算一份未受弹簧影响的姿态，同频弹簧分别积分，最终按原优先级施加。保持每条约束原频率、四个自由度和 600 步回放上限。无皮肤归属、特殊骨骼继承或不支持的物理键仍走采样。两端支持按名称覆盖及清除风力和重力，改变参数后下一物理步生效，显式跳转会按当前参数重建。
- `unity-godot-transitions.js` 实现按顺序判断主条件和最多四个附加条件，支持全部或任意、六个比较符、持续成立时间和退出时间并行累计。条件失效、跳转、切换时清除计数。无效条件或未知输入禁用整条边并写入警告。默认关闭。Godot 设置 `auto_transitions` 并调用 `set_input`，Unity 设置组件 `autoTransitions` 并调用 `SetInput`，独立 C# 使用 `Motion.AutoTransitions`。Unity 输入只用于动作转换，骨骼驱动仍为导出时结果。
- 新求解组合使用 Unity schema 4 或 Godot 包版本 3。随包替换数据、求值器和播放器。旧数据无新增字段时保留原流程。Unity 独立 C# 数值验收覆盖 schema 1 等旧包。Godot 局部动画输入依然按导出采样率及关键时刻插值，曲线极值附近和跨零缩放可能有误差。两端的变形、切换与物理不保证任意组合逐像素等价。

## 复测记录

在 Windows、Node 24、.NET Framework 4.x csc、Godot 4.5.1 stable 进行。实绘为 Godot OpenGL Compatibility。Unity 数值验收使用生成的 ShadowDanceMotion.cs。此分支未执行 Unity 编辑器、组件着色器或硬件画面验收。

| 场景 | 独立 C# | Godot 4.5.1 |
| --- | --- | --- |
| 原始粒子，每端 58,008 分量 | 最大误差 1.03e-12 以内 | 最大误差 0.00003085，实绘差异像素 5,619，与基线计数相同 |
| 2∶1 共用图、原色、着色、UV 重复和负滚动，每端 72,448 分量 | 1.06e-12 以内 | 0.00003010 以内，实绘差异像素 6,309 |
| 滑块与 IK，66 个姿势，含外部偏移、乱序跳转 | 7.11e-15 以内 | 0.00000318 以内 |
| 再叠加开闭贝塞尔路径与三种旋转模式，66 个姿势 | 2.62e-7 以内 | 0.00003750 以内 |
| 4.2.0、4.3.13 物理，每端共 10,260 个分量，含分皮肤、强制风力和重力、恢复 | 7.11e-14 以内 | 0.00001983 以内 |
| 组合条件、按住中断、退出等待、切换、读动画输入、重置及非法边 | 通过 | 通过 |

Edge 真实画布测试在每端输出八个绘制批次、五份纹理，共 37,080 像素。检查原 PNG 编码逐字节相等、所有透明度及不透明像素颜色。初测发现浏览器对半透明白色的预乘与还原会使 RGB 读回差 1，因此直接对比源画布编码与包内文件，不把解码器舍入归因于文件损坏。

原有导出回归通过。Unity 基础样本 1,071 姿势、22,491 骨骼矩阵、89,964 顶点，最大误差 0.00001550 以内，另验加权、双色、裁剪、逆向遮罩、变形、序列、事件和切换。Godot 示例在无头与实绘各 27 姿势，最大误差 0.00004578 以内，原有混合约束 4.2 与 4.3 各 61 姿势通过。三端运行时契约测试通过。以上整组回归在控制器加入前完成，控制器加入后另运行双端转换、契约和离线路径、贴图回归。

## 故障定位与性能

新增 14 弹簧、30/47/60 Hz 夹具。初测夹具误把编辑器物理关闭，改为正常启用后发现 Godot 4.3 最大误差 0.07018。定位到 JSON 导入后 24 倍步长比 0.4 秒小 2.22e-16，导致复位错后一帧。改用导出时求得的整数复位帧，读取时明确转为整数，兼容旧包的秒数列表。误差回落至 0.00001983 以内。

下表对比修正复位帧之后、开启同频优化之前与之后的结果。每轮先定位 0.01 秒，再计时定位到 0.91 秒。C# 取 21 次中位数，Godot 取 11 次中位数，单位为毫秒。未改采样精度和断言容差。

| 版本 | C# 原 | C# 新 | Godot 原 | Godot 新 |
| --- | ---: | ---: | ---: | ---: |
| 4.3.13 | 5.7621 | 1.0510 | 145.312 | 42.178 |
| 4.2.0 | 4.8270 | 0.9108 | 124.828 | 32.907 |

这些数据只反映相同频率弹簧较多的跳转。原有小工程混合基准在多任务运行时波动较大。4.3 Godot Advance 的 p50/p95 从 263/409 微秒变为 616/1891 微秒，C# 混合 Seek 从 6000/10300 纳秒变为 7800/14500 纳秒。该场景两个弹簧频率不同，无法共享时钟。需在独占机器上重复测量，不据此声称整体加速。未测 GPU 吞吐、显存及 Unity 真机表现。

## 复现

将环境变量 OSSA_GODOT 指向 Godot 4 控制台，OSSA_PLAYWRIGHT 指向可用 Playwright 包。Windows .NET Framework 编译器用于数值差分。缺少某端可执行文件时不能将仅包结构检查视作双端通过。

```powershell
node tools/runtime-contract-test.mjs
node tools/unity-rig-test.mjs .audit/UnityQA
node tools/godot-rig-test.mjs .audit/GodotQA $env:OSSA_GODOT --capture
node tools/godot-constraints-test.mjs $env:OSSA_GODOT
node tools/rig-fx-browser-test.mjs
node tools/rig-fx-test.mjs $env:OSSA_GODOT --capture
node tools/rig-fx-test.mjs $env:OSSA_GODOT --capture --textures
node tools/rig-live-slider-test.mjs $env:OSSA_GODOT
node tools/rig-live-slider-test.mjs $env:OSSA_GODOT --paths
node tools/rig-live-physics-test.mjs $env:OSSA_GODOT
node tools/rig-live-physics-test.mjs $env:OSSA_GODOT --legacy
node tools/rig-live-physics-test.mjs $env:OSSA_GODOT --skins
node tools/rig-live-physics-test.mjs $env:OSSA_GODOT --skins --legacy
node tools/rig-transition-test.mjs $env:OSSA_GODOT
node tools/godot-mixed-bench.mjs $env:OSSA_GODOT
node tools/unity-rig-bench.mjs
```
