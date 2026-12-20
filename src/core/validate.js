// 共享校验器，接收已规范化的影舞文档。无需浏览器，也不会改动输入。
import {segmentIssue} from './segments.js'
import { validGuard, validFxRules } from './studio-rules.js'
import { validWarp } from './warp.js'
import { normName } from './assets.js'
import { blends, effects } from './composition.js'
import { validTrack } from './mixer.js'
import { LIMITS, particleRanges, particleShapes, validFxCurves, validFxColors, validLifeCurves, particleBlends, ribbonMaterials } from './particles.js'

const entries = value => Object.entries(value || {})
const list = value => Array.isArray(value) ? value : []

export function validateDoc(doc, { assets, version } = {}) {
  const errors = [], warnings = []
  const error = (code, detail) => errors.push({ code, ...detail })
  const warn = (code, detail) => warnings.push({ code, ...detail })
  if (!doc || !Array.isArray(doc.bones) || !Array.isArray(doc.slots)) {
    return { ok: false, errors: [{ code: 'INVALID_DOCUMENT' }], warnings }
  }
  const names = (items, group) => {
    const map = new Map()
    for (const item of list(items)) {
      const name = item?.name
      if (typeof name !== 'string' || !name) error('NAME_MISSING', { group })
      else if (map.has(name)) error('DUPLICATE_NAME', { group, name })
      else map.set(name, item)
    }
    return map
  }
  const bones = names(doc.bones, 'bones')
  const slots = names(doc.slots, 'slots')
  const skins = names(doc.skins, 'skins')
  if (!bones.size) error('BONES_EMPTY')
  const checked = new Set()
  for (const [name, bone] of bones) {
    if (bone.parent && !bones.has(bone.parent)) error('PARENT_MISSING', { bone: name, parent: bone.parent })
    const seen = new Set()
    for (let cursor = name; cursor && !checked.has(cursor); cursor = bones.get(cursor)?.parent) {
      if (seen.has(cursor)) { error('BONE_CYCLE', { bone: cursor }); break }
      seen.add(cursor)
    }
    for (const item of seen) checked.add(item)
  }
  const hasAttachment = (slot, name) => [...skins.values()].some(s => Object.hasOwn(s.attachments?.[slot] || {}, name))
  for (const [slot, value] of slots) {
    if (!bones.has(value.bone)) error('SLOT_BONE_MISSING', { slot, bone: value.bone })
    if (value.attachment && !hasAttachment(slot, value.attachment)) warn('ATTACHMENT_MISSING', { slot, attachment: value.attachment })
  }

  const constraints = {}
  const mappingFields = new Set(['rotate','x','y','scaleX','scaleY','shearY'])
  for (const group of ['ik', 'transform', 'path', 'physics','slider']) {
    constraints[group] = names(doc[group], group)
    for (const [name, c] of constraints[group]) {
      for (const bone of (c.bone ? [c.bone] : list(c.bones))) {
        if (!bones.has(bone)) error('CONSTRAINT_BONE_MISSING', { group, name, bone })
      }
      if (group === 'slider') {
        if (!c.animation || !Object.hasOwn(doc.animations || {},c.animation)) error('SLIDER_ANIMATION_MISSING',{name,animation:c.animation})
        if (c.bone && !mappingFields.has(c.property)) error('SLIDER_PROPERTY_INVALID',{name,property:c.property})
        if (c.mix != null && (!(c.mix>=0 && c.mix<=1) || !Number.isFinite(c.mix))) error('SLIDER_MIX_INVALID',{name})
      } else if (group !== 'physics' && !(group === 'path' ? slots : bones).has(c.target)) {
        error('CONSTRAINT_TARGET_MISSING', { group, name, target: c.target })
      }
      if (group === 'transform' && c.properties) {
        if (!entries(c.properties).length) error('TRANSFORM_MAPPING_MISSING',{name})
        for (const [from,mapping] of entries(c.properties)) {
          if (!mappingFields.has(from) || !entries(mapping?.to).length) error('TRANSFORM_MAPPING_INVALID',{name,from})
          for (const [to,dest] of entries(mapping?.to)) {
            if (!mappingFields.has(to) || !dest || typeof dest!=='object') error('TRANSFORM_MAPPING_INVALID',{name,from,to})
          }
        }
      }
    }
  }
  for (const [skinName, skin] of skins) {
    for(const name of list(skin.slider)) if (!constraints.slider.has(name)) error('SKIN_SLIDER_MISSING',{skin:skinName,name})
    for (const bone of list(skin.bones)) if (!bones.has(bone)) error('SKIN_BONE_MISSING', { skin: skinName, bone })
    for (const [slot, table] of entries(skin.attachments)) {
      if (!slots.has(slot)) error('SKIN_SLOT_MISSING', { skin: skinName, slot })
      for (const [attachment, att] of entries(table)) {
        const ref = { skin: skinName, slot, attachment }
        if (!att || typeof att !== 'object') { error('INVALID_ATTACHMENT', ref); continue }
        if (att.type === 'linkedmesh') {
          const visited = new Set()
          let parent = att
          let sourceSlot = slot
          while (parent?.type === 'linkedmesh' && !visited.has(parent)) {
            visited.add(parent)
            sourceSlot = parent.slot || sourceSlot
            parent = skins.get(parent.skin || 'default')?.attachments?.[sourceSlot]?.[parent.parent]
          }
          if (visited.has(parent)) error('LINKED_MESH_CYCLE', ref)
          else if (parent?.type !== 'mesh') error('LINKED_MESH_PARENT_MISSING', ref)
        }
        if (att.type === 'clipping' && att.end && !slots.has(att.end)) error('CLIP_END_MISSING', { ...ref, end: att.end })
        if (assets && ['region', 'mesh', 'linkedmesh'].includes(att.type || 'region')) {
          let path = att.path || attachment
          const seq = att.sequence
          if (seq?.count > 0) path += String((seq.start ?? 1) + (seq.setup ?? 0)).padStart(Math.min(16, seq.digits || 0), '0')
          const resolved = assets.resolve(path)
          const region = resolved?.region
          if (!resolved || (region ? !assets.pages.get(region.page)?.image : !resolved.image)) warn('TEXTURE_MISSING', { ...ref, path })
          else if (normName(region?.name || resolved.name) !== normName(path)) warn('TEXTURE_APPROXIMATE', { ...ref, path, matched: region?.name || resolved.name })
        }
        if (att.type !== 'mesh') continue
        const n = list(att.uvs).length / 2
        if (!Number.isInteger(n) || n < 3 || !Array.isArray(att.triangles) || !att.triangles.length ||
            att.triangles.length % 3 || att.triangles.some(i => !Number.isInteger(i) || i < 0 || i >= n)) {
          error('MESH_TOPOLOGY', ref)
        }
        const coords = list(att.vertices)
        if (!att.bones) {
          if (coords.length !== n * 2) error('MESH_COORDINATES', ref)
          continue
        }
        const indices = list(att.bones)
        let bi = 0, vi = 0
        for (let vertex = 0; vertex < n; vertex++) {
          const count = indices[bi++]
          if (!Number.isInteger(count) || count <= 0 || bi + count > indices.length || vi + 3 * count > coords.length) {
            error('MESH_INFLUENCES', { ...ref, vertex })
            break
          }
          let sum = 0
          for (let i = 0; i < count; i++) {
            const bone = indices[bi++], weight = coords[vi + 2]
            vi += 3
            if (!Number.isInteger(bone) || !doc.bones[bone]) error('MESH_BONE_MISSING', { ...ref, vertex, bone })
            if (!Number.isFinite(weight) || weight < 0) error('MESH_WEIGHT_INVALID', { ...ref, vertex, weight })
            sum += weight
          }
          if (!Number.isFinite(sum) || Math.abs(sum - 1) > 0.001) error('MESH_WEIGHT_SUM', { ...ref, vertex, sum })
        }
        if (vi !== coords.length || bi !== indices.length) error('MESH_COORDINATES', ref)
      }
    }
  }

  for (const [animation, a] of entries(doc.animations)) {
    if (!a || typeof a !== 'object') { error('INVALID_ANIMATION', { animation }); continue }
    for (const [bone] of entries(a.bones)) if (!bones.has(bone)) error('ANIMATION_BONE_MISSING', { animation, bone })
    for (const [slot, tracks] of entries(a.slots)) {
      if (!slots.has(slot)) error('ANIMATION_SLOT_MISSING', { animation, slot })
      for (const key of list(tracks?.attachment)) {
        if (key?.name && !hasAttachment(slot, key.name)) warn('ANIMATION_ATTACHMENT_MISSING', { animation, slot, attachment: key.name, time: key.time || 0 })
      }
    }
    for (const [group, table] of entries(constraints)) {
      const tracks = group === 'path' ? a.paths || a.path : a[group]
      for (const [name] of entries(tracks)) {
        if (group === 'physics' && name === '') continue // 空名轨同时影响所有物理约束
        if (!table.has(name)) error('ANIMATION_CONSTRAINT_MISSING', { animation, group, name })
      }
    }
    for (const [name,tracks] of entries(a.slider)) for (const [key,keys] of entries(tracks)) {
      if (!['time','mix'].includes(key) || !Array.isArray(keys)) error('SLIDER_TRACK_INVALID',{name,animation,key})
      for (const item of list(keys)) if ((item?.time ?? 0)<0 || !Number.isFinite(item?.value) || (key==='mix' && (item.value<0 || item.value>1))) {
        error('SLIDER_VALUE_INVALID',{name,animation,key})
      }
    }
    for (const folder of list(a.drawOrderFolder)) {
      const members=new Set(list(folder?.slots))
      if (!members.size || members.size!==folder.slots.length || [...members].some(name=>!slots.has(name))) error('DRAW_ORDER_FOLDER_INVALID',{animation})
      for (const key of list(folder?.keys)) for(const change of list(key?.offsets)) {
        if (!members.has(change?.slot)) error('DRAW_ORDER_FOLDER_SLOT_MISSING',{animation,slot:change?.slot})
      }
    }
    for (const key of list(a.drawOrder)) {
      for (const offset of list(key?.offsets)) {
        if (!slots.has(offset?.slot)) error('DRAW_ORDER_SLOT_MISSING', { animation, slot: offset?.slot })
      }
    }
    for (const group of ['deform', 'attachments']) {
      for (const [skin, tables] of entries(a[group])) for (const [slot, table] of entries(tables)) {
        for (const [attachment] of entries(table)) {
          if (!Object.hasOwn(skins.get(skin)?.attachments?.[slot] || {}, attachment)) {
            error('TRACK_ATTACHMENT_MISSING', { animation, group, skin, slot, attachment })
          }
        }
      }
    }
  }
  checkStudio(doc, { assets, bones, names, error, warn })
  // 不序列化文档。JSON.stringify 会把 NaN 和 Infinity 悄悄转换成 null。
  const seen = new WeakSet()
  const checkNumbers = (node, path) => {
    if (typeof node === 'number' && !Number.isFinite(node)) error('NON_FINITE', { path })
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) {
      let previous = -Infinity
      for (let i = 0; i < node.length; i++) {
        const value = node[i]
        if (path!=='slider' && typeof value?.time === 'number') {
          if (value.time < 0 || value.time < previous) error('KEY_TIME_ORDER', { path, index: i })
          previous = value.time
        }
        if (typeof value !== 'number' || !Number.isFinite(value)) checkNumbers(value, path + '.' + i)
      }
    } else {
      for (const [name, child] of entries(node)) if (!name.startsWith('__')) checkNumbers(child, path ? path + '.' + name : name)
    }
  }
  checkNumbers(doc, '')
  if (version && !/^(3\.8|4\.[0123])(?:\.|$)/.test(version)) warn('TARGET_VERSION_UNSUPPORTED', { version })
  return { ok: errors.length === 0, errors, warnings }
}

