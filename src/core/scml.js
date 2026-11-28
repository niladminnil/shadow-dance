// 骨匠 OSSA — Spriter SCML 导入 / 导出（beta）
import { Assets, imageFromBlob } from './assets.js'
import { parseColor } from './math.js'
import { Skeleton } from './skeleton.js'
import { bakeMeshToSprite } from './meshbake.js'
import { animationDuration } from './spine.js'

function num(v, d = 0) { const n = parseFloat(v); return Number.isFinite(n) ? n : d }

/** 解析 SCML 文本；images: Map<相对路径, {image,width,height}> */
export async function importScml(text, images, name = 'scml', opts = {}) {
  const doc0 = new DOMParser().parseFromString(text, 'text/xml')
  if (doc0.querySelector('parsererror')) throw new Error('SCML XML 解析失败')
  const spriter = doc0.querySelector('spriter_data')
  if (!spriter) throw new Error('不是 Spriter SCML 文件')

  // 坐标约定：Spriter 原生是「y 向下、角度顺时针」；
  // 但本仓库里由 spinekit 从 Spine 转出的 SCML 沿用了 Spine 的 y 向上/逆时针。
  const generator = (spriter.getAttribute('generator') || '').toLowerCase()
  const yUp = opts.yDown != null ? !opts.yDown : generator.includes('spinekit')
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

  const entity = spriter.querySelector('entity')
  if (!entity) throw new Error('SCML 里没有 entity')
  const animations = Array.from(entity.querySelectorAll(':scope > animation'))
  if (!animations.length) throw new Error('SCML 里没有 animation')

  // 用第一个动画确定骨架结构（bone_ref / object_ref 在 mainline 的 key 里）
  const first = animations[0]
  const firstKey = first.querySelector('mainline > key') || first.querySelector('mainline key')
  const boneRefs = firstKey ? Array.from(firstKey.querySelectorAll('bone_ref')) : []
  const objRefs = firstKey ? Array.from(firstKey.querySelectorAll('object_ref')) : []
  const timelines = new Map()
  for (const tl of Array.from(first.querySelectorAll(':scope > timeline'))) {
    timelines.set(tl.getAttribute('id'), tl)
  }

  const doc = {
    skeleton: { spine: '3.8.75', width: 400, height: 400, fps: 30 },
    bones: [{ name: 'root' }],
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations: {},
    __source: 'scml',
  }
  const assets = new Assets()

  // 骨骼
  const boneByRef = new Map()
  const scmlSetup = new Map()
  for (const br of boneRefs) {
    const refId = br.getAttribute('id')
    const parentRef = br.getAttribute('parent')
    const tl = timelines.get(br.getAttribute('timeline'))
    const key0 = tl && tl.querySelector('key')
    const boneEl = key0 && key0.querySelector('bone')
    const boneName = br.getAttribute('name') || `bone_${refId}`
    const parentBone = parentRef && parentRef !== '-1' ? boneByRef.get(parentRef) : null
    // 根骨骼复用已有的 root，避免出现 root_1
    if (!parentBone && boneName === 'root' && doc.bones.length === 1 && doc.bones[0].name === 'root') {
      boneByRef.set(refId, 'root')
      scmlSetup.set('root', { x: 0, y: 0, angle: 0, sx: 1, sy: 1 })
      continue
    }
    const rawSetup = {
      x: num(boneEl && boneEl.getAttribute('x'), 0),
      y: num(boneEl && boneEl.getAttribute('y'), 0),
      angle: num(boneEl && boneEl.getAttribute('angle'), 0),
      sx: num(boneEl && boneEl.getAttribute('scale_x'), 1),
      sy: num(boneEl && boneEl.getAttribute('scale_y'), 1),
    }
    const b = {
      name: uniqueBoneName(doc, boneName),
      parent: parentBone || 'root',
      x: rawSetup.x,
      // y / 角度按文件约定取反
      y: sy * rawSetup.y,
      rotation: sy * rawSetup.angle,
      scaleX: rawSetup.sx,
      scaleY: rawSetup.sy,
      length: 0,
    }
    doc.bones.push(b)
    scmlSetup.set(b.name, rawSetup)
    boneByRef.set(refId, b.name)
  }

  // 精灵物件 → 每件一根骨骼 + 插槽 + 区域附件
  const objByRef = new Map()
  for (const or of objRefs) {
    const refId = or.getAttribute('id')
    const parentRef = or.getAttribute('parent')
    const tl = timelines.get(or.getAttribute('timeline'))
    const key0 = tl && tl.querySelector('key')
    const objEl = key0 && (key0.querySelector('object') || key0.querySelector('sprite'))
    const fileRef = objEl && objEl.getAttribute('file')
    const fileInfo = fileRef != null ? files.get((objEl.getAttribute('folder') || '0') + ':' + fileRef) : null
    if (!fileInfo) continue
    const fileBase = String(fileInfo.name || '').split('/').pop().replace(/\.[^.]+$/, '')
    const displayName = (or.getAttribute('name') || fileBase || fileInfo.folder || 'sprite').replace(/[\\/]+/g, '_')
    const boneName = uniqueBoneName(doc, displayName + '_b')
    const px = fileInfo.pivotX, py = fileInfo.pivotY
    const rawX = num(objEl.getAttribute('x'), 0) + (0.5 - px) * fileInfo.width
    const rawY = num(objEl.getAttribute('y'), 0) + (0.5 - py) * fileInfo.height
    const rawAngle = num(objEl.getAttribute('angle'), 0)
    const b = {
      name: boneName,
      parent: (parentRef && parentRef !== '-1' ? (boneByRef.get(parentRef) || 'root') : 'root'),
      x: rawX,
      y: sy * rawY,
      rotation: sy * rawAngle,
      scaleX: num(objEl.getAttribute('scale_x'), 1),
      scaleY: num(objEl.getAttribute('scale_y'), 1),
      length: 0,
    }
    doc.bones.push(b)
    const slotName = uniqueSlotName(doc, or.getAttribute('name') || fileInfo.name || displayName)
    const attName = fileInfo.name.replace(/\.[^.]+$/, '')
    doc.slots.push({ name: slotName, bone: boneName, attachment: attName, color: 'ffffffff', blend: 'normal' })
    doc.skins[0].attachments[slotName] = {
      [attName]: { type: 'region', path: attName, x: 0, y: 0, width: fileInfo.width, height: fileInfo.height },
    }
    objByRef.set(refId, { bone: b, slot: slotName, att: attName, fileInfo, raw: { x: rawX, y: rawY, angle: rawAngle, sx: num(objEl.getAttribute('scale_x'), 1), sy: num(objEl.getAttribute('scale_y'), 1) } })
    // 图片
    const key = (fileInfo.folder ? fileInfo.folder + '/' : '') + fileInfo.name
    const img = images.get(key) || images.get(fileInfo.name) || images.get(fileInfo.name.split('/').pop())
    if (img && !assets.regions.has(attName)) {
      assets.addImage(attName, img)
    }
  }

  // 动画
  for (const anim of animations) {
    const animName = anim.getAttribute('name') || 'anim'
    const length = num(anim.getAttribute('length'), 1000) / 1000
    const animTl = new Map()
    for (const tl of Array.from(anim.querySelectorAll(':scope > timeline'))) animTl.set(tl.getAttribute('id'), tl)
    const out = { duration: length }
    // 骨骼
    const boneTracks = {}
    const animKey = anim.querySelector('mainline > key') || anim.querySelector('mainline key')
    const animBoneRefs = animKey ? Array.from(animKey.querySelectorAll('bone_ref')) : []
    for (const br of animBoneRefs) {
      const refId = br.getAttribute('id')
      const rec = boneByRef.get(refId)
      if (!rec) continue
      const boneDoc = doc.bones.find((b) => b.name === rec)
      const tl = animTl.get(br.getAttribute('timeline'))
      if (!tl) continue
      const keys = Array.from(tl.querySelectorAll(':scope > key'))
      if (!keys.length) continue
      const tracks = {}
      const ss = scmlSetup.get(rec) || { x: 0, y: 0, angle: 0, sx: 1, sy: 1 }
      for (const k of keys) {
        const el = k.querySelector('bone') || k.querySelector('object')
        if (!el) continue
        const t = num(k.getAttribute('time'), 0) / 1000
        const push = (track, obj) => { (tracks[track] = tracks[track] || []).push({ time: t, ...obj }) }
        if (el.hasAttribute('x') || el.hasAttribute('y')) push('translate', { x: num(el.getAttribute('x'), 0) - ss.x, y: sy * (num(el.getAttribute('y'), 0) - ss.y) })
        if (el.hasAttribute('angle')) push('rotate', { angle: sy * (num(el.getAttribute('angle'), 0) - ss.angle) })
        if (el.hasAttribute('scale_x') || el.hasAttribute('scale_y')) {
          push('scale', { x: num(el.getAttribute('scale_x'), 1) / (ss.sx || 1), y: num(el.getAttribute('scale_y'), 1) / (ss.sy || 1) })
        }
      }
      if (Object.keys(tracks).length) boneTracks[rec] = tracks
    }
    // 精灵物件
    const slotTracks = {}
    const animObjRefs = animKey ? Array.from(animKey.querySelectorAll('object_ref')) : []
    for (const or of animObjRefs) {
      const refId = or.getAttribute('id')
      const rec = objByRef.get(refId)
      if (!rec) continue
      const tl = animTl.get(or.getAttribute('timeline'))
      if (!tl) continue
      const keys = Array.from(tl.querySelectorAll(':scope > key'))
      if (!keys.length) continue
      const tracks = {}
      const setup = rec.bone
      for (const k of keys) {
        const el = k.querySelector('object') || k.querySelector('sprite')
        if (!el) continue
        const t = num(k.getAttribute('time'), 0) / 1000
        const push = (track, obj) => { (tracks[track] = tracks[track] || []).push({ time: t, ...obj }) }
        const px = rec.fileInfo.pivotX, py = rec.fileInfo.pivotY
        const rawX = num(el.getAttribute('x'), 0) + (0.5 - px) * rec.fileInfo.width
        const rawY = num(el.getAttribute('y'), 0) + (0.5 - py) * rec.fileInfo.height
        if (el.hasAttribute('x') || el.hasAttribute('y')) push('translate', { x: rawX - rec.raw.x, y: sy * (rawY - rec.raw.y) })
        if (el.hasAttribute('angle')) push('rotate', { angle: sy * (num(el.getAttribute('angle'), 0) - rec.raw.angle) })
        if (el.hasAttribute('scale_x') || el.hasAttribute('scale_y')) {
          push('scale', { x: num(el.getAttribute('scale_x'), 1) / (rec.raw.sx || 1), y: num(el.getAttribute('scale_y'), 1) / (rec.raw.sy || 1) })
        }
        const alpha = el.getAttribute('alpha') != null ? el.getAttribute('alpha') : el.getAttribute('a')
        if (alpha != null) {
          const a = Math.round(num(alpha, 1) * 255).toString(16).padStart(2, '0')
          push('color', { color: 'ffffff' + a })
        }
      }
      if (tracks.translate || tracks.rotate || tracks.scale) boneTracks[rec.bone.name] = { ...(boneTracks[rec.bone.name] || {}), ...tracks }
      if (tracks.color) slotTracks[rec.slot] = { color: tracks.color }
    }
    if (Object.keys(boneTracks).length) out.bones = boneTracks
    if (Object.keys(slotTracks).length) out.slots = slotTracks
    doc.animations[animName] = out
  }

  // 用图片作为独立纹理（不是图集）
  return { doc, assets, name }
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
  const anims = doc.animations || {}
  const animNames = Object.keys(anims)
  const bones = doc.bones || []
  const slots = doc.slots || []
  const skin = (doc.skins || []).find((s) => s.name === 'default') || (doc.skins || [])[0] || { attachments: {} }

  // 文件表：每个贴图区域一个 file（导出时按区域裁剪成独立 png）
  const fileIndex = new Map()
  const folders = new Map()
  const textures = []
  const safeName = (n) => String(n).replace(/[\\/:*?"<>|]+/g, '_')
  const reg = (name, wantW, wantH) => {
    if (fileIndex.has(name)) return fileIndex.get(name)
    const r = assets.findRegion(name)
    const img = assets.findImage(name)
    if (!r && !img) return null
    const w = wantW || (r ? r.originalWidth || r.width : img.width)
    const h = wantH || (r ? r.originalHeight || r.height : img.height)
    const folderName = (r && r.page) || 'images'
    if (!folders.has(folderName)) folders.set(folderName, folders.size)
    const folderId = folders.get(folderName)
    const id = fileIndex.size
    const fileName = safeName(wantW ? name : name) + '.png'
    fileIndex.set(name, { folderId, fileId: id, width: w, height: h, fileName })
    if (r) {
      const page = assets.pages.get(r.page)
      if (page && page.image) textures.push({ name: fileName, image: page.image, crop: { x: r.x, y: r.y, w: r.width, h: r.height } })
    } else if (img) {
      textures.push({ name: fileName, image: img.image, crop: { x: 0, y: 0, w: img.width, h: img.height } })
    }
    return fileIndex.get(name)
  }

  // 收集附件（区域与网格都按精灵导出）
  const attachments = []
  for (const slot of slots) {
    const atts = (skin.attachments || {})[slot.name] || {}
    const name = slot.attachment
    const att = name && atts[name]
    if (!att) continue
    if (att.type && !['region', 'mesh', 'linkedmesh'].includes(att.type)) continue
    const regionName = att.path || name
    const info = reg(regionName, att.width, att.height)
    if (!info) continue
    attachments.push({
      slot, att, name, info,
      local: { x: att.x || 0, y: att.y || 0, rot: att.rotation || 0, sx: att.scaleX == null ? 1 : att.scaleX, sy: att.scaleY == null ? 1 : att.scaleY },
    })
  }
  const attLocalMap = new Map(attachments.map((a) => [a.slot.name, a.local]))

  // 网格烘焙：把网格按当前位置栅格化成一张精灵图（SCML 没有网格概念）
  if (opts.meshBake) {
    try {
      const skel = new Skeleton(doc)
      skel.updateWorldTransform()
      for (const a of attachments) {
        if (!a.att || a.att.type !== 'mesh') continue
        const baked = bakeMeshToSprite(a.att, assets, skel, a.slot)
        if (!baked || !baked.canvas) continue
        const folderName = 'baked'
        if (!folders.has(folderName)) folders.set(folderName, folders.size)
        const folderId = folders.get(folderName)
        const fileId = fileIndex.size
        const fileName = safeName(a.slot.name) + '_baked.png'
        fileIndex.set('__baked__' + a.slot.name, { folderId, fileId, width: baked.width, height: baked.height, fileName })
        textures.push({ name: fileName, image: baked.canvas, crop: null })
        a.info = { folderId, fileId, width: baked.width, height: baked.height, fileName }
        a.local = { x: baked.x, y: baked.y, rot: 0, sx: 1, sy: 1 }
        a.baked = true
        a.world = { x: baked.x, y: baked.y }
      }
      attLocalMap.clear()
      for (const a of attachments) attLocalMap.set(a.slot.name, a.local)
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('网格烘焙失败，退回区域近似：', e)
    }
  }

  // 骨名/ID
  const boneId = new Map()
  bones.forEach((b, i) => boneId.set(b.name, i))
  const slotIndex = new Map()
  slots.forEach((s, i) => slotIndex.set(s.name, i))

  const lines = []
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push('<spriter_data scml_version="1.0" generator="OSSA 骨匠" pixel_art_mode="false">')
  for (const [folderName, folderId] of folders) {
    lines.push(`  <folder id="${folderId}" name="${esc(folderName)}">`)
    for (const [name, info] of fileIndex) {
      if (info.folderId !== folderId) continue
      lines.push(`    <file id="${info.fileId}" name="${esc(info.fileName)}" width="${info.width}" height="${info.height}" pivot_x="0.5" pivot_y="0.5"/>`)
    }
    lines.push('  </folder>')
  }
  lines.push(`  <entity id="0" name="${esc(opts.entityName || 'entity')}">`)

  animNames.forEach((animName, ai) => {
    const anim = anims[animName]
    const times = new Set([0])
    for (const tracks of Object.values(anim.bones || {})) for (const keys of Object.values(tracks)) for (const k of keys) times.add(k.time || 0)
    for (const tracks of Object.values(anim.slots || {})) for (const keys of Object.values(tracks)) for (const k of keys) times.add(k.time || 0)
    const sorted = Array.from(times).sort((a, b) => a - b)
    const maxT = Math.max(...sorted, 0)
    // 动画长度必须取「时间轴时长」而不是最后一个关键帧时间：只有 0 帧关键帧的动画也要有完整时长，
    // 否则在 Spriter 里会变成 1ms 的瞬间循环
    const durSec = Math.max(opts.duration || 0, animationDuration(anim) || 0, maxT)
    const durMs = Math.max(1, Math.round(durSec * 1000))
    lines.push(`    <animation id="${ai}" name="${esc(animName)}" length="${durMs}" looping="true">`)
    lines.push('      <mainline>')
    for (const t of sorted) {
      lines.push(`        <key id="${sorted.indexOf(t)}" time="${Math.round(t * 1000)}">`)
      bones.forEach((b, bi) => {
        lines.push(`          <bone_ref id="${bi}" timeline="${bi + 1}" key="${sorted.indexOf(t)}" parent="${b.parent != null ? boneId.get(b.parent) : -1}" name="${esc(b.name)}"/>`)
      })
      attachments.forEach(({ slot, baked }, oi) => {
        const bone = doc.bones.find((b) => b.name === slot.bone)
        const parentOfBone = bone && bone.parent ? boneId.get(bone.parent) : -1
        lines.push(`          <object_ref id="${oi}" timeline="${bones.length + oi + 1}" key="${sorted.indexOf(t)}" parent="${baked ? -1 : (parentOfBone == null ? -1 : parentOfBone)}" name="${esc(slot.name)}" z_index="${slotIndex.get(slot.name)}" type="sprite"/>`)
      })
      lines.push('        </key>')
    }
    lines.push('      </mainline>')
    // 骨骼时间轴
    bones.forEach((b, bi) => {
      const tracks = (anim.bones || {})[b.name] || {}
      lines.push(`      <timeline id="${bi + 1}" name="${esc(b.name)}" object_type="bone">`)
      const kt = new Set([0])
      for (const keys of Object.values(tracks)) for (const k of keys) kt.add(k.time || 0)
      Array.from(kt).sort((a, b2) => a - b2).forEach((t, ki) => {
        const sample = (track, prop, def) => {
          const keys = tracks[track]
          if (!keys || !keys.length) return def
          const prev = keys.filter((k) => (k.time || 0) <= t + 1e-6)
          const k = prev.length ? prev[prev.length - 1] : keys[0]
          return k[prop] == null ? def : k[prop]
        }
        const x = (b.x || 0) + sample('translate', 'x', 0)
        const y = (b.y || 0) + sample('translate', 'y', 0)
        const ang = (b.rotation || 0) + sample('rotate', 'angle', 0)
        const sx = (b.scaleX == null ? 1 : b.scaleX) * sample('scale', 'x', 1)
        const sy = (b.scaleY == null ? 1 : b.scaleY) * sample('scale', 'y', 1)
        lines.push(`        <key id="${ki}" time="${Math.round(t * 1000)}" spin="1"><bone x="${f(x)}" y="${f(-y)}" angle="${f(-ang)}" scale_x="${f(sx)}" scale_y="${f(sy)}" alpha="1"/></key>`)
      })
      lines.push('      </timeline>')
    })
    // 精灵时间轴
    attachments.forEach(({ slot, info, baked, world }, oi) => {
      const tracks = ((anim.slots || {})[slot.name] || {})
      const btAll = ((anim.bones || {})[slot.bone] || {})
      const kt = new Set([0])
      for (const keys of Object.values(tracks)) for (const k of keys) kt.add(k.time || 0)
      // 精灵的变换跟着骨骼动画走，所以骨骼的关键帧时间也要出键
      for (const keys of Object.values(btAll)) for (const k of keys) kt.add(k.time || 0)
      lines.push(`      <timeline id="${bones.length + oi + 1}" name="${esc(slot.name)}" object_type="sprite">`)
      Array.from(kt).sort((a, b2) => a - b2).forEach((t, ki) => {
        const bone = doc.bones.find((b) => b.name === slot.bone) || { x: 0, y: 0 }
        const bt = (anim.bones || {})[slot.bone] || {}
        const sample = (track, prop, def) => {
          const keys = bt[track]
          if (!keys || !keys.length) return def
          const prev = keys.filter((k) => (k.time || 0) <= t + 1e-6)
          const k = prev.length ? prev[prev.length - 1] : keys[0]
          return k[prop] == null ? def : k[prop]
        }
        const bx = (bone.x || 0) + sample('translate', 'x', 0)
        const by = (bone.y || 0) + sample('translate', 'y', 0)
        const br = (bone.rotation || 0) + sample('rotate', 'angle', 0)
        const bsx = (bone.scaleX == null ? 1 : bone.scaleX) * sample('scale', 'x', 1)
        const bsy = (bone.scaleY == null ? 1 : bone.scaleY) * sample('scale', 'y', 1)
        // 把区域附件自身的位移/旋转/缩放合成进精灵变换
        const al = attLocalMap.get(slot.name) || { x: 0, y: 0, rot: 0, sx: 1, sy: 1 }
        const rad = (br * Math.PI) / 180
        const cos = Math.cos(rad), sin = Math.sin(rad)
        const ox = al.x * bsx, oy = al.y * bsy
        const x = bx + cos * ox - sin * oy
        const y = by + sin * ox + cos * oy
        const ang = baked ? 0 : br + al.rot
        const sx = baked ? 1 : bsx * al.sx
        const sy = baked ? 1 : bsy * al.sy
        const px = baked ? world.x : x
        const py = baked ? world.y : y
        let alpha = 1
        const ck = (tracks.color || []).filter((k) => (k.time || 0) <= t + 1e-6)
        if (ck.length) alpha = parseColor(ck[ck.length - 1].color).a
        lines.push(`        <key id="${ki}" time="${Math.round(t * 1000)}" spin="1"><object folder="${info.folderId}" file="${info.fileId}" x="${f(px)}" y="${f(-py)}" angle="${f(-ang)}" scale_x="${f(sx)}" scale_y="${f(sy)}" alpha="${f(alpha)}"/></key>`)
      })
      lines.push('      </timeline>')
    })
    lines.push('    </animation>')
  })
  lines.push('  </entity>')
  lines.push('</spriter_data>')
  return { text: lines.join('\n'), textures }
}
