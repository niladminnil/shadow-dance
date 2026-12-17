# Shadow Dance / 影舞

**简体中文** · [English](docs/readme/en.md) · [日本語](docs/readme/ja.md) · [Русский](docs/readme/ru.md) · [Deutsch](docs/readme/de.md)

影舞是一款免费开源的 2D 骨骼动画编辑器。导入分层素材，在画布上绑骨、改画切片、制作动作和粒子，再把同一份工程交给网页、游戏或视频。支持本地运行，也可以通过 Python、CLI 和 MCP 编排制作流程。

**[下载 Windows x64 便携版](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.4/Shadow-Dance-v0.8.4-Windows-x64.zip)** · [示例工程与 12 张粒子原稿](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.4/Shadow-Dance-v0.8.4-Examples.zip) · [校验文件](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.4/SHA256SUMS.txt) · [发布说明](https://github.com/niladminnil/shadow-dance/releases/tag/v0.8.4) · [制作与验收指南](docs/rd/RELEASE-084.md)

## v0.8.4 · 从一笔画到一场星雨

在「文件」里打开「星火信使 · 粒子与拖尾」，选择 `walk`。按 **Alt+4** 进入特效工作区，点「粒子画库」。把自己的图片拖进来，或者直接在透明画布上画一颗星。

![雾屿主题的粒子画库，选中星棱，两侧分别是原色预览和自制粒子](docs/images/particle-art-084.png)

- **导入或重画**　支持 PNG、JPEG、WebP、GIF、BMP、AVIF、ICO、TGA、静态 SVG 与兼容的 PSD 合成图。动图取首帧。[格式与尺寸限制](docs/rd/PARTICLE-FORMATS-084.md)
- **分层保留笔迹**　选择「改画副本」，沿用切片的画笔、橡皮、吸管和蒙版。点「保存纹理」，选择粒子或拖尾。开启「保留图片原色」即可使用原图的配色。
- **保存与清理**　「使用此图」先预览，点「保存粒子」后按 Ctrl+S 保存工程。删除个人画稿不会破坏已保存的工程。内置预设可隐藏和恢复。

![粒子画板中的原始纹理、独立绘画层和工具栏](docs/images/particle-paint-084.png)

## 新的骨骼轮廓与工作区

在「骨骼外观」中切换**环菱**和**圆底锥**。环菱用空心圆标记旋转中心，实心的细长菱形指向骨尖。可单独调节环半径、菱角位置、粗细和描边，保存为个人皮肤或导出 JSON。旧皮肤保留原轮廓。

![相同长度下两种骨骼的常态、悬停和选中状态](docs/images/bones-084.png)

「墨序」使用直角分栏、竖向工具和紧凑面板。「雾屿」使用浮动工具栏、分组面板和雾山背景。经典深色依然可选。粒子、绘画、合成及其他新增编辑器跟随主题，独立预览也会同步。[查看三套主题的测试范围](docs/rd/EDITOR-THEMES-084.md)

![墨序绑定与动画工作区](docs/images/atelier-084.png)

## 制作与自动化

- **绑定**　从 PSD 图层生成骨架草稿和网格，校正部位与轴线后再提交。权重工具可按三角面连通区域处理独立网格片。[部位绑定](docs/rd/ROLE-RIG-083.md) · [连通赋权](docs/rd/WEIGHT-ISLAND-084.md)
- **动画**　保存和混合姿势，用动作编排生成可编辑关键帧，跨角色重定向和精简关键帧。视频姿态和音素对齐需要另装可选依赖。[制作指南](docs/rd/RELEASE-083.md)
- **工作区**　Alt+1 到 Alt+5 切换绑定、动画、绘画、特效与合成。Ctrl+K 查找工具或骨骼。Ctrl+Alt+S 将工程增量保存到目录，迁移时保留索引与完整的 `objects` 文件夹。[大工程指南](docs/LARGE-PROJECTS-0.7.0.md)
- **脚本**　使用 [Python 示例](docs/rd/PYTHON-084.md) 读取工程摘要，批量预演编辑，校验渲染帧，再提交或整体撤销。[插件与工作流](docs/rd/AUTOMATION.md) · [Zipzi 技术对照](docs/rd/ZIPZI-084.md)

## 选择交付方式

| 需求 | 建议导出 |
| --- | --- |
| 在游戏内换装、混合动作或控制单根骨骼 | [Godot 4 实时骨骼](docs/GODOT_RIG.md) 或 [Unity 实时骨骼](docs/UNITY-RIG-0.7.0.md) |
| 在游戏里保留粒子外观 | Unity / Godot 游戏播放包，按帧烘焙，使用统一轴心 |
| 网页互动展示 | 离线 HTML，包含原生工程和贴图，分享前请确认可公开这些内容 |
| 带镜头和混音的成片 | WebM，或 PNG 序列与 WAV |

[实时骨骼包](docs/rd/FX-RUNTIME-083.md)支持部分实时约束、粒子和拖尾。复杂约束仍可能使用采样，自定义贴图、材质和碰撞在原生运行时有近似或降级。需要完整外观时请用烘焙帧或离线 HTML。Godot 4.5.1 已实机验证，Unity 通过 C# 离线测试，编辑器内验收仍待完成。

## 从素材到动画

- **绑定与关键帧**。编辑骨骼、插槽、皮肤、网格、权重、IK 和关键帧。时间轴可按秒或帧显示，播放倍率可独立调整。
- **在切片上绘制**。锁定要改的切片，用压感画笔、橡皮、吸管和色板修画。支持导入 Photoshop `.abr` 采样笔尖和 `.aco` 色板，可旋转切片视图以便下笔。
- **预览和交付**。从同一工程导出透明 PNG、PNG 序列、GIF、精灵表和带换皮参数的分层 PSD，也可输出 Spine、SCML 和饥荒联机版动画包。
- **直接打开模板**。在「文件」菜单选择「纸盒信使」练习待机、行走和挥手，或选择「潮汐灯笼」练习悬浮、游动和发光。两套模板都包含可编辑骨骼、图集、动画和生成源文件。[模板许可](samples/LICENSE.md)

## 导入与转换

《饥荒：联机版》动画包和 Spriter SCML 工程均可通过影舞与 Spine 通用格式（JSON + `.atlas` + 贴图）双向转换。导入 Spriter `.scml` 和配套贴图后，可以直接在影舞里编译成游戏动画 ZIP。

| 格式 | 支持范围 |
| --- | --- |
| Spine | 导入 3.8 / 4.x JSON 和受支持的 `.skel`，搭配 atlas 与贴图。支持 JSON、atlas 和贴图导出。详见 [4.3 兼容范围](docs/SPINE43-COMPATIBILITY.md)。可写出受支持的 [4.2 / 4.3 SKEL](docs/rd/SKEL.md)。不直接编辑 .spine 工程。 |
| Spriter / DragonBones | 支持 Spriter SCML 和 DragonBones JSON 双向转换，可将动态网格烘焙为精灵帧。 |
| 饥荒联机版 | 可直接导入动画 ZIP、未加密 DYN，或分批补齐 `anim.bin`、`build.bin` 和 `.tex`。可先编辑已有动作与素材，在可用 Build 之间切换，并重新编译成包含 `anim.bin`、`build.bin` 和 `atlas-*.tex` 的游戏动画 ZIP。 |
| 矢量图与位图 | 直接把 SVG 矢量图、PNG、JPEG、WebP、GIF 位图或分层 PSD 拖入窗口即可导入。AI、PDF 支持部分矢量内容。兼容的 CDR 文件可整图导入或按对象拆分。 |
| Live2D | 可处理参数、动作与表情。预览 .moc3 需自行提供官方 Cubism Core，尚未用真实授权模型验收。详见 [模型与烘焙](docs/CUBISM-0.6.0.md)。 |
| Flash / Animate | FLA/XFL 支持读取位图实例和关键帧。可从部分 SWF 提取内嵌位图。 |

原生 `.ossa.json` 工程可一并保存动画和贴图。格式版本及可转换的对象类型会影响保真度。[格式与坐标约定](docs/FORMATS.md)

## Windows 便携版

1. 下载 `Shadow-Dance-v0.8.4-Windows-x64.zip`，解压整个文件夹。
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
