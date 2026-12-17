# 五方实测 · 完整角色与大工程

2026-12-17，影舞 0.8.3 研发测试。使用[原创 CC0 纸盒信使](../../samples/LICENSE.md)，让五套运行库在浏览器内逐帧算出世界矩阵。共用影舞的 WebGL2 渲染器、附件名序列、图集、相机和读回方式。**本测试可以比较骨骼求值及其对最终画面的影响，无法据此给五款编辑器的原生渲染性能排名。** 未启动商业 Spine 编辑器。

[原始记录](compare-083.json)含三轮逐进程读数、六次前后配对和大型工程各次读写。无需安装竞品即可运行 `node tools/compare-verify.mjs` 复核各轮输入、画面摘要、计数器、中位数与读写一致性。已复核通过。新采集需要下文列出的运行环境。检查旧版 GPU 基准时发现相机中心错误，角色仅下部入画。保留[旧数据并标注适用范围](WINDOWS-GPU.md)。本轮改用完整构图，增加每帧边界检查和截图核对。

## 画面与求值

- 测试版本为影舞工具 `9828382`、[Rigby2D 0.6.2](RIGBY2D.md)、[Bone 2D 1.7.1](BONE-2D.md)、[OpenBone 0.4.20](OPEN-BONE.md) 及独立的 Spine Core 4.2.121。使用同一组[适配器](../../tools/compare-adapters.mjs)调用各自的求值 API。重用适配器前后复跑 Node 的 20 项姿态与[加权三角形](WEIGHTED.md)基准，输入摘要与误差结果一致。
- 输入为 21 骨、21 槽的 Spine 4.2.0 JSON。SHA-256 为 `0c3af190f97a8c099000d30b49d6cf1e4793e6b122185608d8f7a2388178021a`。每轮每家按 60 Hz 比对待机 145、挥手 139、行走 73 个姿态。检查每根骨骼六个世界矩阵分量。选用的槽时间线上只有附件切换，测试先验证这一条件，由影舞统一处理切换。各运行库实时求解，未回放预先记录的世界矩阵。
- 画布 1024 × 1024，相机 (0, 132)，缩放 3。所有检测姿态的最小边距为 70.91 像素。每段动作的首帧、第 24 帧和中点帧完整读回 RGBA，任一分量差超过 2 计为一个超差像素。三轮共 135 次全图对照。画面至少含 244,809 个非透明像素。每轮保存五家各三张第 24 帧 PNG。三轮同一家同动作的世界矩阵、图像、PNG 与模块集合摘要均一致。

| 相对影舞 | 挥手全程最大平移分量差（工程像素） | 挥手 0.4 秒超差像素 | 挥手中点超差像素 | 待机 0.4 秒超差像素 |
|---|---:|---:|---:|---:|
| Rigby2D | 1.311792 | 72,218 | 8,064 | 147 |
| Bone 2D | 0.00001474 | 0 | 0 | 0 |
| OpenBone | 1.311468 | 72,217 | 8,064 | 147 |
| Spine Core | 0.00002411 | 0 | 0 | 0 |

其余六个取样时刻均无超差像素。影舞与自身逐字节相同。其他库的零超差只说明这些采样图在容差内。差异集中在贝塞尔动作，和[独立姿态测量](VALIDATION.md)一致。可在离线对照页选择「挥手」及 Rigby2D 或 OpenBone，在画面左侧手掌与手臂处左右拖动。该页面从同一轮的 15 张实测 PNG 生成。Edge 已验证 12 种动作与对象组合、36 次按钮切换。

## 硬件渲染负载

Windows x64，i7-11800H，Node 24.24.0，PowerShell 7.7，Edge 149.0.4022.52，ANGLE D3D11，Intel UHD Graphics 0x9A60。正序、反序、正序共三轮，每家每轮新启独立 Edge，合计 15 次。拒绝软件渲染或 GPU 身份不明的结果。以下均为三轮各指标的中位数。

[逐帧代码](../../tools/compare-browser-workload.mjs)在每个 requestAnimationFrame 回调执行一次行走求值和绘制，时间取 0 到 71 除以 60 秒，循环播放。每次绘制同步读回 1 个中心像素，预热至少 60 帧后总计 19,822 个计时帧。帧耗时包括提交和读回等待，回调间隔另列。求值列包括骨骼矩阵复制和槽切换。帧率受回调调度影响，回调间隔也不能替代输入到屏幕的操作延迟。

