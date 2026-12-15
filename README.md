# Shadow Dance / 影舞

**简体中文** · [English](docs/readme/en.md) · [日本語](docs/readme/ja.md) · [Русский](docs/readme/ru.md) · [Deutsch](docs/readme/de.md)

影舞是一款免费开源的 2D 骨骼动画编辑器。可以从分层图或已有骨架开始，直接在切片上改画，再给角色绑定、打帧、添加粒子和混音。

**[下载 Windows x64 便携版](https://github.com/niladminnil/shadow-dance/releases/download/v0.7.0/Shadow-Dance-v0.7.0-Windows-x64.zip)** · [示例工程和播放包](https://github.com/niladminnil/shadow-dance/releases/download/v0.7.0/Shadow-Dance-v0.7.0-Examples.zip) · [v0.7.0 发布说明](https://github.com/niladminnil/shadow-dance/releases/tag/v0.7.0) · [制作指南](docs/SHADOW-DANCE-0.7.0.md)

## v0.7.0 · 从一个脚步开始

打开「文件」里的 **星火信使 · 粒子与拖尾**，选择 `walk`，拖到约 **0.48 秒**。脚边的火花由 `step` 事件触发，天线上的星芒则跟随角色移动。切到 `wave`，空中会飘落花瓣。按 V 可隐藏辅助线，进入「制作 → 镜头与合成」预览完整场景。

![星火信使在夜景中行走，脚边迸出火花，天线留下星芒](docs/images/starlight-070.png)

- **骨骼外观**。圆底锥形从关节平滑收尖，选中时变为金色。点「骨骼」旁的调节图标换色、调整粗细和透明度。按 B 从根部向尖端拖动建骨，按 Q 后用 Ctrl 单击轮选重叠骨骼。
- **姿势库**。记录全身、选中分支或单根骨骼，镜像后混入另一段动作，也可以只写旋转关键帧。
- **粒子特效**。七种预设支持绑定骨骼、拖尾和事件爆发。换成自己的贴图，调节重力、风力和颜色，保存后可按时间轴重复预览。[查看粒子面板](docs/images/particles-070.png)
- **大工程与恢复**。Ctrl+S 保存自包含的工程，Ctrl+Alt+S 增量保存到目录。迁移时请一并复制版本索引和 `objects` 文件夹。[大工程指南](docs/LARGE-PROJECTS-0.7.0.md)

![晴蓝、薄荷和藤紫三种圆底锥形骨骼，关节中心清晰可见](docs/images/bones-070.png)

## 选择交付方式

| 需求 | 建议导出 |
| --- | --- |
| 在游戏内换装、混合动作或控制单根骨骼 | [Godot 4 实时骨骼](docs/GODOT_RIG.md) 或 [Unity 实时骨骼](docs/UNITY-RIG-0.7.0.md) |
| 在游戏里保留粒子外观 | Unity / Godot 游戏播放包，按帧烘焙，使用统一轴心 |
| 网页互动展示 | 离线 HTML，包含原生工程和贴图，分享前请确认可公开这些内容 |
| 带镜头和混音的成片 | WebM，或 PNG 序列与 WAV |

实时骨骼包不含粒子和合成镜头，修改骨骼后不会重新求解 IK 与物理。Godot 4.5.1 已通过实机验收。Unity 已通过 C# 编译和离线数值对照，编辑器内导入与画面尚待验收。Unity 实时包暂缺裁剪和完整双色染色。

## 从素材到动画

- **绑定与关键帧**。编辑骨骼、插槽、皮肤、网格、权重、IK 和关键帧。时间轴可按秒或帧显示，播放倍率可独立调整。
- **在切片上绘制**。锁定要改的切片，用压感画笔、橡皮、吸管和色板修画。支持导入 Photoshop `.abr` 采样笔尖和 `.aco` 色板，可旋转切片视图以便下笔。
- **预览和交付**。从同一工程导出透明 PNG、PNG 序列、GIF、精灵表和带换皮参数的分层 PSD，也可输出 Spine、SCML 和饥荒联机版动画包。
- **直接打开模板**。在「文件」菜单选择「纸盒信使」练习待机、行走和挥手，或选择「潮汐灯笼」练习悬浮、游动和发光。两套模板都包含可编辑骨骼、图集、动画和生成源文件。[模板许可](samples/LICENSE.md)

## 导入与转换

《饥荒：联机版》动画包和 Spriter SCML 工程均可通过影舞与 Spine 通用格式（JSON + `.atlas` + 贴图）双向转换。导入 Spriter `.scml` 和配套贴图后，可以直接在影舞里编译成游戏动画 ZIP。

| 格式 | 支持范围 |
| --- | --- |
| Spine | 导入 3.8 / 4.x JSON 和受支持的 `.skel`，搭配 atlas 与贴图。支持 JSON、atlas 和贴图导出。详见 [4.3 兼容范围](docs/SPINE43-COMPATIBILITY.md)。不编辑 .spine 工程，不写出 .skel。 |
| Spriter / DragonBones | 支持 Spriter SCML 和 DragonBones JSON 双向转换，可将动态网格烘焙为精灵帧。 |
| 饥荒联机版 | 可直接导入动画 ZIP、未加密 DYN，或分批补齐 `anim.bin`、`build.bin` 和 `.tex`。可先编辑已有动作与素材，在可用 Build 之间切换，并重新编译成包含 `anim.bin`、`build.bin` 和 `atlas-*.tex` 的游戏动画 ZIP。 |
| 矢量图与位图 | 直接把 SVG 矢量图、PNG、JPEG、WebP、GIF 位图或分层 PSD 拖入窗口即可导入。AI、PDF 支持部分矢量内容。兼容的 CDR 文件可整图导入或按对象拆分。 |
| Live2D | 可处理参数、动作与表情。预览 .moc3 需自行提供官方 Cubism Core，尚未用真实授权模型验收。详见 [模型与烘焙](docs/CUBISM-0.6.0.md)。 |
| Flash / Animate | FLA/XFL 支持读取位图实例和关键帧。可从部分 SWF 提取内嵌位图。 |

原生 `.ossa.json` 工程可一并保存动画和贴图。格式版本及可转换的对象类型会影响保真度。[格式与坐标约定](docs/FORMATS.md)

## Windows 便携版

1. 下载 `Shadow-Dance-v0.7.0-Windows-x64.zip`，解压整个文件夹。
2. 双击 `Shadow Dance.exe`。保留同目录的三个 WebView2 DLL。便携版适用于 Windows 10 / 11 x64，桌面窗口需要 Microsoft Edge WebView2 Runtime。便携版未签名。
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
