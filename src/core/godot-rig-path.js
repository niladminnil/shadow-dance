export const godotPath=String.raw`
# Dynamic control points, length tables and tangent angles in +Y-up space.
var _nodes_path := PackedVector2Array()
var _path_lengths := PackedFloat64Array()
var _path_segments := PackedFloat64Array()
var _last_curve := -1
var _path_angle := 0.0

func _path_eval(j: int,t: float) -> Vector2:
    return _nodes_path[j].bezier_interpolate(_nodes_path[j+1],_nodes_path[j+2],_nodes_path[j+3],t)

func _path_measure(j: int,parts: int) -> float:
    var total := 0.0
    var prev := _nodes_path[j]
    for k in range(1,parts+1):
        var p := _path_eval(j,float(k)/parts)
        total+=p.distance_to(prev)
        if parts==10: _path_segments[k-1]=total
        prev=p
    return total

func _path_build(rec: Dictionary) -> float:
    _last_curve=-1
    _nodes_path.resize(3*int(rec.curves)+1)
    _path_lengths.resize(int(rec.curves))
    _path_segments.resize(10)
    var k := 0
    var nodes: Array = rec.nodes
    for i in _nodes_path.size():
        var count := int(nodes[k])
        k+=1
        var p := Vector2.ZERO
        for n in count:
            var m := _frames[int(nodes[k])]
            p+=(m*Vector2(nodes[k+1],nodes[k+2]))*float(nodes[k+3])
            k+=4
        _nodes_path[i]=p
    var total := 0.0
    for i in _path_lengths.size():
        total=rec.fixed[i] if rec.fixed.size()>0 else total+_path_measure(i*3,4)
        _path_lengths[i]=total
    return total

func _path_at(rec: Dictionary,distance: float,total: float) -> Vector2:
    var p := _nodes_path
    if not rec.closed and (distance<0 or distance>=total):
        if distance<0:
            _path_angle=(p[1]-p[0]).angle()
            return p[0]+Vector2.from_angle(_path_angle)*distance
        _path_angle=(p[-1]-p[-2]).angle()
        return p[-1]+Vector2.from_angle(_path_angle)*(distance-total)
    var t := fposmod(distance,total)
    var curve := mini(_path_lengths.bsearch(t),_path_lengths.size()-1)
    var start := 0.0 if curve==0 else _path_lengths[curve-1]
    t=(t-start)/(_path_lengths[curve]-start) if _path_lengths[curve]>start else 0
    var j := curve*3
    if rec.fixed.is_empty():
        if curve!=_last_curve:
            _path_measure(j,10)
            _last_curve=curve
        t*=_path_segments[9]
        var part := mini(_path_segments.bsearch(t),9)
        start=0.0 if part==0 else _path_segments[part-1]
        t=(t-start)/(_path_segments[part]-start) if _path_segments[part]>start else 0
        t=(part+t)*.1
    var s := 1.0-t
    var diff := p[j+1]-p[j]
    if t>=.001:
        diff=diff*(s*s)+(p[j+2]-p[j+1])*(2*s*t)+(p[j+3]-p[j+2])*(t*t)
    _path_angle=diff.angle()
    return _path_eval(j,t)

func _solve_path(rec: Dictionary,params: Array) -> void:
    var mix_rot: float = params[2]
    if mix_rot<=0 and params[3]<=0 and params[4]<=0: return
    var total := _path_build(rec)
    if total<=1e-6: return
    var angle: float = rec.rotation*(-1 if _frames[int(rec.target)].determinant()<0 else 1)
    var distance: float = params[0]*(total if rec.percent else 1)
    var point := _path_at(rec,distance,total)
    var tangent: bool = rec.mode=="tangent"
    var stretch: bool = rec.mode=="chainscale"
    for i in rec.bones.size():
        var id := int(rec.bones[i])
        var m := _frames[id]
        var unit := m.x.length()
        var length: float = rec.lengths[i]*unit
        var spacing: float = params[1]
        if rec.spacing=="percent": spacing*=total
        else: spacing=unit*(spacing+(rec.lengths[i] if rec.spacing=="length" else 0))
        if (stretch or rec.spacing!="percent") and rec.lengths[i]<1e-5: spacing=0
        distance+=spacing
        var direction := _path_angle
        var next := point if tangent and i+1==rec.bones.size() else _path_at(rec,distance,total)
        var diff := next-point
        m.origin=Vector2(lerpf(m.origin.x,point.x,params[3]),lerpf(m.origin.y,point.y,params[4]))
        if not tangent: direction=_path_angle if spacing==0 else diff.angle()
        if not tangent and not stretch and angle==0:
            next+=(Vector2.from_angle(direction)*length-diff)*mix_rot
        var heading := _rotation(id)
        if unit==0 and m.y!=Vector2.ZERO: heading=180.0 if absf(atan2(-m.y.x,m.y.y))>=PI/2 else 0.0
        var turn := deg_to_rad(_short(rad_to_deg(direction)+angle-heading)*mix_rot)
        var factor := lerpf(1,diff.length()/length,mix_rot) if stretch and length>1e-7 else 1.0
        m.x=m.x.rotated(turn)*factor
        m.y=m.y.rotated(turn)
        _frames[id]=m
        point=next
    for raw in rec.children: _compose(int(raw))
`