| 求值库 | 帧/秒 | 帧耗时 P50 / P95 (ms) | 回调间隔 P95 (ms) | 求值及复制 P50 / P95 (µs) |
|---|---:|---:|---:|---:|
| 影舞 | 163.905 | 3.530 / 6.380 | 6.995 | 85 / 225 |
| Rigby2D | 164.471 | 3.440 / 5.495 | 6.375 | 80 / 200 |
| Bone 2D | 164.488 | 3.510 / 5.590 | 6.405 | 65 / 125 |
| OpenBone | 162.687 | 3.825 / 6.670 | 7.430 | 135 / 365 |
| Spine Core | 164.616 | 3.335 / 5.200 | 6.280 | 55 / 125 |

[进程组采样](../../tools/windows-gpu-profile.mjs)以 CDP 获取该次浏览器 PID 集合。CPU 为进程组累计 CPU 时间差除以计时帧数。Windows GPU 和内存计数器每次取六个样本，共 90 个。每个样本按引擎合计命中 PID 后选择最忙引擎，实测均为 3D。内存取样本峰值，工作集可能重复计数共享页。核显的专用显存读数为 0 MiB，报告共享 GPU 内存。该结果不能推断独显上的显存需求。

| 求值库 | CPU ms/帧 | 3D 平均忙碌度 | 私有内存 / 工作集峰值 (MiB) | 共享 GPU 峰值 (MiB) |
|---|---:|---:|---:|---:|
| 影舞 | 4.564 | 44.784% | 329.008 / 516.832 | 84.609 |
| Rigby2D | 4.392 | 41.502% | 332.770 / 520.746 | 84.609 |
| Bone 2D | 4.449 | 46.204% | 341.805 / 540.555 | 85.715 |
| OpenBone | 4.848 | 42.095% | 351.906 / 544.988 | 87.457 |
| Spine Core | 4.313 | 45.903% | 348.105 / 537.078 | 88.844 |

## 影舞前后配对

使用[独立影舞入口](../../tools/windows-webgl-test.mjs)直接加载原始角色工程，顺序 A、B、B、A、A、B。和上一节的比较器分开测量。六次行走首帧均为 244,809 个非透明像素，RGBA 的 SHA-256 均为 `e407b813d0dfa880f1e2a79519f12c9f91427c2fe92f1e62452035f4361c215c`，与五方参照一致。

| 版本 | 帧/秒 | 帧耗时 P50 / P95 (ms) | CPU ms/帧 | 3D 忙碌度 | 共享 GPU 峰值 (MiB) |
|---|---:|---:|---:|---:|---:|
| A · cf4a791 | 164.373 | 3.5 / 5.4 | 4.646 | 50.612% | 101.04 |
| B · c5078df | 164.823 | 3.5 / 5.1 | 4.462 | 48.769% | 93.72 |

B 的第二次实测降至 148.139 帧/秒、P95 9.2 ms，已计入原始结果。仅三次、波动大，且 B 同时涉及渲染代码与附件名 `__name` 的枚举行为。不能归因于某个单独修改或宣称已有稳定提速。以下为实际读取的文件字节 SHA-256，换行转换会改变摘要。五方数据使用 A 的求值器和渲染器。

| 版本 | src/core/skeleton.js | src/render/renderer.js |
|---|---|---|
| A | `d4d558998f8dd1c57c0e1d3625b27a5f9d170cee96cf9266946c30eba72c08db` | `4e83f245f1c47c7830e01fa49ffe35c2ca1e78efae832b16e4e5500d672cd508` |
| B | `6bb2aa011399f7cb037799a7c702abcb944c06fccd451617b2c8f415749348a0` | `f41e37cfdd9d88defabb2633f1038fda90abf5d4a9fe439baf2e454ebcbe86d7` |

## 大型动画数据读写

