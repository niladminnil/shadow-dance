// 骨匠 OSSA — Spriter SCML 导入 / 导出（beta）
import { Assets } from './assets.js'
import { regionToCanvas } from './automsh.js'
import { Skeleton } from './skeleton.js'
import { bakeMeshToSprite } from './meshbake.js'
import { animationDuration } from './spine.js'
import { exportBakedFrames } from './game-export.js'

function num(v, d = 0) { const n = parseFloat(v); return Number.isFinite(n) ? n : d }

/** 不同实体可复用同名映射。按选择顺序覆盖原始文件引用，null 表示隐藏。 */
export function scmlCharacterMap(maps, selection) {
  const active = new Map()
  for (const wanted of Array.isArray(selection) ? selection : [selection]) {
    if (wanted == null || wanted === '') continue
    const id = String(wanted)
    const map = maps.find(m => m.name === id) || maps.find(m => String(m.id) === id)
    if (!map) throw new Error('SCML 里没有 character_map ' + id)
    // 同一张映射表允许两张素材互换，所有目标取自应用本表前的状态。
    const previous = new Map(active)
    for (const entry of map.entries) {
      const source = (entry.folder ?? 0) + ':' + entry.file
      const hide = entry.target_file == null || entry.target_file === '' ||
        Number(entry.target_file) < 0 || Number(entry.target_folder) < 0
      const target = (entry.target_folder ?? entry.folder ?? 0) + ':' + entry.target_file
      active.set(source, hide ? null : previous.has(target) ? previous.get(target) : target)
    }
  }
  return active
}

