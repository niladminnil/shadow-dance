// Project and acceptance fixtures use the exact same generated player as the game.
export function godotFiles(manifest, standalone) {
  const game = player.replace('__MANIFEST__', () => JSON.stringify(JSON.stringify(manifest)))
  return [{name:'Godot/shadow_dance_player.gd', data:game}, ...(standalone ? [
    {name:'project.godot', data:project},
    {name:'Godot/main.tscn', data:scene},
    {name:'Godot/preview.gd', data:preview},
    {name:'Godot/verify.gd', data:verify},
  ] : [])]
}

const player = `extends Sprite2D

signal fired(mark: Dictionary)
signal failed(path: String)
signal finished(clip_name: String)

@export_range(1, 256) var cache_limit: int = 12
@export var paused := false
@export var speed := 1.0
var data: Dictionary = JSON.parse_string(__MANIFEST__)
var skin_index: int = 0
var frame_index: int = 0
var current: Dictionary = {}
var elapsed := 0.0
var playing := false
var _frames: Dictionary = {}
var _looping := true
var _revision := 0

func _ready() -> void:
    centered = false
    offset = -Vector2(data.pivotX, data.pivotY)
    scale /= float(data.scale)
    if current.is_empty():
        play(data.initial)

func select_skin(skin_name: String) -> bool:
    for i in data.skins.size():
        if data.skins[i].name == skin_name:
            skin_index = i
            return current.is_empty() or _draw_frame(frame_index)
    return false

func play(clip_name: String, looped := true) -> bool:
    for candidate in data.clips:
        if candidate.name != clip_name:
            continue
        _revision += 1
        current = candidate
        elapsed = 0.0
        _looping = looped
        playing = current.duration > 0.0
        if not _draw_frame(0):
            return false
        _dispatch(-1.0, 0.0)
        return true
    return false

# Silent scrub. An explicit seek to the end displays the independent last PNG.
func seek(seconds: float) -> bool:
    if current.is_empty() or not is_finite(seconds):
        return false
    _revision += 1
    elapsed = clampf(seconds, 0, current.duration)
    playing = current.duration > 0 and (elapsed < current.duration or _looping)
    return _draw_time()

func _dispatch(from_time: float, to_time: float) -> void:
    var token := _revision
    for mark in current.events:
        if mark.time > from_time and mark.time <= to_time:
            fired.emit(mark)
        if token != _revision:
            return

func _process(delta: float) -> void:
    if not paused and speed > 0:
        advance(delta * speed)

func advance(delta: float) -> void:
    if not playing or not is_finite(delta) or delta <= 0:
        return
    var token := _revision
    while delta > 0.0:
        var before := elapsed
        var left: float = current.duration - before
        var ends := delta + minf(1e-9, current.duration * 1e-8) >= left
        elapsed = current.duration if ends else before + delta
        delta = maxf(0, delta - left) if ends else 0
        _dispatch(before, elapsed)
        if token != _revision:
            return
        if not ends:
            break
        if not _looping:
            playing = false
            if _draw_frame(int(current.count) - 1):
                finished.emit(current.name)
            return
        elapsed = 0.0
        _dispatch(-1.0, 0.0)
        if token != _revision:
            return
    _draw_time()

func _draw_time() -> bool:
    var last := int(current.count) - 1
    if elapsed >= current.duration:
        return _draw_frame(last)
    return _draw_frame(clampi(floori(elapsed * current.fps + 1e-8), 0, last - 1))

func _draw_frame(index: int) -> bool:
    var path := "res://" + str(data.skins[skin_index].folder) + "Resources/ShadowDance/" + str(current.prefix) + str(index) + ".png"
    frame_index = index
    if not _frames.has(path):
        var next := load(path) as Texture2D
        if next == null or next.get_width() != int(data.width) or next.get_height() != int(data.height):
            playing = false
            texture = null
            failed.emit(path)
            push_error("Invalid Shadow Dance frame " + path)
            return false
        _frames[path] = next
    texture = _frames[path]
    # Dictionaries preserve insertion order. Touch to keep the active frame.
    _frames.erase(path)
    _frames[path] = texture
    while _frames.size() > maxi(cache_limit, 1):
        _frames.erase(_frames.keys()[0])
    return true

func cache_size() -> int:
    return _frames.size()
`

