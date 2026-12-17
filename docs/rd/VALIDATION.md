# 影舞 0.8.2 测试报告

2026-12-17，Windows x64，i7-11800H，Node 24.24.0，Intel UHD，Edge 149。应用版本以 bd1cf8f 为准。之后的提交增加比较工具和报告。便携程序使用 Node 24.22.3，另做桌面和 CLI 验收。以下结果限于实测组合。[可机读数据](evidence.json)保留各轮耗时、差分结果、Godot 截图哈希、各次回归的用例名与计时。GPU 原始记录另见[硬件测试](WINDOWS-GPU.md)。

## 1. 五方同源比较

[统一入口](../../tools/compare-suite.mjs)在 20 个独立进程依次运行三段动画及一组独立数学夹具。对[原创 CC0 纸盒信使](../../samples/LICENSE.md)生成统一的 Spine 4.2.0 JSON。所有进程核验输入 SHA-256 为 `0c3af190f97a8c099000d30b49d6cf1e4793e6b122185608d8f7a2388178021a`。运行的是 JS 核心或 TypeScript 核心和适配器。Spine 一栏指本机独立的 Spine Core 4.2.121。商业编辑器未运行。

### 世界坐标与变形

每次播放检查 21 根骨骼的六个世界矩阵分量，60 Hz，含首尾。前三列为相对影舞的最大平移分量绝对差。最后一列以独立公式为基准，测试两个骨骼、三个顶点、每顶点两组权重。单位为工程像素。

| 求值器 | idle，145 帧 | walk，73 帧 | wave，139 帧 | 加权三角形，61 帧 |
|---|---:|---:|---:|---:|
| 影舞 | 参照 | 参照 | 参照 | 9.456 × 10⁻⁷ |
| Spine Core | 0.00001133 | 0.00001159 | 0.00002411 | 4.307 × 10⁻⁷ |
| Rigby2D | 0.031331 | 0 | 1.311792 | 3.553 × 10⁻¹⁵ |
| Bone 2D | 0.00001104 | 0.00001093 | 0.00001474 | 9.456 × 10⁻⁷ |
| OpenBone | 0.031331 | 2.84 × 10⁻¹⁴ | 1.311468 | 9.456 × 10⁻⁷ |

三角形误差要求小于 0.0001，五方通过。[逐点公式](WEIGHTED.md)不包含非线性曲线或 FFD。三段动作中，影舞与独立 Spine 参考的轴分量差均小于 0.000001。本组测试对平移与轴分量分别执行 0.0001、0.00001 的上限检查。其他求值器间的差异按实测保留。

wave 在 0.4 秒附近，上臂快速转动使不同贝塞尔求值方式的角度差放大到手部。影舞的十段插值和另外两家的迭代反求有不同结果。具体控制点、角度和隔离试验见 [Rigby2D](RIGBY2D.md) 与 [OpenBone](OPEN-BONE.md)。保留与独立参考吻合的算法。不能用简单三角形的结果推断复杂曲线表现。

### walk 运行成本

[计时脚本](../../tools/compare-pose.mjs)的首轮数据在 evidence.json 的 pose 字段，另一次完整运行在 recheck 字段。加载 5 次预热、25 次正式计时，含 JSON 解析和骨架实例化，不含图片解码。播放预热 20 轮，正式 100 轮，每轮 73 个采样点。单次耗时含该引擎适配器必要的重置、插值和世界矩阵更新。内存为进程 RSS，含工具开销，Bone 2D 包括 Vite，OpenBone 包括 TypeScript 转换。CPU 为 7,300 次求值所在计时区间的进程 CPU 时间，短时测量受 Windows 计时粒度影响。

| 求值器 | 加载中位 ms | 求值 p50 µs | 求值 p95 µs | CPU ms | RSS MiB |
|---|---:|---:|---:|---:|---:|
| 影舞 | 0.4434 | 5.7 | 6.8 | 94 | 61.90 |
| Spine Core | 0.5116 | 4.1 | 4.7 | 32 | 67.90 |
| Rigby2D | 0.5077 | 3.7 | 5.5 | 109 | 64.09 |
| Bone 2D | 0.6994 | 3.9 | 4.8 | 62 | 137.60 |
| OpenBone | 0.5236 | 11.1 | 19.2 | 125 | 176.97 |

这条小型动作上，影舞加载中位数较低，求值耗时仍高于另外三套实现。只测了 CPU 骨架计算，不能折算为显示帧率。各适配器对随机定位和按顺序推进的工作量不同。运行环境、输入版本和初始化方式详见脚本。

## 2. 影舞基线与回归