/** 解析 SCML 文本；images: Map<相对路径, {image,width,height}> */
export async function importScml(text, images, name = 'scml', opts = {}) {
  const doc0 = new DOMParser().parseFromString(text, 'text/xml')
  if (doc0.querySelector('parsererror')) throw new Error('SCML XML 解析失败')
  const spriter = doc0.querySelector('spriter_data')
  if (!spriter) throw new Error('不是 Spriter SCML 文件')

  // Spriter 原生坐标 Y 向上，兼容旧 OSSA 导出的 Y 向下文件。
  const generator = (spriter.getAttribute('generator') || '').toLowerCase()
  const yUp = opts.yDown != null ? !opts.yDown : !generator.startsWith('ossa')
  const sy = yUp ? 1 : -1

  // 文件夹 / 文件
  const files = new Map()
  for (const folder of Array.from(spriter.querySelectorAll(':scope > folder'))) {
    const fid = folder.getAttribute('id')
    for (const f of Array.from(folder.querySelectorAll(':scope > file'))) {
      files.set(fid + ':' + f.getAttribute('id'), {
        folder: folder.getAttribute('name') || '',
        name: f.getAttribute('name'),
        width: num(f.getAttribute('width'), 1),
        height: num(f.getAttribute('height'), 1),
        pivotX: num(f.getAttribute('pivot_x'), 0.5),
        pivotY: num(f.getAttribute('pivot_y'), 0.5),
        folderId: fid, fileId: f.getAttribute('id'),
      })
    }
  }

  const entities = [...spriter.querySelectorAll(':scope > entity')]
  const wanted = opts.entity == null ? null : String(opts.entity)
  const entity = wanted == null ? entities[0] :
    entities.find(e => e.getAttribute('name') === wanted) || entities.find(e => e.getAttribute('id') === wanted)
  if (!entity) throw new Error('SCML 里没有 entity ' + (wanted ?? ''))
  const characterMaps = [...entity.querySelectorAll(':scope > character_map')].map(map => ({
    id: map.getAttribute('id'), name: map.getAttribute('name'),
    entries: [...map.querySelectorAll(':scope > map')].map(item => ({
      folder: item.getAttribute('folder'), file: item.getAttribute('file'),
      target_folder: item.getAttribute('target_folder'), target_file: item.getAttribute('target_file'),
    })),
  }))
  const replacements = scmlCharacterMap(characterMaps, opts.characterMap)
  const animations = [...entity.querySelectorAll(':scope > animation')]
  if (!animations.length) throw new Error('SCML 里没有 animation')

  const doc = {
    skeleton: { spine: '4.2.0', width: 400, height: 400, fps: 30 },
    bones: [{ name: 'root' }], slots: [], skins: [{ name: 'default', attachments: Object.create(null) }],
    animations: Object.create(null), __source: 'scml', __editor: { version: 1 },
  }
  const assets = new Assets(), warnings = new Set()
  const bones = new Map(), objects = new Map()
  const fileNames = new Map()
  const pose = el => ({
    x: num(el.getAttribute('x')), y: sy * num(el.getAttribute('y')), rotation: sy * num(el.getAttribute('angle')),
    scaleX: num(el.getAttribute('scale_x'), 1), scaleY: num(el.getAttribute('scale_y'), 1),
  })
  const clock = el => num(el.getAttribute('time')) / 1000
  function register(rec, el) {
    const source = (el.getAttribute('folder') || '0') + ':' + el.getAttribute('file')
    const id = replacements.has(source) ? replacements.get(source) : source
    if (id === null) return null
    const file = files.get(id)
    if (!file?.name) { warnings.add('找不到图片 ' + id); return null }
    let path = file.name.replace(/\.[^.]+$/, '')
    if (fileNames.has(path) && fileNames.get(path) !== id) path += '_' + id.replace(':', '_')
    fileNames.set(path, id)
    const x = (0.5 - num(el.getAttribute('pivot_x'), file.pivotX)) * file.width
    const y = sy * (0.5 - num(el.getAttribute('pivot_y'), file.pivotY)) * file.height
    const table = doc.skins[0].attachments[rec.slot.name]
    const same = table[path]
    const att = same && (same.x !== x || same.y !== y) ? path + '_pivot_' + x + '_' + y : path
    if (!table[att]) table[att] = { type: 'region', path, width: file.width, height: file.height, x, y }
    if (!assets.images.has(path)) {
      const image = images?.get(file.folder + '/' + file.name) || images?.get(file.name) || images?.get(file.name.split('/').pop())
      if (image) assets.addImage(path, image)
      else warnings.add('缺少图片 ' + file.name)
    }
    return att
  }

  // 按时间轴名称跨动作匹配，引用 id 只在各自 mainline 关键帧中生效。
  const clips = animations.map(anim => {
    const byId = new Map([...anim.querySelectorAll(':scope > timeline')].map(tl => [tl.getAttribute('id'), tl]))
    const timelineKeys = new Map([...byId].map(([id, tl]) =>
      [id, new Map([...tl.querySelectorAll(':scope > key')].map(k => [k.getAttribute('id'), k]))]))
    const frames = [...anim.querySelectorAll('mainline > key')].map(key => {
      const refs = new Map()
      const sprites = new Map()
      for (const ref of key.querySelectorAll('bone_ref,object_ref')) {
        const id = ref.getAttribute('timeline'), timeline = byId.get(id)
        if (!timeline) continue
        const isBone = ref.localName === 'bone_ref'
        const keyId = ref.getAttribute('key') ?? '0'
        const label = ref.getAttribute('name') || timeline.getAttribute('name') || (isBone ? 'bone_' : 'slot_') + id
        const refKey = timelineKeys.get(id).get(keyId)
        const el = refKey?.querySelector(isBone ? 'bone,object' : 'object,sprite')
        if (!el) continue
        const parent = refs.get(ref.getAttribute('parent'))?.bone.name || 'root'
        if (isBone) {
          if (!bones.has(label)) {
            const bone = label === 'root' ? doc.bones[0] : { name: uniqueBoneName(doc, label), parent }
            Object.assign(bone, pose(el))
            if (bone !== doc.bones[0]) doc.bones.push(bone)
            bones.set(label, { bone, label })
          }
          refs.set(ref.getAttribute('id'), { ...bones.get(label), timeline })
        } else {
          if (!objects.has(label)) {
            const bone = { name: uniqueBoneName(doc, label + '_b'), parent, ...pose(el) }
            const slot = { name: uniqueSlotName(doc, label), bone: bone.name, attachment: null, color: 'ffffffff' }
            doc.bones.push(bone)
            doc.slots.push(slot)
            doc.skins[0].attachments[slot.name] = Object.create(null)
            objects.set(label, { bone, slot })
          }
          const rec = objects.get(label)
          if (rec.bone.parent !== parent) warnings.add(label + ' 的动态父级按首次出现时的父级处理')
          sprites.set(label, { ...rec, timeline, attachment: register(rec, el), z: num(ref.getAttribute('z_index')) })
        }
      }
      return { time: clock(key), refs, sprites }
    })
    return { anim, frames }
  })

  for (const { anim, frames } of clips) {
    const out = { duration: num(anim.getAttribute('length'), 1000) / 1000, bones: Object.create(null), slots: Object.create(null) }
    const seen = new Set()
    for (const frame of frames) for (const record of [...frame.refs.values(), ...frame.sprites.values()]) {
      const { timeline, bone, slot } = record
      if (seen.has(timeline)) continue
      seen.add(timeline)
      const tracks = { translate: [], rotate: [], scale: [] }, alpha = []
      for (const k of timeline.querySelectorAll(':scope > key')) {
        const el = k.querySelector('bone,object,sprite')
        if (!el) continue
        const p = pose(el), type = k.getAttribute('curve_type')
        const key = { time: clock(k) }
        if (type === 'instant') key.curve = 'stepped'
        else if (type === 'bezier') key.curve = [1,2,3,4].map(i => num(k.getAttribute('c' + i)))
        tracks.translate.push({ ...key, x: p.x - bone.x, y: p.y - bone.y })
        tracks.rotate.push({ ...key, angle: p.rotation - bone.rotation })
        tracks.scale.push({ ...key, x: p.scaleX / (bone.scaleX || 1), y: p.scaleY / (bone.scaleY || 1) })
        if (slot) alpha.push({ ...key, value: num(el.getAttribute('a') ?? el.getAttribute('alpha'), 1) })
      }
      out.bones[bone.name] = tracks
      if (slot) out.slots[slot.name] = { alpha }
    }
    for (const [label, { slot }] of objects) {
      const attachment = []
      for (const frame of frames) {
        const name = frame.sprites.get(label)?.attachment ?? null
        if (!attachment.length || attachment.at(-1).name !== name) attachment.push({ time: frame.time, name })
      }
      if (anim === animations[0]) slot.attachment = attachment[0]?.name ?? null
      if (attachment.length) (out.slots[slot.name] ||= {}).attachment = attachment
    }
    let previous = ''
    for (const frame of frames) {
      const order = [...frame.sprites.values()].sort((a,b) => a.z - b.z).map(r => r.slot.name)
      for (const s of doc.slots) if (!order.includes(s.name)) order.push(s.name)
      const signature = JSON.stringify(order)
      if (signature === previous) continue
      previous = signature
      const offsets = doc.slots.map((s,i) => ({ slot: s.name, offset: order.indexOf(s.name) - i }))
      if (offsets.some(v => v.offset) || out.drawOrder) (out.drawOrder ||= []).push({ time: frame.time, offsets })
    }
    doc.animations[anim.getAttribute('name') || 'anim'] = out
  }
  return { doc, assets, name, entity: entity.getAttribute('name') || entity.getAttribute('id'),
    characterMaps: characterMaps.map(map => map.name || map.id),
    entities: entities.map(e => e.getAttribute('name') || e.getAttribute('id')), warnings: [...warnings] }
}