function checkStudio(doc, { assets, bones, names, error, warn }) {
  const studio = doc.studio ?? {}
  if (typeof studio !== 'object' || Array.isArray(studio)) return error('INVALID_STUDIO', {})
  for (const key of ['inputs', 'drivers', 'transitions', 'cast', 'shots','particles','poses','warps']) {
    if (studio[key] != null && !Array.isArray(studio[key])) error('STUDIO_LIST_INVALID', { key })
  }
  const inputs = names(studio.inputs, 'studio.inputs')
  const warpTargets=new Set()
  for (const [index,m] of list(studio.warps).entries()) {
    if (!validWarp(m)) { error('WARP_INVALID',{index});continue }
    const target=JSON.stringify([m.skin,m.slot,m.attachment])
    if (warpTargets.has(target)) error('WARP_DUPLICATE',{index})
    warpTargets.add(target)
    if (!inputs.has(m.xInput) || !inputs.has(m.yInput)) error('WARP_INPUT_MISSING',{index})
    const mesh=list(doc.skins).find(s=>s?.name===m.skin)?.attachments?.[m.slot]?.[m.attachment]
    if (mesh?.type!=='mesh') error('WARP_MESH_MISSING',{index})
  }
  const hasClip = name => !!name && Object.hasOwn(doc.animations || {}, name)
  for(const [name,pose] of names(studio.poses,'studio.poses')){
    if(!list(pose.bones).length)error('EMPTY_POSE',{name})
    for(const [bone,b] of names(pose.bones,'studio.poses.'+name)){
      if(!bones.has(bone))warn('POSE_BONE_MISSING',{name,bone})
      if(![b.x,b.y,b.rotation,b.scaleX,b.scaleY,b.shearX,b.shearY].every(Number.isFinite))error('INVALID_POSE',{name,bone})
    }
  }
  if(studio.particles?.length>LIMITS.emitters) error('PARTICLE_LIMIT',{limit:LIMITS.emitters})
  for(const [name,p] of names(studio.particles,'studio.particles')){
    if(p.clip&&!hasClip(p.clip))error('PARTICLE_CLIP_MISSING',{name,clip:p.clip})
    if(p.bone&&!bones.has(p.bone))error('PARTICLE_BONE_MISSING',{name,bone:p.bone})
    if(p.layer==='slot'&&!doc.slots.some(s=>s?.name===p.slot))error('PARTICLE_SLOT_MISSING',{name,slot:p.slot})
    if(p.event&&!Object.values(doc.animations||{}).some(a=>list(a?.events).some(e=>e?.name===p.event)))warn('PARTICLE_EVENT_MISSING',{name,event:p.event})
    if(p.image&&assets && !assets.images?.has(p.image))warn('PARTICLE_IMAGE_MISSING',{name,image:p.image})
    if(p.shape&&!particleShapes.includes(p.shape)||p.end&&p.end<=p.start) error('PARTICLE_INVALID',{name})
    for(const [key,[lo,hi]] of Object.entries(particleRanges)){
      if(p[key]!=null&&(!Number.isFinite(p[key])||p[key]<lo||p[key]>hi))error('PARTICLE_RANGE',{name,key})
    }
    if (p.rules!=null) {
      if (!validFxRules(p.rules)) error('PARTICLE_RULE_INVALID',{name})
      else for (const rule of p.rules) if (rule.source==='input' && !inputs.has(rule.input))
        error('PARTICLE_RULE_INPUT_MISSING',{name,input:rule.input})
    }
    if(p.originalColor!=null&&typeof p.originalColor!=='boolean')error('PARTICLE_INVALID',{name})
    if(p.trailImage!=null&&typeof p.trailImage!=='string'||p.blend!=null&&!particleBlends.includes(p.blend)||
       p.collision!=null&&typeof p.collision!=='boolean')error('PARTICLE_INVALID',{name})
    if(p.trailImage&&assets&&!assets.images?.has(p.trailImage))warn('PARTICLE_IMAGE_MISSING',{name,image:p.trailImage})
    if(p.lifeCurves!=null&&!validLifeCurves(p.lifeCurves)||p.gradient!=null&&!validFxColors(p.gradient)||
       p.colorKeys!=null&&!validFxColors(p.colorKeys,36000))error('PARTICLE_CURVE_INVALID',{name})
    if(p.trailMaterial!=null&&!ribbonMaterials.includes(p.trailMaterial))error('PARTICLE_MATERIAL_INVALID',{name})
    if(!p.bone&&(p.trailWidth||p.curves?.trailWidth))warn('PARTICLE_TRAIL_NEEDS_BONE',{name})
    if(p.curves!=null&&!validFxCurves(p.curves))error('PARTICLE_CURVE_INVALID',{name})
    const peak=p.curves?.rate&&validFxCurves(p.curves)?Math.max(...p.curves.rate.map(k=>k.value)):p.rate
    if(peak*p.life+(p.burst||0)>LIMITS.perEmitter)warn('PARTICLE_BUDGET',{name,limit:LIMITS.perEmitter})
  }
  const finite = Number.isFinite
  for (const [name, p] of inputs) {
    if (![p.min, p.max, p.value].every(finite) || p.min >= p.max || p.value < p.min || p.value > p.max) {
      error('INPUT_RANGE_INVALID', { name })
    }
    if (p.listener && !['pointerX', 'pointerY', 'pressed'].includes(p.listener)) warn('INPUT_LISTENER_UNKNOWN', { name })
  }
  for (const [animation, anim] of entries(doc.animations)) {
    for (const [input, keys] of entries(anim?.studioInputs)) {
      const p = inputs.get(input)
      if (!p) error('INPUT_TRACK_MISSING', { animation, input })
      if (!Array.isArray(keys)) error('INPUT_KEYS_INVALID', { animation, input })
      const times = new Set()
      for (const k of list(keys)) {
        const time = k?.time ?? 0
        const ref = { animation, input, time }
        if (!finite(time) || !finite(k?.value)) error('INPUT_KEY_INVALID', ref)
        else if (p && (k.value < p.min || k.value > p.max)) warn('INPUT_KEY_CLAMPED', ref)
        if (times.has(time)) warn('INPUT_KEY_CONFLICT', ref)
        times.add(time)
      }
    }
  }
  for (const [driver, d] of list(studio.drivers).entries()) {
    if (!d || !!d.source === !!d.input || !!d.target === !!d.clip) {
      error('DRIVER_CONFLICT', { driver })
      continue
    }
    if (d.source && !bones.has(d.source)) error('DRIVER_BONE_MISSING', { driver, source: d.source })
    if (d.input && !inputs.has(d.input)) error('DRIVER_INPUT_MISSING', { driver, input: d.input })
    if (d.clip && !hasClip(d.clip)) error('DRIVER_CLIP_MISSING', { driver, clip: d.clip })
    if (d.target && !bones.has(d.target)) error('DRIVER_BONE_MISSING', { driver, target: d.target })
    if (d.target && !['x', 'y', 'rotation', 'scaleX', 'scaleY', 'shearX', 'shearY'].includes(d.field)) error('DRIVER_FIELD_INVALID', { driver })
    if (![d.from, d.to, d.low ?? 0, d.high ?? 1].every(finite) || d.from === d.to) error('DRIVER_RANGE_INVALID', { driver })
  }

  // Priorities are intentional. Warn only about unreachable duplicates and
  // unconditional immediate cycles, not normal bidirectional transitions.
  const conditions = new Map(), immediate = new Map()
  for (const [transition, edge] of list(studio.transitions).entries()) {
    if (!edge || !hasClip(edge.from) || !hasClip(edge.to)) {
      error('TRANSITION_CLIP_MISSING', { transition, from: edge?.from, to: edge?.to })
      continue
    }
    const { from, to, input, exit = 0, fade = 0 } = edge
    if (from === to || !finite(exit) || !finite(fade) || exit < 0 || fade < 0) error('TRANSITION_INVALID', { transition })
    if (input && !inputs.has(input)) error('TRANSITION_INPUT_MISSING', { transition, input })
    if (input && (!['>=', '>', '<=', '<', '=', '!='].includes(edge.op) || !finite(edge.threshold))) {
      error('TRANSITION_CONDITION_INVALID', { transition })
    }
    if (!validGuard(edge)) error('TRANSITION_CONDITION_INVALID',{transition})
    else for (const c of edge.conditions||[]) if (!inputs.has(c.input))
      error('TRANSITION_INPUT_MISSING',{transition,input:c.input})
    const key = JSON.stringify([from,input||'',edge.op,edge.threshold,edge.match,edge.conditions,edge.hold])
    const prior = conditions.get(key)
    if (prior?.exit <= exit || immediate.has(from)) warn('TRANSITION_SHADOWED', { transition, from })
    if (!prior || exit < prior.exit) conditions.set(key, { exit })
    if (!input && !edge.conditions?.length && !edge.hold && exit === 0 && !immediate.has(from)) immediate.set(from, { to, fade })
  }
  const visited = new Set()
  for (const start of immediate.keys()) {
    const path = new Set()
    let node = start
    while (!visited.has(node) && immediate.get(node)?.fade === 0) {
      visited.add(node)
      path.add(node)
      node = immediate.get(node).to
    }
    if (path.has(node)) warn('TRANSITION_IMMEDIATE_CYCLE', { animation: node })
  }
  for (const [event, sound] of entries(studio.sounds)) {
    if (!Object.hasOwn(doc.events || {}, event)) warn('SOUND_EVENT_MISSING', { event })
    if (!finite(sound?.duration) || sound.duration < 0 || !/^data:(audio\/[\w.+-]+|application\/octet-stream);base64,/i.test(sound?.url || '')) {
      error('SOUND_INVALID', { event })
    }
  }
  for(const [i,t] of list(studio.audioTracks).entries()) if(!validTrack(t) || t.start+t.length>600) error('AUDIO_TRACK_INVALID',{track:i})
  const cast = new Map()
  for (const [name, item] of names(studio.cast, 'studio.cast')) {
    try {
      const project = JSON.parse(item.json)
      if (project?.app === 'ossa' && Array.isArray(project.doc?.bones) && Array.isArray(project.doc?.slots)) {
        cast.set(name, project.doc)
        continue
      }
    } catch { /* malformed embedded project */ }
    error('CAST_PROJECT_INVALID', { name })
  }
  if (![studio.fps ?? 24, studio.width ?? 960].every(v => finite(v) && v > 0)) error('SCENE_OUTPUT_INVALID', {})
  for (const [shot, s] of list(studio.shots).entries()) {
    if (!s || !Array.isArray(s.nodes) || !finite(s.duration) || s.duration <= 0) {
      error('SHOT_INVALID', { shot })
      continue
    }
    for (const camera of ['start', 'end']) {
      const z = s[camera]?.zoom ?? 1
      if (!finite(z) || z <= 0) error('SHOT_CAMERA_INVALID', { shot, camera })
    }
    const nodes = names(s.nodes, 'studio.shots.' + shot + '.nodes')
    if (s.output && !nodes.has(s.output)) error('SHOT_OUTPUT_MISSING', { shot, output: s.output })
    const graph = new Map()
    for (const [node, n] of nodes) {
      const ref = { shot, node }
      const deps = []
      if (n.kind === 'actor') {
        const model = n.source ? cast.get(n.source) : doc
        if (!model) error('SHOT_ACTOR_MISSING', { ...ref, source: n.source })
        else {
          if(n.segments!=null){
            const problem=segmentIssue(n.segments,s.duration,model)
            if(problem)error(problem.code,{...ref,...problem})
          }
          if (n.clip && !Object.hasOwn(model.animations || {}, n.clip)) error('SHOT_CLIP_MISSING', { ...ref, clip: n.clip })
          if (n.skin && !list(model.skins).some(skin => skin?.name === n.skin)) error('SHOT_SKIN_MISSING', { ...ref, skin: n.skin })
        }
      } else if (n.kind === 'image') {
        if (!n.image || (assets && !assets.images?.get(n.image)?.image)) error('SHOT_IMAGE_MISSING', { ...ref, image: n.image })
      } else if (n.kind==='vector') {
        if(!Array.isArray(n.cels) || n.cels.some(c=>!finite(c?.time)||c.time<0||!Array.isArray(c.lines)||c.lines.some(l=>!Array.isArray(l?.points)||l.points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(finite))))) error('VECTOR_CEL_INVALID',ref)
      } else if (n.kind==='cloth') {
        const actor=nodes.get(n.follow)
        const model=actor?.source ? cast.get(actor.source) : doc
        if(n.follow && (actor?.kind!=='actor' || !model?.bones?.some(b=>b.name===n.bone))) error('CLOTH_PIN_MISSING',ref)
        if(n.texture && assets && !assets.images?.get(n.texture)?.image) error('CLOTH_TEXTURE_MISSING',ref)
        if(![n.width,n.height].every(v=>finite(v)&&v>0)) error('CLOTH_SIZE_INVALID',ref)
      } else if (n.kind === 'blend') {
        deps.push(n.a, n.b)
        if (n.blend && !blends.includes(n.blend)) error('SHOT_BLEND_INVALID', ref)
      } else if (effects.includes(n.kind)) deps.push(n.a)
      else error('SHOT_KIND_INVALID', ref)
      for (const input of deps) if (!nodes.has(input)) error('SHOT_INPUT_MISSING', { ...ref, input })
      graph.set(node, deps)
    }
    // Include disconnected subgraphs. An inactive branch may later become the output.
    const done = new Set(), active = new Set()
    for (const root of graph.keys()) {
      const stack = [root]
      while (stack.length) {
        const node = stack.at(-1)
        active.add(node)
        const input = graph.get(node).pop()
        if (input == null && !graph.get(node).length) {
          stack.pop()
          done.add(node)
          active.delete(node)
        } else if (active.has(input)) error('SHOT_NODE_CYCLE', { shot, node, input })
        else if (graph.has(input) && !done.has(input)) stack.push(input)
      }
    }
  }
}