const project = `config_version=5

[application]
config/name="Shadow Dance Preview"
run/main_scene="res://Godot/main.tscn"

[importer_defaults]
texture={
"process/fix_alpha_border": false,
"mipmaps/generate": false,
"compress/mode": 0
}

[display]
window/size/viewport_width=800
window/size/viewport_height=600

[rendering]
renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
environment/defaults/default_clear_color=Color(0.09,0.12,0.16,1)
`

const scene = `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://Godot/preview.gd" id="1_preview"]

[node name="ShadowDancePreview" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
grow_horizontal = 2
grow_vertical = 2
script = ExtResource("1_preview")
`

const preview = `extends Control

const Player = preload("res://Godot/shadow_dance_player.gd")
var player := Player.new()
var bar := HSlider.new()
var label := Label.new()
var event_text := Label.new()
var all_events := 0

func _ready() -> void:
    var panel := VBoxContainer.new()
    add_child(panel)
    panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
    panel.offset_left = 18
    panel.offset_right = -18
    panel.offset_bottom = -12
    panel.offset_top = 12
    var controls := HBoxContainer.new()
    panel.add_child(controls)
    var actions := OptionButton.new()
    var skins := OptionButton.new()
    for c in player.data.clips:
        actions.add_item(c.name)
        if c.name == player.data.initial:
            actions.select(actions.item_count - 1)
    for variant in player.data.skins:
        skins.add_item(variant.name)
    for box in [actions, skins]:
        box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
        box.fit_to_longest_item = false
        controls.add_child(box)
    var toggle := Button.new()
    toggle.text = "Pause"
    toggle.pressed.connect(func():
        player.paused = not player.paused
        toggle.text = "Resume" if player.paused else "Pause")
    controls.add_child(toggle)
    actions.item_selected.connect(func(i):
        player.play(actions.get_item_text(i))
        bar.max_value = maxf(0.0001, player.current.duration))
    skins.item_selected.connect(func(i): player.select_skin(skins.get_item_text(i)))
    var view := Control.new()
    view.size_flags_vertical = Control.SIZE_EXPAND_FILL
    view.clip_contents = true
    panel.add_child(view)
    player.fired.connect(func(mark):
        all_events += 1
        event_text.text = "#%d   %s   %.3f s   %s" % [all_events, mark.name, mark.time, mark.stringValue])
    player.failed.connect(func(file): event_text.text = "Missing frame   " + file)
    view.add_child(player)
    view.resized.connect(func():
        var wh := Vector2(player.data.width, player.data.height)
        var ratio := minf(view.size.x / wh.x, view.size.y / wh.y)
        player.scale = Vector2.ONE * ratio
        player.position = view.size * 0.5 + (Vector2(player.data.pivotX, player.data.pivotY) - wh * 0.5) * ratio)
    bar.step = 0.0001
    bar.max_value = maxf(0.0001, player.current.duration)
    bar.value_changed.connect(func(value): player.seek(value))
    panel.add_child(bar)
    panel.add_child(label)
    panel.add_child(event_text)

func _process(_delta: float) -> void:
    bar.set_value_no_signal(player.elapsed)
    label.text = "%d / %d     %.3f / %.3f s      cache %d" % [player.frame_index + 1, player.current.count, player.elapsed, player.current.duration, player.cache_size()]
`

