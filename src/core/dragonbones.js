// DragonBones（5.x JSON）导入：骨架 JSON + 纹理图集 JSON -> OSSA 文档
// 坐标系差异：DragonBones 是 Y 向下、旋转顺时针；OSSA/Spine 是 Y 向上、逆时针。
// 统一做法：每一级局部 y 取反、旋转/斜切取反，整体等价于把画面上下镜像回来。

import { animationDuration } from './spine.js'
import { Skeleton } from './skeleton.js'
import { parseColor } from './math.js'

const DEG = Math.PI / 180

function num(v, d = 0) { return typeof v === 'number' && Number.isFinite(v) ? v : d }
function nameOf(o, d = '') { return (o && (o.name || o.path)) || d }

/** 默认取第一个 armature；opts.armature 可指定名字 */
export function importDragonBones(skel, atlas, opts = {}) {
  if (!skel || !Array.isArray(skel.armature) || !skel.armature.length) throw new Error('不是 DragonBones 骨架 JSON（缺 armature）')
  const arm = typeof opts.armature === 'number' ? skel.armature[opts.armature]
    : opts.armature ? skel.armature.find((a) => a.name === opts.armature) : skel.armature[0]
  if (!arm) throw new Error('找不到 armature: ' + opts.armature)
  const frameRate = num(arm.frameRate, num(skel.frameRate, 24)) || 24
  const warnings = []
  const regions = atlas ? atlasToRegions(atlas, warnings) : []

  // 骨骼：按父子关系拓扑排序（OSSA 的更新按拓扑序，但列表顺序仍决定绘制无关）
  const src = arm.bone || []
  const byName = new Map(src.map((b) => [b.name, b]))
  const children = new Map()
  for (const b of src) {
    const p = b.parent || ''
    if (p && !byName.has(p)) { warnings.push(`骨骼 ${b.name} 的父级 ${p} 不存在`); continue }
    if (!children.has(p)) children.set(p, [])
    children.get(p).push(b)
  }
  const ordered = []
  const seen = new Set()
  const walk = (parent) => {
    for (const b of children.get(parent) || []) {
      if (seen.has(b.name)) continue
      seen.add(b.name)
      ordered.push(b)
      walk(b.name)
    }
  }
  walk('')
  for (const b of src) if (!seen.has(b.name)) { seen.add(b.name); ordered.push(b) }

  const bones = ordered.map((b) => {
    const t = b.transform || {}
    const skX = num(t.skX, num(t.rotation, 0))
    const skY = num(t.skY, skX)
    return {
      name: b.name,
      parent: b.parent || undefined,
      x: num(t.x, 0),
      y: -num(t.y, 0),
      rotation: -skY,
      scaleX: num(t.scX, 1),
      scaleY: num(t.scY, 1),
      shearX: 0,
      shearY: skY - skX,
      length: num(b.length, 0),
    }
  })

  // 插槽：DB 的 slot.parent 是骨骼名
  const slots = (arm.slot || []).map((s) => ({
    name: s.name,
    bone: s.parent || (bones[0] && bones[0].name),
    attachment: null,
    color: dbColor(s.color),
    blend: dbBlend(s.blendMode),
  }))

  // 皮肤：同名 slot 的 display 列表 -> 附件；按 slot.displayIndex 选当前显示
  const skins = []
  const dbSkins = arm.skin && arm.skin.length ? arm.skin : [{ name: 'default', slot: [] }]
  const displayNames = new Map()
  for (const ds of dbSkins.slice().sort((a,b) => Number(!!a.name && a.name !== 'default') - Number(!!b.name && b.name !== 'default'))) {
    const attachments = Object.create(null)
    for (const sl of ds.slot || []) {
      const displays = sl.display || []
      const map = Object.create(null)
      if (!displayNames.has(sl.name)) displayNames.set(sl.name, [])
      const names = displayNames.get(sl.name)
      for (const [index, d] of displays.entries()) {
        if (!d) continue
        let key = names[index] || nameOf(d, 'display')
        if (Object.hasOwn(map, key)) key += '_' + index
        names[index] = key
        if (d.type && !['image',0].includes(d.type)) warnings.push(sl.name + '/' + key + ' 非图片显示项已按区域近似')
        const region = regionFor(regions, d.path || d.name || key)
        const t = d.transform || {}
        map[key] = {
          type: 'region',
          path: d.path || d.name || key,
          width: region?.originalWidth ?? d.width ?? 0,
          height: region?.originalHeight ?? d.height ?? 0,
          x: num(t.x, 0),
          y: -num(t.y, 0),
          rotation: -num(t.skY, num(t.skX, num(t.rotation))),
          scaleX: num(t.scX, 1),
          scaleY: num(t.scY, 1),
        }
      }
      attachments[sl.name] = map
      const slot = slots.find((s) => s.name === sl.name)
      if (slot && !skins.length) {
        const setup = (arm.slot || []).find(s => s.name === sl.name)
        const idx = num(setup?.displayIndex, num(sl.displayIndex, 0))
        slot.attachment = idx < 0 ? null : names[idx] ?? null
      }
    }
    skins.push({ name: ds.name || 'default', attachments })
  }

  // 动画：timeline 值是相对 setup 的偏移；逐帧累计成秒
  const animations = Object.create(null)
  for (const a of arm.animation || []) {
    const anim = { bones: Object.create(null), slots: Object.create(null), duration: num(a.duration, 0) / frameRate }
    for (const bt of a.bone || []) {
      const bone = bones.find((b) => b.name === bt.name)
      if (!bone) { warnings.push(`动画 ${a.name} 引用了不存在的骨骼 ${bt.name}`); continue }
      const tr = {}
      const tkeys = buildFrames(bt.translateFrame, frameRate, (f) => ({ x: num(f.x, 0), y: -num(f.y, 0) }))
      if (tkeys.length) tr.translate = tkeys
      const rkeys = buildFrames(bt.rotateFrame, frameRate, (f) => ({ angle: -num(f.rotate, 0) }))
      if (rkeys.length) tr.rotate = rkeys
      if (bt.rotateFrame?.some(f => f.skew)) {
        tr.shear = buildFrames(bt.rotateFrame, frameRate, f => ({ x: 0, y: -num(f.skew) }))
      }
      const skeys = buildFrames(bt.scaleFrame, frameRate, (f) => ({
        x: num(f.x, 1),
        y: num(f.y, 1),
      }))
      if (skeys.length) tr.scale = skeys
      if (Object.keys(tr).length) anim.bones[bt.name] = tr
    }
    for (const st of a.slot || []) {
      const names = displayNames.get(st.name) || []
      const attachment = buildFrames(st.displayFrame, frameRate, f => ({ name: names[f.value ?? 0] ?? null }))
      const color = buildFrames(st.colorFrame, frameRate, f => ({ color: dbColor(f.color || f.value) }))
      if (attachment.length || color.length) anim.slots[st.name] = {
        ...(attachment.length ? { attachment } : {}), ...(color.length ? { color } : {}),
      }
    }
    animations[a.name || ('anim' + Object.keys(animations).length)] = anim
  }

  const doc = {
    skeleton: { spine: '4.2.0', fps: frameRate, x: num(arm.aabb?.x), y: -num(arm.aabb?.y) - num(arm.aabb?.height),
      width: num(arm.aabb?.width), height: num(arm.aabb?.height) },
    __editor: { version: 1 },
    bones,
    slots,
    skins,
    animations,
    events: {},
  }
  return { doc, regions, warnings, frameRate, armature: arm.name, armatures: skel.armature.map(a => a.name), stats: { bones: bones.length, slots: slots.length, skins: skins.length, anims: Object.keys(animations).length } }
}

