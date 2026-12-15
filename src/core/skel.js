// Spine .skel 的版本分流及旧版二进制读取。
import { parseSkel4, readSkel4Version } from './skel4.js'

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

const TRANSFORM_MODES = ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection']
const BLEND_MODES = ['normal', 'additive', 'multiply', 'screen']
const POSITION_MODES = ['fixed', 'percent']
const SPACING_MODES = ['length', 'fixed', 'percent']
const ROTATE_MODES = ['tangent', 'chain', 'chainScale']

class Reader {
  constructor(bytes) {
    this.b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    this.i = 0
    this.strings = []
    this.view = new DataView(this.b.buffer, this.b.byteOffset, this.b.byteLength)
    this.little = false
    this.unusualFloats = 0
  }
  byte() { return this.view.getInt8(this.i++) }
  short() { const v = this.view.getUint16(this.i, this.little); this.i += 2; return v }
  int32() { const v = this.view.getInt32(this.i, this.little); this.i += 4; return v }
  float() {
    const value = this.view.getFloat32(this.i, this.little)
    this.i += 4
    if (!Number.isFinite(value)) throw new Error('Invalid Spine 3.8 float')
    const magnitude = Math.abs(value)
    if (magnitude > 1e12 || (magnitude > 0 && magnitude < 1e-20)) this.unusualFloats++
    return value
  }
  bool() { return this.byte() !== 0 }
  int() {
    let b = this.byte()
    let r = b & 0x7f
    if (b & 0x80) {
      b = this.byte(); r |= (b & 0x7f) << 7
      if (b & 0x80) {
        b = this.byte(); r |= (b & 0x7f) << 14
        if (b & 0x80) {
          b = this.byte(); r |= (b & 0x7f) << 21
          if (b & 0x80) { b = this.byte(); r |= (b & 0x7f) << 28 }
        }
      }
    }
    return r
  }
  string() {
    const length = this.int() - 1
    if (length === -1) return null
    if (length < 0 || length > this.b.length - this.i) throw new Error('Invalid Spine 3.8 string length')
    const result = utf8.decode(this.b.subarray(this.i, this.i + length))
    this.i += length
    return result
  }
  stringRef() {
    const idx = this.int()
    if (idx < 0 || idx > this.strings.length) throw new Error('Invalid Spine 3.8 string table reference')
    return idx === 0 ? null : this.strings[idx - 1]
  }
  floats(n, scale = 1) {
    if (n < 0 || n > (this.b.length - this.i) / 4) throw new Error('Invalid Spine 3.8 float array size')
    const a = new Array(n)
    if (scale === 1) for (let i = 0; i < n; i++) a[i] = this.float()
    else for (let i = 0; i < n; i++) a[i] = this.float() * scale
    return a
  }
  shorts() {
    const n = this.int()
    if (n < 0 || n > (this.b.length - this.i) / 2) throw new Error('Invalid Spine 3.8 index array size')
    const a = new Array(n)
    for (let i = 0; i < n; i++) a[i] = this.short()
    return a
  }
}

