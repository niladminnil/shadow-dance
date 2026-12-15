import { clamp, normalizeAngle, lerp } from './math.js'

const channels = {rotate:'rotation',x:'x',y:'y',scaleX:'scaleX',scaleY:'scaleY',shearY:'shearY'}
const mixes = {rotate:'rotateMix', x:'translateMix', y:'translateMixY', scaleX:'scaleMix', scaleY:'scaleMixY', shearY:'shearMix'}
const deg = 180 / Math.PI
// Ten uniformly spaced parameters form the interpolation polygon used for
// Spine timelines. This is also deterministic for nearly vertical handles.
export function spineBezier(x,x0,x3,y0,y3,[x1,y1,x2,y2]) {
  if (x<=x0) return y0
  if (x>=x3) return y3
  let px=x0,py=y0
  for(let i=1;i<=10;i++) {
    const t=i/10,u=1-t
    const a=u*u*u,b=3*u*u*t,c=3*u*t*t,d=t*t*t
    const tx=a*x0+b*x1+c*x2+d*x3, ty=a*y0+b*y1+c*y2+d*y3
    if(tx>=x) return lerp(py,ty,(x-px)/(tx-px))
    px=tx;py=ty
  }
  return y3
}
function read(bone, channel, local, bias={}) {
  const key = channels[channel]
  if (!key) return 0
  const offset = bias[key] ?? 0
  if (local) return bone.pose[key]+offset
  const w=bone.world
  const flip = w.a*w.d-w.c*w.b < 0 ? -1 : 1
  switch (channel) {
    case 'x': return w.x+w.a*offset+w.b*(bias.y||0)
    case 'y': return w.y+w.c*(bias.x||0)+w.d*offset
    case 'rotate': return w.rot+offset*flip
    case 'scaleX': return Math.hypot(w.a,w.c)+offset
    case 'scaleY': return Math.hypot(w.b,w.d)+offset
    case 'shearY': return normalizeAngle(Math.atan2(w.d,w.b)*deg-w.rot-90)+offset*flip
  }
}

function mixChannel(field, old, value, alpha, add) {
  if (field === 'rotate' || field === 'shearY') return old + normalizeAngle(add ? value : value-old)*alpha
  if (add) return field.startsWith('scale') ? old*lerp(1,value,alpha) : old+value*alpha
  return lerp(old,value,alpha)
}

// Keep the two spaces independent. World-space targets are applied directly
// to their basis vectors so a nonuniform parent does not distort the angle.
export function mapTransform(skeleton,c) {
  const d = c.data
  if (!c.target) return
  for (const bone of c.bones) {
    const output = {}
    for (const [input,rule] of Object.entries(d.properties)) {
      const src = read(c.target,input,d.localSource,d)-(rule?.offset ?? 0)
      for (const [field,dest] of Object.entries(rule?.to || {})) {
        if (!Object.hasOwn(channels,field) || !dest) continue
        const amount = c[mixes[field]]
        if (!amount) continue
        const base = dest.offset ?? 0
        let value = base+src*(dest.scale ?? 1)
        if (d.clamp) {
          const limit=dest.max ?? 1
          value=clamp(value,Math.min(base,limit),Math.max(base,limit))
        }
        const old = output[field] ?? read(bone,field,d.localTarget)
        output[field]=mixChannel(field,old,value,amount,d.additive)
      }
    }
    if (!Object.keys(output).length) continue
    if (d.localTarget) {
      for (const [channel,value] of Object.entries(output)) bone.pose[channels[channel]]=value
      skeleton.updateSubtree(bone)
    } else {
      const w=bone.world, rotation=output.rotate ?? w.rot
      const sx=output.scaleX ?? Math.hypot(w.a,w.c), sy=output.scaleY ?? Math.hypot(w.b,w.d)
      const yAngle=(rotation+90+(output.shearY ?? read(bone,'shearY',false)))/deg
      w.x=output.x ?? w.x
      w.y=output.y ?? w.y
      w.a=sx*Math.cos(rotation/deg)
      w.c=sx*Math.sin(rotation/deg)
      w.b=sy*Math.cos(yAngle)
      w.d=sy*Math.sin(yAngle)
      w.rot=Math.atan2(w.c,w.a)*deg
      if (output.x!=null || output.y!=null) {
        const local=skeleton.parentWorldToLocal(bone,w.x,w.y)
        bone.pose.x=local.x
        bone.pose.y=local.y
      }
      for (const child of bone.children) skeleton.updateSubtree(skeleton.bones[child])
    }
  }
}

