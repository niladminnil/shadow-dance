import {licenseFiles} from './runtime-license.js'
import {transitionPlan} from './unity-godot-transitions.js'
import {nativeEffects} from './unity-godot-fx.js'
import {nativePayload,nativeLimitations,contractFile,runtimeClip} from './runtime-contract.js'
// Godot 4 skeletal interchange. Export solved *local transforms* and reusable
// attachment data. Texture count is independent of clip duration and pose rate.
import { Skeleton, regionCorners, sampleMulti } from './skeleton.js'
import { inputValues } from './motion.js'
import { cloneDoc } from './spine.js'
import { parseColor } from './math.js'
import { regionUV } from '../render/renderer.js'
import { zip } from './zip.js'
import { godotConstraints, constraintKeys } from './godot-rig-constraints.js'
import { godotRigFiles } from './godot-rig-project.js'

const rounded = x => {
  if (!Number.isFinite(x)) throw new Error('骨骼或网格中存在无效数值')
  return Math.round(x * 1e7) / 1e7
}
const matrix = w => [w.a,-w.c,-w.b,w.d,w.x,-w.y].map(rounded)

function local(w, p) {
  if (!p) return matrix(w)
  const det = p.a * p.d - p.b * p.c
  // A zero-scale parent may be intentionally used to hide a limb. Preserve
  // the solved world pose for that instant instead of inverting the singularity.
  if (Math.abs(det) < 1e-8) return [...matrix(w), 1]
  const x = w.x-p.x, y = w.y-p.y
  return [
    (p.d*w.a-p.b*w.c)/det, (p.c*w.a-p.a*w.c)/det,
    (p.b*w.d-p.d*w.b)/det, (p.a*w.d-p.c*w.b)/det,
    (p.d*x-p.b*y)/det, (p.c*x-p.a*y)/det,
  ].map(rounded)
}

function schedule(animation, duration, hz, springs) {
  if (!Number.isFinite(duration) || duration < 0 || duration * hz > 1e6) throw new Error('动作时长或采样率超出支持范围')
  const times = new Set([0, duration])
  for (let i = 1; i < duration * hz; i++) times.add(i / hz)
  // Include original boundaries and the left limit of stepped/first keys.
  function visit(obj) {
    if (!obj || typeof obj !== 'object' || ArrayBuffer.isView(obj)) return
    if (Array.isArray(obj)) {
      if (!obj.length || typeof obj[0] !== 'object') return
      for (let i = 0; i < obj.length; i++) {
        const t = obj[i]?.time
        if (t > 0 && t <= duration) {
          times.add(t)
          if (!i || obj[i-1]?.curve === 'stepped') times.add(Math.max(0, t - 1e-6))
        }
        if (obj[i]?.curve === 'inverse-stepped') times.add(Math.min(duration, (t || 0)+1e-6))
        if (obj[i]?.mode && obj[i].delay > 0) {
          const end = Math.min(duration,obj[i+1]?.time ?? duration)
          const n = Math.ceil((end - (t || 0))/obj[i].delay)
          if (n > 1e6) throw new Error('序列帧间隔过小')
          for (let j=1; j<n; j++) times.add((t || 0) + j*obj[i].delay)
        }
        if (obj[i]?.keys) visit(obj[i].keys)
      }
    } else for (const key of Object.keys(obj)) if (key !== 'dst') visit(obj[key])
  }
  visit(animation)
  // A 47 Hz body needs the exact 47 Hz kinematic targets even on a 60 Hz clip.
  for (const step of new Set((springs||[]).map(b=>b.step))) {
    if (Math.abs(hz*step-Math.round(hz*step))<1e-10) continue
    if (duration/step>1e6) throw new Error('物理采样数超过支持范围')
    for (let i=1;i*step<duration;i++) times.add(i*step)
    if (times.size>1e6) throw new Error('物理采样数超过支持范围')
  }
  return [...times].sort((a,b) => a-b)
}

function track() {
  // Keep both ends of a constant interval to avoid changing its interpolation.
  let last = '', end = 0
  const keys = []
  return { keys, add(t, value) {
    const id = JSON.stringify(value)
    if (last !== id) {
      const previous = keys.at(-1)
      if (previous && previous[0] < end) keys.push([end,previous[1]])
      keys.push([t,value])
      last = id
    }
    end = t
  } }
}

