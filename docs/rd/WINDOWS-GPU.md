# Windows 独立 Edge 进程的硬件 WebGL 采样

> 0.8.3 复核发现，原基准的相机 y=−125 令首帧只见角色下部。下表和原始 JSON 如实保留，仅代表这一裁切构图。现有脚本已改为 y=132，并在每个采样时间检查角色边界。完整角色结果见[五方实测](COMPARE-083.md)，两种构图的数据不能直接比较。

2026-12-17，Windows x64，PowerShell 7.7、Node 24.24.0、Edge 149.0.4022.52。WebGL2 实际报告 ANGLE、Intel UHD Graphics 0x9A60、Direct3D 11。Windows 显卡驱动 31.0.101.5333。原始数据分为 [基线](gpu-baseline.json) 和 [集成](gpu-integration.json)，包括引擎实例、进程 ID、逐秒读数、样例和求值器及渲染器的 SHA-256。

## 采集方法

1. [测试入口](../../tools/windows-webgl-test.mjs) 启用独立无头 Edge，使用本机回环服务器。只在空白页加载影舞原有 Renderer、Skeleton、Assets、[纸盒信使](../../samples/LICENSE.md) JSON、图集和 PNG，不加载工具栏与编辑面板。识别到软件渲染或无法确认硬件时中止。
2. 以 1024 × 1024、相机 x=0、y=−125、zoom=3 绘制默认皮肤，walk 每次推进 1/60 秒、72 帧循环。每次 requestAnimationFrame 只执行一次动画求值、绘制和同步读取中心像素。首帧全图验出 52935 个非透明像素。至少预热 60 帧，检查上下文和 GL 错误。绘制频率受回调调度限制，动画时间与墙钟解耦。
3. 在预热后及采样结束后读取本次浏览器的 CDP SystemInfo.getProcessInfo。[计数器脚本](../../tools/windows-gpu-counters.ps1) 仅查询该组 PID 对应的 GPU Engine 和 GPU Process Memory 实例。要求 GPU PID 持续存在，核对读数有效状态。每次获取六个样本，间隔约一秒。对同一适配器同一引擎汇总匹配进程，取每个时间点的最忙引擎，避免跨引擎相加。两次只有浏览器 GPU 子进程命中，最忙引擎均为 3D。缺测或错误直接报告失败。
4. CPU 为 CDP 进程组在测试前后的累计 CPU 时间差。内存取七个浏览器进程的私有字节与工作集之和，工作集可能重复计入共享页。计时包括采样器启动及退出等待，WebGL 在此期间持续绘制。每帧耗时包括读回等待，排除两次回调之间的调度空隙。

| 指标 | 基线，影舞 6a7a93b 求值与渲染 | 集成工作区，HEAD 8f938a3 |
|---|---:|---:|
| 绘制次数 / 测试时长 | 1253 / 7.6044 秒 | 1189 / 7.2034 秒 |
| 每秒完成的绘制次数 | 164.77 | 165.06 |
| 每帧 p50 / p95 | 2.8 / 5.1 ms | 2.0 / 3.1 ms |
| 浏览器 CPU 时间 | 4663.18 ms | 3031.37 ms |
| 私有内存采样峰值 | 329.88 MiB | 330.04 MiB |
| 工作集总和采样峰值 | 506.24 MiB | 498.53 MiB |
| 匹配的 GPU PID | 20404 | 16752 |
| 3D 引擎均值 / 采样峰值 | 35.14% / 42.64% | 31.28% / 33.89% |
| 专用 GPU 内存采样峰值 | 0 MiB | 0 MiB |
| 共享 GPU 内存采样峰值 | 94.14 MiB | 89.91 MiB |

专用 GPU 内存为这台集显机器的实测值。共享显存包括浏览器 GPU 进程的上下文和缓冲区，无法直接分解为单个角色的显存。每个版本只做一次短时采样，存在频率调节、系统并发和调度影响，不能据此承诺优化幅度。未测全编辑器交互、大型工程、其他软件、Unity 或独显。

## 复测

在已安装 Edge 与 PowerShell 7 的 Windows 环境从仓库执行。当前目录能解析 playwright 时可省略第一行。可选环境变量 OSSA_BROWSER_ROOT 指向另一版本源码目录，以同一测试入口复测。

~~~powershell
$env:OSSA_PLAYWRIGHT = 'D:\dependencies\node_modules\playwright'
node tools/windows-webgl-test.mjs > webgl-raw.json
~~~

脚本要求当前系统能查询名为 GPU Engine、GPU Process Memory 的性能对象。无对应对象、硬件 WebGL2 或可用 PID 时不会补零或自动切换为软件渲染。