| 项目 | 基线 6a7a93b | 集成版 | 说明 |
|---|---:|---:|---|
| walk 每姿态 p50 | 35.0 µs | 5.7 µs | 各 5 进程的中位数，耗时下降约 84% |
| 1001 骨、6 万键的 240 次求值 | 434 ms | 82 ms | 各 5 次，中位数 |
| 相同大工程浏览器 120 次求值 | 281 ms | 92 ms | 下列浏览器数据各 3 次，中位数 |
| 首次保存 80,802,299 字节 | 7,503 ms | 7,548 ms | 写入 19 项，未观察到提速 |
| 更改单项后保存 2,110,417 字节 | 178 ms | 171 ms | 写入 1 项，复用 18 项 |
| 无更改再次保存 | 97 ms | 96 ms | 写入 0，复用 19 项 |
| 重新打开 | 1,103 ms | 1,048 ms | 恢复全部 8 张图片 |
| WebGL2 绘制次数 / 秒 | 164.77 | 165.06 | 独立 1024² 渲染场景，一次短时采样。0.8.3 复核确认相机裁切了角色上部，详见[完整构图复测](COMPARE-083.md)。 |
| WebGL2 每帧 p50 / p95 | 2.8 / 5.1 ms | 2.0 / 3.1 ms | 含同步读回，排除回调间隙 |

浏览器项目测试交替运行旧、新、新、旧、旧、新版本。每轮验证中断、完整性校验、非法引用拦截和旧版本恢复。保存、重开的小差距受磁盘缓存及调度影响。大幅改善集中在姿态计算。独立 GPU 采样的最忙 3D 引擎平均值 35.14% → 31.28%，共享显存峰值 94.14 → 89.91 MiB，专用显存为 0。仅有这一款集显的短测。[测量粒度和原始数据](WINDOWS-GPU.md)。

[全套入口](../../tools/test_all.mjs)先后得到 71/71、81/81、82/82、82/82，四轮均 0 失败、0 跳过。用例覆盖五语、圆底锥形骨骼、主题、绘画、饥荒、Spine、Spriter、DragonBones、Live2D 接口、粒子与拖尾、镜头、混音、姿势、恢复、无头和浏览器工作流。Live2D 的模拟接口、独立 SDK、外置视频模型、Unity 编辑器均有独立验证边界。全套通过不表示这些外部环境都已验收。

[种子测试](../../tools/edit-sequences-test.mjs)从 1 开始，200 个种子各 250 步，11.532 秒。50,000 步含 4,800 次保存重开检查、3,000 次分支隔离检查，并覆盖上限 60 步的历史、连续撤销重做和抛错时的嵌套提交回退。工程目录故障由 [project-load-test](../../tools/project-load-test.mjs)另测。未模拟整机断电。

## 3. 格式与游戏运行时

| 入口 | 核验内容 | 结果 |
|---|---|---|
| [新写出器](../../tools/skel-sdk-audit.mjs) | 同一内容分别写 JSON 和 SKEL，外置运行时独立读取 | 4.2.121 共 3 工程、7 动作、858 姿态、20,169 矩阵、76,680 顶点、2 事件。4.3.13 共 6 工程、12 动作、1,163 姿态、21,511 矩阵、79,116 顶点、4 事件。两组最大差均约 0.00010014。 |
| [CLI 实际输出](../../tools/skel-output-e2e.mjs) | 4.2.0 和 4.3.13 裸文件、图集包、预演无写入、重开 | walk 第 0.37 秒各比对 512² 像素，通道容差 2，均无超差像素。 |
| [4.3.14 参考差分](../../tools/spine43-sdk-audit.mjs) | 44 对原始 JSON / SKEL，213 动作，61 点各一路。测试原文件读取、预览和再导出 JSON。 | 每路 12,993 姿态，3,440,339 个颜色分量，顺序错误 0。网格坐标 2,250,288 和 2,250,282 个，最大差 0.001709 和 0.000977。骨架分量差大于 0.01 的数量为 0。额外 840 个物理姿态通过。此处 exportSkel 表示 SKEL 输入后导出 JSON，不能作为 44 对二进制写出通过的依据。 |
| [Godot 4.5.1](../../tools/godot-rig-test.mjs) | 实际导入、无头播放、Intel UHD OpenGL 绘制 | 27 次截图，567 组骨矩阵，最大差 0.00004578。另在引擎中运行[实时约束测试](../../tools/godot-constraints-test.mjs)，含动态目标、缩放、转场和弹簧，最大差约 0.00000760。 |
| [Unity 离线](UNITY-RUNTIME.md) | 独立 C# 及本机程序集编译，旧包重放、裁剪、双色及 IK、物理 | 2,604 帧、54,684 矩阵、218,232 顶点。组合样例 207 次裁剪、27 次非零暗色。未运行 Unity 编辑器，Shader、最终画面和真机开销待测。 |

