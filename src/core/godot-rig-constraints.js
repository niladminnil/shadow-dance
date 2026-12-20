// Version 2 stores local DOFs for live stacks. The renderer always receives
// Godot coordinates. The kinematic pass uses the editor's +Y-up convention.
import {pathIssue,pathRecord} from './unity-godot-path.js'
import {godotPath} from './godot-rig-path.js'
import {sliderIssue,sliderRecord,godotSlider} from './unity-godot-slider.js'
import {liveTransform,transformRecord,transformMix} from './rig-transform.js'
import {springFields} from './rig-springs.js'
import {nativeSprings,nativePhysicsSupported} from './unity-godot-springs.js'
import {springSettings} from './motion.js'
import {sampleMulti} from './skeleton.js'
import {godotIK} from './godot-rig-ik.js'
import {godotFollow} from './godot-rig-transform.js'
import {godotPhysics} from './godot-rig-springs.js'

const keyed=value=>Array.isArray(value)?value.length>0:value && typeof value==='object' && Object.values(value).some(keyed)
const modernDoc=doc=>/^4\.3\b/.test(doc.skeleton?.spine)

export function godotConstraints(sk,layers=sk.skinOrder.map(n=>[n])) {
  const {doc}=sk
  if (!sk.constraints.length && !doc.physics?.length) return {mode:'none'}
  const fallback=reason=>({mode:'sampled',reason})
  const issue=sliderIssue(sk)||pathIssue(sk)
  if (issue) return fallback(issue)
  if (sk.bones.some(b=>b.transform!=='normal' || b.skinRequired) ||
      Object.values(sk.animations).some(a=>Object.values(a.bones||{}).some(t=>keyed(t.inherit))))
    return fallback('皮肤限定骨骼或特殊继承')
  if (doc.studio?.drivers?.some(d=>!['x','y','rotation'].includes(d.field) || d.clip || d.source))
    return fallback('纠形或复杂驱动')
  if (!sk.transforms.every(liveTransform)) return fallback('不支持的变换空间或映射')
  if (!nativePhysicsSupported(sk,doc)) return fallback('物理键或物理绑定')
  const modern=modernDoc(doc)
  const stack=[], ik=[], follows=[], sliders=[], paths=[]
  for (const c of sk.constraints) {
    if (c.kind==='path') {
      stack.push(sk.iks.length+sk.sliders.length+paths.length)
      paths.push(pathRecord(sk,c))
      continue
    }
    if (c.kind==='slider') {
      stack.push(sk.iks.length+sliders.length)
      sliders.push(sliderRecord(sk,c,true))
      continue
    }
    if (c.kind==='transform') {
      stack.push(~follows.length)
      follows.push(transformRecord(c))
      continue
    }
    const [first,second]=c.bones
    if (!first || c.bones.length>2 || c.bones.length!==c.data.bones.length || !c.target || c.data.skin ||
        second && second.parent!==first) return fallback('非标准双骨链、目标或皮肤限定 IK')
    for (let b=c.target;b;b=b.parent) if (b===first) return fallback('循环目标')
    if (!modern && (c.compress || c.stretch || Object.values(sk.animations).some(a=>
      a.ik?.[c.name]?.some(k=>k.stretch || k.compress)))) return fallback('旧版伸缩 IK')
    stack.push(ik.length)
    ik.push({name:c.name,target:c.target.index,root:first.index,child:second?.index??-1,
      uniform:c.setup.uniform,volume:c.data.scaleY==='volume',length:(second||first).length})
  }
  const rig={setup:[]}
  nativeSprings(sk,doc,rig,layers)
  const springs=(rig.physics||[]).map(({global,channel,...body})=>body)
  const children=sk.bones.map(b=>b.children)
  return {mode:'live',modern,ik,follows,springs,stack,children,...(sliders.length?{sliders}:{}),...(paths.length?{paths}:{})}
}

// Sample only animation inputs. No target or spring displacement is baked
// into the local tracks. Multiple skins share identical tracks via intern().
export function constraintKeys(sk,anim,t,ordered) {
  const keys=[]
  for (const c of sk.constraints) {
    if (c.kind==='transform') keys.push(transformMix(c))
    else if (c.kind==='path') keys.push([c.position,c.spacing,c.rotateMix,c.translateMix,c.translateMixY])
    else if (c.kind==='slider') keys.push([c.time,c.mix])
    else keys.push([c.mix,c.softness,c.bendPositive?1:-1,c.compress?1:0,c.stretch?1:0])
  }
  for (const body of ordered) {
    const settings=springSettings(body,anim,t,sampleMulti)
    keys.push(springFields.map(k=>settings[k]))
  }
  return keys
}

