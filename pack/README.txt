Shadow Dance 0.8.4 · Windows portable editor
===========================================

Shadow Dance.exe 使用内置 Node.js 运行本地编辑服务，在 Edge WebView2 窗口中显示。请将三个 WebView2 DLL 与 Shadow Dance.exe 保留在同一目录。需要 Windows 10 或 11 x64 和 Microsoft Edge WebView2 Runtime。

animcli.exe 内置命令行、无头宿主和 MCP，使用调用者当前目录解析命令中的相对路径。为无头渲染安装 Microsoft Edge。MCP 客户端可以把 animcli.exe 作为 command，将 mcp 作为唯一参数。

「文件」菜单中的「纸盒信使」和「潮汐灯笼」为原创骨骼动画模板，按 CC0 1.0 提供。内嵌许可说明位于 samples/LICENSE.md。

Alt+4 → 粒子画库可导入图片、新建绘制、改画副本及删除个人画稿。先点「使用此图」，点「保存粒子」后按 Ctrl+S 保存工程。内置预设可通过「已隐藏」恢复。主题菜单可切换墨序、雾屿或经典外观。

使用 Alt+1 到 Alt+5 切换绑定、动画、绘画、特效和合成。Ctrl+K 查找命令或骨骼。标题可拖动，双击停靠。通过「制作 → 动作编排」生成可编辑动作。「动画 → 部位与轮廓绑骨」请先核对部位与轴线。视频模型与英文音素识别依赖由用户另装，详见随包指南。请使用副本试用，更新前保留原工程。

0.8.2 「导出」新增 Spine 4.2 / 4.3 SKEL 图集包。「动画 → 图层自动绑骨」用于分层 PSD 和独立图片。「制作 → 动作捕捉」可预览和导入动作、跨角色重定向和精简关键帧。视频提取使用可选外置环境，未内置模型。操作、限制与实测见源码包 docs/rd/README.md。

点击右上角「主题」选择工作区。「墨序」的编辑工具竖排在左侧，层级与属性在右边。「雾屿」的工具栏悬浮在画布上方，播放控制在轨道下方。两套都能在右侧切换层级和资源，点击画布显示区最右侧的分栏图标收起或展开侧栏。原布局请选「经典深色」。

从「视图 → 画布背景」选择「跟随主题」可让画布也采用主题底色。点击「骨骼」旁的调节按钮，选择预设或自定义骨骼，将喜欢的方案另存并导出为 JSON。详见「外观指南.md」。

打开「文件」里的「星火信使 · 粒子与拖尾」模板，选择 walk，在「制作 → 粒子特效」中拖动发射器，或从「制作 → 镜头与合成」播放双角色镜头。「制作 → 姿势库」可以复用动作姿势。导出到游戏时，如需保留粒子请选择游戏播放包。

未保存的修改默认约 8 秒后写入可写工程目录下的 Shadow Dance Recovery。每个工程名按单文件和分块方式各保留 3 份。正式存档用 Ctrl+S 保存 .ossa.json，或 Ctrl+Alt+S 增量保存目录工程。目录工程必须保留 objects，使用「浏览本地工程」打开对应的 .ossadir.json。导出的互动 HTML 包含源工程和贴图。

🌐 界面语言支持简体中文、English、日本語、Русский 和 Deutsch。CLI 帮助示例：animcli --help --lang zh-CN
🌐 Select the interface language in the top bar. CLI help: animcli --help --lang en
🌐 上部バーで表示言語を変更できます。CLI ヘルプ：animcli --help --lang ja
🌐 Выберите язык интерфейса на верхней панели. Справка CLI: animcli --help --lang ru
🌐 Wählen Sie die Sprache in der oberen Leiste. CLI-Hilfe: animcli --help --lang de

运行时按内嵌应用和 Node.js 的 SHA-256 标识解压至 %LOCALAPPDATA%\OSSA\Desktop 或 %LOCALAPPDATA%\OSSA\CLI。桌面启动日志在 Desktop\OSSA-launcher.log。OSSA_RUNTIME_DIR 可指定另一个绝对缓存目录。

本地文件服务只访问批准的工作区。默认桌面项目目录为用户 Documents\OSSA Projects。OSSA_READ_ROOTS 与 OSSA_WRITE_ROOTS 可在启动前设置，多个绝对路径用分号分隔。拖放和系统文件选择器也可以打开用户选取的文件。

node-LICENSE.txt 随内嵌 Node.js 分发。构建脚本生成的可执行文件未添加 Authenticode 签名。

从源码构建
----------

运行 pack\build.ps1 构建桌面版，运行 pack\build-cli.ps1 构建命令行。两个脚本均接受 -OutDir 和 -Version。建议先输出到新的发布目录。

使用 -NodeExe 或 OSSA_NODE 指定 Windows x64 Node.js 22+。若 Node.js 许可不在可执行文件的目录或上一级，使用 -NodeLicense 或 OSSA_NODE_LICENSE 指定对应的许可证文件。

桌面版用 -WebView2Sdk 或 OSSA_WEBVIEW2_SDK 指向现有的 WebView2 SDK 目录。pack\fetch-webview2.ps1 只保留运行所需的三个 DLL 与许可文件。已有 SDK 压缩包时可传 -PackagePath 离线提取。
