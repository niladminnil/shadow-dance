// Native controls operate on kinematic poses. Corrective clips never evaluate other
// controls or physics, so reciprocal driver references cannot recurse.
import { clamp, normalizeAngle } from './math.js'
import { applyWarps } from './warp.js'

const numeric = (value, fallback) => Number.isFinite(value) ? value : fallback
const bounded = (value, min, max, fallback) => clamp(numeric(value, fallback), min, max)
const own = (object, name) => object && Object.hasOwn(object, name) ? object[name] : undefined
export function inputValues(skel, anim, time, sample) {
  const values = Object.create(null)
  for (const input of skel.doc.studio?.inputs || []) {
    const keys = own(anim?.studioInputs, input.name)
    const value = sample(keys, time, ['value'], [input.value], false)[0]
    values[input.name] = clamp(numeric(own(skel.inputOverrides, input.name), value), input.min, input.max)
  }
  return values
}

export function applyControls(skel, anim, time, sample) {
  const studio = skel.doc.studio
  const warp = Array.isArray(studio?.warps) && studio.warps.length
  if (!studio?.drivers?.length && !warp) return
  const values = inputValues(skel, anim, time, sample)
  if (warp) applyWarps(skel, anim, values)
  if (!studio.drivers?.length) return
  const bones = new Map(skel.bones.map(b => [b.name, b.pose.rotation]))
  for (const binding of studio.drivers) {
    const {source, field, target, from, to, input, clip} = binding
    const v = source ? bones.get(source) : values[input]
    if (!Number.isFinite(v) || from === to) continue
    const t = clamp((v - from) / (to - from), 0, 1)
    if (!Number.isFinite(t)) continue
    const weight = numeric(binding.low, 0) + (numeric(binding.high, 1) - numeric(binding.low, 0)) * t
    if (!clip) {
      const bone = skel.boneByName.get(target)
      if (bone && ['x','y','rotation','scaleX','scaleY','shearX','shearY'].includes(field)) bone.pose[field] += weight
      continue
    }
    if (!own(skel.animations,clip) || clip === skel.animName || !weight) continue
    const sampler = skel.correctiveSampler ||= new skel.constructor(skel.doc)
    sampler.rawPose = true
    sampler.setSkinLayers(skel.skinLayers)
    sampler.applyAnimationAtTime(clip, Math.max(0, sampler.animDuration(clip)))
    for (const b of sampler.bones) {
      const pose = skel.bones[b.index].pose
      for (const key of ['x','y','rotation','scaleX','scaleY','shearX','shearY']) pose[key] += weight * (b.pose[key] - b.setup[key])
    }
    for (const other of sampler.slots) {
      const dest = skel.slots[other.index]
      if (!other.deform || other.attachmentName !== dest.attachmentName) continue
      const src = other.deform.data
      dest.deform ||= {attName:dest.attachmentName, data:new Float32Array(src.length)}
      if (dest.deform.data.length !== src.length) continue
      for (let i=0;i<src.length;i++) dest.deform.data[i] += weight * src[i]
    }
  }
}

// Simulate a damped spring at the base and tip. Offsets are in world units.
// Fixed-step replay makes editor scrubbing and sequential rendering agree.
const defaults = {inertia:1, strength:100, damping:1, mass:1, wind:0, gravity:0, mix:1}
export function springSettings(body, animation, t, sample) {
  const result = {}
  const global = animation.physics?.['']
  const tracks = own(animation.physics, body.name)
  for (const [key, fallback] of Object.entries(defaults)) {
    let value = numeric(body[key], fallback)
    if (body[key+'Global'] && global?.[key]) value = sample(global[key], t, ['value'], [value])[0]
    if (tracks?.[key]) value = sample(tracks[key], t, ['value'], [value])[0]
    result[key] = numeric(value, fallback)
  }
  return result
}