function pool() {
  const list = [], ids = new Map()
  return { list, intern(value) {
    const id = JSON.stringify(value)
    if (!ids.has(id)) {
      ids.set(id,list.length)
      list.push(value)
    }
    return ids.get(id)
  } }
}

function geometry(sk, att, slot, assets, textures, flipV) {
  const kind = att.type || 'region'
  const data = { kind, name:slot.attachmentName, bones:Array.from(att.bones || []),
    vertices:Array.from(att.vertices || []), triangles:Array.from(att.triangles || []), uv:[] }
  if (kind === 'clipping') {
    data.inverse = !!att.inverse
    data.end_slot = sk.slotByName.get(att.end)?.index ?? -1
  } else {
    const path = att.path || att.__name || slot.attachmentName
    const entry = assets?.resolve(path)
    const region = entry?.region
    const page = region ? assets.pages.get(region.page) : entry
    if (!page?.image) throw new Error('Godot 实时骨骼缺少贴图「'+path+'」，请先补齐图集或散图')
    if (!textures.has(page.image)) textures.set(page.image,textures.size)
    data.texture = textures.get(page.image)
    data.pma = !!page.pma
    if (kind === 'region') {
      const c = regionCorners(att)
      data.vertices = []
      data.triangles = [0,1,2,2,3,0]
      for (const [u,v] of [[0,1],[0,0],[1,0],[1,1]]) {
        const packed = region && region.originalWidth > 0 && region.originalHeight > 0
        const x = packed ? (region.offsetX + u*region.width)/region.originalWidth : u
        const y = packed ? (region.originalHeight-region.offsetY-region.height + v*region.height)/region.originalHeight : v
        for (let i=2; i<4; i++) data.vertices.push(rounded(c[i]+(c[i+2]-c[i])*x+(c[i-2]-c[i])*y))
        data.uv.push(...(packed ? regionUV(region,page.width,page.height,x,y) : [x,y]))
      }
    } else {
      for (let i=0; i < (att.uvs?.length || 0); i+=2) {
        const u=att.uvs[i], v=att.uvs[i+1]
        const uv = region ? regionUV(region,page.width,page.height,u,v) : [u,v]
        data.uv.push(uv[0], flipV ? 1-uv[1] : uv[1])
      }
    }
  }
  let count = data.vertices.length/2
  const invalid = () => { throw new Error('Godot 实时骨骼遇到无效网格「'+slot.name+'/'+slot.attachmentName+'」') }
  if (!data.vertices.every(Number.isFinite) || !data.uv.every(Number.isFinite)) invalid()
  if (data.bones.length) {
    let influences = 0
    count = 0
    for (let i=0; i<data.bones.length;) {
      const n = data.bones[i++]
      if (!Number.isInteger(n) || n < 1 || i+n > data.bones.length) invalid()
      for (let j=0; j<n; j++) if (!sk.bones[data.bones[i++]]) invalid()
      influences += n
      count++
    }
    if (influences * 3 !== data.vertices.length) invalid()
  }
  if (count < 3 || !Number.isInteger(count)) invalid()
  if (kind !== 'clipping' && (data.uv.length !== count*2 || !data.triangles.length ||
    data.triangles.length%3 || data.triangles.some(i => !Number.isInteger(i) || i<0 || i>=count))) invalid()
  return data
}

async function encodePng(image) {
  const canvas=typeof image.toBlob==='function'?image:document.createElement('canvas')
  if (canvas!==image) {
    canvas.width=image.naturalWidth||image.width
    canvas.height=image.naturalHeight||image.height
    canvas.getContext('2d').drawImage(image,0,0)
  }
  const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'))
  if (!blob) throw new Error('原始纹理编码失败')
  return new Uint8Array(await blob.arrayBuffer())
}

