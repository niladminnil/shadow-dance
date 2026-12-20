// Each emitter owns one dynamic canvas mesh. Input coordinates use +Y up.
// Reflect Y only when submitting triangles to Godot.
export const effects=String.raw`extends MeshInstance2D

var source: Dictionary
var uvs := PackedVector2Array()
var vertices := PackedVector2Array()
var colors := PackedColorArray()
var indices := PackedInt32Array()
var count := 0
var segments := 0
var _pose := Transform2D.IDENTITY
var _history: Array
var _time := 0.0
var _alpha := 1.0
var _budget := 0

func configure(f: Dictionary) -> void:
    source = f
    mesh = ArrayMesh.new()
    var mat := CanvasItemMaterial.new()
    if f.add: mat.blend_mode = CanvasItemMaterial.BLEND_MODE_ADD
    material = mat

static func value(keys: Array, t: float) -> float:
    for j in range(2,keys.size(),2):
        if t <= keys[j]:
            return lerpf(keys[j-1],keys[j+1],clampf((t-keys[j-2])/(keys[j]-keys[j-2]),0,1))
    return keys[-1]

static func _color(c: Array, t: float) -> Color:
    var a := Color(c[1],c[2],c[3])
    for i in range(4,c.size(),4):
        var b := Color(c[i+1],c[i+2],c[i+3])
        if t<=c[i]:
            return a.lerp(b,clampf((t-c[i-4])/(c[i]-c[i-4]),0,1))
        a=b
    return a

var _multiplier := Color.WHITE
func _tint(t: float, alpha: float) -> Color:
    var c := _color(source.colors,t)*_multiplier
    c.a=alpha
    return c

static func _travel(keys: Array, age: float, life: float, drag: float) -> float:
    var result := 0.0
    var start := 0.0
    var v: float = keys[1]
    for i in range(0,keys.size()+2,2):
        if start>=age: break
        var end: float = keys[i]*life if i<keys.size() else life
        var b: float = keys[i+1] if i<keys.size() else v
        if end>start:
            var dt := minf(end,age)-start
            var change := (b-v)*dt/(end-start)
            var x := dt*drag
            var e0 := 1-x*.5+x*x/6-x*x*x/24 if x<.0001 else (1-exp(-x))/x
            var e1 := .5-x/3+x*x/8-x*x*x/30 if x<.0001 else (e0-exp(-x))/x
            result+=exp(-drag*start)*dt*(v*e0+change*e1)
        start=end
        v=b
    return result

func _drift(phase: float, age: float) -> float:
    var w: float = source.omega
    return source.noise*(sin(phase)+w*age*cos(phase)-sin(phase+w*age))/(w*w)

func _vertex(p: Vector2, color: Color, uv := Vector2(.5,.5)) -> void:
    if texture: uvs.append(uv)
    vertices.append(Vector2(p.x,-p.y))
    colors.append(color)

func _tri(a: int, b: int, c: int) -> void:
    indices.append(a)
    indices.append(b)
    indices.append(c)

func _past(tick: int) -> Transform2D:
    var i := mini(tick*6,_history.size()-6)
    return Transform2D(Vector2(_history[i+2],_history[i+4]),Vector2(_history[i+3],_history[i+5]),Vector2(_history[i],_history[i+1]))

func _spawn(data: Array, i: int) -> void:
    var age := maxf(0,_time-data[i])
    if age>source.life+1e-8 or data[i]>_time+1e-8: return
    _budget -= 1
    if age>=data[i+1]: return
    var f := source
    var t: float = age/data[i+1]
    var alpha := _alpha*minf(1,minf(1 if f.instant else t/.095,(1-t)/f.fade if f.fade>0 else 1))
    var radius := lerpf(data[i+7],data[i+8],t)
    alpha*=value(f.lifeAlpha,t)
    radius*=value(f.lifeSize,t)
    if alpha<=.0001 or radius<=.001: return
    var m := _past(int(data[i+11])) if f.detached else _pose
    var dt := _travel(f.lifeSpeed,age,data[i+1],f.drag)
    var phase: float = data[i+6]
    var local := Vector2(data[i+2]+data[i+4]*dt+f.sway*(sin(age*4+phase)-sin(phase)),data[i+3]+data[i+5]*dt)
    var center := m*local+Vector2(f.wind,f.gravity)*(.5*age*age)
    if f.noise>0: center+=Vector2(_drift(phase+PI*.5,age),_drift(phase,age))
    var angle: float = data[i+9]
    if f.spark: angle = (m.x*cos(angle)+m.y*sin(angle)).angle()
    angle += _travel(f.lifeSpin,age,data[i+1],0)*data[i+10]
    var base := vertices.size()
    var tint := _tint(t,alpha)
    if f.get("original",false): tint=Color(1,1,1,alpha)
    _vertex(center,tint)
    if f.soft: tint.a = 0
    var n: int = f.outline.size()>>1
    for j in n:
        var pos := Vector2(f.outline[j*2],f.outline[j*2+1])
        _vertex(center+pos.rotated(angle)*radius,tint,Vector2(1 if j==1 or j==2 else 0,0 if j<2 else 1))
        _tri(base,base+1+j,base+1+(j+1)%n)
    count += 1

func _strip() -> void:
    var f := source
    var stop := minf(_time,f.stop)
    var start := maxf(_time-f.duration,f.start)
    if stop<=start: return
    var times := [stop]
    for tick in range(ceili(stop*60)-1,floori(start*60),-1):
        times.append(tick/60.0)
    times.append(start)
    var path := PackedVector2Array()
    var us := PackedFloat64Array()
    var widths := PackedFloat32Array()
    var tints := PackedColorArray()
    var anchor := Vector2(f.originX,f.originY)
    var maximum := 0.0
    for moment in times:
        var i := floori(moment*60)
        var p := _pose*anchor if moment==_time else (_past(i)*anchor).lerp(_past(i+1)*anchor,moment*60-i)
        if not path.is_empty() and p.distance_to(path[-1])<1e-5: continue
        var t: float = (_time-moment)/f.duration
        var half := value(f.width,moment)*.5*maxf(0,1-t*f.taper)
        path.append(p)
        us.append(t*f.get("uvRepeat",1)+fmod(_time*f.get("uvSpeed",0),1))
        widths.append(half)
        maximum=maxf(maximum,half)
        tints.append(_tint(t,_alpha*f.trailOpacity*(1-t*t)))
    if path.size()<2 or maximum<=0: return
    segments=path.size()
    var normal := Vector2.ZERO
    for i in path.size():
        var v := path[mini(path.size()-1,i+1)]-path[maxi(0,i-1)]
        if v.length()>1e-6:
            var next := Vector2(-v.y,v.x).normalized()
            normal = -next if normal.dot(next)<0 else next
        var j := vertices.size()
        _vertex(path[i]-normal*widths[i],tints[i],Vector2(us[i],1))
        _vertex(path[i]+normal*widths[i],tints[i],Vector2(us[i],0))
        if i:
            _tri(j-2,j-1,j)
            _tri(j,j-1,j+1)

func sample(clip: String, skin: int, t: float, world: Array[Transform2D], budget: int) -> int:
    visible=false
    var f := source
    var buffer := mesh as ArrayMesh
    buffer.clear_surfaces()
    vertices.clear()
    uvs.clear()
    colors.clear()
    indices.clear()
    count=0
    segments=0
    if f.clip!=clip or t<f.start: return 0
    _alpha=value(f.opacity,t)
    if _alpha<=0: return 0
    _multiplier=_color(f.tint,t)
    _time=t
    if f.bone>=0:
        var m := world[int(f.bone)]
        _pose=Transform2D(Vector2(m.x.x,-m.x.y),Vector2(-m.y.x,m.y.y),Vector2(m.origin.x,-m.origin.y))
    if f.detached or f.ribbon: _history=f.history[skin].values
    var limit := mini(budget,1024)
    _budget=limit
    for i in range(0,f.burst.size(),12):
        if _budget<=0: break
        _spawn(f.burst,i)
    var lo := 0
    var hi: int = f.stream.size()/12
    while lo<hi:
        var mid := (lo+hi)>>1
        if f.stream[mid*12]<=t+1e-8: lo=mid+1
        else: hi=mid
    for i in range((lo-1)*12,-1,-12):
        if _budget<=0 or f.stream[i]<t-f.life-1e-8: break
        _spawn(f.stream,i)
    if f.ribbon: _strip()
    if not indices.is_empty():
        var arrays := []
        arrays.resize(Mesh.ARRAY_MAX)
        arrays[Mesh.ARRAY_VERTEX]=vertices
        arrays[Mesh.ARRAY_COLOR]=colors
        if texture: arrays[Mesh.ARRAY_TEX_UV]=uvs
        arrays[Mesh.ARRAY_INDEX]=indices
        buffer.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES,arrays)
        visible=true
    return limit-_budget
`