实时求解使单骨 IK 样例导出中位数由 44.376 ms 降至 3.147 ms。凹轮廓和双色现会实际执行，组合样例离线 Seek p95 从 4.6 增至 43.3 µs。IK 加物理从 4.6 增至 8.8 µs。不能忽视这部分运行成本。复杂约束使用保留的采样路径，需先看包内清单再决定是否适合实时操纵。

## 4. 制作与自动化

* [PSD 浏览器用例](../../tools/layer-binding-browser-test.mjs)生成 64 个图层。原导入耗时 27.5 ms，集成版导入 28.7 ms。批量绑定另用 25.9 ms，新增 128 骨、896 顶点，静止画面差异 0，撤销一次恢复单根骨，重做恢复 129 骨。该样例不含复杂的多岛剪影。
* [迁移](RETARGET.md)使用两个原创样例实测，9 根骨、108 键，两个未映射插槽明确提示。线性精简从 6,002 键降至 1,201 键，120 Hz 共 6,001 次回放，单通道最大误差小于 0.05。非线性和区间外内容保留。
* [视频](MOCAP.md)在真人视频 836 个采样点检出人体 725 次，14 骨、7,069 键。该片未检测出稳定支撑脚，锁脚另用合成片验证 42 帧。不能把检出率当作姿态精度。
* [自动化](AUTOMATION.md)用打包的 animcli.exe 载入纸盒信使，执行呼吸动作插件，四帧的非透明像素依次为 18,812、18,381、18,987、18,812。再渲染 PNG 并导出 4.3.13 SKEL 图集包。预演、事务、分支失败和过期文档保护另见[工作流测试](../../tools/workflow-e2e.mjs)。可见像素检查不能判断表演质量。
* 最终桌面程序用独立配置两次启动，载入 21 骨示例，核对导出入口、两个主题、自定义骨骼与重启恢复。两个最终程序解压出的 181 和 182 个应用文件已逐字节对照源码。

## 5. 复现

需要 PowerShell、Node 24.24.0、Edge、Playwright、Godot 4.5.1 和 Windows 的 .NET 工具。测试目录采用新的空目录。外部比较须自行准备已核验的本地代码、依赖和许可允许的参考 SDK，具体提交见[项目清单](README.md)。源码、视频、模型和 SDK 的分发边界见[许可审计](LICENSES.md)。Bone 2D 依赖工作区 Vite，OpenBone 依赖已解析的工作区包。Node 的 TypeScript 转换可显示实验性警告。

~~~powershell
$env:OSSA_PLAYWRIGHT = 'D:/dependencies/node_modules/playwright'
$env:OSSA_GODOT = 'D:/tools/Godot_v4.5.1-stable_win64_console.exe'
$run = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $run | Out-Null
$env:ANIMCLI_TOKEN_DIR = "$run/instances"
$env:OSSA_RUNTIME_DIR = "$run/runtime"
node tools/test_all.mjs
node tools/edit-sequences-test.mjs 1 200 250
node tools/godot-rig-test.mjs "$run/godot" $env:OSSA_GODOT --capture
node tools/godot-constraints-test.mjs $env:OSSA_GODOT
node tools/compare-suite.mjs D:/src/rigby2d D:/src/Bone-2D D:/src/open-bone D:/sdk/4.2.121/dist > "$run/five.json"
node tools/skel-sdk-audit.mjs D:/sdk/4.2.121/dist/index.js
node tools/skel-sdk-audit.mjs D:/sdk/4.3.13/dist/index.js
$env:OSSA_STRESS = '1'
node tools/spine43-sdk-audit.mjs D:/fixtures/paired43 D:/sdk/4.3.14/dist/index.js
node --expose-gc tools/performance-history-test.mjs
node tools/project-load-test.mjs
~~~

基线性能复测时在对应版本下运行脚本。用同一份浏览器脚本时将 OSSA_BROWSER_ROOT 指向要测的源码根目录。硬件测量需安装 PowerShell 7，见[采样命令](WINDOWS-GPU.md)。单引擎诊断可用 `node --expose-gc --experimental-transform-types tools/compare-pose.mjs shadow . wave`，或[网格脚本](WEIGHTED.md)。

## 6. 未覆盖的横向指标

目前五方统一实测覆盖 JSON 初始化、骨骼时间采样、部分 CPU 和进程内存、简单蒙皮精度。只有影舞做了真实 WebGL 采样、大工程保存恢复、桌面操作和多端导出。没有五方等效的编辑器 GPU、显存、端到端延迟、大型工程读写、任务计时、全部格式导出、AI 独立完成率或崩溃恢复排名。Rigby2D 与 OpenBone 仅核验本次所需的源码子集，商业 Spine 编辑器和 Unity 编辑器缺实测环境。不能把无数据项填零，或从功能入口推断完成率。
