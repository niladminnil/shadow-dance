// 骨匠 OSSA — “当前帧导出 PSD + 参数”，以及按参数换皮导回
// 图层 = 每个插槽的原始切片（不是烘焙形变），按当前帧的骨骼变换摆到画布上；
// 参数记录每层的旋转/缩放，导回时反向变换回切片空间，直接替换贴图（几何不动）。
import { regionToCanvas } from './automsh.js'
import { parsePsd } from './psd.js'
import { encodePsd } from './psdwrite.js'
import { DEG } from './math.js'
import { normName } from './assets.js'

function textureOf(assets, att) {
  const r = assets.findRegion(att.path || att.__name)
  if (r) {
    const page = assets.pages.get(r.page)
    if (page && page.image) {
      const c = regionToCanvas(r, page).canvas
      return { canvas: c, w: c.width, h: c.height }
    }
  }
  const im = assets.findImage(att.path || att.__name)
  if (im) return { canvas: im.image, w: im.width, h: im.height }
  return null
}

function alphaBounds(data, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return null
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** 图层裁切后在 PSD 画布上的落点（含内容相对附件中心的真实偏移，修掉「偏心」） */
export function frameLayerRect(wx, wy, bx, by, bb, R) {
  const offX = Math.round(bb.x - R / 2)
  const offY = Math.round(bb.y - R / 2)
  return {
    x: Math.round(wx - bx) + offX,
    y: Math.round(wy - by) + offY,
    w: bb.w, h: bb.h,
    offX, offY, boxR: R,
  }
}

export function exportFramePsd(state) {
  const skel = state.skel
  const bounds = skel.computeBounds()
  const pad = 6
  const bx = bounds.x - pad
  const by = bounds.y - pad
  const W = Math.max(1, Math.ceil(bounds.w + pad * 2))
  const H = Math.max(1, Math.ceil(bounds.h + pad * 2))
  const layers = []
  const meta = []
  const skipped = []
  const used = new Set()
  for (const index of skel.drawOrder) {
    const slot = skel.slots[index]
    if (state.hiddenSlots && state.hiddenSlots.has(slot.name)) { skipped.push(slot.name); continue }
    const att = skel.currentAttachment(slot)
    if (!att || !['region', 'mesh', 'linkedmesh'].includes(att.type || 'region')) continue
    const source = skel.attachmentSource.get(skel.getAttachment(slot.index, slot.attachmentName))
    const tex = textureOf(state.assets, att)
    if (!tex) { skipped.push(slot.name); continue }
    const bm = slot.bone ? slot.bone.world : { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 }
    const ax = att.type === 'region' ? (att.x || 0) : 0
    const ay = att.type === 'region' ? (att.y || 0) : 0
    const wx = bm.a * ax + bm.b * ay + bm.x
    const wy = bm.c * ax + bm.d * ay + bm.y
    const boneRot = Math.atan2(bm.c, bm.a)
    const rot = boneRot + (att.rotation || 0) * DEG
    const scale = (Math.hypot(bm.a, bm.c) || 1) * (att.scaleX == null ? 1 : att.scaleX)
    const R = Math.ceil(Math.hypot(tex.w, tex.h) * scale) + 4
    const c = document.createElement('canvas')
    c.width = R; c.height = R
    const ctx = c.getContext('2d')
    ctx.translate(R / 2, R / 2)
    ctx.rotate(rot)
    ctx.scale(scale, scale)
    ctx.drawImage(tex.canvas, -tex.w / 2, -tex.h / 2)
    const id = ctx.getImageData(0, 0, R, R)
    const bb = alphaBounds(id.data, R, R)
    if (!bb) { skipped.push(slot.name); continue }
    const crop = document.createElement('canvas')
    crop.width = bb.w; crop.height = bb.h
    const cctx = crop.getContext('2d')
    const cid = cctx.createImageData(bb.w, bb.h)
    for (let y = 0; y < bb.h; y++) {
      const src = ((bb.y + y) * R + bb.x) * 4
      cid.data.set(id.data.subarray(src, src + bb.w * 4), y * bb.w * 4)
    }
    cctx.putImageData(cid, 0, 0)
    const rect = frameLayerRect(wx, wy, bx, by, bb, R)
    const px = rect.x
    const py = rect.y
    let name = slot.name || 'layer'
    let k = 1
    while (used.has(name)) name = (slot.name || 'layer') + '_' + (++k)
    used.add(name)
    layers.push({ name, x: px, y: py, w: bb.w, h: bb.h, rgba: cid.data })
    meta.push({
      name, slot: slot.name, skin: source?.skin, attachment: slot.attachmentName, type: att.type || 'region',
      textureW: tex.w, textureH: tex.h, rot, scale, world: [wx, wy],
      // 回灌时用：内容相对附件中心的偏移（PSD 像素）与裁切尺寸
      offX: rect.offX, offY: rect.offY, boxR: R,
    })
  }
  if (!layers.length) throw new Error('当前帧没有可导出的切片')
  const psd = encodePsd({ width: W, height: H, layers })
  const info = {
    app: 'ossa-frame-psd', version: 1,
    project: state.projectName, anim: state.animName, time: state.time,
    canvas: { width: W, height: H, worldX: bx, worldY: by },
    layers: meta,
    skipped,
    note: '在 Photoshop 里改图层像素后，连同本参数一起打包回 OSSA 导入：按 slot 替换贴图，骨骼/网格不变',
  }
  const base = `${state.projectName || 'frame'}-${state.animName || 'setup'}-${Math.round(state.time * 1000)}`
  return { psd, meta: info, name: base, width: W, height: H, layers: layers.length, skipped: skipped.length }
}

/** 用 PSD + 参数换皮：每个匹配图层反变换回切片尺寸，替换对应附件贴图 */
export async function applyFramePsd(state, psdBytes, meta) {
  if (!meta || meta.app !== 'ossa-frame-psd') throw new Error('参数文件不匹配（缺少 ossa-frame-psd 标记）')
  const parsed = parsePsd(psdBytes)
  const byName = new Map(parsed.layers.map((l) => [l.name, l]))
  const assets = state.assets.clone()
  // Fuzzy lookup can match every suffix of "reskin_torso" to "torso".
  const taken = new Set([...assets.images.keys(), ...assets.regions.keys()].map(normName))
  const pending = []
  const missing = []
  for (const L of meta.layers || []) {
    const src = byName.get(L.name)
    if (!src) { missing.push(L.name); continue }
    const slot = state.doc.slots.find((s) => s.name === L.slot)
    if (!slot) { missing.push(L.name); continue }
    // A frame can show an animated attachment, or a different source skin from the active top layer.
    const key = L.attachment ?? slot.attachment
    const skin = L.skin != null ? state.doc.skins.find(s => s.name === L.skin)
      : state.attachmentTarget(slot.name, key)?.skin
    const table = skin?.attachments?.[slot.name]
    const att = table && Object.hasOwn(table, key) && table[key]
    if (!att) { missing.push(L.name); continue }
    const tw = Math.max(1, Math.round(L.textureW))
    const th = Math.max(1, Math.round(L.textureH))
    // 图层画布 → 切片画布（反向旋转/缩放）
    const layerCanvas = document.createElement('canvas')
    layerCanvas.width = src.width; layerCanvas.height = src.height
    const lid = layerCanvas.getContext('2d').createImageData(src.width, src.height)
    lid.data.set(src.rgba)
    layerCanvas.getContext('2d').putImageData(lid, 0, 0)
    const out = document.createElement('canvas')
    out.width = tw; out.height = th
    const octx = out.getContext('2d')
    octx.translate(tw / 2, th / 2)
    if (L.rot) octx.rotate(-L.rot)
    const inv = 1 / (L.scale || 1)
    octx.scale(inv, inv)
    // 裁切层在附件坐标系里的落点：用导出时记录的偏心量，别再把内容当居中处理
    const offX = L.offX == null ? -src.width / 2 : L.offX
    const offY = L.offY == null ? -src.height / 2 : L.offY
    octx.drawImage(layerCanvas, offX, offY)
    const base = 'reskin_' + L.slot
    let name = base, n = 1
    while (taken.has(normName(name))) name = base + '_' + ++n
    taken.add(normName(name))
    assets.addImage(name, { image: out, width: tw, height: th })
    pending.push({ att, name })
  }
  const replaced = pending.length
  if (replaced) {
    state.beginEdit('PSD', { assets: true })
    state.assets = assets
    for (const { att, name } of pending) att.path = name
    state.skel.clearAttachmentCache()
    state.endEdit()
    state.applyPose()
    state.emit('assets')
  }
  return { replaced, missing, total: (meta.layers || []).length }
}
