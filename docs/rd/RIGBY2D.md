# Rigby2D 源码核验与同素材比较

2026-12-17 核验 [GitHub 仓库](https://github.com/jaisurya-dev-art/rigby2d)，git ls-remote HEAD 与 GitHub API 的[固定快照](https://github.com/jaisurya-dev-art/rigby2d/tree/77bc7d43b407d727ab509cb106a2734b6bc359ab) 一致，版本 0.6.2。整仓浅克隆连接重置，归档下载重试超时。改用 GitHub API 选择 62 个文件并按该提交 tree 的 Git blob SHA-1 校验。包括全部 src/core、所测脚本、夹具、选读的编辑器与 Unity 文件。未以仓库介绍或提交时间推定功能完成度。

## 许可和边界

[根包](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/package.json#L5)、[Rust 工作区](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/runtimes/rust/Cargo.toml#L8)、[Unity 包](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/runtimes/unity/com.rigby2d.unity/package.json) 声明 MIT OR Apache-2.0，附 [MIT](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/LICENSE-MIT) 和 [Apache-2.0](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/LICENSE-APACHE) 两份原文。GitHub 自动识别只显示 Apache-2.0。后续如需引入具体文件，应核对单文件声明与依赖，选择许可并保留相应版权与条款。[演示素材](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/branding/DEMO-LICENSE.md) 另有限用和再分发规定，对比测试使用影舞 [CC0 原创样例](../../samples/LICENSE.md)。本轮未引入第三方实现、模型、演示资源或运行库。Whisper 模型、MediaPipe 资源、Tauri 插件等依赖需要单独审核，不能由上述根许可推出。

## 功能证据

| 范围 | 源码核查及实测边界 | 影舞可采取的方式 |
|---|---|---|
| 自动绑定与网格 | [部件分析](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/autorig.js#L113) 用 alpha 轮廓、名称、位置及人工覆盖确定角色部位。[组装](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/autorig.js#L193) 产出普通骨骼、IK 和网格。[网格生成](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/meshgen.js#L31) 与自动绑定脚本通过合成分层测试。未跑真实 PSD 文件解析。 | 将分类来源与低置信部位做成可编辑预览，允许先改映射再一次提交。已有绑定默认保留。 |
| 重定向 | [骨名与角色匹配](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/retarget.js#L16)、[转移实现](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/retarget.js#L75) 支持手动映射与尺寸、初始姿势补偿。实测包含异名、异尺寸及世界姿势模式。 | 分开验证关节角度、末端位置与接地漂移，事件名与插槽映射另报。 |
| SKEL | [读取](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/binary.js#L269) 接受 4.2 和 4.3，4.2 只实现子集。[写出](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/binary.js#L1448) 以 4.3 结构为目标，拒绝旧约束结构、部分序列和非规定拓扑。[4.2 测试](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/test/binary42.test.js) 是手工编码的读取夹具。二进制自往返通过，未据此推断官方读取兼容。 | 按版本建立功能矩阵，写出前逐项检查，受限类型拒绝或明确警示并保留 JSON。 |
| 实时解算 | [IK](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/pose.js#L415)、[变换与路径](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/constraints.js#L392)、[物理积分](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/constraints.js#L622) 与滑动约束有具体实现。约束测试通过。 | 在可证明解算顺序的组合上先启用实时求值，复杂混合显式保留差量，再用同一组动态目标比较误差。 |
| 跨平台运行时 | [C# 求解分派](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/runtimes/unity/com.rigby2d.unity/Runtime/Core/SkeletonPose.cs#L506)、[网格裁剪与双色通道](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/runtimes/unity/com.rigby2d.unity/Runtime/Core/MeshBuilder.cs#L140)、[C# 逐帧对照](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/runtimes/unity/com.rigby2d.unity/Tests~/Golden/GoldenTests.cs#L1) 和 Rust 工作区确实存在。此次未构建其 Rust、Godot、Unity，无法断言引擎实际渲染通过。 | 使用同一份独立矩阵、顶点、颜色和事件参考测试 JS 与各原生引擎。引擎内截图验收单独记录。 |
| 自动口型 | [时间及口形](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/lipsync.js#L204) 支持字词、响度和外部时间文件，[写入插槽](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/lipsync.js#L395) 有测试。[弹窗](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/editor/lipsyncui.js#L88) 调用[独立 Worker](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/editor/whisper.worker.js#L32) 推理。未下载识别模型，未验证中文口型或端到端语音识别。 | 区分自动识别、导入时间轴和响度对齐，预览口形映射与缺失项后可整体撤销。 |
| 动捕 | [清洗与接触](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/mocap.js#L321)、[求解](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/mocap.js#L431) 和关键帧精简在合成关节点测试通过，真人视频推理未测。 | 记录接地误差、遮挡帧和锁定帧保留情况，保留原始时间戳。 |

## 可复现实测

Node 24.24.0，Windows x64。将独立检出的、已核对提交的源码路径填入下方命令。测试无需安装包或启动外部脚本。首次分文件获取漏取 test/fixtures/figure.js，导致 autorig 载入失败。按同一提交补齐该夹具，并增加偏移和动捕测试，完整复测选定的 10 个文件通过 85/85，跳过 0，耗时 548.4166 ms。这是有界的核心测试，未覆盖整套产品。

~~~powershell
$rigby = 'D:\sources\rigby2d'
Push-Location -LiteralPath $rigby
node --permission --allow-fs-read=. --test --test-isolation=none test/autorig.test.js test/binary.test.js test/binary42.test.js test/clipping.test.js test/constraints.test.js test/constraintdata.test.js test/constraintoffsets.test.js test/meshgen.test.js test/lipsync.test.js test/mocap.test.js
Pop-Location
node --permission --allow-fs-read=. --allow-fs-read="$rigby" tools/rigby-pose-compare.mjs "$rigby"
~~~

[原始比较报告](rigby-pose.json) 记录输入和求解器 SHA-256、CPU、逐动作最大差异、最差帧及计时。影舞基线 6a7a93b，纸盒信使原始 3.8.75 JSON，两边独立解析，60 Hz 含各动作末帧，21 根骨骼 × 357 帧，共 7497 组世界矩阵。采用坐标排列转换后最大分量绝对差。两者均未被设为官方真值。

| 动作 | 帧 | 矩阵线性项最大差 | 平移最大差（工程像素） |
|---|---:|---:|---:|
| idle | 145 | 0.001628 | 0.031331 |
| walk | 73 | 0 | 0 |
| wave | 139 | 0.023924 | 1.311793 |

wave 最大差在 0.4 秒的 near-hand 的 x。源动画上臂在 0.18 至 0.41 秒内从 −9° 转至 140°。影舞 [sampleValue](../../src/core/skeleton.js#L39) 在此曲线使用 [十段插值](../../src/core/spine43.js#L8)，Rigby2D 用[迭代求根](https://github.com/jaisurya-dev-art/rigby2d/blob/77bc7d43b407d727ab509cb106a2734b6bc359ab/src/core/curve.js#L76)。额外诊断只在派生对象上将相同四个控制点包为分通道表示，由影舞已有求根路径计算，最大平移差降至 0.001849 像素。该诊断未计入正式性能与差异数据。为保护已有官方差分目标，保留现有曲线规则，后续按版本与授权参考实现比较。

同进程依次预热各 2000 帧、各计时 10000 次，影舞 JS 姿势求值 p50/p95 为 25.4/43.3 µs，Rigby2D 为 3.2/4.4 µs。差距提示应进一步分析逐帧对象分配、轨道查询和无约束路径。两边上层调用提供的附加功能不同，结论仅适用于本次求值路径。未含图集、光栅渲染、编辑器启动、交互、GPU 或显存，不能折算成产品帧率。
