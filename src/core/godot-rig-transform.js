export const godotFollow=`
# DOFs: rotate, x, y, scaleX, scaleY, shearY, in editor units.
const _FIELD := [2,0,1,3,4,6]

func _follow(rec: Dictionary,mix: Array) -> void:
    var target := int(rec.target)
    var basis := _rotation(target)
    var bias: Array = rec.bias
    for value in rec.bones:
        var id := int(value)
        if rec.mapped:
            _map_pose(rec,id,target,mix)
            continue
        var k: Array = _local[id]
        var t := _frames[target]
        var p := _parent(id)
        var desired := t*Vector2(bias[1],bias[2])
        k[2] += wrapf(basis+bias[0]-_rotation(id),-180,180)*mix[0]
        if mix[1]!=0 or mix[2]!=0:
            var pos := _frames[id].origin
            var local := _unproject(id,Vector2(lerpf(pos.x,desired.x,mix[1]),lerpf(pos.y,desired.y,mix[2])))
            k[0] = local.x
            k[1] = local.y
        var px := p.x.length()
        var py := p.y.length()
        var sign_y := -1.0 if t.determinant() < 0 else 1.0
        k[3] = lerpf(k[3],(t.x.length()+bias[3])/(px if px!=0 else 1.0),mix[3])
        k[4] = lerpf(k[4],(t.y.length()+bias[4])*sign_y/(py if py!=0 else 1.0),mix[4])
        if mix[5] > 0:
            var parent := int(data.bones[id].parent)
            var angle := _rotation(parent) if parent>=0 else 0.0
            k[6] += wrapf(rad_to_deg(t.y.angle())-90+bias[5]-angle-k[2]-k[6],-180,180)*mix[5]
        _branch(id)

func _channel(id: int,f: int,local: bool,bias: Array=[]) -> float:
    var shift := 0.0 if bias.is_empty() else float(bias[f])
    if local: return _local[id][_FIELD[f]]+shift
    var t := _frames[id]
    var reflection := -1.0 if t.determinant() < 0 else 1.0
    match f:
        0: return _rotation(id)+shift*reflection
        1: return t.origin.x+t.x.x*shift+(0.0 if bias.is_empty() else t.y.x*bias[2])
        2: return t.origin.y+t.y.y*shift+(0.0 if bias.is_empty() else t.x.y*bias[1])
        3: return t.x.length()+shift
        4: return t.y.length()+shift
        _: return _short(rad_to_deg(t.y.angle())-_rotation(id)-90)+shift*reflection

func _map_pose(rec: Dictionary,id: int,target: int,mix: Array) -> void:
    var values := {}
    for rule in rec.rules:
        var f := int(rule.dest)
        var amount := float(mix[f])
        if amount==0: continue
        var source := _channel(target,int(rule.source),rec.localSource,rec.bias)
        var v: float = rule.offset+(source-rule.zero)*rule.scale
        if rec.clamp: v=clampf(v,minf(rule.offset,rule.max),maxf(rule.offset,rule.max))
        var old: float = values[f] if values.has(f) else _channel(id,f,rec.localTarget)
        if f==0 or f==5: values[f]=old+_short(v if rec.additive else v-old)*amount
        elif not rec.additive: values[f]=lerpf(old,v,amount)
        elif f==3 or f==4: values[f]=old*lerpf(1,v,amount)
        else: values[f]=old+v*amount
    if values.is_empty(): return
    if rec.localTarget:
        for f in values: _local[id][_FIELD[f]] = values[f]
        _branch(id)
        return
    var moved := values.has(1) or values.has(2)
    for f in 6:
        if not values.has(f): values[f] = _channel(id,f,false)
    var x := Vector2.from_angle(deg_to_rad(values[0]))*float(values[3])
    var y := Vector2.from_angle(deg_to_rad(values[0]+90+values[5]))*float(values[4])
    var at := Vector2(values[1],values[2])
    _frames[id] = Transform2D(x,y,at)
    if moved:
        var local := _unproject(id,at)
        _local[id][0] = local.x
        _local[id][1] = local.y
    _branch(id,false)
`
