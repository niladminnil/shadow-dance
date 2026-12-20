# Shadow Dance / 影舞

**简体中文** · [English](docs/readme/en.md) · [日本語](docs/readme/ja.md) · [Русский](docs/readme/ru.md) · [Deutsch](docs/readme/de.md)

影舞是免费开源的 **2D 骨骼动画编辑器**。从分层 PSD 开始，给角色绑骨、画权重、做表情和动作。你可以直接在切片上改画，为动作添加粒子与音效，再把同一份工程做成互动网页、游戏角色或短片。

**[在线玩《雪夜邮局》](https://niladminnil.github.io/shadow-dance/)**　·　**[下载 v0.8.5 Windows x64](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Windows-x64.zip)**　·　[新版说明](https://github.com/niladminnil/shadow-dance/releases/tag/v0.8.5)　·　[文件校验](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/SHA256SUMS.txt)

[![点图体验雪夜邮局。纸盒信使在雪中挥手，手套上留下一串星光](docs/images/snowpost-085.png)](https://niladminnil.github.io/shadow-dance/)

**试一试**　移动鼠标或手指，信使会看向你，围巾也会随风弯曲。在画面上半部按住，他会挥手。松开，再按住下半部，他就会向前走，留下蓝白色的脚印。

[下载可编辑工程](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Snowpost-085.ossa.json)　·　[下载离线 HTML](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Snowpost-085.html)　·　[完整示例和粒子原稿](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Examples.zip)　·　[示例制作说明](docs/rd/DEMO-085.md)

## v0.8.5 有什么新变化

| 想做的事 | 从这里开始 |
| --- | --- |
| 让表情和围巾跟着鼠标动 | 打开示例工程，选中 `face` 或 `ribbon` 插槽，进入[动画 → 二维变形器](docs/rd/WARP-085.md)。编辑两条参数轴上的九个关键形，拖动 4 × 4 格点，也可以把当前附件的形变烘焙成 FFD。 |
| 给不同网格一起刷权重 | 按 **G** 展开联合笔刷，选定网格，加权、平滑或锁点。一笔可以整体撤销。动画模式下点击属性旁的 **∿**，直接找到对应曲线和关键帧。 |
| 把一个角色的动作交给另一个角色 | 在「制作 → 动作捕捉」中预览重定向，按需要启用父链方向修正和接地防滑，查看误差后另存动作。 |
| 用输入控制特效和动作 | 在[粒子规则与交互状态图](docs/rd/STUDIO-RULES-085.md)里，把风向映射到雪粉偏移，连接待机、行走和挥手，再设置触发条件和持续时间。 |
| 编排镜头并收回修改意见 | 在「制作 → 镜头与合成」安排多角色片段，交叠区自动过渡。通过[评审与版本对照](docs/rd/AUTHOR-085.md)逐帧批注、对比旧工程，或发出离线评审页并导入回评。 |
| 交付前排查问题 | 在「制作 → 交付诊断」选择目标版本，按对象和轨道定位问题，重新链接素材，导出检查清单。 |
| 让脚本参与制作 | 用 [Python 共享操作历史](docs/rd/SHARED-HISTORY-085.md)预演修改。查看画面、参数差异和校验结果后再批准，随时在编辑器里撤销。 |

[![影舞 v0.8.5 雾屿工作区。雪夜邮局的骨骼、属性、层级与摄影表](docs/images/studio-085.png)](docs/images/studio-085.png)

**验证范围**　124 组回归通过，另做了 102,400 步随机编辑。Spine 4.2 和 4.3 的二进制写出经过对应官方运行时读取。Godot 4.5.1 实机检查了 180 个烘焙帧。Unity 已通过独立 C# 测试，编辑器导入和着色器仍待实测。[完整验收报告](docs/rd/TEST-085.md) · [新版制作手册](docs/rd/RELEASE-085.md)

## v0.8.4 · 粒子

在「文件」里打开「星火信使 · 粒子与拖尾」，选择 `walk`。按 **Alt+4** 进入特效工作区，点「粒子画库」。把自己的图片拖进来，或者直接在透明画布上画一颗星。

![雾屿主题的粒子画库，选中星棱，两侧分别是原色预览和自制粒子](docs/images/particle-art-084.png)

- **导入或重画**　支持 PNG、JPEG、WebP、GIF、BMP、AVIF、ICO、TGA、静态 SVG 与兼容的 PSD 合成图。动图取首帧。[格式与尺寸限制](docs/rd/PARTICLE-FORMATS-084.md)
- **分层保留笔迹**　选择「改画副本」，沿用切片的画笔、橡皮、吸管和蒙版。点「保存纹理」，选择粒子或拖尾。开启「保留图片原色」即可使用原图的配色。
- **保存与清理**　「使用此图」先预览，点「保存粒子」后按 Ctrl+S 保存工程。删除个人画稿不会破坏已保存的工程。内置预设可隐藏和恢复。

![粒子画板中的原始纹理、独立绘画层和工具栏](docs/images/particle-paint-084.png)

## 新的骨骼样式与工作区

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

[实时骨骼包](docs/rd/RUNTIME-085.md)支持自制贴图、拖尾滚动、路径、滑块、分皮肤弹簧和组合条件转场。部分约束会回退到采样。需要保留粒子编程规则、碰撞或复杂混合时，建议导出烘焙帧或互动 HTML。已有匹配播放器的项目可以只导出骨架数据与纹理。

[下载 Unity 与 Godot 验收示例](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Engine-QA.zip) · [查看运行时分发说明](docs/rd/RUNTIME-DISTRIBUTION-085.md)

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

1. 下载 [Shadow-Dance-v0.8.5-Windows-x64.zip](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Windows-x64.zip)，完整解压后打开 Windows-x64 文件夹。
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
