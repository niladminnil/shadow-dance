import { effects } from './godot-rig-fx.js'
import { player } from './godot-rig-player.js'
import { slot } from './godot-rig-slot.js'
import { verify } from './godot-rig-verify.js'

export function godotRigFiles(data, references) {
  const textures = data.textures.map(name => 'preload("'+name.slice(4)+'")').join(',')
  return [
    {name:'project.godot',data:project},
    {name:'Rig/skeleton.json',data:JSON.stringify(data)},
    {name:'Rig/player.gd',data:player.replace('__TEXTURES__','['+textures+']')},
    {name:'Rig/slot.gd',data:slot},
    {name:'Rig/effects.gd',data:effects},
    {name:'Demo/main.tscn',data:scene},
    {name:'Demo/preview.gd',data:preview},
    {name:'QA/verify.gd',data:verify},
    {name:'QA/references.json',data:JSON.stringify(references)},
    {name:'README.md',data:instructions + '\n' + data.notes.join('\n') + '\n'},
  ]
}

const project = `config_version=5

[application]
config/name="Shadow Dance • Godot Rig"
run/main_scene="res://Demo/main.tscn"

[importer_defaults]
texture={
"process/fix_alpha_border": false,
"mipmaps/generate": false,
"compress/mode": 0
}

[display]
window/size/viewport_width=880
window/size/viewport_height=620

[rendering]
renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
environment/defaults/default_clear_color=Color(0.055,0.078,0.117,1)
`

const scene = `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://Demo/preview.gd" id="1_preview"]

[node name="RigPreview" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
grow_horizontal = 2
grow_vertical = 2
script = ExtResource("1_preview")
`

const preview = `extends Control

const Player = preload("res://Rig/player.gd")
var actor := Player.new()
var slider := HSlider.new()
var status := Label.new()
var last_event := ""
var show_rig := false
var stage := Control.new()

func _ready() -> void:
    var stack := VBoxContainer.new()
    add_child(stack)
    stack.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
    stack.offset_left = 24
    stack.offset_right = -24
    stack.offset_top = 20
    stack.offset_bottom = -16
    var row := HBoxContainer.new()
    stack.add_child(row)
    var actions := OptionButton.new()
    var skins := OptionButton.new()
    for rec in actor.data.clips:
        actions.add_item(rec.name)
        if rec.name == actor.data.initial:
            actions.select(actions.item_count-1)
    for rec in actor.data.skins:
        skins.add_item(rec.name)
        if rec.name == actor.data.initial_skin:
            skins.select(skins.item_count-1)
    for box in [actions,skins]:
        box.fit_to_longest_item = false
        box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
        row.add_child(box)
    var pause := Button.new()
    pause.text = "Pause"
    pause.pressed.connect(func():
        actor.paused = not actor.paused
        pause.text = "Resume" if actor.paused else "Pause")
    row.add_child(pause)
    var toggle := CheckButton.new()
    toggle.text = "Bones"
    toggle.toggled.connect(func(value): show_rig = value)
    row.add_child(toggle)
    actions.item_selected.connect(func(i): actor.play(actions.get_item_text(i),true,0.22))
    skins.item_selected.connect(func(i): actor.select_skin(skins.get_item_text(i)))
    stage.size_flags_vertical = Control.SIZE_EXPAND_FILL
    stage.clip_contents = true
    stack.add_child(stage)
    actor.fired.connect(func(mark): last_event = mark.name + "  " + str(mark.stringValue))
    stage.add_child(actor)
    var overlay := Node2D.new()
    overlay.z_index = 4096
    stage.add_child(overlay)
    overlay.draw.connect(func():
        if show_rig:
            for i in actor.world.size():
                var m := actor.transform * actor.world[i]
                var end := m * Vector2(actor.data.bones[i].length,0)
                _draw_bone(overlay,m.origin,end))
    stage.resized.connect(_fit)
    slider.max_value = 1.0
    slider.step = 0.0001
    slider.value_changed.connect(func(v): actor.seek(v * actor.current.duration))
    stack.add_child(slider)
    stack.add_child(status)
    _fit()

func _draw_bone(overlay: Node2D, base: Vector2, tip: Vector2) -> void:
    var ink := Color("15283d")
    var axis := tip - base
    var distance := axis.length()
    if is_zero_approx(distance):
        overlay.draw_circle(base,2.5,ink,true,-1,true)
        return
    # Contact points of the two tangents from the tip to the root circle.
    var radius := minf(distance * 0.43,clampf(distance * 0.10,4.5,7.5))
    var contact := acos(radius / distance)
    var angle := axis.angle()
    var outline := PackedVector2Array([tip])
    for j in 33:
        var theta := angle + lerpf(contact,TAU-contact,j/32.0)
        outline.append(base + Vector2.from_angle(theta) * radius)
    overlay.draw_colored_polygon(outline,Color("88d7ff"))
    outline.append(tip)
    overlay.draw_polyline(outline,ink,minf(1.65,radius*0.42),true)
    overlay.draw_circle(base,minf(2.2,radius*0.42),ink,true,-1,true)

func _fit() -> void:
    var box: Array = actor.data.bounds
    var factor := 0.90 * minf(stage.size.x / box[2],stage.size.y / box[3])
    actor.scale = Vector2.ONE * maxf(0.001,factor)
    actor.position = stage.size * 0.5 - actor.scale * Vector2(box[0]+box[2]*0.5,box[1]+box[3]*0.5)

func _process(_dt: float) -> void:
    stage.get_child(1).queue_redraw()
    slider.set_value_no_signal(actor.elapsed / maxf(0.00001,actor.current.duration))
    status.text = "%d bones    %d slots     ·     %.3f / %.3f s     ·     %s" % [
        actor.world.size(),actor.data.slots.size(),actor.elapsed,actor.current.duration,last_event]
`

