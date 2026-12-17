# 影舞 0.8.3 · 游戏约束与引擎验收

2026-12-17，本地基线 cf4a791，Unity 混合基准 9ec1f16，Godot 混合基准 5514c29。测试机为 Windows x64、i7-11800H、Intel UHD 和 Node 24.24.0。本轮直接依照影舞原有 [Skeleton 求值](../../src/core/skeleton.js)、[4.3 属性映射](../../src/core/spine43.js)、[运动模型](../../src/core/motion.js)开发，没有移植第三方运行库。

## 制作入口与兼容性

从菜单导出 Unity 或 Godot 实时骨骼包。先看包根目录的 shadow-dance.runtime.json。每条约束的 mode 字段表示 live 实时求解或 sampled 保留组内采样。旧工程格式不变，建议在备份副本中成套更新生成的脚本和数据。Unity 的普通包仍为 schema 1 / 2，实时变换使用 schema 3。Godot 有实时约束时使用版本 2，骨骼轨道存储七个局部姿态通道。该格式要同时更新 Rig/player.gd 和 Rig/skeleton.json。之前的独立包仍带有自己的匹配脚本。

* [Unity 运行时](../../src/core/unity-rig-motion.js)与[Godot 运行时](../../src/core/godot-rig-constraints.js)按顺序穿插一骨、双骨 IK 与变换，最后应用多组固定频率物理。实时变换包含常规世界变换以及 4.3 局部或世界映射、偏移、缩放、钳位和叠加。多重通道按声明顺序累积。物理目标先经过 IK 与变换，避免后一个弹簧重复使用前一个弹簧已改变的目标。
* Unity 支持 SetBone、ClearBones、ResetPhysics。Godot 使用 set_ik_target、clear_ik_targets、set_bone_offset、clear_offsets、set_wind 和 clear_wind。设置风力影响后续步长，重新 seek 按当前值回放。Godot 4.3 在适用条件下求解非均匀缩放双骨链，支持柔度与伸缩。4.2 / 4.3 均可调整混合、弯曲方向、弹簧参数和重置键。
* Godot 保留原动画采样率及关键时间点，对 47 Hz 等非整倍频物理额外采集局部输入。目标、子树及物理响应在引擎中求解。两端远距离跳转均最多回算 600 个步长。Godot 画面和物理解算使用单精度向量，离散采样之间的曲线、跨零缩放、镜像和跨片段转场未穷举。
* 路径、滑块、皮肤限定、动态继承、特殊继承、旧版本地或相对变换、映射到世界根骨、部分参数驱动和不支持的物理键仍整组回退。Godot 对循环 IK 及旧版伸缩 IK 也会回退。整组回退避免同一祖先链被重复求解，手动移动采样目标不会触发新解。Unity 的画面效果和 Godot 的实时求解不是相同的验收环境。

## 复测

在源码目录运行，下列路径需换成已安装的工具。Godot 指向带 console 的 4.5.1。UNITY_MANAGED 是本机现有 UnityEngine.CoreModule 等程序集的目录，ROSLYN_CSC 是对应的 Roslyn 编译器。不要把本机程序集并入源码或分发包。

~~~powershell
$env:UNITY_MANAGED='D:/local/Managed'
$env:ROSLYN_CSC='D:/local/Roslyn/csc.exe'
node tools/unity-rig-test.mjs .audit/UnityQA
node tools/unity-rig-bench.mjs
$godot='D:/local/Godot_v4.5.1-stable_win64_console.exe'
node tools/godot-constraints-test.mjs $godot
node tools/godot-mixed-bench.mjs $godot
node tools/godot-rig-test.mjs .audit/GodotQA $godot --capture
node tools/runtime-contract-test.mjs
~~~

[Unity 数值回归](../../tools/unity-rig-test.mjs)通过 .NET Framework 实际运行生成的 C#。与编辑器对照 3,261 帧、68,481 组矩阵、273,204 顶点，最大绝对差 0.00001550，原门限保持为 0.0001。新加入的三组共 657 帧，包含纯变换、4.2 和 4.3.13 混合约束，最大差 0.00001523。移动和恢复非整帧目标、schema 1 和 2、缺序列字段的早期包、裁剪与事件继续通过。Roslyn 引用本机 UnityEngine 程序集编译组件与验收器通过。