function uniqueBoneName(doc, base) {
  const names = new Set(doc.bones.map((b) => b.name))
  const n = String(base || 'bone').trim() || 'bone'
  let i = 1
  let out = n
  while (names.has(out)) out = n + '_' + i++
  return out
}
function uniqueSlotName(doc, base) {
  const names = new Set(doc.slots.map((s) => s.name))
  const n = String(base || 'slot').trim() || 'slot'
  let i = 1
  let out = n
  while (names.has(out)) out = n + '_' + i++
  return out
}

// ---------------------------------------------------------------- 导出
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) }
function f(v) { const n = Math.round((v || 0) * 1000) / 1000; return String(n) }

/** 导出 SCML 文本 + 需要的图片 {name, image} 列表 */
export function exportScml(doc, assets, opts = {}) {
  return packageScml([encodeEntity(doc, assets, opts, 0, '')])
}

/** 每个皮肤组合生成一个可独立选择的 Spriter 实体，文件编号在各自文件夹内生效。 */
export function exportScmlVariants(doc, assets, opts = {}) {
  const skins = new Set((doc.skins || []).map(s => s.name))
  const variants = opts.variants ?? [...skins]
  if (!Array.isArray(variants) || !variants.length) throw new Error('请至少选择一种皮肤组合')
  const names = new Set()
  const entities = variants.map((variant, id) => {
    const { name, skinLayers } = typeof variant === 'string' ? { name: variant, skinLayers: [variant] } : variant
    if (!name || names.has(name)) throw new Error('SCML 实体名称为空或重复 ' + name)
    if (!Array.isArray(skinLayers) || !skinLayers.length || skinLayers.some(layer => !skins.has(layer))) {
      throw new Error('SCML 实体指定的皮肤不存在 ' + name)
    }
    names.add(name)
    return encodeEntity(doc, assets, { ...opts, entityName: name, skinLayers }, id, 'entity_' + id + '_')
  })
  return packageScml(entities)
}