const fields = {
  rotate:['rotation'],translate:['x','y'],translatex:['x'],translatey:['y'],scale:['scaleX','scaleY'],
  scalex:['scaleX'],scaley:['scaleY'],shear:['shearX','shearY'],shearx:['shearX'],sheary:['shearY'],inherit:['inherit']
}
const active = (keys,t) => keys?.length && (keys[0].time||0)<=t

// A reusable, unconstrained pose supplies just the keyed channels. Never
// recurse through sliders in the source animation or dispatch its events.
export function applySlider(skeleton,c) {
  const d=c.data, clip=skeleton.animations[d.animation]
  const alpha=clamp(c.mix,0,1)
  if (!clip || !alpha || (d.bone && !c.target)) return
  const duration=skeleton.animDuration(d.animation)
  const value=d.bone ? (read(c.target,d.property,d.local)-(d.from ?? 0))*(d.scale ?? 1)+(d.to ?? 0) : c.time
  const t=d.loop && duration>0 ? ((value%duration)+duration)%duration : clamp(value,0,duration)
  if (!Number.isFinite(t)) return
  if (!skeleton.sliderSampler) {
    const sampler = new skeleton.constructor({...skeleton.doc,ik:[],transform:[],path:[],physics:[],slider:[]})
    sampler.rawPose=true
    skeleton.sliderSampler=sampler
  }
  const tmp=skeleton.sliderSampler
  tmp.setSkinLayers(skeleton.skinLayers)
  tmp.applyAnimationAtTime(d.animation,t,false)
  const changed=new Set()
  for (const [name, tracks] of Object.entries(clip.bones || {})) {
    const bone=skeleton.boneByName.get(name)
    if (!bone?.active) continue
    const pose=tmp.bones[bone.index].pose
    const keys=new Set()
    for (const [track,frames] of Object.entries(tracks)) {
      if (active(frames,t) && Object.hasOwn(fields,track)) for (const key of fields[track]) keys.add(key)
    }
    for (const key of keys) {
      if (key==='inherit') {if (alpha>=.5) bone.pose[key]=pose[key];continue}
      const start=bone.pose[key], end=pose[key]
      bone.pose[key]=d.additive ? start+(end-bone.setup[key])*alpha : lerp(start,end,alpha)
    }
    if (keys.size) changed.add(bone.index)
  }
  for (const index of skeleton.updateOrder) {
    const bone=skeleton.bones[index]
    if (changed.has(index) || changed.has(bone.parentIndex)) {
      changed.add(index)
      skeleton.updateBoneWorld(bone)
    }
  }
  for (const slot of skeleton.slots) {
    const tracks=clip.slots?.[slot.name] || {}
    const from=tmp.slots[slot.index]
    if (active(tracks.attachment,t) && alpha>=.5) slot.attachmentName=from.attachmentName
    const rgba=active(tracks.color || tracks.rgba || tracks.twoColor || tracks.rgba2,t)
    const rgb=rgba || active(tracks.rgb || tracks.rgb2,t)
    for (const field of ['r','g','b','a']) {
      if (field==='a' ? !rgba && !active(tracks.alpha,t) : !rgb) continue
      slot.color[field]=lerp(slot.color[field],from.color[field],alpha)
    }
    if (from.dark && active(tracks.twoColor || tracks.rgba2 || tracks.rgb2,t)) {
      slot.dark ||= {r:0,g:0,b:0,a:1}
      for (const field of ['r','g','b']) slot.dark[field]=lerp(slot.dark[field],from.dark[field],alpha)
    }
    if (slot.attachmentName!==from.attachmentName) continue
    if (from.sequenceFrame!=null && alpha>=.5) slot.sequenceFrame=from.sequenceFrame
    if (from.deform) {
      const src=from.deform.data, prior=slot.deform?.attName===slot.attachmentName ? slot.deform.data : []
      const data=src.map((v,i)=>d.additive ? (prior[i]||0)+v*alpha : lerp(prior[i]||0,v,alpha))
      slot.deform={attName:slot.attachmentName,data}
    }
  }
  if (alpha>=.5) {
    if (active(clip.drawOrder,t)) skeleton.drawOrder=tmp.drawOrder.slice()
    else skeleton.applyFolders(clip.drawOrderFolder,t)
  }
}