function simulate(body, frames, animation, time, sample, unit) {
  const dt = 1 / bounded(body.fps, 1, 240, 60)
  const end = Math.min(Number.MAX_SAFE_INTEGER - 1,Math.floor(time / dt + 1e-7))
  const key = body.name
  const state = frames.states.get(key)
  // Keep a bounded replay window for very long, randomly accessed clips.
  const start = Math.max(0, end - 600)
  const resets = [...(animation.physics?.['']?.reset || []), ...(own(animation.physics,key)?.reset || [])]
  const points = [0,0,0,0]
  const speed = [0,0,0,0]
  let previous, from = start
  if (state && state.end >= start && state.end <= end) {
    previous = state.previous
    from = state.end + 1
    Object.assign(points, state.points)
    Object.assign(speed, state.speed)
  }
  for (let i=from;i<=end;i++) {
    const at = i * dt
    const target = frames.read(body, at)
    const c = springSettings(body, animation, at, sample)
    const reset = resets.some(k => (k.time || 0) > (i-1)*dt && (k.time || 0) <= at)
    const max = Math.max(0, numeric(body.limit,5000))*dt
    const invMass = bounded(body.massInverse,0,100,1/Math.max(0.01,c.mass))
    const damping = Math.pow(clamp(c.damping,0,1),dt*60)
    const inv = 1 / (1 + Math.max(0,c.strength)*invMass*dt*dt)
    for (let j=0;j<4;j++) {
      if (!previous || reset) { points[j]=speed[j]=0; continue }
      points[j] += clamp(previous[j]-target[j],-max,max)*clamp(c.inertia,0,1)
      const force = (j%2 ? -c.gravity : c.wind) * unit
      speed[j] = (speed[j]*damping + (force-Math.max(0,c.strength)*points[j])*invMass*dt) * inv
      points[j] += speed[j]*dt
    }
    previous = target
  }
  frames.states.set(key,{end,previous,points,speed})
  return {points, mix:clamp(springSettings(body,animation,time,sample).mix,0,1)}
}

// 4.3 treats torque and axial strain separately. Integrate a damped spring
// per degree of freedom at the constraint's authored frame rate. Interpolate
// the last two solved states to keep display refresh independent of that rate.
function simulate43(body,frames,animation,time,sample,unit) {
  const dt=1/bounded(body.fps,1,240,60)
  const t=Math.min(Number.MAX_SAFE_INTEGER-1,time/dt)
  const end=Math.floor(t+1e-8)
  const start=Math.max(0,end-600)
  const found=frames.states.get(body.name)
  let state=found && found.end>=start && found.end<=end ? found : {
    end:start-1, offsets:[0,0,0,0], prior:[0,0,0,0], velocity:[0,0,0,0]
  }
  const {offsets,prior,velocity}=state
  const resets=[...(animation.physics?.['']?.reset || []),...(own(animation.physics,body.name)?.reset || [])]
  for(let frame=state.end+1;frame<=end;frame++) {
    const at=frame*dt, target=frames.read(body,at)
    const prev=state.last
    state.end=frame
    state.last=target
    if(!prev || resets.some(k=>(k.time||0)>(frame-1)*dt && (k.time||0)<=at)) {
      prior.fill(0)
      offsets.fill(0)
      velocity.fill(0)
      continue
    }
    const cfg=springSettings(body,animation,at,sample)
    const factor=bounded(body.massInverse,0,100,1/Math.max(.01,cfg.mass))*dt
    const decay=Math.pow(clamp(cfg.damping,0,1),60*dt)
    const max=Math.max(0,numeric(body.limit,5000))*dt
    const acc=clamp(cfg.inertia,0,1)
    const dx=target[2]-target[0],dy=target[3]-target[1]
    const len=Math.max(1e-6,Math.hypot(dx,dy))
    const ux=dx/len, uy=dy/len
    const vx=clamp(prev[2]-target[2],-max,max), vy=clamp(prev[3]-target[3],-max,max)
    const drift=[
      clamp(prev[0]-target[0],-max,max),clamp(prev[1]-target[1],-max,max),
      Math.atan2(vy*ux-vx*uy,len+vx*ux+vy*uy),(ux*vx+uy*vy)/len,
    ]
    const angle=Math.atan2(dy,dx)+offsets[2]*((body.rotate||0)+(body.shearX||0))*cfg.mix
    const co=Math.cos(angle),si=Math.sin(angle)
    const force=[cfg.wind*unit,-cfg.gravity*unit,
      -(si*cfg.wind+co*cfg.gravity)*len/unit,co*cfg.wind-si*cfg.gravity]
    for(let k=0;k<4;k++) {
      prior[k]=offsets[k]+acc*drift[k]
      const v=velocity[k]+(force[k]-cfg.strength*prior[k])*factor
      velocity[k]=v*decay
      offsets[k]=prior[k]+v*dt
      if (!Number.isFinite(offsets[k]) || Math.abs(offsets[k])>1e7) velocity[k]=offsets[k]=prior[k]=0
    }
  }
  frames.states.set(body.name,state)
  const f=clamp(t-end,0,1)
  const points=prior.map((v,i)=>v+(offsets[i]-v)*f)
  return {points, direct:true, mix:clamp(springSettings(body,animation,time,sample).mix,0,1)}
}

