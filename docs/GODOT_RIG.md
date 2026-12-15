# Godot 4 实时骨骼

在影舞的游戏导出菜单选择「Godot 4 · 实时骨骼」。解压后用 Godot 4.5.1 导入 project.godot，按 F5 运行。上方依次是动作、皮肤、暂停和骨骼开关。下方滑条可在暂停时定位，状态栏会显示最近一次动画事件。

纸盒信使示例建议先切到 walk 和 costume。拖到约 0.6 秒可查看躯干变形，切到 night 检查同一时刻的换装。继续播放会收到带有 left 和 right 的 step 事件。切换动作时预览使用 0.22 秒过渡。

## 游戏接入

将导出包的 Rig 目录整体复制到游戏项目。保留内部相对路径，原始纹理使用无损导入，关闭 Fix Alpha Border 和 Mipmaps。Demo 和 QA 可留在测试工程。

```gdscript
extends Node2D

const Player = preload("res://Rig/player.gd")
var actor := Player.new()

func _ready() -> void:
    actor.fired.connect(func(event): print(event.name, " ", event.stringValue))
    actor.finished.connect(func(clip): print(clip, " finished"))
    add_child(actor)
    actor.select_skin("costume")
    actor.play("idle")
    actor.auto_transitions = true
    actor.set_input("Move", 1.0)
    actor.set_input("ParamAngleZ", 10.0)
```

- play(name, looped, fade_seconds) 使用秒为单位的交叉混合，起点事件也会派发。循环时跨过多个周期会依次收到事件。事件字典保留整数、浮点、文本、音频引用、音量及声像，音频播放由游戏负责。
- seek(seconds) 静默定位并结束过渡。设置 paused 为 true 后可用 advance(seconds) 手动推进。select_skin(name) 换装时保留播放位置，set_slot_hidden(name, true) 可以隐藏指定插槽。
- get_bone_node(name) 返回原生 Bone2D，可用于挂接道具。set_bone_offset(name, Transform2D(angle, position)) 在局部空间追加偏移，角度为弧度，Y 向下。clear_offsets() 清除覆盖。
- set_input(name, value) 覆写直接绑定的骨骼通道，clear_inputs() 恢复动画值。设置 auto_transitions 为 true 启用输入转场。多个角色的插槽各自在独立子树中排序。

## 数据和边界

图集与散图按源纹理复用，纹理数与动作时长无关。导出器在原始关键点和默认 60 Hz 时刻求值，存储去重后的骨骼局部变换、插槽、形变和绘制顺序轨道。Godot 用 Skeleton2D 和 Bone2D 重建层级，按游戏时间插值，计算多骨权重、网格和变形，并通过三角形绘制。支持正向、反向和嵌套多边形裁剪。

高速旋转、瞬时跳变和极端变形在采样点之间可能有偏差。输入修改按已求解姿态的局部增量应用，不会重算 IK、修正动作、碰撞和弹簧。跨零缩放时输入效果可能不同。滤色以加法近似。舞台、音频文件、后期和粒子未打入此单角色包。需要保留角色粒子时可改用烘焙帧游戏包。

## 验收

导出包的 README.md 含 Godot 命令。导入后，运行 QA/verify.gd 对照影舞单独计算的骨骼矩阵、网格顶点、层序、事件与换装行为。传入 --capture 可在有图形设备的环境中读取透明视口并生成 PNG。

在影舞源码目录可用以下命令复现专项。把 Godot 路径替换为本机安装的可执行文件。最后一项需 Edge 和 Playwright，可通过 OSSA_PLAYWRIGHT 指定其模块目录。

```powershell
node tools/godot-rig-test.mjs .test/godot Godot.exe --capture
node tools/godot-rig-weighted.mjs .test/weighted Godot.exe
node tools/godot-rig-browser.mjs .test/browser Godot.exe
```

浏览器专项从编辑器导出 ZIP 后导入 Godot，在相同姿态下比较 512×512 透明视口和 WebGL 黑色背景的预乘 RGB。只统计任一画面有前景的像素，每个画面的平均通道绝对误差需低于 3/255，任一通道偏差超过 12 的像素占比需低于 4%。此项不验证逐像素相等或独立的 Alpha 通道一致性。
