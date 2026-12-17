export const godotPhysics=`
# Every body reads the same kinematic pose (including live targets), never
# a pose already displaced by another spring. Each uses its own tick clock.
func _simulate(pose: Dictionary,index: int,body: Dictionary) -> void:
    var dt := float(body.step)
    var modern: bool = data.constraints.modern
    var end := floori(elapsed/dt+(1e-8 if modern else 1e-7))
    var start := maxi(0,end-600)
    var state: Dictionary = _spring.get(index,{})
    if state.is_empty() or state.tick > end or state.tick < start:
        state = {"tick":start-1,"pos":[0.0,0.0,0.0,0.0],"prior":[0.0,0.0,0.0,0.0],"vel":[0.0,0.0,0.0,0.0]}
        _spring[index] = state
    for tick in range(int(state.tick)+1,end+1):
        var t := tick*dt
        _kinematics(pose,t)
        var target := _frames[int(body.bone)]
        var reset := not state.has("last")
        for time in pose.resets[index]:
            if time>(tick-1)*dt and time<=t: reset=true
        if reset:
            state.pos.fill(0.0)
            state.prior.fill(0.0)
            state.vel.fill(0.0)
        else:
            var cfg := _params(pose,data.constraints.stack.size()+index,t,7)
            _step_spring(body,state,target,cfg,modern,dt)
        state.last=target
        state.tick=tick

func _step_spring(body: Dictionary,state: Dictionary,target: Transform2D,cfg: Array,modern: bool,dt: float) -> void:
    var cap := Vector2.ONE*float(body.limit)*dt
    var last: Transform2D = state.last
    var base := (last.origin-target.origin).clamp(-cap,cap)
    var axis := target.x*float(body.length)
    var tip := (last.origin+last.x*float(body.length)-(target.origin+axis)).clamp(-cap,cap)
    var inertia := clampf(cfg[0],0,1)
    var strength := float(cfg[1]) if modern else maxf(0.0,cfg[1])
    var decay := pow(clampf(cfg[2],0,1),60*dt)
    var factor := dt*(float(body.massInverse) if body.massInverse>=0 else 1.0/maxf(0.01,cfg[3]))
    var wind := float(_wind.get(body.name,cfg[4]))
    var gravity := float(cfg[5])
    var unit := float(body.unit)
    var force := [wind*unit,-gravity*unit,wind*unit,-gravity*unit]
    var drift := [base.x,base.y,tip.x,tip.y]
    if modern:
        var radius := maxf(0.000001,axis.length())
        var u := axis/radius
        drift[2] = atan2(u.cross(tip),radius+u.dot(tip))
        drift[3] = u.dot(tip)/radius
        var turn: float = axis.angle()+state.pos[2]*(body.rotate+body.shearX)*cfg[6]
        force[2] = -(sin(turn)*wind+cos(turn)*gravity)*radius/unit
        force[3] = cos(turn)*wind-sin(turn)*gravity
    for j in 4:
        var position: float = state.pos[j]+drift[j]*inertia
        var increment: float = (force[j]-position*strength)*factor
        if modern:
            state.prior[j] = position
            var velocity: float = state.vel[j]+increment
            state.vel[j] = velocity*decay
            state.pos[j] = position+velocity*dt
            if not is_finite(state.pos[j]) or absf(state.pos[j])>1e7:
                state.prior[j]=0.0
                state.vel[j]=0.0
                state.pos[j]=0.0
        else:
            state.vel[j] = (state.vel[j]*decay+increment)/(1.0+strength*factor*dt)
            state.pos[j] = position+state.vel[j]*dt

func _apply_spring(pose: Dictionary,index: int,body: Dictionary) -> void:
    var id := int(body.bone)
    var frame := _frames[id]
    if absf(frame.determinant())<1e-8: return
    var cfg := _params(pose,data.constraints.stack.size()+index,elapsed,7)
    var mix := clampf(cfg[6],0,1)
    if mix==0: return
    var state: Dictionary = _spring[index]
    var points: Array = state.pos
    if data.constraints.modern:
        var f := clampf(elapsed/float(body.step)-int(state.tick),0,1)
        points = points.duplicate()
        for j in 4: points[j]=lerpf(state.prior[j],points[j],f)
    var shift := Vector2(points[0]*body.x,points[1]*body.y)*mix
    var angle := float(points[2])
    var strain := float(points[3])
    if not data.constraints.modern:
        var axis := frame.x*float(body.length)
        var target := axis+Vector2(points[2],points[3])-shift
        angle = target.angle()-axis.angle()
        strain = target.length()/maxf(0.00001,axis.length())-1.0
    angle = deg_to_rad(_short(rad_to_deg(angle)))*mix
    var sx := clampf(1.0+strain*body.scaleX*mix,0.01,100)
    var sy := 1.0/sx if body.scaleY=="volume" else (sx if body.scaleY=="uniform" else 1.0)
    var x := frame.x.rotated(angle*(body.rotate+body.shearX))*sx
    var y := frame.y.rotated(angle*body.rotate)*sy
    var applied := Transform2D(x,y,frame.origin+shift)
    var correction := applied*frame.affine_inverse()
    _frames[id]=applied
    var queue: Array = data.constraints.children[id].duplicate()
    while not queue.is_empty():
        var child := int(queue.pop_back())
        _frames[child] = correction*_frames[child]
        queue.append_array(data.constraints.children[child])
`