export async function exportGodotRig(state, opts = {}) {
  const doc = cloneDoc(state.doc)
  doc.animations ||= {}
  const sk = new Skeleton(doc)
  if (!sk.bones.length) throw new Error('请先创建骨骼')
  if (!Object.keys(sk.animations).length) sk.animations.setup = {}
  const hz = opts.hz ?? 60
  if (!Number.isFinite(hz) || hz<1 || hz>240) throw new Error('姿态采样率需要在 1–240 之间')
  const textures = new Map(), attachments = pool(), tracks = pool(), references = []
  const skins = sk.skinOrder.map(name => ({name,layers:[name],animations:[]}))
  sk.setSkinLayers(state.skel?.skinLayers || ['default'])
  if (sk.skinLayers.length > 1) {
    let name = sk.skinLayers.join(' + ')
    while (skins.some(s => s.name === name)) name += '+'
    skins.push({name,layers:sk.skinLayers.slice(),animations:[]})
  }
  const initialSkin = sk.skinLayers.length > 1 ? skins.at(-1).name : sk.skinLayers[0]
  const clips = Object.keys(sk.animations).map(name=>runtimeClip(sk.doc,name))
  const flags = new Set()

  const data = { format:'shadow-dance-godot-rig', version:1, hz, project:state.projectName,
    bones:sk.bones.map(b => ({name:b.name, parent:b.parentIndex, length:b.length, rest:local(b.setupWorld,b.parent?.setupWorld),
      drivers:[],sign_x:Math.sign(b.setup.scaleX)||1,sign_y:Math.sign(b.setup.scaleY)||1})),
    order:sk.updateOrder, slots:sk.slots.map(s => ({name:s.name,bone:s.boneIndex,blend:s.blend})),
    hidden:[...(state.hiddenSlots || [])], initial_skin:initialSkin,
    initial:clips.some(c=>c.name===state.animName) ? state.animName : clips[0].name,
    clips, skins, tracks:tracks.list, attachments:attachments.list,
    inputs:sk.doc.studio?.inputs || [], transitions:transitionPlan(sk.doc,flags) }
  data.constraints = godotConstraints(sk,skins.map(s=>s.layers))
  const live=data.constraints.mode==='live'
  const bodies=(doc.physics||[]).slice().sort((a,b)=>(a.order||0)-(b.order||0))
  if (live) {
    data.version=sk.sliders.length||sk.paths.length||bodies.some(c=>c.skin)?3:2
    flags.add('实时求解 '+data.constraints.ik.length+' 条 IK、'+data.constraints.follows.length+' 条变换、'+sk.paths.length+' 条路径、'+sk.sliders.length+' 条骨骼滑块及 '+bodies.length+' 个弹簧。')
  } else if (data.constraints.reason) flags.add('保留整组约束采样，原因是'+data.constraints.reason+'。')
  if (data.slots.some(s=>s.bone<0)) throw new Error('存在未绑定到骨骼的插槽')
  for (const d of sk.doc.studio?.drivers || []) {
    const bone = sk.boneByName.get(d.target)
    const input = data.inputs.findIndex(rec => rec.name === d.input)
    if (d.clip || d.source || !bone || input<0 || d.from===d.to) continue
    data.bones[bone.index].drivers.push({input,field:d.field,from:d.from,to:d.to,low:d.low??0,high:d.high??1})
  }
  if (data.slots.some(s=>s.blend==='screen')) flags.add('滤色插槽在 Godot 中以加法近似。')
  const schedules = clips.map(c => schedule(sk.animations[c.name],c.duration,hz,data.constraints.springs))
  const total = schedules.reduce((sum,ts)=>sum+ts.length,0)*skins.length
  let left=Infinity, top=Infinity, right=-Infinity, bottom=-Infinity, done=0
  for (const skin of skins) {
    sk.setSkinLayers(skin.layers)
    const cache = sk.slots.map(()=>new Map())
    for (const [ci,clip] of clips.entries()) {
      const bones = sk.bones.map(track), slots = sk.slots.map(track), order = track()
      const inputs = data.inputs.map(track)
      const controls=live?Array.from({length:sk.constraints.length+bodies.length},track):[]
      const animation=sk.animations[clip.name]
      const times = schedules[ci]
      const checkAt = new Set([0,Math.floor(times.length/2),times.length-1])
      for (const [ti,t] of times.entries()) {
        sk.applyAnimationAtTime(clip.name,t)
        if (inputs.length) {
          const values = inputValues(sk,sk.animations[clip.name],t,sampleMulti)
          data.inputs.forEach((rec,i)=>inputs[i].add(t,rounded(values[rec.name])))
        }
        const probes = []
        if (live) {
          // updateWorldTransform restores the local pose after solving. This gives
          // us exact pre-constraint animation inputs without a second skeleton.
          for (const b of sk.bones) {
            const p=b.pose
            bones[b.index].add(t,[p.x,p.y,p.rotation,p.scaleX,p.scaleY,p.shearX,p.shearY].map(rounded))
          }
          constraintKeys(sk,animation,t,bodies).forEach((key,i)=>controls[i].add(t,key.map(rounded)))
        } else for (const b of sk.bones) bones[b.index].add(t,local(b.world,b.parent?.world))
        order.add(t,sk.drawOrder.slice())
        for (const slot of sk.slots) {
          const att = sk.currentAttachment(slot)
          let id = -1
          const deform = slot.deform?.attName === slot.attachmentName ? slot.deform?.data : null
          if (att && ['region','mesh','linkedmesh','clipping'].includes(att.type || 'region')) {
            const ids = cache[slot.index]
            const key = att.sequence ? JSON.stringify([slot.attachmentName,att.path]) : att
            if (!ids.has(key)) ids.set(key,attachments.intern(geometry(sk,att,slot,state.assets,textures,state.meshFlipV)))
            id = ids.get(key)
            if (checkAt.has(ti) && (att.type === 'mesh' || att.type === 'linkedmesh')) {
              const v = sk.computeMeshVertices(slot,att,deform)
              for (const index of new Set([0,v.length/2-1])) probes.push([slot.index,index,v[2*index],-v[2*index+1]])
            }
          }
          const c = slot.color, tint = parseColor(att?.color || 'ffffffff'), dark = slot.dark
          slots[slot.index].add(t,[id,[c.r*tint.r,c.g*tint.g,c.b*tint.b,c.a*tint.a,
            dark?.r||0,dark?.g||0,dark?.b||0].map(rounded), deform ? Array.from(deform,rounded) : []])
        }
        const box = sk.computeBounds()
        left = Math.min(left,box.x); right = Math.max(right,box.x+box.w)
        top = Math.min(top,-box.y-box.h); bottom = Math.max(bottom,-box.y)
        if (checkAt.has(ti)) references.push({skin:skin.name,clip:clip.name,t,
          world:sk.bones.map(b=>matrix(b.world)),order:sk.drawOrder.slice(),probes})
        done++
        if (!(done % 160)) {
          opts.onProgress?.(done/total)
          await new Promise(resolve=>setTimeout(resolve,0))
        }
      }
      const store = t => tracks.intern(t.keys)
      const record={bones:bones.map(store),slots:slots.map(store),order:store(order),inputs:inputs.map(store)}
      if (live) {
        record.controls=controls.map(store)
        record.resets=bodies.map(b=>[...(animation.physics?.['']?.reset||[]),...(animation.physics?.[b.name]?.reset||[])]
          .map(k=>k.time||0).sort((a,b)=>a-b))
        // Importing JSON can shift a decimal step by a few ULPs. Resolve
        // exact reset boundaries here using the editor's original clock.
        if (record.resets.some(keys=>keys.length)) record.resetTicks=record.resets.map((keys,index)=>{
          const dt=data.constraints.springs[index].step
          return keys.map(t=>{
            const tick=Math.floor(t/dt)
            return tick*dt<t?tick+1:tick
          })
        })
      }
      skin.animations.push(record)
    }
  }
  data.fx = nativeEffects(doc,skins.map(s=>s.layers),clips,flags,state.assets,textures)
  nativeLimitations(doc,flags)
  data.notes = [...flags]
  data.textures = [...textures.values()].map(i=>'Rig/texture_'+i+'.png')
  data.bounds = [left,top,Math.max(1,right-left),Math.max(1,bottom-top)].map(rounded)
  const files = godotRigFiles(data,references)
  files.push(...licenseFiles(),contractFile(sk.doc,'godot',data.constraints.mode,flags))
  for (const [image,id] of textures) {
    const bytes = await (opts.encode || encodePng)(image)
    files.push({name:data.textures[id],data:bytes})
  }
  if (files.length>65534 || files.reduce((size,f)=>size+f.data.length,0) > 0x7f000000) throw new Error('实时骨骼资源超出 ZIP 容量')
  const title = String(state.projectName || 'ShadowDance').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')
  opts.onProgress?.(1)
  return {blob:new Blob([zip(nativePayload(files,opts.dataOnly))],{type:'application/zip'}),warnings:[...flags],name:title+'-Godot4-实时骨骼.zip'}
}