/** DB timeline：每帧带 duration（帧数），时间按帧率累加 */
function buildFrames(list, frameRate, mapValue) {
  if (!Array.isArray(list) || !list.length) return []
  const out = []
  let frame = 0
  for (const f of list) {
    const v = mapValue(f)
    const time = frame / frameRate
    const curve = f.tweenEasing === null || f.tweenEasing === 'stepped' ? 'stepped'
      : Array.isArray(f.curve) && f.curve.length === 4 ? f.curve.slice() : undefined
    out.push(curve ? { time, ...v, curve } : { time, ...v })
    frame += num(f.duration, 1) || 1
  }
  return out
}

function dbColor(c) {
  if (!c) return 'ffffffff'
  const to255 = (v) => Math.max(0, Math.min(255, Math.round(num(v, 100) * 255 / 100)))
  return [to255(c.rM), to255(c.gM), to255(c.bM), to255(c.aM)].map((n) => n.toString(16).padStart(2, '0')).join('')
}

function dbBlend(b) {
  const s = String(b || '').toLowerCase()
  if (s === 'add' || s === 'additive') return 'additive'
  if (s === 'multiply') return 'multiply'
  if (s === 'screen') return 'screen'
  return undefined
}

/** 纹理图集 JSON（TexturePacker / DragonBones 导出）-> 区域表 */
export function atlasToRegions(atlas, warnings = []) {
  if (Array.isArray(atlas)) return atlas.flatMap(page => atlasToRegions(page, warnings))
  if (Array.isArray(atlas.SubTexture)) {
    const pw = num(atlas.width), ph = num(atlas.height)
    if (!pw || !ph) warnings.push('DragonBones 图集未声明宽高')
    return atlas.SubTexture.map((f, index) => {
      const rotate = f.rotated === true || f.rotated === 'true' || f.rotated === 1
      const x = num(f.x), y = num(f.y), packedW = num(f.width), packedH = num(f.height)
      const width = rotate ? packedH : packedW, height = rotate ? packedW : packedH
      const originalWidth = num(f.frameWidth) || width, originalHeight = num(f.frameHeight) || height
      return { name: f.name, page: atlas.imagePath || 'atlas.png', x, y, width, height, originalWidth, originalHeight,
        offsetX: -num(f.frameX), offsetY: originalHeight - height + num(f.frameY),
        u: pw ? x / pw : 0, v: ph ? y / ph : 0, u2: pw ? (x + packedW) / pw : 0, v2: ph ? (y + packedH) / ph : 0,
        rotate, degrees: rotate ? 90 : 0, index }
    })
  }
  const frames = atlas.frames || {}
  const meta = atlas.meta || {}
  const pageName = meta.image || 'atlas.png'
  const pageW = num(meta.size && meta.size.w, 0)
  const pageH = num(meta.size && meta.size.h, 0)
  const out = []
  let rotated = 0
  for (const [key, f] of Object.entries(frames)) {
    const rect = f.frame || {}
    const srcSize = f.sourceSize || {}
    const sprite = f.spriteSourceSize || {}
    const name = key.replace(/\.(png|jpe?g|webp)$/i, '')
    if (f.rotated) rotated++
    const w = num(rect.w, 0), h = num(rect.h, 0)
    const x = num(rect.x, 0), y = num(rect.y, 0)
    // 注意：OSSA 区域 v 自顶向下（parseAtlas 口径），这里保持同一约定
    const u = pageW ? x / pageW : 0
    const v = pageH ? y / pageH : 0
    const u2 = pageW ? (x + w) / pageW : 0
    const v2 = pageH ? (y + h) / pageH : 0
    out.push({
      name,
      page: pageName,
      x, y, width: w, height: h,
      originalWidth: num(srcSize.w, w), originalHeight: num(srcSize.h, h),
      offsetX: num(sprite.x, 0) - (num(srcSize.w, w) - w) / 2,
      offsetY: num(sprite.y, 0) - (num(srcSize.h, h) - h) / 2,
      u, v, u2, v2,
      rotate: !!f.rotated,
      degrees: f.rotated ? 90 : 0,
      index: out.length,
    })
  }
  if (rotated) warnings.push(`图集里有 ${rotated} 个旋转区域，暂按未旋转画（可能错位）`)
  return out
}

