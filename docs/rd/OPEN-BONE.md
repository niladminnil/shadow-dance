# OpenBone 源码核验与实测

2026-12-17。GitHub API 和 git ls-remote --symref 取得 [UXCentury/open-bone/main](https://github.com/UXCentury/open-bone/tree/7664cbd398d641157947ba837c46ec839e4a5039)，提交 `7664cbd398d641157947ba837c46ec839e4a5039`，[工作区版本 0.4.20](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/package.json)。整包下载两次超过 180 秒。改用 GitHub 原始文件与递归 Git tree，逐文件用 `git hash-object --no-filters` 验证 93 个 blob，涵盖 core 与 runtime 的全部 TS 源、6 个测试文件和必要夹具。仅在独立本地目录测试，影舞不包含对方源码、美术、模型或二进制依赖。

## 源码、操作与覆盖边界

|环节|核验位置和行为|验证状态|
|---|---|---|
|视频提取|[tracker](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/apps/editor/src/mocap/tracker.ts#L14-L40) 使用 WebGL，GPU 初始化失败才切 CPU，仍要求 WebGL。[逐帧跟踪](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/apps/editor/src/mocap/tracker.ts#L88-L114)调用 MediaPipe。下载官方 Full 权重后 Git blob 为 `300a181ec73dc0eb45859faad179b1ef5d882497`，与其[模型清单](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/apps/editor/assets/mediapipe/README.md)及 Git tree 相符。|只核源码与模型，无 OpenBone 浏览器视频实测。|
|动捕工作流|[对话框](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/apps/editor/src/mocap/VideoToAnimationDialog.tsx#L170-L274) 支持导入视频或跟踪结果、设置映射和镜像、保存跟踪、事务应用。[转换核心](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/core/src/mocap.ts#L183-L211)用 One Euro 低通及遮挡保持，[动作写入](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/core/src/mocap.ts#L286-L501)支持父空间换算、目标区间及关键帧简化。|mocap 7 项通过，另用纸盒信使实测。|
|清理和迁移|[cleanup](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/runtime/src/cleanup.ts#L82-L218)按时间重采样、平滑，依据脚速与相对高度识别支撑，默认依赖 IK 目标。[retarget](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/core/src/retarget.ts#L43-L145)按骨名推测配对和比例。|cleanup 3 项、retarget 4 项通过。|
|口型|[lipsync](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/core/src/lipsync.ts#L16-L88)利用音频频带特征生成六类嘴型。对任意语种音素的识别精度未验证。|合成信号等 5 项通过。|
|交互|[状态机](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/runtime/src/state-machine.ts#L170-L224)有指针命中、触发器、[条件转场](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/runtime/src/state-machine.ts#L467-L504)及分层推进。|runtime 16 项通过，含 IK、蒙皮、混合、触发器、点击、脚本输入、裁剪。另有 history 5 项通过。|
|AI 工具|[MCP 服务](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/mcp/src/server.ts#L247-L256)提供撤销与重做、[渲染反馈](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/mcp/src/server.ts#L421-L453)。[视频工具](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/mcp/src/tools-extra.ts#L281-L356)支持跟踪文件直接转键，对视频文件则要求连上编辑器，限制 300 MB。|源码确认。有工具接口不代表自主制作任务能闭环。未联机调用。|
|跨平台|[对照生成器](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/conformance/generate.ts#L19-L21)按 60 Hz 推进、每 10 步采样，记录[骨架、绘制项等](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/conformance/generate.ts#L153-L190)。可定位 [C++](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/runtimes/cpp/tests/conformance.cpp)、[C#](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/runtimes/csharp/tests/OpenBone.Runtime.Tests/ConformanceTests.cs)、[Flutter](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/runtimes/flutter/openbone/test/conformance_test.dart)、[Haxe](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/runtimes/haxe/test/Conformance.hx) 等对照入口。|运行 TS 核心。未编译或验证原生端、桌面和移动端。|

[根许可](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/LICENSE)与 [core](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/core/LICENSE)、[runtime](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/runtime/LICENSE) 均为 MIT。若后续包含其代码或实质片段，应保留 2026 UX Century and OpenBone contributors 的版权及许可全文。资产与间接依赖需另核，例如 [编辑器](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/apps/editor/package.json) 的 MediaPipe Tasks Vision 1.2.3、[脚本](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/scripting/package.json) 的 quickjs-emscripten、[服务](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/mcp/package.json) 的 SDK、canvas、gifenc，均未引入。影舞只接收数据，使用已有骨架求解器独立编写映射、滤波与轨道，不依赖其代码。

## 可复现测量

在独立目录检出以上固定 SHA。测试环境为 Windows、Node 24.24.0，隔离依赖 earcut 3.0.1、zod 4.1.0、Vitest 3.2.4，pnpm 安装时禁用脚本，工作区包 @openbone/core 指向该检出的 packages/core。仅测试所需依赖，无桌面构建。下列命令前两行在 OpenBone 根目录，后两行在影舞根目录运行。

```powershell
$env:OPENBONE_SOURCE = (Get-Location).Path
.\node_modules\.bin\vitest.cmd run packages/core/test/retarget.test.ts packages/core/test/lipsync.test.ts packages/core/test/history.test.ts packages/runtime/test/mocap.test.ts packages/runtime/test/cleanup.test.ts packages/runtime/test/runtime.test.ts
# 切换到影舞根目录
node tools/mocap-benchmark.mjs
node --experimental-transform-types tools/openbone-compare.mjs
```

6 个文件共 40 项通过，Vitest 2.23 秒。影舞基线 6a7a93b 的制作台含姿势库和状态机，无人体跟踪导入。测量脚本 16672f4 用 [CC0](../../samples/LICENSE.md) 纸盒信使 21 骨、301 帧，预热 4 轮后 25 轮。影舞旧版 idle 纯播放 p50/p95 为 5.65/10.40 ms，OpenBone 将原创两段手臂信号转成 602 个键为 2.06/3.63 ms。两项任务不同，旧版播放仅作回归参考，不据此排名。脚本的 CPU 是 Node 进程时间，RSS 为该进程当时的总量。

[对照程序](../../tools/openbone-compare.mjs) 将同一份 JSON 与图集尺寸交给两侧，30 Hz 采样含首尾。表内为世界坐标欧氏距离，未渲染像素，未测 GPU 或显存。导入报告无缺图、无警告。另有原创三顶点加权网格，含混合绑定。

|动作|帧|骨原点对|顶点对|原点最大偏差|顶点最大偏差|
|---|---:|---:|---:|---:|---:|
|idle|73|1533|6132|0.0375002|0.0922488|
|walk|37|777|3108|2.84e−14|0|
|wave|70|1470|5880|1.37406|2.19336|
|三角网格 bend|31|62|93|0|0|

wave 最大差异发生于 0.4 秒的 near-glove。此刻 near-upper-arm 在 0.18 至 0.41 秒间由 −9° 转至 140°。同一曲线控制点 [0.38,0,0.62,1] 在[影舞十段折线](../../src/core/spine43.js)得 138.35219°，[OpenBone 二分反求](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/core/src/math.ts#L126-L145)得 139.34863°。层级旋转放大了末端差异。OpenBone 并非 Spine 精度基准，保留现有兼容算法，并把该例作为单独曲线探针。

## 工程取舍

优先把跟踪和转键分开。影舞沿用本地工具提取视频、编辑器或无头进程转换关键点的边界，避免在包内引入模型和浏览器 GPU 前置条件。首轮使用新动画和撤销记录，覆盖控制误差、跟踪遮挡、站姿滑脚与非水平绑定。相比 OpenBone 的编辑器直接视频入口，外部提取多一步，换得可复用 JSON 和无头处理。后续再针对 GPU 设备、相机追踪、动画区间覆盖、分层状态机和原生对照包验证。