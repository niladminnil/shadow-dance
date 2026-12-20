# 影舞 v0.8.5 · 从联合绑骨到离线评审

[下载 Windows x64 便携版](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Windows-x64.zip) · [示例包](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Examples.zip) · [完整发布清单](https://github.com/niladminnil/shadow-dance/releases/tag/v0.8.5)

原有版本和工程无需卸载或批量转换。含新片段、二维变形或批注的工程建议另存为新的 .ossa.json，旧版编辑器无法保证这些数据在重存后仍然有效。

## 先体验雪夜邮局

[在线打开《雪夜邮局》](https://niladminnil.github.io/shadow-dance/)，也可以双击示例包内的 Demo/Snowpost-085.html，在上半部按住鼠标让信使挥手，在下半部按住让他行走，松开后回到待机。暂停后移动指针，观察表情、围巾、灯火与雪粉。要继续制作，在影舞中打开 [Snowpost-085.ossa.json](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Snowpost-085.ossa.json)。[示例生成与操作](DEMO-085.md)

## P0 · 从工程到游戏

| 任务 | 可操作的结果 | 适用范围 |
| --- | --- | --- |
| 交付诊断 | 制作 → 交付诊断。可选原生工程或 Spine 3.8、4.0、4.1、4.2、4.3。搜索对象或错误码，定位动作、时间、骨骼、插槽，导出 JSON 清单 | 使用实际 Spine JSON 写出器和工程校验器。SKEL 还要通过二进制写出检查 |
| 修复 | 勾选「仅可修复」。迁移无主骨骼或插槽轨道，重连切片、附件、镜头图、粒子图和拖尾，限制越界参数。每次修改可撤销 | 不覆盖已有目标轨道。缺少可用资源或序列图须另行处理。版本不支持的特性只提示 |
| 自制粒子 | 原生实时包带自制 PNG、原色、渐变、独立拖尾纹理和 UV 滚动。导出时显示对应引擎的转换提示 | 贴图文件一致不保证游戏帧逐像素相同。碰撞、柔光、插槽层级、高级混合及粒子规则仍有差别。完整合成可用烘焙帧或互动 HTML |
| 实时求解 | 两端支持三次曲线路径、滑块、IK、变换混排、分皮肤物理、风力及重力输入、同频弹簧复用 | 复杂路径形变、部分滑块源动作、特殊继承和不支持的物理键保留采样。检查导出包内 shadow-dance.runtime.json 和 README |
| 交互 | Godot 设置 auto_transitions 和 set_input，Unity 设置 autoTransitions 和 SetInput。条件可以要求同时满足或任选，并持续指定时间 | 默认关闭自动转换。Unity 实时输入用于切换，骨骼驱动仍按导出结果。独立 C# 已测，Unity 编辑器待验收 |
| 分发 | 导出菜单可选实时包，或「仅骨架数据与纹理」。后一种含运行时清单、骨架 JSON 与纹理，无脚本、着色器或引擎项目 | 纯数据包需自备匹配的播放器。更新数据格式时先同步升级播放器 |

[双端求解和工作量实测](RUNTIME-085.md) · [运行时分发说明](RUNTIME-DISTRIBUTION-085.md)

## P1 · 制作与评审

- 按 G 进入联合笔刷，选定网格和骨骼后加权、减权、平滑或锁点。一次落笔只占一次撤销。共享、链接或含变形帧的几何体有保护限制。
- 在动画模式中点属性旁的 ∿ 定位最近关键帧。曲线、摄影表和属性选择相互联动。
- 在「制作 → 动作捕捉」读取另一角色动画，选择父链方向修正及脚部接地。脚部同时着地时允许残余误差。动态物理工程不做该采样修正。
- 在「制作 → 镜头与合成」保存镜头后，给各角色添加片段。可调入点、时长、源时间偏移、速度与循环。重叠区自动交叉过渡，间隔隐藏角色和跟随布料。可复制或重排镜头。角色需要连接到输出节点，多个角色通过混合节点合成。暂不支持三段同时重叠或完整嵌套。移除最后一段后恢复原有单动作播放。
- 在「制作 → 评审与版本对照」按帧及骨骼批注，选择旧工程做同一视角的对照与轨道差分。可导出最多 360 帧的离线评审 HTML 并收回 JSON。内容指纹用于版本匹配，无法认证作者身份。交互播放器会嵌入完整可编辑工程，外发评审请选评审窗口里的 HTML。

[制作操作、修正误差与评审边界](AUTHOR-085.md)

## P2 · 变形、规则与自动化

- 「动画 → 二维变形器」支持两轴九关键形、4 × 4 格点拖动、权重逆变换和 FFD 烘焙。每次烘焙仅当前附件的轨迹。尚不支持任意嵌套变形器、序列或链接网格。[二维变形实测](WARP-085.md)
- 「制作 → 粒子特效」给一个发射器配置最多八条规则，驱动尺寸、透明度、角度、偏移和颜色。交互状态图支持点选源与目标连线，主条件外可再加四个条件。声明式数值运算不执行外部脚本。[状态图与粒子规则](STUDIO-RULES-085.md)
- 「制作 → Python · 共享操作历史」打开本机协作。选择文件夹后把显示的子目录交给 Python。每次一份提案，界面显示差分与预览，批准后写入当前工程历史。拒绝、条件失败、过期、关闭面板均不会自动提交未批准的提案。无目录选择器时可导出 session.json，再手动载入 Python 生成的请求。
- CLI、MCP 和 Python 复用 workflow.run。先在隔离副本执行检查，再按数值范围逐个试算。只有全部帧满足约束才提交。可要求固定机位下指定矩形的最小和最大变化像素数，按 RGBA 通道容差比较。支持单个标量调优和显式备选脚本，仍需调用方提供目标及验收标准。不能自行判断画面是否美观。

[Python 与画面验收示例](SHARED-HISTORY-085.md)

## 复现验收

[完整验收报告](TEST-085.md)列出 124 组测试、额外随机编辑、Spine 官方差分、Godot 逐帧实测及未验收项。

在源码根目录设置 OSSA_PLAYWRIGHT 与 OSSA_GODOT，运行 Node 版测试套件。可选外部样本沿用 [0.8.4 的变量说明](RELEASE-084.md)。独立官方 SDK 矩阵对照需要测试方自行准备有权使用的 SDK 与样本，均未随包分发。

~~~powershell
node tools/test_all.mjs
python -B -X utf8 tools/python_api_test.py
node tools/spine43-sdk-audit.mjs <同名JSON和SKEL样本目录> <SDK的dist/index.js>
node tools/demo-085.mjs <示例输出目录>
node tools/engine-demo-085.mjs <新的游戏验收目录>
~~~

游戏验收目录内的三个包使用同一纸盒信使，在手部绑定自制菱形粒子与拖尾。GodotRig.zip 提供实时求解，Baked.zip 提供 Unity 和 Godot 共用的帧序列。每个包应独立解压。在已授权的 Windows 机器上，将环境变量 UNITY_EDITOR 设为 Unity.exe 的完整路径，然后在各自解压目录执行对应命令。两者会新建临时项目并输出验收记录。

~~~powershell
# UnityRig.zip
.\Verify-UnityRig.ps1 -UnityExe $env:UNITY_EDITOR
# Baked.zip
.\Verify-Unity.ps1 -Unity $env:UNITY_EDITOR
~~~

Godot 测试在各自解压目录运行。保留图形环境以执行实绘检查。

~~~powershell
& $env:OSSA_GODOT --headless --import
# GodotRig.zip
& $env:OSSA_GODOT --script res://QA/verify.gd -- --capture --result=render.json
# Baked.zip
& $env:OSSA_GODOT --script res://Godot/verify.gd -- --capture --every-frame --result=render.json
~~~