function packageScml(entities) {
  const text = ['<?xml version="1.0" encoding="UTF-8"?>', '<spriter_data scml_version="1.0" generator="Shadow Dance">',
    ...entities.map(e => e.folder), ...entities.map(e => e.entity), '</spriter_data>'].join('\n')
  return { text, textures: entities.flatMap(e => e.textures), warnings: [...new Set(entities.flatMap(e => e.warnings))] }
}

function encodeEntity(doc, assets, opts, entityId, prefix) {
  const sk = new Skeleton(doc)
  sk.setSkinLayers(opts.skinLayers || ['default'])
  const textures = [], files = [], byName = new Map(), used = new Set(), warnings = new Set()
  for (const k of ['ik','transform','path','physics']) if (doc[k]?.length) warnings.add(k+' 约束不会写入可编辑 SCML')
  if (doc.studio?.drivers?.length || doc.studio?.transitions?.length || doc.studio?.shots?.length) warnings.add('驱动、交互与镜头数据仅保留在影舞工程中')
  function register(key, title, width, height, image, crop) {
    if (byName.has(key)) return byName.get(key)
    let name = prefix + String(title).replace(/[\\/:*?"<>|]+/g, '_') + '.png'
    while (used.has(name)) name = '_' + name
    used.add(name)
    const id = files.length
    files.push('    <file id="' + id + '" name="' + esc(name) + '" width="' + width + '" height="' + height + '" pivot_x="0.5" pivot_y="0.5"/>')
    textures.push({ name, image, crop })
    byName.set(key, id)
    return id
  }

  sk.resetPose()
  sk.updateWorldTransform()
  const slots = []
  for (const slot of sk.slots) {
    const variants = new Map()
    for (const layer of sk.skinLookupOrder) {
      const skin = doc.skins.find(s => s.name === layer)
      for (const [key, item] of Object.entries(skin?.attachments?.[slot.name] || {})) {
        if (variants.has(key) || !['region','mesh','linkedmesh'].includes(item.type || 'region')) continue
        const path = item.path || key
        if (item.type==='mesh' || item.type==='linkedmesh') warnings.add(slot.name+'/'+key+' 会转成静态精灵。动态形变请用 PNG × FPS 模式')
        if (opts.meshBake && item.type === 'mesh') {
          const baked = bakeMeshToSprite({ ...item, path }, assets, sk, slot)
          if (baked) {
            const id = register(item, slot.name + '_' + key + '_baked', baked.width, baked.height, baked.canvas, null)
            variants.set(key, { id, x: baked.x, y: baked.y, baked: true })
            continue
          }
        }
        const r = assets.findRegion(path)
        const image = r ? assets.pages.get(r.page) : assets.findImage(path)
        if (!image?.image) { warnings.add('缺少贴图 ' + path); continue }
        const width = r?.originalWidth || image.width, height = r?.originalHeight || image.height
        let src = image.image, crop = { x: r?.x || 0, y: r?.y || 0, w: width, h: height }
        if (r && (r.rotate || r.width !== width || r.height !== height)) {
          src = regionToCanvas(r, image).canvas
          crop = { x: 0, y: 0, w: src.width, h: src.height }
        }
        const id = register(path, path, width, height, src, crop)
        variants.set(key, { id, x: item.x, y: item.y, rotation: item.rotation,
          scaleX: (item.scaleX ?? 1) * ((item.width || width) / width), scaleY: (item.scaleY ?? 1) * ((item.height || height) / height) })
      }
    }
    if (variants.size) slots.push({ slot, variants })
  }

  const folder = ['  <folder id="' + entityId + '" name="' + prefix + 'images">', ...files, '  </folder>'].join('\n')
  const lines = ['  <entity id="' + entityId + '" name="' + esc(opts.entityName || 'entity') + '">']
  const animations = Object.entries(doc.animations || {})
  if (!animations.length) animations.push(['setup', {}])
  for (const [ai, [animName, anim]] of animations.entries()) {
    const times = new Set([0])
    for (const group of [anim.bones, anim.slots, anim.paths, anim.physics]) {
      for (const tracks of Object.values(group || {})) for (const keys of Object.values(tracks)) {
        if (Array.isArray(keys)) for (const k of keys) times.add(k.time || 0)
      }
    }
    if (anim.events?.length) warnings.add(animName+' 事件需要在目标端重新设置')
    for (const list of [anim.drawOrder, ...Object.values(anim.studioInputs || {}), ...Object.values(anim.ik || {}), ...Object.values(anim.transform || {})]) {
      for (const k of list || []) times.add(k.time || 0)
    }
    const duration = animationDuration(anim) || opts.duration || 1
    const sorted = [...times].sort((a,b) => a - b)
    const tracks = [...sk.bones.map(b => ({ name: b.name, type: 'bone', frames: [] })),
      ...slots.map(r => ({ name: r.slot.name, type: 'sprite', frames: [] }))]
    lines.push(`    <animation id="${ai}" name="${esc(animName)}" length="${Math.max(1, Math.round(duration*1000))}" looping="true">`, '      <mainline>')
    for (const [index, time] of sorted.entries()) {
      sk.applyAnimationAtTime(animName, time)
      const ms = Math.round(time * 1000)
      lines.push(`        <key id="${index}" time="${ms}">`)
      for (const bone of sk.bones) {
        const parent = bone.parent ? ' parent="' + bone.parent.index + '"' : ''
        lines.push(`          <bone_ref id="${bone.index}" timeline="${bone.index}" key="${index}"${parent}/>`)
        tracks[bone.index].frames.push({ ms, ...bone.pose })
      }
      for (const [oi, { slot, variants }] of slots.entries()) {
        const entry = variants.get(slot.attachmentName)
        if (!entry) continue
        const ti = sk.bones.length + oi, track = tracks[ti]
        const parent = entry.baked ? '' : ' parent="' + slot.bone.index + '"'
        const z = sk.drawOrder.indexOf(slot.index)
        lines.push(`          <object_ref id="${oi}" timeline="${ti}" key="${track.frames.length}"${parent} z_index="${z}"/>`)
        track.frames.push({ ms, ...entry, alpha: slot.color.a })
      }
      lines.push('        </key>')
    }
    lines.push('      </mainline>')
    for (const [i, track] of tracks.entries()) {
      if (!track.frames.length) continue
      lines.push(`      <timeline id="${i}" name="${esc(track.name)}" object_type="${track.type}">`)
      for (const [j, p] of track.frames.entries()) {
        const spin = (track.frames[j+1]?.rotation ?? 0) < (p.rotation ?? 0) ? -1 : 1
        const tag = track.type === 'bone' ? 'bone' : 'object folder="' + entityId + '" file="' + p.id + '" a="' + f(p.alpha) + '"'
        lines.push(`        <key id="${j}" time="${p.ms}" spin="${spin}"><${tag} x="${f(p.x)}" y="${f(p.y)}" angle="${f(p.rotation)}" scale_x="${f(p.scaleX ?? 1)}" scale_y="${f(p.scaleY ?? 1)}"/></key>`)
      }
      lines.push('      </timeline>')
    }
    lines.push('    </animation>')
  }
  lines.push('  </entity>')
  return { folder, entity: lines.join('\n'), textures, warnings: [...warnings] }
}

// 逐帧透明图保留网格、变形和裁剪的渲染结果，每个动作共用一个角色原点。
export async function exportBakedScml(state, renderer, opts = {}) {
  const { files, manifest } = await exportBakedFrames(state, renderer, opts)
  const { width, height, pivotX, pivotY, scale, clips } = manifest
  const frames = files.map(({ data }, i) => ({ name: 'frames/frame_' + i + '.png', data }))
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>','<spriter_data scml_version="1.0" generator="Shadow Dance">',
    '  <folder id="0" name="frames">']
  frames.forEach((frame, i) => lines.push(`    <file id="${i}" name="${frame.name}" width="${width}" height="${height}" pivot_x="${pivotX/width}" pivot_y="${1-pivotY/height}"/>`))
  lines.push('  </folder>', '  <entity id="0" name="' + esc(opts.entityName || state.projectName || 'entity') + '">')
  let fileId = 0
  for (const [id, clip] of clips.entries()) {
    lines.push(`    <animation id="${id}" name="${esc(clip.name)}" length="${Math.max(1, Math.round(clip.duration*1000))}" looping="true">`, '      <mainline>')
    const objects = []
    for (let i = 0; i < clip.count; i++) {
      const time = Math.round(Math.min(clip.duration,i/clip.fps)*1000)
      lines.push(`        <key id="${i}" time="${time}"><object_ref id="0" timeline="0" key="${i}" z_index="0"/></key>`)
      objects.push(`        <key id="${i}" time="${time}" curve_type="instant"><object folder="0" file="${fileId++}" scale_x="${1/scale}" scale_y="${1/scale}"/></key>`)
    }
    lines.push('      </mainline>', '      <timeline id="0" name="frames" object_type="sprite">', ...objects, '      </timeline>', '    </animation>')
  }
  lines.push('  </entity>', '</spriter_data>')
  return { text: lines.join('\n'), files: frames, manifest }
}