// Apply the resulting affine correction to the whole solved subtree without
// overwriting the authored pose or undoing earlier IK/transform constraints.
function applyOffset(skel, body, bone, {points:p,mix,direct}) {
  if (!mix || !p.every(Number.isFinite)) return
  const w = bone.world, len = Math.max(1,bone.length)
  const dx = p[0]*mix*(body.x||0), dy=p[1]*mix*(body.y||0)
  const vx=w.a*len, vy=w.c*len
  const tx=vx+p[2]-dx, ty=vy+p[3]-dy
  const turn = direct ? p[2] : Math.atan2(ty,tx)-Math.atan2(vy,vx)
  const angle=normalizeAngle(turn*180/Math.PI)*Math.PI/180*mix
  const rotate = angle*(body.rotate||0), shear = angle*(body.shearX||0)
  const strain=direct ? p[3] : Math.hypot(tx,ty)/Math.max(1e-5,Math.hypot(vx,vy))-1
  const stretch=clamp(1+strain*(body.scaleX||0)*mix,0.01,100)
  const det=w.a*w.d-w.b*w.c
  if (Math.abs(det)<1e-8) return
  const u=rotate+shear
  const a=(w.a*Math.cos(u)-w.c*Math.sin(u))*stretch, c=(w.a*Math.sin(u)+w.c*Math.cos(u))*stretch
  const height=body.scaleY==='volume' ? 1/stretch : body.scaleY==='uniform' ? stretch : 1
  const b=(w.b*Math.cos(rotate)-w.d*Math.sin(rotate))*height, d=(w.b*Math.sin(rotate)+w.d*Math.cos(rotate))*height
  const A=(a*w.d-b*w.c)/det, B=(b*w.a-a*w.b)/det
  const C=(c*w.d-d*w.c)/det, D=(d*w.a-c*w.b)/det
  const x=w.x, y=w.y, stack=[bone.index]
  while(stack.length) {
    const it=skel.bones[stack.pop()], m=it.world
    const {a,b,c,d,x:px,y:py}=m
    m.a=A*a+B*c; m.c=C*a+D*c; m.b=A*b+B*d; m.d=C*b+D*d
    m.x=x+dx+A*(px-x)+B*(py-y); m.y=y+dy+C*(px-x)+D*(py-y)
    m.rot=Math.atan2(m.c,m.a)*180/Math.PI
    stack.push(...it.children)
  }
}

export function applyDynamics(skel,animName,time,sample) {
  const bodies=skel.doc.physics
  if (!bodies?.length || !Number.isFinite(time) || skel.physicsEnabled===false || skel.rawPose) return
  const animation=own(skel.animations,animName)
  if (!animation) return
  const unit=bounded(skel.doc.skeleton?.referenceScale,1,10000,100)
  const id=JSON.stringify([animName,skel.skinLayers,skel.inputOverrides])
  if (skel.dynamics?.id!==id) {
    const sampler=new skel.constructor(skel.doc)
    sampler.physicsEnabled=false
    sampler.setSkinLayers(skel.skinLayers)
    sampler.inputOverrides=skel.inputOverrides
    const cache = new Map()
    skel.dynamics={id, states:new Map(),read(body,at){
      if(!cache.has(at)){
        sampler.applyAnimationAtTime(animName,at)
        const poses=new Map()
        for(const body of bodies) {
          const b=sampler.boneByName.get(body.bone)
          if(!b) continue
          const {x,y,a,c}=b.world, len=Math.max(1,b.length)
          poses.set(body.name,[x,y,x+a*len,y+c*len])
        }
        if(cache.size>=640) cache.delete(cache.keys().next().value)
        cache.set(at,poses)
      }
      return cache.get(at).get(body.name)
    }}
  }
  const step=/^4\.3\b/.test(skel.doc.skeleton?.spine) ? simulate43 : simulate
  for(const body of bodies.slice().sort((a,b)=>(a.order||0)-(b.order||0))){
    const b=skel.boneByName.get(body.bone)
    if(!b?.active || (body.skin && !skel.activeSkinMembership.physics.has(body.name))) continue
    applyOffset(skel,body,b,step(body,skel.dynamics,animation,Math.max(0,time),sample,unit))
  }
}