const verify = `extends SceneTree

const Player = preload("res://Godot/shadow_dance_player.gd")
var player := Player.new()
var screen := SubViewport.new()
var report := {"engine": Engine.get_version_info().string, "skins": 0, "frames": 0,
    "clips": 0, "events": 0, "captures": 0, "pixels": 0, "mismatches": 0,
    "max_channel_delta": 0.0, "errors": []}
var marks: Array = []
var render := false
var result_path := ""

func _initialize() -> void:
    var args := OS.get_cmdline_user_args()
    render = args.has("--capture")
    result_path = "user://sd-capture.json" if render else "user://sd-logic.json"
    for arg in args:
        if arg.begins_with("--result="):
            result_path = arg.trim_prefix("--result=")
    call_deferred("_run")

func check(ok: bool, detail: String) -> void:
    if not ok and report.errors.size() < 20:
        report.errors.append(detail)

func _run() -> void:
    var data := player.data
    screen.size = Vector2i(data.width, data.height)
    screen.transparent_bg = true
    screen.render_target_update_mode = SubViewport.UPDATE_ALWAYS
    root.add_child(screen)
    player.cache_limit = 3
    player.paused = true
    player.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
    player.fired.connect(func(mark): marks.append(mark.name))
    player.failed.connect(func(path): check(false, "Missing or resized " + path))
    screen.add_child(player)
    player.position = Vector2(data.pivotX, data.pivotY)
    check(player.offset == -player.position, "Pivot mismatch")
    check(is_equal_approx(player.scale.x, 1.0 / data.scale), "Scale mismatch")
    player.scale = Vector2.ONE
    for skin in data.skins:
        check(player.select_skin(skin.name), "Cannot select " + str(skin.name))
        report.skins += 1
        for clip in data.clips:
            var id: String = skin.name + "/" + clip.name
            var duration: float = clip.duration
            var expected: Array = []
            var zeros: Array = []
            for mark in clip.events:
                expected.append(mark.name)
                if mark.time == 0:
                    zeros.append(mark.name)
            marks.clear()
            check(player.play(clip.name, false), "Cannot play " + id)
            player.advance(duration * 0.5)
            player.advance(duration * 0.5)
            player.advance(duration + 1)
            check(not player.playing and player.frame_index == int(clip.count) - 1, "Final frame " + id)
            check(marks == expected, "Nonloop events " + id)
            report.events += marks.size()
            marks.clear()
            player.play(clip.name)
            if duration > 0:
                player.advance(2 * duration)
                check(is_zero_approx(player.elapsed) and player.frame_index == 0, "Loop endpoint " + id)
                check(marks == expected + expected + zeros, "Loop events " + id)
            report.events += marks.size()
            marks.clear()
            for index in int(clip.count):
                var t := minf(duration, float(index) / clip.fps)
                check(player.seek(t) and player.frame_index == index, "Seek " + id + "/" + str(index))
                var path := "res://" + str(skin.folder) + "Resources/ShadowDance/" + str(clip.prefix) + str(index) + ".png"
                check(player.texture != null and player.texture.resource_path == path, "Source " + path)
                check(player.cache_size() <= 3, "Frame cache exceeded")
                report.frames += 1
                if render and (OS.get_cmdline_user_args().has("--every-frame") or index == 0 or index == int(clip.count / 2) or index == int(clip.count) - 1):
                    await capture(path)
            check(marks.is_empty(), "Silent seek emitted events " + id)
            report.clips += 1
            if not report.errors.is_empty():
                finish()
                return
    # Skin changes should not rewind the current clip or replay zero-time events.
    player.play(data.initial)
    player.seek(player.current.duration * 0.5)
    var before := player.elapsed
    marks.clear()
    for skin in data.skins:
        check(player.select_skin(skin.name) and player.elapsed == before and marks.is_empty(), "Skin change " + str(skin.name))
    finish()

func capture(path: String) -> void:
    await RenderingServer.frame_post_draw
    var image := screen.get_texture().get_image()
    var original := Image.new()
    var error := original.load_png_from_buffer(FileAccess.get_file_as_bytes(path))
    if image == null or error != OK or image.get_size() != original.get_size():
        check(false, "Render size " + path)
        return
    report.captures += 1
    var wrong := 0
    var pixels := 0
    var peak := 0.0
    var step := maxi(1, ceili(maxi(image.get_width(), image.get_height()) / 512.0))
    for y in range(0, image.get_height(), step):
        for x in range(0, image.get_width(), step):
            var got := image.get_pixel(x, y)
            var want := original.get_pixel(x, y)
            var err := absf(got.a - want.a)
            err = maxf(err, absf(got.r - want.r * want.a))
            err = maxf(err, absf(got.g - want.g * want.a))
            err = maxf(err, absf(got.b - want.b * want.a))
            peak = maxf(peak, err)
            pixels += 1
            if err > 3.1 / 255.0:
                wrong += 1
    report.max_channel_delta = maxf(peak, report.max_channel_delta)
    report.pixels += pixels
    report.mismatches += wrong
    check(wrong == 0, "Render " + path + " mismatches " + str(wrong) + "/" + str(pixels))

func finish() -> void:
    if render:
        check(report.captures > 0, "No rendered frames")
    var out := FileAccess.open(result_path, FileAccess.WRITE)
    check(out != null, "Unable to write result")
    report.ok = report.errors.is_empty()
    var msg := JSON.stringify(report)
    if out != null:
        out.store_string(msg)
        out.close()
    print("SHADOW_DANCE_QA ", msg)
    quit(0 if report.ok else 1)
`