[生成脚本](../../tools/compare-project-load.mjs)生成相同的合成 Spine 4.2 工程。1,001 根骨、60,000 个旋转键，无纹理，1,783,826 字节，SHA-256 为 `11bf4352570bcd141c6591c7e6256df89d7b10544651383bf250b29cd5439f5f`。每家使用独立 Node 进程，各步骤一次预热、五次测量取中位数。加载和重开包括内存文本解析、转换及实例化。写文件包括新建、写入、fsync 与关闭，另验证读回字符串完全一致。Spine Core 仅使用播放 API，未测写出。各家输出格式、项目模型和体积不同，不能视为同一编辑器保存命令的速度排名。

| 实现 | 加载 ms | 序列化 ms | 写入并刷盘 ms | 重开 ms | 输出字节 | 输出格式 |
|---|---:|---:|---:|---:|---:|---|
| 影舞 | 24.794 | 34.713 | 4.783 | 21.082 | 1,782,986 | Spine 4.2 JSON |
| Rigby2D | 29.593 | 21.667 | 4.946 | 20.434 | 1,764,017 | Spine 4.2 JSON |
| Bone 2D | 24.802 | 37.081 | 4.748 | 21.432 | 1,793,088 | Spine 4.3 JSON |
| OpenBone | 23.543 | 13.868 | 6.453 | 16.418 | 2,923,358 | OpenBone 工程 JSON |
| Spine Core | 23.547 | — | — | — | — | 未测 |

每个子骨 i 的第 k 个旋转键角度为 `(k−30) × (0.5 + (i mod 4) × 0.25)` 度，键间隔 1/32 秒。每 1/64 秒按独立三角函数公式核对，共 119,119 个矩阵，以唯一横坐标标识骨骼，允许同级重排。五家均低于 0.0001 上限。影舞和 Rigby2D 最大轴差为 2.22 × 10⁻¹⁶，Bone 2D 和 Spine Core 为 4.86 × 10⁻⁸，OpenBone 为 3.48 × 10⁻⁵，后者与[导入时的舍入](https://github.com/UXCentury/open-bone/blob/7664cbd398d641157947ba837c46ec839e4a5039/packages/core/src/convert/spine.ts#L391-L392)一致。最大平移差为 1.40 × 10⁻⁷ 以内。四个可写项目重开后的最大误差各自与初次加载一致。

## 复测入口及限制

使用[已核验版本](README.md)及各自本地依赖，遵守[许可范围](LICENSES.md)。Rigby2D 需 src/core，Bone 2D 需 Vite、immer、delaunator、robust-predicates，OpenBone 需 packages/core、packages/runtime、zod、earcut。Spine Core 使用本地独立 dist。脚本不下载、不复制运行库，不输出第三方模块。浏览器由 Playwright 拦截回环请求，仅允许相应源码目录与具名依赖，禁用 Service Worker，TypeScript 由 Node 在内存中转换。Node 的类型转换实验功能会产生警告。

将下列 PowerShell 变量换为本机已备好且许可允许的源码目录。WebGL 每轮写入新目录，对照页写入新文件。`OSSA_PLAYWRIGHT` 仅在 Playwright 无法由项目直接解析时需要。

```powershell
$rigby = 'D:/bench/rigby-core'
$bone = 'D:/bench/bone'
$open = 'D:/bench/openbone-source'
$spine = 'D:/bench/reference/node_modules/@esotericsoftware/spine-core/dist'
$env:OSSA_PLAYWRIGHT = 'D:/bench/node_modules/playwright'
node tools/compare-suite.mjs $rigby $bone $open $spine
node tools/compare-project-load.mjs $rigby $bone $open $spine > load.json
node tools/compare-webgl.mjs fullF1 $rigby $bone $open $spine
node tools/compare-webgl.mjs fullR2 $rigby $bone $open $spine --reverse
node tools/compare-webgl.mjs fullF3 $rigby $bone $open $spine
node tools/compare-gallery.mjs fullF1 ShadowDance-Compare-083.html
```

配对时将 `OSSA_BROWSER_ROOT` 依次指向 A 和 B 各自的独立源码目录，按前述顺序分别执行 `node tools/windows-webgl-test.mjs` 保存输出。用 `sources` 字段核对实际文件摘要。

同一角色的五套原生桌面编辑器、用户完成任务的操作数、输入延迟、AI 任务成功率和崩溃恢复的横向测量仍缺失。这些指标需另备获授权的应用和相同任务的交互脚本。生产导入、网格变形和多级约束也应单独验证，不能从此处的平面旋转工程推断。
