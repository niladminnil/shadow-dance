import { solver } from './godot-rig-constraints.js'
export const player = `extends Skeleton2D

signal fired(mark: Dictionary)
signal finished(clip_name: String)

@export var paused := false
@export var speed := 1.0
@export var auto_transitions := false

const Effect = preload("effects.gd")
var effects := []
var particles_enabled := true
const Slot = preload("slot.gd")
const RIG = preload("skeleton.json")
const TEXTURES = __TEXTURES__
var data: Dictionary = RIG.data
var skin_index := 0
var current: Dictionary = {}
var elapsed := 0.0
var playing := false
var world: Array[Transform2D] = []
var draw_order := PackedInt32Array()
var _bone_by_name := {}
var _nodes: Array[Bone2D] = []
var _slots: Array = []
var _stack := Node2D.new()
var _hidden := {}
var _offsets := {}
var _inputs := {}
var _clip := -1
var _loop := true
var _revision := 0
var _age := 0.0
var _previous := -1
var _old_time := 0.0
var _old_loop := true
var _fade := 0.0
var _geometry: Array = []

${solver}

func _ready() -> void:
    _nodes.resize(data.bones.size())
    world.resize(data.bones.size())
    for raw in data.order:
        var i := int(raw)
        var rec: Dictionary = data.bones[i]
        var bone := Bone2D.new()
        _nodes[i] = bone
        _bone_by_name[rec.name] = i
        bone.name = "Bone_%d_" % i + str(rec.name).validate_node_name()
        bone.set_autocalculate_length_and_angle(false)
        bone.length = maxf(0.01, rec.length)
        bone.rest = _matrix(rec.rest)
        if absf(bone.rest.determinant()) < 1e-8:
            bone.rest = Transform2D(0, bone.rest.origin)
        bone.transform = bone.rest
        if rec.parent < 0:
            add_child(bone)
        else:
            _nodes[int(rec.parent)].add_child(bone)
    for att in data.attachments:
        _geometry.append(Slot.prepare(att))
    _stack.name = "Slots"
    add_child(_stack)
    for rec in data.slots:
        var item := Slot.new()
        item.name = "Slot_%d" % _slots.size()
        item.blend = rec.blend
        _slots.append(item)
        _stack.add_child(item)
    for f in data.get("fx",[]):
        var emitter := Effect.new()
        emitter.configure(f)
        effects.append(emitter)
        add_child(emitter)
        if f.behind: move_child(emitter,_stack.get_index())
    for label in data.hidden:
        _hidden[label] = true
    select_skin(data.initial_skin)
    play(data.initial)

func get_bone_node(label: String) -> Bone2D:
    if not _bone_by_name.has(label):
        return null
    return _nodes[_bone_by_name[label]]

# Applied in local coordinates after the animation and before child transforms.
func set_bone_offset(label: String, offset: Transform2D) -> bool:
    if not _bone_by_name.has(label) or not offset.is_finite():
        return false
    _offsets[_bone_by_name[label]] = offset
    _pose()
    return true

func clear_offsets() -> void:
    _offsets.clear()
    _pose()

func set_slot_hidden(label: String, hide_slot: bool) -> bool:
    for slot in data.slots:
        if label == slot.name:
            _hidden[label] = hide_slot
            _pose()
            return true
    return false

func slot_vertices(index: int) -> PackedVector2Array:
    return _slots[index].source_vertices

func select_skin(label: String) -> bool:
    for i in data.skins.size():
        if data.skins[i].name == label:
            _spring.clear()
            skin_index = i
            _pose()
            return true
    return false

func play(label: String, looped := true, fade_seconds := 0.0) -> bool:
    if not is_node_ready() and _nodes.is_empty():
        return false
    if not is_finite(fade_seconds):
        return false
    for i in data.clips.size():
        if data.clips[i].name != label:
            continue
        _revision += 1
        _previous = _clip if fade_seconds > 0 else -1
        _old_time = elapsed
        _old_loop = _loop
        _fade = fade_seconds
        _spring.clear()
        _clip = i
        _loop = looped
        elapsed = 0
        _age = 0
        current = data.clips[i]
        playing = current.duration > 0
        _pose()
        _fire(-1.0, 0.0)
        return true
    return false

func seek(seconds: float) -> bool:
    if _clip < 0 or not is_finite(seconds):
        return false
    _revision += 1
    _previous = -1
    _spring.clear()
    elapsed = clampf(seconds, 0, current.duration)
    _age = elapsed
    playing = current.duration > 0 and (elapsed < current.duration or _loop)
    _pose()
    return true

func _fire(start: float, end: float) -> bool:
    var token := _revision
    for mark in current.events:
        if mark.time > start and mark.time <= end:
            fired.emit(mark.duplicate())
            if token != _revision:
                return false
    return true

func _process(delta: float) -> void:
    if not paused and speed > 0 and (playing or _previous >= 0 or auto_transitions):
        advance(delta * speed)

func advance(dt: float) -> void:
    if _clip < 0 or dt < 0 or not is_finite(dt):
        return
    _age += dt
    if _age >= _fade:
        _previous = -1
    if playing and dt > 0.0:
        var duration: float = current.duration
        var start := elapsed
        var finish := elapsed + dt
        if not _loop:
            elapsed = minf(finish, duration)
            playing = elapsed < duration
            _pose()
            if not _fire(start, elapsed):
                return
            if not playing:
                var token := _revision
                finished.emit(current.name)
                if token != _revision:
                    return
        else:
            var loops := floori(finish / duration + 1e-10)
            if loops > 0: _spring.clear()
            elapsed = maxf(0.0, finish - loops * duration)
            _pose()
            if not current.events.is_empty():
                for n in loops:
                    if not _fire(start, duration):
                        return
                    start = -1.0
                if not _fire(start, elapsed):
                    return
    else:
        _pose()
    if auto_transitions and _previous < 0:
        _transition()

# Subtract the animated driver's contribution before adding its live value.
# Live constraints run after local edits and before skinning.
func set_input(label: String, value: float) -> bool:
    for rec in data.inputs:
        if label == rec.name and is_finite(value):
            _inputs[label] = clampf(value, rec.min, rec.max)
            _pose()
            return true
    return false

func clear_inputs() -> void:
    _inputs.clear()
    _pose()

func _value(pose: Dictionary, t: float, index: int) -> float:
    var keys: Array = data.tracks[int(pose.inputs[index])]
    var i := _key(keys,t)
    var w := _weight(keys,i,t)
    if w > 0:
        return lerpf(keys[i][1],keys[i+1][1],w)
    return keys[i][1]

static func _weight_for(driver: Dictionary, input: float) -> float:
    return lerpf(driver.low,driver.high,clampf((input-driver.from)/(driver.to-driver.from),0,1))

func _driven(m: Transform2D, pose: Dictionary, i: int, t: float) -> Transform2D:
    var bone: Dictionary = data.bones[i]
    for driver in bone.drivers:
        var index := int(driver.input)
        var key: String = data.inputs[index].name
        if not _inputs.has(key):
            continue
        var offset := _weight_for(driver,_inputs[key]) - _weight_for(driver,_value(pose,t,index))
        match driver.field:
            "x": m.origin.x += offset
            "y": m.origin.y -= offset
            "rotation":
                m.x = m.x.rotated(-deg_to_rad(offset))
                m.y = m.y.rotated(-deg_to_rad(offset))
            "shearX": m.x = m.x.rotated(-deg_to_rad(offset))
            "shearY": m.y = m.y.rotated(-deg_to_rad(offset))
            "scaleX": m.x += m.x.normalized() * offset * float(bone.sign_x)
            "scaleY": m.y += m.y.normalized() * offset * float(bone.sign_y)
    return m

func _test(value: float, op: String, target: float) -> bool:
    match op:
        ">=": return value >= target
        "<=": return value <= target
        ">": return value > target
        "<": return value < target
        "=": return absf(value-target) < 0.000001
        "!=": return absf(value-target) >= 0.000001
    return false

func _transition() -> void:
    for edge in data.transitions:
        if edge.from != current.name or edge.to == current.name or _age < edge.get("exit",0):
            continue
        var label: String = edge.get("input","")
        if not label.is_empty():
            var value = _inputs.get(label)
            if value == null:
                for index in data.inputs.size():
                    if data.inputs[index].name == label:
                        value = _value(data.skins[skin_index].animations[_clip],elapsed,index)
                        break
            if value == null or not _test(value,edge.op,edge.threshold):
                continue
        if play(edge.to, true, edge.get("fade",0)):
            return

# Interpolate each affine axis separately so shear and nonuniform scale survive.
static func _matrix(v: Array) -> Transform2D:
    return Transform2D(Vector2(v[0],v[1]), Vector2(v[2],v[3]), Vector2(v[4],v[5]))

static func _blend(a: Transform2D, b: Transform2D, w: float) -> Transform2D:
    if w <= 0: return a
    if w >= 1: return b
    if a.determinant() * b.determinant() < 0:
        return Transform2D(a.x.lerp(b.x,w), a.y.lerp(b.y,w), a.origin.lerp(b.origin,w))
    return Transform2D(a.x.slerp(b.x,w), a.y.slerp(b.y,w), a.origin.lerp(b.origin,w))

static func _key(keys: Array, t: float) -> int:
    var lo := 0
    var hi := keys.size()
    while lo + 1 < hi:
        var mid := (lo + hi) >> 1
        if keys[mid][0] <= t:
            lo = mid
        else:
            hi = mid
    return lo

static func _weight(keys: Array, i: int, t: float) -> float:
    if i + 1 >= keys.size() or t <= keys[i][0]:
        return 0
    return clampf((t-keys[i][0]) / (keys[i+1][0]-keys[i][0]),0,1)

func _solved(pose: Dictionary, bone: int, t: float, parent_world: Transform2D) -> Transform2D:
    var keys: Array = data.tracks[int(pose.bones[bone])]
    var i := _key(keys,t)
    var a: Array = keys[i][1]
    var w := _weight(keys,i,t)
    if a.size() > 6:
        return _matrix(a)
    var m := _matrix(a)
    if w > 0 and keys[i+1][1].size() == 6:
        m = _blend(m,_matrix(keys[i+1][1]),w)
    if not _inputs.is_empty():
        m = _driven(m,pose,bone,t)
    return parent_world * m

static func _mix_slot(a: Array, b: Array, w: float) -> Array:
    if w <= 0: return a
    if w >= 1: return b
    if a[0] != b[0]:
        return a if w < 0.5 else b
    var tint := []
    for j in 7:
        tint.append(lerpf(a[1][j],b[1][j],w))
    var deform := []
    for j in maxi(a[2].size(),b[2].size()):
        deform.append(lerpf(a[2][j] if j<a[2].size() else 0.0, b[2][j] if j<b[2].size() else 0.0,w))
    return [a[0],tint,deform]

func _slot(id: int, t: float) -> Array:
    var keys: Array = data.tracks[id]
    var i := _key(keys,t)
    var a: Array = keys[i][1]
    var w := _weight(keys,i,t)
    if w <= 0 or a[0] != keys[i+1][1][0]:
        return a
    return _mix_slot(a,keys[i+1][1],w)

func _pose() -> void:
    if _clip < 0:
        return
    var animations: Array = data.skins[skin_index].animations
    var pose: Dictionary = animations[_clip]
    var old: Dictionary = {}
    var old_t := 0.0
    var w := 1.0
    if _previous >= 0:
        old = animations[_previous]
        w = clampf(_age / _fade,0,1)
        var duration: float = data.clips[_previous].duration
        old_t = fposmod(_old_time+_age,duration) if _old_loop and duration>0 else minf(_old_time+_age,duration)
    if data.get("constraints",{}).get("mode","") == "live":
        _constrain(pose)
    else:
        for value in data.order:
            var i := int(value)
            var parent_id := int(data.bones[i].parent)
            var p := world[parent_id] if parent_id >= 0 else Transform2D.IDENTITY
            var solved := _solved(pose,i,elapsed,p)
            if w < 1:
                solved = _blend(_solved(old,i,old_t,p),solved,w)
            if _offsets.has(i):
                solved = solved * _offsets[i]
            world[i] = solved
    for value in data.order:
        var i := int(value)
        var parent_id := int(data.bones[i].parent)
        var p := world[parent_id] if parent_id >= 0 else Transform2D.IDENTITY
        _nodes[i].transform = p.affine_inverse() * world[i] if absf(p.determinant()) > 1e-8 else Transform2D.IDENTITY
    var order_keys: Array = data.tracks[int(old.order if w < 0.5 else pose.order)]
    var order := PackedInt32Array(order_keys[_key(order_keys,old_t if w < 0.5 else elapsed)][1])
    if draw_order != order:
        # Do not assign absolute z values to individual slots. That would
        # interleave two actors sharing a layer in a game.
        draw_order = order
        for z in draw_order.size():
            _stack.move_child(_slots[draw_order[z]],z)
    var budget := 4096
    for emitter in effects:
        if particles_enabled:
            budget -= emitter.sample(current.name,skin_index,elapsed,world,budget)
        else:
            emitter.visible=false
    var masks := []
    for z in draw_order.size():
        var index := draw_order[z]
        var slot: Dictionary = data.slots[index]
        var item = _slots[index]
        var state := _slot(pose.slots[index],elapsed)
        if w < 1:
            state = _mix_slot(_slot(old.slots[index],old_t),state,w)
        var id := int(state[0])
        item.visible = false
        if id >= 0:
            var shape: Dictionary = _geometry[id]
            item.skin_vertices(shape,world,int(slot.bone),state[2])
            if not _hidden.get(slot.name,false):
                if shape.kind == "clipping":
                    masks.append(item.mask(shape))
                else:
                    item.paint(shape,TEXTURES[int(shape.texture)],state[1],masks)
        else:
            item.source_vertices = PackedVector2Array()
        for j in range(masks.size()-1,-1,-1):
            if masks[j].end_slot == index:
                masks.remove_at(j)
`