export const solver=`
var _targets := {}
var _wind := {}
var _gravity := {}
var _spring := {}
var _local := []
var _frames: Array[Transform2D] = []

# Godot pixels local to this Skeleton2D. Releasing reattaches the authored target.
func set_ik_target(label: String, point: Vector2) -> bool:
    if not point.is_finite(): return false
    for rec in data.constraints.get("ik",[]):
        if rec.name == label:
            _targets[label] = Vector2(point.x,-point.y)
            _pose()
            return true
    return false

func clear_ik_targets() -> void:
    _targets.clear()
    _pose()

func set_wind(label: String, value: float) -> bool:
    if not is_finite(value): return false
    for rec in data.constraints.get("springs",[]):
        if label == rec.name:
            _wind[label] = value
            return true
    return false

func clear_wind() -> void:
    _wind.clear()

func set_gravity(label: String, value: float) -> bool:
    if not is_finite(value): return false
    for rec in data.constraints.get("springs",[]):
        if label == rec.name:
            _gravity[label] = value
            return true
    return false

func clear_gravity() -> void:
    _gravity.clear()

static func _flip_y(m: Transform2D) -> Transform2D:
    return Transform2D(Vector2(m.x.x,-m.x.y),Vector2(-m.y.x,m.y.y),Vector2(m.origin.x,-m.origin.y))

static func _short(d: float) -> float:
    var turn := fmod(d,360.0)
    if turn > 180: return turn-360
    if turn < -180: return turn+360
    return turn

static func _values(keys: Array,t: float,count: int) -> Array:
    var i := _key(keys,t)
    var a: Array = keys[i][1].duplicate()
    var w := _weight(keys,i,t)
    if w > 0:
        for f in count: a[f] = lerpf(a[f],keys[i+1][1][f],w)
    return a

func _params(pose: Dictionary, id: int, t: float, count: int) -> Array:
    return _values(data.tracks[int(pose.controls[id])],t,count)

func _read_local(pose: Dictionary, id: int, t: float) -> Array:
    var channel := _values(data.tracks[int(pose.bones[id])],t,7)
    for driver in data.bones[id].drivers:
        var index := int(driver.input)
        var key: String = data.inputs[index].name
        if _inputs.has(key):
            var f := 2 if driver.field == "rotation" else (1 if driver.field == "y" else 0)
            channel[f] += _weight_for(driver,_inputs[key]) - _weight_for(driver,_value(pose,t,index))
    return channel

func _rotation(id: int) -> float:
    if int(data.bones[id].parent) < 0: return _local[id][2]+_local[id][5]
    return rad_to_deg(_frames[id].x.angle())

func _parent(id: int) -> Transform2D:
    var p := int(data.bones[id].parent)
    return _frames[p] if p >= 0 else Transform2D.IDENTITY

func _unproject(id: int,point: Vector2) -> Vector2:
    var m := _parent(id)
    var v := point-m.origin
    var det := m.determinant()
    return Vector2(v.cross(m.y),m.x.cross(v))/(det if det != 0 else 1.0)

func _compose(id: int) -> void:
    var k: Array = _local[id]
    var u := Vector2.from_angle(deg_to_rad(k[2]+k[5]))*float(k[3])
    var v := Vector2.from_angle(deg_to_rad(k[2]+90+k[6]))*float(k[4])
    _frames[id] = _parent(id)*Transform2D(u,v,Vector2(k[0],k[1]))

func _branch(id: int,include_root := true) -> void:
    if include_root: _compose(id)
    var queue: Array = data.constraints.children[id].duplicate()
    while not queue.is_empty():
        var child := int(queue.pop_back())
        _compose(child)
        queue.append_array(data.constraints.children[child])

func _kinematics(pose: Dictionary,t: float) -> void:
    var old: Dictionary = {}
    var at := 0.0
    var w := 1.0
    if _previous >= 0 and _fade > 0:
        old = data.skins[skin_index].animations[_previous]
        var duration: float = data.clips[_previous].duration
        var age := maxf(0.0,_age-elapsed+t)
        at = fposmod(_old_time+age,duration) if _old_loop and duration>0 else minf(_old_time+age,duration)
        w = clampf(age/_fade,0,1)
    for raw in data.order:
        var id := int(raw)
        var k := _read_local(pose,id,t)
        if w < 1:
            var from := _read_local(old,id,at)
            for f in 7:
                var delta: float = k[f]-from[f]
                k[f] = from[f]+(_short(delta) if f == 2 or f >= 5 else delta)*w
        if _offsets.has(id):
            var u := Vector2.from_angle(deg_to_rad(k[2]+k[5]))*float(k[3])
            var v := Vector2.from_angle(deg_to_rad(k[2]+90+k[6]))*float(k[4])
            var m := Transform2D(u,v,Vector2(k[0],k[1]))*_flip_y(_offsets[id])
            k[0] = m.origin.x
            k[1] = m.origin.y
            k[2] += _short(rad_to_deg(m.x.angle())-k[2]-k[5])
            k[3] = m.x.length()
            k[4] = m.y.length()
            k[6] = _short(rad_to_deg(m.y.angle())-90-k[2])
        _local[id] = k
        _compose(id)
    var first_path: int = data.constraints.ik.size()+data.constraints.get("sliders",[]).size()
    for i in data.constraints.stack.size():
        var index := int(data.constraints.stack[i])
        var count := 5 if index >= first_path else (2 if index >= 0 else 6)
        var params := _params(pose,i,t,count)
        if w < 1:
            var prev := _params(old,i,at,count)
            for f in count: params[f] = lerpf(prev[f],params[f],w)
        if index >= first_path:
            _solve_path(data.constraints.paths[index-first_path],params)
        elif index >= data.constraints.ik.size():
            _slide(data.constraints.sliders[index-data.constraints.ik.size()],params)
        elif index >= 0:
            _aim(data.constraints.ik[index],params)
        else:
            _follow(data.constraints.follows[~index],params)

${godotPath}
${godotSlider}
${godotIK}
${godotFollow}
${godotPhysics}

func _constrain(pose: Dictionary) -> void:
    _local.resize(world.size())
    _frames.resize(world.size())
    _simulate(pose)
    _kinematics(pose,elapsed)
    for i in data.constraints.springs.size():
        if _spring.has(i): _apply_spring(pose,i,data.constraints.springs[i])
    for i in world.size(): world[i] = _flip_y(_frames[i])
`