function regionFor(regions, path) {
  const base = String(path || '').replace(/\.(png|jpe?g|webp)$/i, '')
  return regions.find((r) => r.name === path || r.name === base) || null
}

export { DEG }

function dbTransform(item) {
  const angle = -(item.rotation || 0)
  return { x: item.x || 0, y: -(item.y || 0), skX: angle - (item.shearY || 0), skY: angle - (item.shearX || 0),
    scX: item.scaleX ?? 1, scY: item.scaleY ?? 1 }
}
function multipliers(c) {
  return { rM: c.r * 100, gM: c.g * 100, bM: c.b * 100, aM: c.a * 100 }
}

/** 区域骨架导出。把选中的皮肤层合成一个显示列表，分轴、曲线和颜色按工程帧率采样。 */
export function exportDragonBones(doc, assets, opts = {}) {
  const frameRate = Math.max(1, Math.min(240, Math.round(opts.frameRate || doc.skeleton?.fps || 24)))
  const name = opts.name || 'skeleton'
  const warnings = new Set(), images = [], atlas = []
  if (doc.studio?.drivers?.length) warnings.add('驱动只保留逐帧骨骼采样结果')
  if (doc.studio?.transitions?.length || doc.studio?.shots?.length) warnings.add('状态机与镜头不会写入 DragonBones')
  const skel = new Skeleton(doc)
  skel.setSkinLayers(opts.skinLayers || ['default'])
  const skin = { name: 'default', slot: [] }
  const displayNames = new Map()
  const arm = { name: opts.armature || name, type: 'Armature', frameRate, bone: [], slot: [], skin: [skin], animation: [] }
  const skeleton = { name, version: '5.5', compatibleVersion: '5.5', frameRate, armature: [arm] }
  if (doc.skeleton?.width && doc.skeleton.height) {
    const m = doc.skeleton
    arm.aabb = { x: m.x || 0, y: -(m.y || 0) - m.height, width: m.width, height: m.height }
  }
  const pages = new Map()
  function register(path) {
    const r = assets?.findRegion?.(path)
    const source = r ? assets.pages.get(r.page) : assets?.findImage?.(path)
    if (!source) { warnings.add(path + ' 缺少贴图'); return }
    if (!pages.has(source)) {
      const imagePath = 'texture_' + pages.size + '.png'
      const page = { name, imagePath, width: source.width, height: source.height, SubTexture: [] }
      pages.set(source, page)
      atlas.push(page)
      if (source.image) images.push({ name: imagePath, image: source.image })
      else warnings.add(path + ' 缺少贴图像素')
    }
    const page = pages.get(source)
    if (page.SubTexture.some(t => t.name === path)) return
    const region = r || source
    const rotated = !!(r?.rotate || r?.degrees === 90)
    const texture = { name: path, x: r?.x || 0, y: r?.y || 0, rotated,
      width: rotated ? region.height : region.width, height: rotated ? region.width : region.height }
    if (r?.originalWidth && r?.originalHeight) {
      Object.assign(texture, { frameX: -(r.offsetX || 0), frameY: (r.offsetY || 0) + r.height - r.originalHeight,
        frameWidth: r.originalWidth, frameHeight: r.originalHeight })
    }
    page.SubTexture.push(texture)
  }
  if (doc.skins?.length > 1) warnings.add('仅导出当前皮肤组合')
  if (doc.studio && Object.values(doc.studio).some(x => x?.length)) warnings.add('影舞的工作室数据不会写入 DragonBones')
  if (['ik','transform','path','physics'].some(k => doc[k]?.length)) warnings.add('约束仅导出可采样的姿势，不保留约束对象')
  for (const b of doc.bones || []) arm.bone.push({ name: b.name, parent: b.parent, length: b.length || 0, transform: dbTransform(b) })
  for (const slot of doc.slots || []) {
    const names = [], display = []
    const layers = skel.skinLookupOrder.map(layer => doc.skins.find(s => s.name === layer)?.attachments?.[slot.name])
    for (const key of new Set(layers.flatMap(layer => Object.keys(layer || {})))) {
      const item = layers.find(layer => layer && Object.hasOwn(layer, key))[key]
      if (!['region','mesh','linkedmesh'].includes(item.type || 'region')) { warnings.add(slot.name + '/' + key + ' 非图片附件未导出'); continue }
      if (item.type && item.type !== 'region') warnings.add('网格已按区域图近似，权重及变形不会写出')
      if (item.sequence) warnings.add('序列贴图仅保留设置帧')
      const path = (item.path || key) + (item.sequence ? String((item.sequence.start ?? 1) + (item.sequence.setup ?? 0)).padStart(Math.min(64,item.sequence.digits || 0), '0') : '')
      register(path)
      names.push(key)
      display.push({ type: 'image', name: key, path, transform: dbTransform(item), width: item.width, height: item.height })
    }
    displayNames.set(slot.name, names)
    skin.slot.push({ name: slot.name, display })
    arm.slot.push({ name: slot.name, parent: slot.bone, displayIndex: names.indexOf(slot.attachment),
      color: multipliers(parseColor(slot.color)), blendMode: slot.blend === 'additive' ? 'add' : slot.blend || 'normal' })
  }
  for (const [animName, anim] of Object.entries(doc.animations || {})) {
    const duration = Math.max(1, Math.round(animationDuration(anim) * frameRate))
    if (duration > 120000) throw new Error(animName + ' 超过 120000 采样帧，请降低帧率或缩短动画')
    const bone = [], slot = []
    for (const b of doc.bones) {
      if (!anim.bones?.[b.name] && !doc.studio?.drivers?.length && !['ik','transform','path','physics'].some(k => doc[k]?.length)) continue
      bone.push({ name: b.name, translateFrame: [], rotateFrame: [], scaleFrame: [] })
    }
    for (const s of doc.slots) if (anim.slots?.[s.name]) slot.push({ name: s.name, displayFrame: [], colorFrame: [] })
    for (let i = 0; i <= duration; i++) {
      skel.applyAnimationAtTime(animName, i / frameRate)
      const frame = { duration: i === duration ? 0 : 1, tweenEasing: 0 }
      for (const bt of bone) {
        const { pose: p, setup: s } = skel.boneByName.get(bt.name)
        bt.translateFrame.push({ ...frame, x: p.x - s.x, y: s.y - p.y })
        bt.rotateFrame.push({ ...frame, rotate: s.rotation - p.rotation + s.shearX - p.shearX,
          skew: s.shearY - p.shearY + p.shearX - s.shearX })
        bt.scaleFrame.push({ ...frame, x: p.scaleX / (s.scaleX || 1), y: p.scaleY / (s.scaleY || 1) })
      }
      for (const st of slot) {
        const current = skel.slotByName.get(st.name)
        st.displayFrame.push({ duration: frame.duration, value: displayNames.get(st.name).indexOf(current.attachmentName) })
        st.colorFrame.push({ ...frame, color: multipliers(current.color) })
      }
    }
    if (anim.events?.length || anim.drawOrder?.length || anim.deform || anim.attachments) warnings.add(animName + ' 的事件、层序、变形或序列动画未导出')
    arm.animation.push({ name: animName, duration, playTimes: 0, bone, slot })
  }
  return { skeleton, atlas, images, warnings: [...warnings] }
}