function colorHex(rgba) {
  const v = rgba >>> 0
  const r = (v >>> 24) & 0xff, g = (v >>> 16) & 0xff, b = (v >>> 8) & 0xff, a = v & 0xff
  return [r, g, b, a].map((x) => x.toString(16).padStart(2, '0')).join('')
}
function rgbHex(rgb) {
  const v = rgb >>> 0
  return [((v >>> 16) & 0xff), ((v >>> 8) & 0xff), (v & 0xff)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

function readCurve(r, key) {
  const type = r.byte()
  if (type === 1) key.curve = 'stepped'
  else if (type === 2) key.curve = [r.float(), r.float(), r.float(), r.float()]
}

function readVertices(r, count, scale) {
  const len = count << 1
  if (!r.bool()) return { vertices: r.floats(len, scale), bones: null }
  const weights = []
  const bones = []
  for (let i = 0; i < count; i++) {
    const n = r.int()
    bones.push(n)
    for (let k = 0; k < n; k++) {
      bones.push(r.int())
      weights.push(r.float() * scale)
      weights.push(r.float() * scale)
      weights.push(r.float())
    }
  }
  return { vertices: weights, bones }
}

/**
 * @returns {{doc:object, warnings:string[], version:string}}
 */
export function parseSkel(bytes, opts = {}) {
  const modern = readSkel4Version(bytes)
  if (modern) return parseSkel4(bytes, opts)
  if (opts.little != null) return parseSkelOnce(bytes, opts)
  // Spine writes big-endian floats. A few external converters use little-endian.
  // Try the latter only when the standard decode fails or leaves suspicious float patterns.
  let standard, standardError
  try {
    standard = decodeLegacySkel(bytes, { ...opts, little: false })
    if (!validateDoc(standard.result.doc)) throw new Error('Invalid Spine 3.8 skeleton data')
    if (!standard.unusualFloats) return standard.result
  } catch (error) {
    standard = null
    standardError = error
  }
  try {
    const alternative = decodeLegacySkel(bytes, { ...opts, little: true })
    if (validateDoc(alternative.result.doc) &&
        (!standard || alternative.unusualFloats < standard.unusualFloats)) return alternative.result
  } catch { /* Retain the standard reader's error when neither layout succeeds. */ }
  if (standard) return standard.result
  throw standardError
}

function validateDoc(doc) {
  if (!doc.bones.length || doc.bones.length > 50000) return false
  for (const b of doc.bones) {
    for (const k of ['x', 'y', 'rotation', 'scaleX', 'scaleY', 'shearX', 'shearY', 'length']) {
      if (!Number.isFinite(b[k])) return false
    }
    if (Math.abs(b.scaleX) > 1e3 || Math.abs(b.scaleY) > 1e3) return false
  }
  for (const s of doc.slots) if (!doc.bones.some((b) => b.name === s.bone)) return false
  // 网格权重是端点判定：端序读错时顶点坐标/权重会变成 1e20 级的噪声
  let checked = 0
  for (const skin of doc.skins) {
    for (const m of Object.values(skin.attachments || {})) {
      for (const a of Object.values(m)) {
        if (a.type !== 'mesh' || !a.bones) continue
        let i = 0, vi = 0
        while (i < a.bones.length && checked < 200) {
          const c = a.bones[i++]
          let sum = 0
          for (let k = 0; k < c; k++) {
            const x = a.vertices[vi], y = a.vertices[vi + 1], w = a.vertices[vi + 2]
            if (!Number.isFinite(x) || Math.abs(x) > 1e6 || !Number.isFinite(y) || Math.abs(y) > 1e6) return false
            if (!Number.isFinite(w) || w < 0 || w > 1.01) return false
            sum += w
            vi += 3
            i++
          }
          if (Math.abs(sum - 1) > 0.05) return false
          checked++
        }
      }
    }
  }
  return true
}

export function parseSkelOnce(bytes, opts = {}) {
  return decodeLegacySkel(bytes, opts).result
}

function decodeLegacySkel(bytes, opts) {
  const r = new Reader(bytes)
  r.little = opts.little === true
  const scale = opts.scale == null ? 1 : opts.scale
  const warnings = []
  const doc = {
    skeleton: {}, bones: [], slots: [], skins: [], animations: {}, events: {}, ik: [], transform: [], path: [],
  }
  doc.skeleton.hash = r.string() || ''
  doc.skeleton.spine = r.string() || ''
  if (!/^3\.8(?:\.\d+)?$/.test(doc.skeleton.spine)) {
    throw new Error(doc.skeleton.spine ? 'Unsupported Spine .skel: ' + doc.skeleton.spine : 'Unrecognized Spine .skel header')
  }
  doc.skeleton.x = r.float()
  doc.skeleton.y = r.float()
  doc.skeleton.width = r.float()
  doc.skeleton.height = r.float()
  const nonessential = r.bool()
  if (nonessential) {
    doc.skeleton.fps = r.float()
    doc.skeleton.images = r.string()
    doc.skeleton.audio = r.string()
  }
  const strN = r.int()
  for (let i = 0; i < strN; i++) r.strings.push(r.string())

  // 骨骼
  const boneN = r.int()
  for (let i = 0; i < boneN; i++) {
    const name = r.string()
    const parent = i === 0 ? null : doc.bones[r.int()]
    const b = {
      name,
      rotation: r.float(),
      x: r.float() * scale,
      y: r.float() * scale,
      scaleX: r.float(),
      scaleY: r.float(),
      shearX: r.float(),
      shearY: r.float(),
      length: r.float() * scale,
    }
    const tm = TRANSFORM_MODES[r.int()]
    if (tm && tm !== 'normal') b.transform = tm
    if (r.bool()) b.skin = true
    if (nonessential) {
      const c = colorHex(r.int32())
      if (c !== 'ffffffff') b.color = c
    }
    if (parent) b.parent = parent.name
    doc.bones.push(b)
  }

  // 插槽
  const slotN = r.int()
  for (let i = 0; i < slotN; i++) {
    const name = r.string()
    const bone = doc.bones[r.int()]
    const s = { name, bone: bone && bone.name, color: colorHex(r.int32()) }
    const dark = r.int32()
    if (dark !== -1) s.dark = rgbHex(dark)
    const att = r.stringRef()
    if (att) s.attachment = att
    const blend = BLEND_MODES[r.int()]
    if (blend && blend !== 'normal') s.blend = blend
    doc.slots.push(s)
  }

  // IK 约束
  const ikN = r.int()
  for (let i = 0; i < ikN; i++) {
    const c = { name: r.string(), order: r.int() }
    if (r.bool()) c.skin = true
    const n = r.int()
    c.bones = []
    for (let k = 0; k < n; k++) { const bd = doc.bones[r.int()]; if (bd) c.bones.push(bd.name) }
    const t = doc.bones[r.int()]
    c.target = t && t.name
    c.mix = r.float()
    c.softness = r.float() * scale
    c.bendPositive = r.byte() > 0
    if (!c.bendPositive) c.bendPositive = false
    if (r.bool()) c.compress = true
    if (r.bool()) c.stretch = true
    if (r.bool()) c.uniform = true
    doc.ik.push(c)
  }

  // 变换约束
  const trN = r.int()
  for (let i = 0; i < trN; i++) {
    const c = { name: r.string(), order: r.int() }
    if (r.bool()) c.skin = true
    const n = r.int()
    c.bones = []
    for (let k = 0; k < n; k++) { const bd = doc.bones[r.int()]; if (bd) c.bones.push(bd.name) }
    const t = doc.bones[r.int()]
    c.target = t && t.name
    if (r.bool()) c.local = true
    if (r.bool()) c.relative = true
    c.rotation = r.float()
    c.x = r.float() * scale
    c.y = r.float() * scale
    c.scaleX = r.float()
    c.scaleY = r.float()
    c.shearY = r.float()
    c.rotateMix = r.float()
    c.translateMix = r.float()
    c.scaleMix = r.float()
    c.shearMix = r.float()
    doc.transform.push(c)
  }

  // 路径约束
  const paN = r.int()
  for (let i = 0; i < paN; i++) {
    const c = { name: r.string(), order: r.int() }
    if (r.bool()) c.skin = true
    const n = r.int()
    c.bones = []
    for (let k = 0; k < n; k++) { const bd = doc.bones[r.int()]; if (bd) c.bones.push(bd.name) }
    const t = doc.slots[r.int()]
    c.target = t && t.name
    c.positionMode = POSITION_MODES[r.int()]
    c.spacingMode = SPACING_MODES[r.int()]
    c.rotateMode = ROTATE_MODES[r.int()]
    c.rotation = r.float()
    c.position = r.float()
    if (c.positionMode === 'fixed') c.position *= scale
    c.spacing = r.float()
    if (c.spacingMode === 'length' || c.spacingMode === 'fixed') c.spacing *= scale
    c.rotateMix = r.float()
    c.translateMix = r.float()
    doc.path.push(c)
  }

  const linked = []
  const readSkin = (isDefault) => {
    let slotCount = 0
    let skin = null
    if (isDefault) {
      slotCount = r.int()
      if (slotCount === 0) return null
      skin = { name: 'default', attachments: {} }
    } else {
      skin = { name: r.stringRef() || 'skin', attachments: {}, bones: [], ik: [], transform: [], path: [] }
      const bn = r.int()
      for (let i = 0; i < bn; i++) { const bd = doc.bones[r.int()]; if (bd) skin.bones.push(bd.name) }
      const ikn = r.int(); for (let i = 0; i < ikn; i++) { const c = doc.ik[r.int()]; if (c) skin.ik.push(c.name) }
      const trn = r.int(); for (let i = 0; i < trn; i++) { const c = doc.transform[r.int()]; if (c) skin.transform.push(c.name) }
      const pan = r.int(); for (let i = 0; i < pan; i++) { const c = doc.path[r.int()]; if (c) skin.path.push(c.name) }
      slotCount = r.int()
    }
    for (let i = 0; i < slotCount; i++) {
      const slotIndex = r.int()
      const slotName = doc.slots[slotIndex] && doc.slots[slotIndex].name
      const attN = r.int()
      for (let k = 0; k < attN; k++) {
        const attName = r.stringRef()
        const at = readAttachment(attName)
        if (at && slotName && attName) {
          skin.attachments[slotName] = skin.attachments[slotName] || Object.create(null)
          skin.attachments[slotName][attName] = at
          if (at.type === 'linkedmesh') linked.push({ attachment: at, slot: slotName })
        }
      }
    }
    return skin
  }

  const readAttachment = (attName) => {
    let name = r.stringRef() || attName || 'attachment'
    const typeIndex = r.byte()
    if (typeIndex === 0) {
      let path = r.stringRef()
      const a = {
        type: 'region',
        name,
        path: path || name,
        rotation: r.float(),
        x: r.float() * scale,
        y: r.float() * scale,
        scaleX: r.float(),
        scaleY: r.float(),
        width: r.float() * scale,
        height: r.float() * scale,
      }
      const c = colorHex(r.int32())
      if (c !== 'ffffffff') a.color = c
      return a
    }
    if (typeIndex === 1) {
      const count = r.int()
      const v = readVertices(r, count, scale)
      const color = nonessential ? colorHex(r.int32()) : null
      return { type: 'boundingbox', name, vertexCount: count, vertices: v.vertices, bones: v.bones, color: color || undefined }
    }
    if (typeIndex === 2) {
      const path = r.stringRef()
      const color = colorHex(r.int32())
      const count = r.int()
      const uvs = r.floats(count << 1)
      const triangles = r.shorts()
      const v = readVertices(r, count, scale)
      const hullLength = r.int()
      let edges = null, width = 0, height = 0
      if (nonessential) {
        edges = r.shorts()
        width = r.float() * scale
        height = r.float() * scale
        // 有些导出器把这两个非必要字段写成异常值，宽高只用于编辑器显示，异常就丢弃
        if (!Number.isFinite(width) || Math.abs(width) > 1e7) width = 0
        if (!Number.isFinite(height) || Math.abs(height) > 1e7) height = 0
      }
      const a = { type: 'mesh', name, path: path || name, uvs, triangles, hull: hullLength << 1 }
      if (edges) a.edges = edges
      if (width) a.width = width
      if (height) a.height = height
      if (color !== 'ffffffff') a.color = color
      setVerts(a, v)
      return a
    }
    if (typeIndex === 3) {
      const path = r.stringRef()
      const color = colorHex(r.int32())
      const skinName = r.stringRef()
      const parent = r.stringRef()
      const inheritDeform = r.bool()
      let width = 0, height = 0
      if (nonessential) { width = r.float() * scale; height = r.float() * scale }
      const a = { type: 'linkedmesh', name, path: path || name, parent, skin: skinName || undefined, deform: inheritDeform !== false }
      if (color !== 'ffffffff') a.color = color
      if (width) a.width = width
      if (height) a.height = height
      return a
    }
    if (typeIndex === 4) {
      const closed = r.bool()
      const constantSpeed = r.bool()
      const count = r.int()
      const v = readVertices(r, count, scale)
      const curveCount = Math.floor(count / 3)
      const lengths = []
      for (let i = 0; i < curveCount; i++) lengths.push(r.float() * scale)
      const color = nonessential ? colorHex(r.int32()) : null
      return {
        type: 'path', name, closed, constantSpeed: constantSpeed !== false,
        vertexCount: count, vertices: v.vertices, bones: v.bones, lengths, color: color || undefined,
      }
    }
    if (typeIndex === 5) {
      const a = { type: 'point', name, rotation: r.float(), x: r.float() * scale, y: r.float() * scale }
      if (nonessential) { const c = colorHex(r.int32()); if (c !== 'ffffffff') a.color = c }
      return a
    }
    if (typeIndex === 6) {
      const endIndex = r.int()
      const count = r.int()
      const v = readVertices(r, count, scale)
      const end = doc.slots[endIndex] && doc.slots[endIndex].name
      const color = nonessential ? colorHex(r.int32()) : null
      const a = { type: 'clipping', name, end, vertexCount: count, vertices: v.vertices, bones: v.bones }
      if (color && color !== 'ffffffff') a.color = color
      return a
    }
    throw new Error(`Unknown Spine 3.8 attachment type ${typeIndex} (${name})`)
  }

  const defaultSkin = readSkin(true)
  if (defaultSkin) doc.skins.push(defaultSkin)
  const skinN = r.int()
  for (let i = 0; i < skinN; i++) {
    const s = readSkin(false)
    if (s) doc.skins.push(s)
  }

  // linkedmesh：复制父网格的 uvs/vertices/triangles（OSSA 渲染按 mesh 处理）
  const skinsByName = new Map(doc.skins.map((skin) => [skin.name, skin]))
  for (const { attachment: lm, slot } of linked) {
    const skin = skinsByName.get(lm.skin || 'default')
    const parent = skin?.attachments[slot]?.[lm.parent]
    if (!parent) { warnings.push(`linkedmesh ${lm.name} 找不到父网格 ${lm.parent}`); continue }
    lm.uvs = parent.uvs ? parent.uvs.slice() : []
    lm.triangles = parent.triangles ? parent.triangles.slice() : []
    lm.vertices = parent.vertices ? parent.vertices.slice() : []
    lm.bones = parent.bones ? parent.bones.slice() : null
    lm.hull = parent.hull
    lm.width = parent.width
    lm.height = parent.height
  }

  // 事件
  const eventNames = []
  const eventN = r.int()
  for (let i = 0; i < eventN; i++) {
    const name = r.stringRef()
    eventNames.push(name)
    const iv = r.int()
    const e = { name, int: zigzag(iv), float: r.float(), string: r.string() }
    const audio = r.string()
    if (audio) { e.audio = audio; e.volume = r.float(); e.balance = r.float() }
    doc.events[name] = e
  }

  // 动画
  const animN = r.int()
  for (let i = 0; i < animN; i++) {
    const aname = r.string()
    doc.animations[aname] = readAnimation(aname)
  }

  function readAnimation(name) {
    const anim = { bones: {}, slots: {} }
    let duration = 0
    // 插槽时间轴
    const slotTimelines = r.int()
    for (let i = 0; i < slotTimelines; i++) {
      const slotIndex = r.int()
      const slot = doc.slots[slotIndex]
      const slotName = slot && slot.name
      const n = r.int()
      for (let k = 0; k < n; k++) {
        const type = r.byte()
        const frameCount = r.int()
        if (!slotName) throw new Error('Invalid Spine 3.8 slot timeline target')
        if (type === 0) {
          const keys = []
          for (let f = 0; f < frameCount; f++) {
            const time = r.float(); const att = r.stringRef()
            keys.push({ time, name: att })
            duration = Math.max(duration, time)
          }
          anim.slots[slotName] = anim.slots[slotName] || {}
          anim.slots[slotName].attachment = keys
        } else if (type === 1) {
          const keys = []
          for (let f = 0; f < frameCount; f++) {
            const key = { time: r.float(), color: colorHex(r.int32()) }
            if (f < frameCount - 1) readCurve(r, key)
            keys.push(key)
            duration = Math.max(duration, key.time)
          }
          anim.slots[slotName] = anim.slots[slotName] || {}
          anim.slots[slotName].color = keys
        } else if (type === 2) {
          const keys = []
          for (let f = 0; f < frameCount; f++) {
            const key = { time: r.float(), light: colorHex(r.int32()), dark: rgbHex(r.int32()) }
            if (f < frameCount - 1) readCurve(r, key)
            keys.push(key)
            duration = Math.max(duration, key.time)
          }
          anim.slots[slotName] = anim.slots[slotName] || {}
          anim.slots[slotName].twoColor = keys
        } else {
          throw new Error(`Unknown Spine 3.8 slot timeline ${type}`)
        }
      }
    }
    // 骨骼时间轴
    const boneTimelines = r.int()
    for (let i = 0; i < boneTimelines; i++) {
      const boneIndex = r.int()
      const bone = doc.bones[boneIndex]
      const boneName = bone && bone.name
      const n = r.int()
      for (let k = 0; k < n; k++) {
        const type = r.byte()
        const frameCount = r.int()
        if (!boneName || type < 0 || type > 3) throw new Error('Invalid Spine 3.8 bone timeline')
        const track = type === 0 ? 'rotate' : type === 1 ? 'translate' : type === 2 ? 'scale' : 'shear'
        const keys = []
        for (let f = 0; f < frameCount; f++) {
          const key = { time: r.float() }
          if (type === 0) key.angle = r.float()
          else { key.x = r.float() * (type === 1 ? scale : 1); key.y = r.float() * (type === 1 ? scale : 1) }
          if (f < frameCount - 1) readCurve(r, key)
          keys.push(key)
          duration = Math.max(duration, key.time)
        }
        anim.bones[boneName] = anim.bones[boneName] || {}
        anim.bones[boneName][track] = keys
      }
    }
    // IK 时间轴
    const ikTimelines = r.int()
    for (let i = 0; i < ikTimelines; i++) {
      const index = r.int()
      const c = doc.ik[index]
      const frameCount = r.int()
      const keys = []
      for (let f = 0; f < frameCount; f++) {
        const key = { time: r.float(), mix: r.float(), softness: r.float() * scale, bendPositive: r.byte() > 0 }
        key.compress = r.bool()
        key.stretch = r.bool()
        if (f < frameCount - 1) readCurve(r, key)
        keys.push(key)
        duration = Math.max(duration, key.time)
      }
      if (c) anim.ik = Object.assign(anim.ik || {}, { [c.name]: keys })
    }
    // 变换约束时间轴
    const trTimelines = r.int()
    for (let i = 0; i < trTimelines; i++) {
      const index = r.int()
      const c = doc.transform[index]
      const frameCount = r.int()
      const keys = []
      for (let f = 0; f < frameCount; f++) {
        const key = { time: r.float(), rotateMix: r.float(), translateMix: r.float(), scaleMix: r.float(), shearMix: r.float() }
        if (f < frameCount - 1) readCurve(r, key)
        keys.push(key)
        duration = Math.max(duration, key.time)
      }
      if (c) anim.transform = Object.assign(anim.transform || {}, { [c.name]: keys })
    }
    // 路径约束时间轴
    const paTimelines = r.int()
    for (let i = 0; i < paTimelines; i++) {
      const index = r.int()
      const c = doc.path[index]
      const n = r.int()
      for (let k = 0; k < n; k++) {
        const type = r.byte()
        const frameCount = r.int()
        const keys = []
        if (type === 0 || type === 1) {
          for (let f = 0; f < frameCount; f++) {
            const isDistance = type === 0 ? c?.positionMode === 'fixed' : c?.spacingMode !== 'percent'
            const key = { time: r.float(), value: r.float() * (isDistance ? scale : 1) }
            if (f < frameCount - 1) readCurve(r, key)
            keys.push(key); duration = Math.max(duration, key.time)
          }
          if (c) {
            anim.path = anim.path || {}
            anim.path[c.name] = anim.path[c.name] || {}
            anim.path[c.name][type === 0 ? 'position' : 'spacing'] = keys
          }
        } else {
          for (let f = 0; f < frameCount; f++) {
            const key = { time: r.float(), rotateMix: r.float(), translateMix: r.float() }
            if (f < frameCount - 1) readCurve(r, key)
            keys.push(key); duration = Math.max(duration, key.time)
          }
          if (c) {
            anim.path = anim.path || {}
            anim.path[c.name] = anim.path[c.name] || {}
            anim.path[c.name].mix = keys
          }
        }
      }
    }
    // Deform
    const deformSkins = r.int()
    for (let i = 0; i < deformSkins; i++) {
      const skin = doc.skins[r.int()]
      const skinName = (skin && skin.name) || 'default'
      const slotN2 = r.int()
      for (let s = 0; s < slotN2; s++) {
        const slotIndex = r.int()
        const slot = doc.slots[slotIndex]
        const slotName = slot && slot.name
        const attN = r.int()
        for (let a = 0; a < attN; a++) {
          const attName = r.stringRef()
          const att = skin && skin.attachments[slotName] && skin.attachments[slotName][attName]
          const frameCount = r.int()
          const keys = []
          for (let f = 0; f < frameCount; f++) {
            const time = r.float()
            const end = r.int()
            const key = { time }
            if (end === 0) {
              key.vertices = null
            } else {
              const start = r.int()
              key.offset = start
              key.vertices = r.floats(end, scale)
            }
            if (f < frameCount - 1) readCurve(r, key)
            keys.push(key)
            duration = Math.max(duration, time)
          }
          if (slotName && attName) {
            anim.deform = anim.deform || {}
            anim.deform[skinName] = anim.deform[skinName] || {}
            anim.deform[skinName][slotName] = anim.deform[skinName][slotName] || {}
            anim.deform[skinName][slotName][attName] = keys
          }
          if (!att) warnings.push(`deform 时间轴引用了不存在的附件 ${attName}`)
        }
      }
    }
    // 绘制顺序
    const drawOrderCount = r.int()
    if (drawOrderCount > 0) {
      const keys = []
      for (let i = 0; i < drawOrderCount; i++) {
        const time = r.float()
        const offsetCount = r.int()
        const offsets = []
        for (let k = 0; k < offsetCount; k++) {
          const index = r.int()
          const offset = r.int()
          if (!doc.slots[index]) throw new Error('Invalid Spine 3.8 draw order slot')
          offsets.push({ slot: doc.slots[index].name, offset })
        }
        keys.push({ time, offsets })
        duration = Math.max(duration, time)
      }
      anim.drawOrder = keys
    }
    // 事件
    const eventCount = r.int()
    if (eventCount > 0) {
      const keys = []
      for (let i = 0; i < eventCount; i++) {
        const time = r.float()
        const evIndex = r.int()
        const evName = eventNames[evIndex]
        const e = { time, name: evName || ('event' + evIndex) }
        e.int = zigzag(r.int())
        e.float = r.float()
        if (r.bool()) e.string = r.string()
        const audio = doc.events[evName] && doc.events[evName].audio
        if (audio) { e.volume = r.float(); e.balance = r.float() }
        keys.push(e)
        duration = Math.max(duration, time)
      }
      anim.events = keys
    }
    anim.__duration = duration
    return anim
  }

  if (r.i !== r.b.length) throw new Error(`Spine 3.8 data ended at ${r.i} of ${r.b.length} bytes`)
  return { result: { doc, warnings, version: doc.skeleton.spine }, unusualFloats: r.unusualFloats }
}

function setVerts(att, v) {
  if (v.bones) { att.bones = v.bones; att.vertices = v.vertices }
  else att.vertices = v.vertices
}

function zigzag(v) { return (v >>> 1) ^ -(v & 1) }