const instructions = `# 影舞 · Godot 4 实时骨骼包

在 Godot 4.5.1 中导入 project.godot，按 F6 运行 Demo/main.tscn 或按 F5。
动作切换采用 0.22 秒混合。皮肤切换保留播放时间。Bones 显示原生骨骼，暂停后拖动滑条可逐点检查。

## 接入项目

复制 Rig 文件夹，保留其中的相对路径。关闭图集纹理的 Fix Alpha Border 和 Mipmaps，使用 Lossless。
在游戏的 Node2D 脚本中预加载 player.gd。先连接 fired(mark) 和 finished(clip_name)，再 add_child(actor)。
在 _ready 后可调用下列接口。皮肤、动作、插槽和骨骼均使用影舞原名。

- play(name, looped, fade_seconds) 切换动作，fired 字典保留 intValue、floatValue、stringValue、audio、volume 和 balance。音频由游戏负责播放。
- seek(seconds) 静默定位并结束过渡。paused = true 后可由游戏手动 advance(dt)。
- select_skin(name) 即时换装。set_slot_hidden(name, true) 隐藏插槽。
- get_bone_node(name) 可挂接道具。set_bone_offset(name, Transform2D(angle, position)) 添加骨骼局部偏移，角度为弧度、Y 向下。clear_offsets() 还原。
- set_input(name, value) 修改直接绑定的骨骼通道，clear_inputs() 回到动画值。auto_transitions = true 时按动作转场条件切换动作，默认关闭。全部或任意条件持续成立达到 hold 秒且满足 exit 时间后，按列表顺序切换。

原始贴图、网格、蒙皮权重、绘制顺序与形变数据放在 Rig 中。局部动画按所选采样率及关键点存储。Rig/skeleton.json 中 constraints.mode 标明是否实时解算。
插值、切换、混合和顶点变形由游戏逐次计算。live 模式可用 set_ik_target("约束名", Vector2(x,y)) 指定角色局部目标，clear_ik_targets() 恢复。混合 IK、变换与弹簧按优先级实时更新。可用 set_wind("约束名", 数值)、set_gravity("约束名", 数值) 施加风力和重力，clear_wind()、clear_gravity() 恢复，跳转时按当前输入重建。实时包版本 2 按七个局部通道存储，版本 3 支持实时路径、骨骼滑块和皮肤限定弹簧。使用 set_bone_offset 改变目标，需使用包内配套 player.gd。sampled 模式保留整组求解结果，上述接口返回 false。动态跨零缩放与受约束骨骼的输入效果可能存在差异。
导出对象是单角色，舞台镜头、音频文件、后期与多人合成需在游戏中另接。

## 自动验收

在解压目录执行以下命令。最后一行需要图形驱动与桌面环境。

    godot --headless --path . --import
    godot --headless --path . --script res://QA/verify.gd -- --result=logic.json
    godot --path . --script res://QA/verify.gd -- --capture --result=render.json

中间姿态参考值由影舞求值器独立产生。QA 与 Demo 不参与游戏运行。
`
