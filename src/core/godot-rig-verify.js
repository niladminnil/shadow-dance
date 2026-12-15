export const verify = `extends SceneTree

const Player = preload("res://Rig/player.gd")
const Oracle = preload("res://QA/references.json")
var actor := Player.new()
var screen := SubViewport.new()
var report := {"ok":false,"errors":[],"poses":0,"bone_matrices":0,"mesh_probes":0,
    "max_delta":0.0,"skins":0,"clips":0,"events":0,"captures":[],"pixels":0}
var result_path := "user://rig-result.json"
var capture := false
var marks := []
var finishes := []

func _initialize() -> void:
    call_deferred("_run")

func check(ok: bool, message: String) -> void:
    if not ok and report.errors.size() < 30:
        report.errors.append(message)

func _run() -> void:
    for arg in OS.get_cmdline_user_args():
        if arg.begins_with("--result="): result_path = arg.trim_prefix("--result=")
        if arg == "--capture": capture = true
    var data := actor.data
    report.engine = Engine.get_version_info().string
    report.driver = DisplayServer.get_name()
    report.device = RenderingServer.get_video_adapter_name()
    report.bones = data.bones.size()
    report.textures = data.textures.size()
    report.skins = data.skins.size()
    report.clips = data.clips.size()
    screen.size = Vector2i(512,512)
    screen.transparent_bg = true
    screen.render_target_update_mode = SubViewport.UPDATE_ALWAYS
    root.add_child(screen)
    actor.paused = true
    screen.add_child(actor)
    var bounds: Array = data.bounds
    actor.scale = Vector2.ONE * (460.0/maxf(bounds[2],bounds[3]))
    actor.position = Vector2(256,256)-actor.scale * Vector2(bounds[0]+bounds[2]*0.5,bounds[1]+bounds[3]*0.5)
    actor.fired.connect(func(mark): marks.append(mark))
    actor.finished.connect(func(label): finishes.append(label))
    check(actor.get_bone_count() == data.bones.size(),"Skeleton2D bone count")
    check(not actor.play("///missing") and not actor.seek(NAN),"Invalid clip or time accepted")
    for skin in data.skins:
        var before := actor.elapsed
        marks.clear()
        check(actor.select_skin(skin.name) and actor.elapsed == before and marks.is_empty(),"Skin change " + skin.name)
        for clip in data.clips:
            marks.clear()
            finishes.clear()
            check(actor.play(clip.name,false),"Play " + clip.name)
            actor.advance(clip.duration + 0.03)
            actor.advance(0.2)
            check(actor.elapsed == clip.duration and not actor.playing,"Endpoint " + clip.name)
            check(marks == clip.events,"Payload " + clip.name)
            if clip.duration > 0:
                check(finishes == [clip.name],"Finish " + clip.name)
                marks.clear()
                actor.play(clip.name,true)
                actor.advance(clip.duration*2)
                var zeros := []
                for mark in clip.events:
                    if mark.time == 0: zeros.append(mark)
                check(marks == clip.events + clip.events + zeros,"Two loops " + clip.name)
                check(absf(actor.elapsed) < 0.00001,"Loop time " + clip.name)
                report.events += marks.size()
    for ref in Oracle.data:
        actor.select_skin(ref.skin)
        actor.play(ref.clip)
        marks.clear()
        actor.seek(ref.t)
        check(marks.is_empty(),"Silent seek")
        check(actor.draw_order == PackedInt32Array(ref.order),"Draw order " + ref.clip)
        for i in ref.world.size():
            var m: Transform2D = actor.world[i]
            var node: Bone2D = actor.get_bone_node(data.bones[i].name)
            var in_rig: Transform2D = actor.global_transform.affine_inverse() * node.global_transform
            var got := [m.x.x,m.x.y,m.y.x,m.y.y,m.origin.x,m.origin.y]
            for j in 6:
                _compare(got[j],ref.world[i][j],ref.clip + " / " + data.bones[i].name)
            var p := int(data.bones[i].parent)
            if p < 0 or absf(actor.world[p].determinant()) > 1e-8:
                _compare(in_rig.origin.x,m.origin.x,"Bone2D X")
                _compare(in_rig.origin.y,m.origin.y,"Bone2D Y")
            report.bone_matrices += 1
        for probe in ref.probes:
            var verts := actor.slot_vertices(int(probe[0]))
            if verts.size() <= int(probe[1]):
                check(false,"Missing vertex")
                continue
            var p := verts[int(probe[1])]
            _compare(p.x,probe[2],"Mesh X")
            _compare(p.y,probe[3],"Mesh Y")
            report.mesh_probes += 1
        report.poses += 1
        if capture:
            await _capture(ref)
    actor.play(data.clips[0].name)
    var index := int(data.order[0])
    var initial: Transform2D = actor.world[index]
    check(actor.set_bone_offset(data.bones[index].name,Transform2D(0.12,Vector2(4,1))),"Local offset")
    if absf(initial.determinant()) > 0.001:
        check(not actor.world[index].is_equal_approx(initial),"Unchanged bone override")
    actor.clear_offsets()
    check(actor.world[index].is_equal_approx(initial),"Reset override")
    if data.clips.size() > 1:
        actor.play(data.clips[1].name,true,0.2)
        check(actor.world[index].is_equal_approx(initial),"Fade start")
        actor.advance(0.1)
        check(actor._previous >= 0,"Fade interrupted")
        actor.advance(0.1)
        check(actor._previous == -1,"Fade did not finish")
    if capture:
        check(report.captures.size() == report.poses,"Capture count")
        if not data.textures.is_empty() and data.hidden.is_empty():
            check(report.pixels>0,"No visible pixels in any clip")
    var file := FileAccess.open(result_path,FileAccess.WRITE)
    check(file != null,"Cannot write acceptance result")
    report.ok = report.errors.is_empty()
    if file:
        file.store_string(JSON.stringify(report,"  "))
        file.close()
    print("GODOT_RIG ",report.ok," poses=",report.poses," max_delta=",report.max_delta," errors=",report.errors)
    quit(0 if report.ok else 1)

func _compare(got: float, expected: float, label: String) -> void:
    var delta := absf(got-expected)
    report.max_delta = maxf(report.max_delta,delta)
    check(delta <= 0.002 + absf(expected)*0.00002,label+" / error "+str(delta))

func _capture(ref: Dictionary) -> void:
    await RenderingServer.frame_post_draw
    var image := screen.get_texture().get_image()
    if not image or image.get_size() != screen.size:
        check(false,"No viewport readback")
        return
    var rect := image.get_used_rect()
    var pixels := 0
    for y in range(rect.position.y,rect.end.y,2):
        for x in range(rect.position.x,rect.end.x,2):
            if image.get_pixel(x,y).a > 0.05:
                pixels += 1
    var digest := HashingContext.new()
    digest.start(HashingContext.HASH_SHA256)
    digest.update(image.get_data())
    var key := "%03d" % report.poses
    var path := result_path.get_basename()+"-"+key+".png"
    check(image.save_png(path) == OK,"PNG write "+path)
    report.pixels += pixels
    report.captures.append({"skin":ref.skin,"clip":ref.clip,"time":ref.t,"png":path.get_file(),
        "alpha_samples":pixels,"rgba_sha256":digest.finish().hex_encode()})
`