[Godot 实机](../../tools/godot-constraints-test.mjs)先复核原单骨与双骨、平移弹簧、缩放目标和转场的 12 个采样点。再对两个混合角色每个逐帧比较 61 个姿态、7 骨的 6 个矩阵分量。4.2 最大绝对差 0.00001492，4.3.13 最大差 0.00001923，均低于原 0.002 门限。检查 30 和 47 Hz 两个刚体、风力调整、恢复、手动目标、连续推进及动态变换。纸盒信使的飘带改为实时旋转物理，Godot 4.5.1 实际导入并通过无头与 Intel UHD OpenGL 两轮。3 皮肤 × 3 动作 × 3 时间点共 27 张截图、567 组矩阵、18 个网格探针、12 个事件，最大差 0.00004578。

## 性能与取舍

| 样例与测量口径 | 0.8.2 | 0.8.3 |
|---|---:|---:|
| Unity，纸盒信使 IK、动态变换、弹簧的差量轨 | 6 | 0 |
| Unity，rig.json 字节 | 80,376 | 41,366 |
| Unity，导出中位数 ms | 31.044 | 2.824 |
| Unity，离线 C# Seek p50 / p95 µs | 4.6 / 4.8 | 5.6 / 9.6 |
| Godot 4.2 格式，7 骨组合，skeleton.json 字节 | 35,356 | 31,890 |
| Godot 4.3.13 格式，同场景含映射，skeleton.json 字节 | 35,507 | 32,568 |
| Godot 4.2 格式，导出中位数 ms | 4.265 | 6.520 |
| Godot 4.3.13 格式，导出中位数 ms | 4.046 | 6.043 |
| Godot 4.2 格式，Advance p50 / p95 µs | 33 / 34 | 188 / 270 |
| Godot 4.3.13 格式，Advance p50 / p95 µs | 33 / 34 | 215 / 311 |

两个导出基准均预热一次后取 11 次中位数。[C# 基准](../../tools/unity-rig-bench.mjs)预热 2,000 次，正式定位 30,000 次，均无第 0 代 GC。[Godot 基准](../../tools/godot-mixed-bench.mjs)在真实 headless 引擎中预热 60 次，正式推进 600 次，不含贴图及 GPU 绘制。实时变换减小了数据体积，Godot 多步补算使 CPU 开销升高。不能将新增实时能力描述成普遍加速。

## Unity 编辑器待验收

Unity Hub 仍指向未挂载的 F 盘，检索可用安装路径没有发现 Unity.exe。没有运行商业编辑器、编译着色器或得到 Unity 实机截图。自动入口 [Verify-UnityRig.ps1](../../src/core/unity-rig-player.js) 已通过 PowerShell 语法解析及缺失编辑器的拒绝测试。解压上述 UnityQA 目录内的 Unity-LiveQA.zip，在独立目录运行下列命令。

~~~powershell
./Verify-UnityRig.ps1 -UnityExe 'D:/Unity/Editor/Unity.exe'
~~~

自动脚本建立新项目，检查顶点位置、UV、颜色、暗色、裁剪、材质、Shader 错误及实际截图数量，记录 rig-report.json 和每张图的 SHA-256。组合夹具使用 schema 3，离线核实 15 个姿态、207 次非空裁剪、27 个非零暗色。验收包额外要求截取 15 张非空图像。仅离线通过不能代替上述步骤，尚未获得 Unity 性能与渲染保真度结果。

## 故障处理

提取通用物理配置时，Unity 时间轨仍引用旧模块的局部字段表。组合导出立刻失败，改为共享显式字段顺序后重跑所有 C# 测试与三端契约。Godot 原用例将旋转弹簧标为只能采样，新功能使此断言失败。改为正向验证实时旋转，并保留旧版伸缩 IK 和皮肤限定刚体两类回退断言。旋转物理另经混合姿态数值和纸盒信使真实渲染核验。
