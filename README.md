# Shadow Dance / 影舞

**简体中文** · [English](docs/readme/en.md) · [日本語](docs/readme/ja.md) · [Русский](docs/readme/ru.md) · [Deutsch](docs/readme/de.md)

影舞是一款免费开源的 2D 骨骼动画编辑器，也是面向 Spine 工作流的进阶替代工具。你可以导入现有工程、在切片上直接改画，再用 CLI、无头 API 或 MCP 把重复工作交给脚本。

[下载 Windows x64 便携版](https://github.com/niladminnil/shadow-dance/releases/download/v0.3.15/Shadow-Dance-v0.3.15-Windows-x64.zip) · [查看 v0.3.15 发布说明](https://github.com/niladminnil/shadow-dance/releases/tag/v0.3.15)

![影舞编辑器正在预览纸盒信使动画，界面显示骨骼、插槽和时间轴](docs/ui.png)

## 从素材到动画

- **绑定与关键帧**。编辑骨骼、插槽、皮肤、网格、权重、IK 和关键帧。时间轴可按秒或帧显示，播放倍率可独立调整。
- **在切片上绘制**。锁定要改的切片，用压感画笔、橡皮、吸管和色板修画。支持导入 Photoshop `.abr` 采样笔尖和 `.aco` 色板，可旋转切片视图以便下笔。
- **预览和交付**。从同一工程导出透明 PNG、PNG 序列、GIF、精灵表和带换皮参数的分层 PSD，也可输出 Spine、SCML 和饥荒联机版动画包。
- **直接打开模板**。在「文件」菜单选择「纸盒信使」练习待机、行走和挥手，或选择「潮汐灯笼」练习悬浮、游动和发光。两套模板都包含可编辑骨骼、图集、动画和生成源文件。[模板许可](samples/LICENSE.md)

## 导入与转换

《饥荒：联机版》动画包和 Spriter SCML 工程均可通过影舞与 Spine 通用格式（JSON + `.atlas` + 贴图）双向转换。导入 Spriter `.scml` 和配套贴图后，可以直接在影舞里编译成游戏动画 ZIP。

| 格式 | 支持范围 |
| --- | --- |
| Spine | 导入 3.8 / 4.x JSON 和受支持的 `.skel`，搭配 atlas 与贴图。导出 3.8.75 或 4.2.0 JSON、atlas 和贴图。 |
| Spriter / DragonBones | 导入 Spriter SCML 和 DragonBones JSON。Spriter SCML 可导出，支持把网格烘焙成精灵。 |
| 饥荒联机版 | 可直接导入动画 ZIP、未加密 DYN，或分批补齐 `anim.bin`、`build.bin` 和 `.tex`。可先编辑已有动作与素材，在可用 Build 之间切换，并重新编译成包含 `anim.bin`、`build.bin` 和 `atlas-*.tex` 的游戏动画 ZIP。 |
| 矢量图与位图 | 直接把 SVG 矢量图、PNG、JPEG、WebP、GIF 位图或分层 PSD 拖入窗口即可导入。AI、PDF 支持部分矢量内容。兼容的 CDR 文件可整图导入或按对象拆分。 |
| Flash / Animate | FLA/XFL 支持读取位图实例和关键帧。可从部分 SWF 提取内嵌位图。 |

原生 `.ossa.json` 工程可一并保存动画和贴图。格式版本及可转换的对象类型会影响保真度。[格式与坐标约定](docs/FORMATS.md)

## Windows 便携版

1. 下载 `Shadow-Dance-v0.3.15-Windows-x64.zip`，解压整个文件夹。
2. 双击 `Shadow Dance.exe`。保留同目录的三个 WebView2 DLL。便携版适用于 Windows 10 / 11 x64，桌面窗口需要 Microsoft Edge WebView2 Runtime。
3. 把素材拖入窗口，或从「文件」菜单打开模板。在顶栏点 🌐 切换语言，桌面版会记住所选语言。

`animcli.exe` 随包提供。无头渲染使用本机的 Microsoft Edge。

## 界面语言 / Languages

| 语言 | 本地名称 |
| --- | --- |
| 简体中文 | 影舞 |
| English | Shadow Dance |
| 日本語 | 影の舞 |
| Русский | Танец теней |
| Deutsch | Schattentanz |

对应语言也可用于命令行帮助，例如 `animcli.exe --help --lang de`。

## MCP 与无头 API

脚本可打开和检查工程、编辑骨骼与关键帧、批处理命令、渲染 PNG。无头宿主在本机提供带令牌的 `/v1` HTTP/JSON 接口，MCP 通过 stdio 提供 `ossa_open_project`、`ossa_render`、`ossa_batch` 等工具。

在 MCP 客户端把 `command` 指向解压后的 `animcli.exe`，将 `mcp` 作为唯一参数。工作区以外的工程目录可按需授权。[MCP 客户端配置与 API 示例](docs/MCP.md)

在源码目录运行命令行示例。

```powershell
New-Item -ItemType Directory -Force exports | Out-Null
node cli/animcli.mjs server start --app . --allow-write exports
node cli/animcli.mjs project open samples/paper-robot/paper-robot.json
node cli/animcli.mjs render frame --anim idle --time 0.4 --out exports/paper-robot-idle.png
node cli/animcli.mjs server stop
```

## 从源码运行或构建

使用 Node.js 22 或更新版本，在仓库根目录运行 `node serve.mjs . 8730`，然后在支持 WebGL2 的浏览器中打开 [本地编辑器](http://127.0.0.1:8730/)。

在 Windows 构建便携版需要 x64 Node.js 及对应许可文件、.NET Framework C# 编译器和 WebView2 SDK。输出默认写入 `dist/`。[构建参数](pack/README.txt)

```powershell
powershell -ExecutionPolicy Bypass -File pack/fetch-webview2.ps1
powershell -ExecutionPolicy Bypass -File pack/build.ps1
powershell -ExecutionPolicy Bypass -File pack/build-cli.ps1
```

## 许可证

影舞源代码采用 [GPL-3.0-only](LICENSE)。原创动画模板采用 [CC0 1.0](samples/LICENSE.md)。Windows 包附带 Node.js 与 WebView2 的许可和通知文件。
