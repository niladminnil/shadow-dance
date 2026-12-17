# 影舞程序、素材和依赖的分发边界

审查时间为 2026-12-17。依据仓库内许可、脚本、本机 v0.8.1 成品、研发分支的可选脚本及实际安装包文件作记录。下面列出需核实的分发条件，不替代法律审查，也不代表尚未生成的安装包已验收。

## 0.8.2 本地交付核验

本次构建已采用下文校验过的 Node 24.22.3 官网 x64 程序，继续随包分发 Node 及 WebView2 通知。两份启动器本身没有 Authenticode 签名。桌面和 CLI 的应用文件分别为 181 和 182 个，实际启动解压后与最终源码逐字节一致。便携包与对应源码放在同一目录，具体散列见 Windows-x64/SOURCE.md 和交付目录 SHA256SUMS.txt。源码导出排除机器快捷方式和旧 Python 缓存。下表是更改前的检查记录。

## 0.8.1 发行目录检查

| 项目 | 实际核对 | 后续组装 |
|---|---|---|
| 影舞原程序 | [COPYRIGHT.md](../../COPYRIGHT.md) 指定 GPL-3.0-only，正文为 [LICENSE](../../LICENSE)。v0.8.1 Windows-x64 中这两份文件与源码逐字节一致。 | 将许可证、版权说明、构建说明与对应源码一起交付，按 [GPL 第 6 节](https://spdx.org/licenses/GPL-3.0-only.html) 检查二进制分发方式。 |
| 桌面和命令行 | 在本机分别以 ZIP 读取两个 EXE 的 app.zip 及 node.zip，仅做目录、CRC 和内容散列核验。桌面 163 个应用条目，CLI 164 个，两个内置 Node 包均只含 node.exe，全部 CRC 通过。 | [build-common.ps1](../../pack/build-common.ps1#L22) 使用显式入口、src 代码和样例。脚本负责 Node.js 与 WebView2 通知，项目许可、对应源码及 SOURCE.md 仍需组装步骤另附。 |
| 对应源码 | v0.8.1 并列源码归档 418 个文件，SHA-256 为 `4216ac110d9039370679730d83dd4f8ec073ea130534df44d9c1a0ec28056054`，匹配 SOURCE.md。 | 上述归档属于旧版。新包需重新导出本次提交、核对版本和散列，排除本地运行环境、旧缓存、测试 SDK 和用户数据。 |
| WebView2 | 桌面目录的 Microsoft.Web.WebView2.Core.dll、Microsoft.Web.WebView2.WinForms.dll、WebView2Loader.dll 文件版本均为 1.0.2903.40，与本机 pack/_deps/wv2 对应文件散列相同。WebView2-LICENSE.txt、WebView2-NOTICE.txt 也逐字节一致。 | [NuGet SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2903.40) 本机许可包含保留声明、免责声明和不得借名背书等条件。通知单列其他组件，随 DLL 一起保留。[系统 WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) 由系统提供。未重新下载整个 SDK 比对每一文件。 |

### Node.js 独立复核

旧版两套 EXE 内的 node.exe 具有相同 SHA-256 `60490e4b68d58a7bd0c4149236f88652678ff6f7df39b39e674d7fa8f1484e7f`。在本机已有提取目录找到相同散列的文件，版本 24.22.3，Authenticode 有效，签名方 OpenAI OpCo, LLC。它与 Node 官网同版本可执行文件的散列不同。仅凭该差异不能判断签名以外的代码变化或授权范围。

本次另取 [Node 24.22.3 官网发行物](https://nodejs.org/dist/v24.22.3/)，核对[官方散列清单](https://nodejs.org/dist/v24.22.3/SHASUMS256.txt)。x64 独立 EXE 及 ZIP 内 EXE 字节一致，签名有效，签名方 OpenJS Foundation。建议新构建指定这份文件。未单独核验散列清单的 OpenPGP 签名。

| 文件 | SHA-256 |
|---|---|
| win-x64/node.exe | `86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6` |
| node-v24.22.3-win-x64.zip | `e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f` |
| ZIP 内 LICENSE | `ed34dd8e3f0a78dbaf00d0444ce8e285b015b765379c2e17880455f70370f8e9` |
| [v24.22.3 源码标签 LICENSE](https://raw.githubusercontent.com/nodejs/node/v24.22.3/LICENSE) | `5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace` |

ZIP 内 LICENSE 与 v0.8.1 的 node-LICENSE.txt 完全相同。去除 CR 后与源码标签的 LICENSE 相同。需随发完整许可文件，其中包括 Node 主许可与多个组件各自的通知，不能只截取开头。

## 素材和测试文件

- [样例声明](../../samples/LICENSE.md) 仅指定 paper-robot 与 tide-lantern 两个目录的原创美术、骨架、动画及生成源为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。两套 EXE 的内嵌样例声明和源码一致。对比使用这两组和自主构造的数据。
- [图标生成器](../../tools/make_logo.py) 对应项目标识资源。v0.8.1 本地随附《雾屿背景生成说明》记录 assets/aurora-mist.png 为生成背景，参考图用于确定视觉方向。未发现原参考图随两个 EXE 分发。仓库未见单独将标志、背景、截图或其余测试素材置于 CC0 的说明。若要单独作为素材库再授权，需补充权利来源和用途说明。
- 桌面载荷还带导入冒烟测试所需的 SVG、FLA、PSD、两份 PDF 与 CDR。仓库含 [FLA](../../tools/make_test_fla.py)、[PSD](../../tools/make_test_psd.py)、[矢量 PDF](../../tools/make_test_pdf.py)、[位图 PDF](../../tools/make_test_pdf_image.py)、[CDR](../../tools/make_test_cdr.py) 的构造脚本及几何 SVG。没有对所有历史样本逐个再生成、核验权利链。未将它们用作跨产品共享资产。旧版源码还跟踪了两份 Python 字节码缓存，产品载荷未包括它们。
- JS 入口和模块引用检查中，shadow/ 前缀由[交互 HTML 导出器](../../src/ui/interactive-export.js#L11)的本地模块映射产生。未在受检应用载荷发现 npm 依赖目录、第三方引擎 SDK、模型、Python wheel、竞品包或额外字体。检查以文件清单、已知代码引用和源声明为主，不涵盖未知片段的著作权归属鉴定。

## 可选离线视频处理

[video_pose.py](../../tools/video_pose.py) 使用 Python 标准库并在实际提取时加载 cv2、mediapipe，模型必须由用户通过 `--model` 提供。脚本从本地读取文件。当前打包清单未将脚本、虚拟环境、示例视频或权重文件编入两套 EXE。该脚本可以随对应源码提供。

1. 实验环境中的 [mediapipe 1.4.0](https://pypi.org/project/mediapipe/1.4.0/) 的 METADATA 标注 Apache 2.0，列有 LICENSE、NOTICE。参见 [MediaPipe 源许可](https://raw.githubusercontent.com/google-ai-edge/mediapipe/master/LICENSE)与[模型使用文档](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/python)。
2. 实验环境中的 [opencv-contrib-python 5.1.0.95](https://pypi.org/project/opencv-contrib-python/5.1.0.95/) 元数据标注 Apache 2.0，同时附[打包脚本 MIT 许可](https://raw.githubusercontent.com/opencv/opencv-python/4.x/LICENSE.txt)和[第三方声明](https://raw.githubusercontent.com/opencv/opencv-python/4.x/LICENSE-3RD-PARTY.txt)。已核对本机轮包内 cv2/opencv_videoio_ffmpeg510_64.dll 及 LICENSE-3RD-PARTY.txt 中的 FFmpeg 和 LGPL 2.1 条款。将来若捆绑 Python 环境，需另外审核这些二进制、源代码提供方式、编解码器和所有传递依赖，不能仅依据顶层 Python 包标注。
3. 独立实验目录的 [Pose Landmarker Full float16 v1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task) 散列为 `5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1`。归档中仅见 pose_detector.tflite、pose_landmarks_detector.tflite 两个条目。没有根据 MediaPipe 代码许可推断模型再分发权。权重继续外置，计划内置前须另查模型许可和版本条款。

## 运行时代码与对外发布

- 对比结果详见 [Bone 2D](BONE-2D.md)、[OpenBone](OPEN-BONE.md)、[Rigby2D](RIGBY2D.md)。本轮未随影舞引入这些仓库的实现、受限品牌素材或其间接依赖。测试环境使用的 [Spine Runtimes 4.2](https://raw.githubusercontent.com/EsotericSoftware/spine-runtimes/4.2/LICENSE)、[4.3](https://raw.githubusercontent.com/EsotericSoftware/spine-runtimes/4.3/LICENSE) 受独立许可约束。外部差分运行器只在明确传入路径时读取本机 SDK，发行目录不含 SDK。Live2D 预览亦须[本机选取官方 Core](../../src/ui/cubism-preview.js#L246)，另见 [Live2D SDK 许可](https://www.live2d.com/en/sdk/license/)。
- 导出用户自己创作的动画数据和素材，与导出包含影舞程序源码的交互 HTML、Web 运行时、Unity 或 Godot 脚本是不同情形。后者会携带程序实现，仓库中未发现单独的游戏运行库许可证或明确的输出例外。闭源产品集成、商业 SDK 组合分发及希望另设运行库许可时，应核对具体导出内容和贡献者授权。本轮没有擅自改变许可，也未作闭源分发保证。
