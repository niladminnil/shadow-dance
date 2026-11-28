// DragonBones（5.x JSON）导入：骨架 JSON + 纹理图集 JSON -> OSSA 文档
// 坐标系差异：DragonBones 是 Y 向下、旋转顺时针；OSSA/Spine 是 Y 向上、逆时针。
// 统一做法：每一级局部 y 取反、旋转/斜切取反，整体等价于把画面上下镜像回来。

const DEG = Math.PI / 180

function num(v, d = 0) { return typeof v === 'number' && Number.isFinite(v) ? v : d }
function nameOf(o, d = '') { return (o && (o.name || o.path)) || d }

/** 默认取第一个 armature；opts.armature 可指定名字 */
export function importDragonBones(skel, atlas, opts = {}) {
  if (!skel || !Array.isArray(skel.armature) || !skel.armature.length) throw new Error('不是 DragonBones 骨架 JSON（缺 armature）')
  const arm = opts.armature ? skel.armature.find((a) => a.name === opts.armature) : skel.armature[0]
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
      rotation: -skX,
      scaleX: num(t.scX, 1),
      scaleY: num(t.scY, 1),
      shearX: 0,
      shearY: -(skY - skX),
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
  for (const ds of dbSkins) {
    const attachments = {}
    for (const sl of ds.slot || []) {
      const displays = sl.display || []
      const map = {}
      for (const d of displays) {
        const key = nameOf(d, 'display')
        const region = regionFor(regions, d.path || d.name || key)
        const t = d.transform || {}
        map[key] = {
          type: 'region',
          path: d.path || key,
          width: region ? region.originalWidth : 0,
          height: region ? region.originalHeight : 0,
          x: num(t.x, 0),
          y: -num(t.y, 0),
          rotation: -num(t.skX, 0),
          scaleX: num(t.scX, 1),
          scaleY: num(t.scY, 1),
        }
      }
      attachments[sl.name] = map
      const slot = slots.find((s) => s.name === sl.name)
      if (slot) {
        const idx = num(sl.displayIndex, 0)
        const pick = map[nameOf(displays[idx] || displays[0], '')]
        slot.attachment = pick ? Object.keys(map).find((k) => map[k] === pick) : (Object.keys(map)[0] || null)
      }
    }
    skins.push({ name: ds.name || 'default', attachments })
  }

  // 动画：timeline 值是相对 setup 的偏移；逐帧累计成秒
  const animations = {}
  for (const a of arm.animation || []) {
    const anim = { bones: {}, slots: {}, duration: num(a.duration, 0) / frameRate }
    for (const bt of a.bone || []) {
      const bone = bones.find((b) => b.name === bt.name)
      if (!bone) { warnings.push(`动画 ${a.name} 引用了不存在的骨骼 ${bt.name}`); continue }
      const tr = {}
      const tkeys = buildFrames(bt.translateFrame, frameRate, (f) => ({ x: num(f.x, 0), y: -num(f.y, 0) }))
      if (tkeys.length) tr.translate = tkeys
      const rkeys = buildFrames(bt.rotateFrame, frameRate, (f) => ({ angle: -num(f.rotate, 0) }))
      if (rkeys.length) tr.rotate = rkeys
      const skeys = buildFrames(bt.scaleFrame, frameRate, (f) => ({
        x: num(f.x, 1) / (bone.scaleX || 1),
        y: num(f.y, 1) / (bone.scaleY || 1),
      }))
      if (skeys.length) tr.scale = skeys
      if (Object.keys(tr).length) anim.bones[bt.name] = tr
    }
    for (const st of a.slot || []) {
      const keys = buildFrames(st.displayFrame, frameRate, (f) => ({ value: f.value }))
      if (!keys.length) continue
      const skin = skins[0]
      const map = (skin.attachments && skin.attachments[st.name]) || {}
      const names = Object.keys(map)
      anim.slots[st.name] = {
        attachment: keys.map((k) => ({
          time: k.time,
          name: k.value == null || k.value < 0 ? '' : (names[k.value] || ''),
        })),
      }
    }
    animations[a.name || ('anim' + Object.keys(animations).length)] = anim
  }

  const doc = {
    skeleton: { spine: '4.2.0', x: 0, y: 0, width: 0, height: 0 },
    bones,
    slots,
    skins,
    animations,
    events: {},
  }
  return { doc, regions, warnings, frameRate, armature: arm.name, stats: { bones: bones.length, slots: slots.length, skins: skins.length, anims: Object.keys(animations).length } }
}

/** DB timeline：每帧带 duration（帧数），时间按帧率累加 */
function buildFrames(list, frameRate, mapValue) {
  if (!Array.isArray(list) || !list.length) return []
  const out = []
  let frame = 0
  for (const f of list) {
    const v = mapValue(f)
    const time = frame / frameRate
    const curve = f.tweenEasing === null || f.tweenEasing === 'stepped' ? 'stepped' : undefined
    out.push(curve ? { time, ...v, curve } : { time, ...v })
    frame += num(f.duration, 1) || 1
  }
  return out
}

function dbColor(c) {
  if (!c) return 'ffffffff'
  const to255 = (v) => Math.max(0, Math.min(255, Math.round(num(v, 100) * 2.55)))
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
  return regions.find((r) => r.name === base) || null
}

export { DEG }
