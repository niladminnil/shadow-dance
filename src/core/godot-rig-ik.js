export const godotIK=`
static func _stretch(rec: Dictionary, k: Array, multiplier: float) -> void:
    k[3] *= multiplier
    if rec.uniform: k[4] *= multiplier
    elif rec.volume and multiplier > 0.000001: k[4] /= multiplier

func _aim(rec: Dictionary, params: Array) -> void:
    var id := int(rec.root)
    var child := int(rec.child)
    var mix := float(params[0])
    if mix <= 0: return
    var goal: Vector2 = _targets.get(rec.name,_frames[int(rec.target)].origin)
    var k: Array = _local[id]
    var stretch: bool = params[4] != 0
    if child < 0:
        var delta := _unproject(id,goal)-Vector2(k[0],k[1])
        k[2] += _short(rad_to_deg(delta.angle())-k[2]-k[5]+(180 if k[3] < 0 else 0))*mix
        var radius := float(rec.length)*absf(k[3])
        var distance := delta.length()
        if radius>0 and ((params[3] != 0 and distance<radius) or (stretch and distance>radius)):
            _stretch(rec,k,lerpf(1.0,distance/radius,mix))
        _branch(id)
        return
    var lower: Array = _local[child]
    var bend := float(params[2])
    if data.constraints.modern and rec.length>0.00001 and absf(lower[0])>0.00001 and k[3]>0 and k[4]>0 and lower[3]>0:
        # Solve the ellipse traced by the tip in the chain parent's frame.
        var delta := _unproject(id,goal)-Vector2(k[0],k[1])
        var ax: float = lower[0]*k[3]
        var ay: float = 0.0 if absf(k[3]-k[4])>0.0001 or stretch else lower[1]*k[4]
        var line := sqrt(ax*ax+ay*ay)
        var offset := atan2(ay,ax)
        var rx: float = rec.length*lower[3]*k[3]
        var ry: float = rec.length*lower[3]*k[4]
        var distance := delta.length()
        var soften: float = maxf(0.0,params[1])*k[3]*(1+lower[3])*0.5
        if soften > 0 and distance > line+rx-soften:
            var u := clampf((distance-line-rx+soften)/(2*soften),0,1)
            distance = line+rx-soften*(1-u)*(1-u)
        if stretch and distance > line+rx: _stretch(rec,k,lerpf(1.0,distance/(line+rx),mix))
        var a := rx*rx-ry*ry
        var b := line*rx
        var c := line*line+ry*ry-distance*distance
        var disc := b*b-a*c
        var cosine := clampf(-b/a if disc<0 else -c/(b+sqrt(disc)),-1,1)
        var elbow := acos(cosine)*bend
        var upper := delta.angle()-atan2(ry*sin(elbow),line+rx*cosine)-offset
        k[2] += _short(rad_to_deg(upper)-k[2])*mix
        lower[2] += _short(rad_to_deg(elbow+offset)-lower[5]-lower[2])*mix
        if ay==0: lower[1]=0.0
        _branch(id)
        return
    var local := goal-_frames[id].origin
    var first := _frames[id].origin.distance_to(_frames[child].origin)
    var last := float(rec.length)*absf(lower[3])*(1.0 if k[3]==0 else absf(k[3]))
    if last <= 0.00001: last = first*0.5
    first = maxf(first,0.00001)
    var d := local.length()
    if d > first+last:
        if stretch: _stretch(rec,k,lerpf(1.0,d/(first+last),mix))
        d = first+last-0.0001
    elif d < absf(first-last): d = absf(first-last)+0.0001
    if d <= 0.0001: return
    var theta := local.angle()-bend*acos(clampf((first*first+d*d-last*last)/(2*first*d),-1,1))
    k[2] += wrapf(rad_to_deg(theta)-_rotation(id),-180,180)*mix-k[5]
    _branch(id)
    var distal := rad_to_deg((goal-_frames[child].origin).angle())
    lower[2] += wrapf(distal-_rotation(child),-180,180)*mix-lower[5]
    _branch(child)
`
