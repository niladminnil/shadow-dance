// 骨匠 OSSA — Spine JSON 读写（3.8 / 4.x）
// 内部文档 = Spine JSON 的超集：加权网格的顶点被解码为 {bones:[...], vertices:[x,y,w,...]}
import { deepClone } from './math.js'

const round = (v, d = 5) => (v == null ? v : Math.round(v * 10 ** d) / 10 ** d)
const isDefault = (v, def) => v == null || v === def

export function createEmptyDoc(width = 400, height = 400) {
  return {
    skeleton: { spine: '4.2.0', width, height, fps: 30 },
    bones: [{ name: 'root' }],
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations: {},
    ik: [],
    transform: [],
    path: [],
    events: {},
    __editor: { version: 1 },
  }
}

// ------------------------------------------------------------------ 导入
export function normalizeDoc(raw, opts = {}) {
  const doc = raw && typeof raw === 'object' ? raw : {}
  const version = (doc.skeleton && doc.skeleton.spine) || opts.version || '3.8.75'
  doc.skeleton = doc.skeleton || {}
  if (!doc.skeleton.spine) doc.skeleton.spine = version
  doc.bones = doc.bones || []
  doc.slots = doc.slots || []
  doc.animations = doc.animations || {}
  doc.events = doc.events || {}
  doc.ik = doc.ik || []
  doc.transform = doc.transform || []
  doc.path = doc.path || []

  // 旧版 skins 对象 / 单体 skin
  doc.skins = normalizeSkins(doc)

  // 骨骼默认值 & 父级排序
  for (const b of doc.bones) {
    if (b.x == null) b.x = 0
    if (b.y == null) b.y = 0
    if (b.rotation == null) b.rotation = 0
    if (b.scaleX == null) b.scaleX = 1
    if (b.scaleY == null) b.scaleY = 1
    if (b.shearX == null) b.shearX = 0
    if (b.shearY == null) b.shearY = 0
    if (b.length == null) b.length = 0
    if (b.transform) b.transform = String(b.transform).toLowerCase()
  }
  // 注意：不重排骨骼！加权网格的顶点里用「骨骼在数组中的下标」引用骨骼，
  // 重排会让权重绑到错误的骨头上。顺序由文件决定，世界变换时用拓扑序单独计算。

  for (const s of doc.slots) {
    if (!s.bone) s.bone = doc.bones[0] && doc.bones[0].name
    if (!s.color) s.color = 'ffffffff'
    if (s.blend) s.blend = String(s.blend).toLowerCase()
  }

  // 皮肤 & 附件
  for (const skin of doc.skins) {
    skin.name = skin.name || 'default'
    skin.attachments = skin.attachments || {}
    for (const slotName of Object.keys(skin.attachments)) {
      const atts = skin.attachments[slotName]
      for (const name of Object.keys(atts)) {
        atts[name] = normalizeAttachment(atts[name], name, doc)
      }
    }
  }

  // 动画：统一曲线
  for (const [aname, anim] of Object.entries(doc.animations)) {
    // Spine 的路径约束时间轴键名是 paths（约束数组是 path）
    if (anim.path && !anim.paths) { anim.paths = anim.path; delete anim.path }
    normalizeAnimation(anim)
    anim.__name = aname
    delete anim.__name
  }
  doc.skeleton.spine = doc.skeleton.spine || version
  return doc
}

function normalizeSkins(doc) {
  const out = []
  const push = (name, data) => {
    if (!data) return
    const skin = { name: name || 'default', attachments: {} }
    // 可能已经是 {attachments:{}} 结构
    const atts = data.attachments || data
    for (const slotName of Object.keys(atts)) {
      if (slotName === 'bones' || slotName === 'ik' || slotName === 'transform' || slotName === 'path') continue
      const slotAtts = atts[slotName]
      if (!slotAtts || typeof slotAtts !== 'object') continue
      skin.attachments[slotName] = slotAtts
    }
    out.push(skin)
  }
  const skins = doc.skins
  if (Array.isArray(skins)) {
    for (const s of skins) push(s && s.name, s)
  } else if (skins && typeof skins === 'object') {
    for (const [name, s] of Object.entries(skins)) push(name, s)
  }
  if (doc.skin && typeof doc.skin === 'object') push('default', doc.skin)
  if (!out.some((s) => s.name === 'default')) out.unshift({ name: 'default', attachments: {} })
  // 保证 default 在最前
  out.sort((a, b) => (a.name === 'default' ? -1 : b.name === 'default' ? 1 : 0))
  delete doc.skin
  return out
}

function normalizeAttachment(at, name, doc) {
  at = at || {}
  const type = at.type || 'region'
  at.type = type
  if (at.name && at.name !== name) delete at.name
  if (type === 'mesh' || type === 'linkedmesh') {
    if (at.parent) { at.type = 'linkedmesh'; return at }
    const uvs = at.uvs || []
    const verts = at.vertices || []
    const vcount = uvs.length / 2
    if (verts.length !== vcount * 2 && !at.bones) {
      // 解码加权顶点: [count, boneIdx, x, y, weight, ...]
      const bones = []
      const weights = []
      let i = 0
      let truncated = false
      while (i < verts.length) {
        const n = verts[i++]
        const infl = []
        for (let k = 0; k < n; k++) {
          // 一条影响占 4 个数（骨骼下标 + x + y + 权重），不足就停下并标记，避免读出 undefined → NaN
          if (i + 3 >= verts.length) { truncated = true; break }
          infl.push(verts[i], verts[i + 1], verts[i + 2], verts[i + 3])
          i += 4
        }
        bones.push(infl.length / 4)
        for (let k = 0; k < infl.length; k += 4) {
          bones.push(infl[k])
          weights.push(infl[k + 1], infl[k + 2], infl[k + 3])
        }
        if (truncated) break
      }
      if (truncated) console.warn('加权顶点数据不完整，已截断:', name, verts.length)
      at.bones = bones
      at.vertices = weights
    }
    if (at.hull == null) at.hull = 0
    at.uvs = uvs
    at.triangles = at.triangles || []
  } else if (type === 'boundingbox' || type === 'path' || type === 'clipping') {
    if (!at.vertexCount) at.vertexCount = (at.vertices || []).length / 2
  }
  if (type === 'region') {
    at.width = at.width || 0
    at.height = at.height || 0
  }
  return at
}

function normalizeAnimation(anim) {
  const fixKeys = (keys) => {
    if (!Array.isArray(keys)) return
    for (const k of keys) {
      if (typeof k.curve === 'number') {
        k.curve = [k.curve, k.c2 == null ? 0 : k.c2, k.c3 == null ? 1 : k.c3, k.c4 == null ? 1 : k.c4]
        delete k.c2; delete k.c3; delete k.c4
      }
      if (k.time == null) k.time = 0
    }
    keys.sort((a, b) => a.time - b.time)
  }
  for (const group of ['bones', 'slots', 'ik', 'transform']) {
    for (const tracks of Object.values(anim[group] || {})) {
      for (const keys of Object.values(tracks)) fixKeys(keys)
    }
  }
  if (anim.deform) {
    for (const skin of Object.values(anim.deform)) {
      for (const slot of Object.values(skin)) {
        for (const keys of Object.values(slot)) fixKeys(keys)
      }
    }
  }
  if (anim.drawOrder) anim.drawOrder.sort((a, b) => (a.time || 0) - (b.time || 0))
  if (anim.events) anim.events.sort((a, b) => (a.time || 0) - (b.time || 0))
}

// ------------------------------------------------------------------ 导出
export function animationDuration(anim) {
  const native = anim.dst
  let d = native?.fps > 0 && Array.isArray(native.frames) ? native.frames.length / native.fps : 0
  const bump = (keys) => { for (const k of keys || []) d = Math.max(d, k.time || 0) }
  for (const tracks of Object.values(anim.bones || {})) for (const keys of Object.values(tracks)) bump(keys)
  for (const tracks of Object.values(anim.slots || {})) for (const keys of Object.values(tracks)) bump(keys)
  for (const tracks of Object.values(anim.ik || {})) bump(tracks)
  for (const tracks of Object.values(anim.transform || {})) bump(tracks)
  for (const tracks of Object.values(anim.paths || anim.path || {})) {
    if (Array.isArray(tracks)) bump(tracks)
    else for (const keys of Object.values(tracks)) bump(keys)
  }
  if (anim.deform) for (const skin of Object.values(anim.deform)) for (const slot of Object.values(skin)) for (const keys of Object.values(slot)) bump(keys)
  bump(anim.drawOrder)
  bump(anim.events)
  return Math.round(d * 10000) / 10000
}

function encVertices(att, version) {
  if (!att.bones) return (att.vertices || []).map((v) => round(v, 4))
  const bones = att.bones
  const weights = att.vertices || []
  const out = []
  let bi = 0, wi = 0
  while (bi < bones.length) {
    const n = bones[bi++]
    out.push(n)
    for (let k = 0; k < n; k++) {
      out.push(bones[bi++])
      out.push(round(weights[wi++], 4))
      out.push(round(weights[wi++], 4))
      out.push(round(weights[wi++], 5))
    }
  }
  void version
  return out
}

function encCurve(k, channels, version) {
  const c = k.curve
  if (c == null) return null
  if (c === 'stepped') return 'stepped'
  if (!Array.isArray(c)) return null
  if (typeof c[0] === 'number') {
    // 单条曲线（所有通道共用）：3.8 / 4.x 都接受扁平数组
    return c.map((v) => round(v, 4))
  }
  const arr = c.map((sub) => sub.map((v) => round(v, 4)))
  // 各通道曲线相同时，4.x 也允许写单条曲线（与 3.8 一致，文件更小）
  const allSame = arr.every((sub) => sub.length === arr[0].length && sub.every((v, i) => Math.abs(v - arr[0][i]) < 1e-9))
  if (allSame) return arr[0]
  if (version.startsWith('3.8')) return arr[0]
  return channels > 1 ? arr : arr[0]
}

function encodeKey(k, props, channels, version, out) {
  out.time = round(k.time || 0, 4)
  for (const p of props) {
    if (k[p] !== undefined) out[p] = typeof k[p] === 'number' ? round(k[p], 5) : k[p]
  }
  const c = encCurve(k, channels, version)
  if (c != null) out.curve = c
  return out
}

export function serializeDoc(doc, opts = {}) {
  const version = opts.version || '4.2.0'
  const out = {
    skeleton: {
      hash: doc.skeleton && doc.skeleton.hash ? doc.skeleton.hash : undefined,
      spine: version,
      x: undefined, y: undefined,
      width: doc.skeleton && doc.skeleton.width ? round(doc.skeleton.width, 2) : undefined,
      height: doc.skeleton && doc.skeleton.height ? round(doc.skeleton.height, 2) : undefined,
      fps: doc.skeleton && doc.skeleton.fps && doc.skeleton.fps !== 30 ? doc.skeleton.fps : undefined,
      images: doc.skeleton && doc.skeleton.images != null ? doc.skeleton.images : undefined,
      audio: doc.skeleton && doc.skeleton.audio != null ? doc.skeleton.audio : undefined,
    },
    bones: [],
    slots: [],
    ik: [],
    transform: [],
    path: [],
    skins: [],
    events: {},
    animations: {},
  }
  for (const k of Object.keys(out.skeleton)) if (out.skeleton[k] === undefined) delete out.skeleton[k]

  for (const b of doc.bones || []) {
    const o = { name: b.name }
    if (b.parent) o.parent = b.parent
    if (b.length) o.length = round(b.length, 4)
    if (b.x) o.x = round(b.x, 4)
    if (b.y) o.y = round(b.y, 4)
    if (b.rotation) o.rotation = round(b.rotation, 4)
    if (b.scaleX != null && b.scaleX !== 1) o.scaleX = round(b.scaleX, 4)
    if (b.scaleY != null && b.scaleY !== 1) o.scaleY = round(b.scaleY, 4)
    if (b.shearX) o.shearX = round(b.shearX, 4)
    if (b.shearY) o.shearY = round(b.shearY, 4)
    if (b.transform && b.transform !== 'normal') o.transform = transformToSpine(b.transform)
    if (b.skin) o.skin = true
    if (b.color) o.color = b.color
    out.bones.push(o)
  }
  for (const s of doc.slots || []) {
    const o = { name: s.name, bone: s.bone }
    if (s.attachment) o.attachment = s.attachment
    if (s.color && s.color.toLowerCase() !== 'ffffffff') o.color = s.color
    if (s.dark) o.dark = s.dark
    if (s.blend && s.blend !== 'normal') o.blend = s.blend
    out.slots.push(o)
  }
  for (const c of doc.ik || []) {
    const o = { name: c.name, bones: c.bones, target: c.target }
    if (c.order != null) o.order = c.order
    if (c.mix != null && c.mix !== 1) o.mix = round(c.mix, 4)
    if (c.softness) o.softness = round(c.softness, 4)
    if (c.bendPositive === false) o.bendPositive = false
    if (c.compress) o.compress = true
    if (c.stretch) o.stretch = true
    if (c.uniform) o.uniform = true
    if (c.skin) o.skin = true
    out.ik.push(o)
  }
  for (const c of doc.transform || []) {
    const o = { name: c.name, bones: c.bones, target: c.target }
    if (c.order != null) o.order = c.order
    if (c.local) o.local = true
    if (c.relative) o.relative = true
    for (const [src, dst] of [['rotation', 'rotation'], ['x', 'x'], ['y', 'y'], ['scaleX', 'scaleX'], ['scaleY', 'scaleY'], ['shearY', 'shearY']]) {
      if (c[src]) o[dst] = round(c[src], 4)
    }
    if (c.rotateMix != null && c.rotateMix !== 1) o.rotateMix = round(c.rotateMix, 4)
    if (c.translateMix != null && c.translateMix !== 1) o.translateMix = round(c.translateMix, 4)
    if (c.scaleMix != null && c.scaleMix !== 1) o.scaleMix = round(c.scaleMix, 4)
    if (c.shearMix != null && c.shearMix !== 1) o.shearMix = round(c.shearMix, 4)
    if (c.skin) o.skin = true
    out.transform.push(o)
  }
  for (const c of doc.path || []) {
    const o = { name: c.name, bones: c.bones, target: c.target }
    if (c.order != null) o.order = c.order
    if (c.positionMode && c.positionMode !== 'percent') o.positionMode = c.positionMode
    if (c.spacingMode && c.spacingMode !== 'length') o.spacingMode = c.spacingMode
    if (c.rotateMode && c.rotateMode !== 'tangent') o.rotateMode = c.rotateMode
    if (c.rotation) o.rotation = round(c.rotation, 4)
    if (c.position) o.position = round(c.position, 4)
    if (c.spacing) o.spacing = round(c.spacing, 4)
    if (c.rotateMix != null && c.rotateMix !== 1) o.rotateMix = round(c.rotateMix, 4)
    if (c.translateMix != null && c.translateMix !== 1) o.translateMix = round(c.translateMix, 4)
    if (c.skin) o.skin = true
    out.path.push(o)
  }

  for (const skin of doc.skins || []) {
    const so = { name: skin.name, attachments: {} }
    if (skin.bones) so.bones = skin.bones
    if (skin.ik) so.ik = skin.ik
    for (const [slotName, atts] of Object.entries(skin.attachments || {})) {
      const m = {}
      for (const [name, at] of Object.entries(atts)) {
        const e = encodeAttachment(at, name)
        if (e) m[name] = e
      }
      if (Object.keys(m).length) so.attachments[slotName] = m
    }
    out.skins.push(so)
  }
  for (const [name, def] of Object.entries(doc.events || {})) {
    const o = {}
    if (def.int) o.int = def.int
    if (def.float) o.float = def.float
    if (def.string) o.string = def.string
    if (def.audio) o.audio = def.audio
    if (def.volume != null && def.volume !== 1) o.volume = def.volume
    if (def.balance) o.balance = def.balance
    out.events[name] = o
  }

  for (const [name, anim] of Object.entries(doc.animations || {})) {
    out.animations[name] = encodeAnimation(anim, version)
  }
  // 清理空数组
  for (const k of ['ik', 'transform', 'path']) if (!out[k].length) delete out[k]
  return out
}

function transformToSpine(t) {
  switch (t) {
    case 'onlytranslation': return 'onlyTranslation'
    case 'norotationorreflection': return 'noRotationOrReflection'
    case 'noscale': return 'noScale'
    case 'noscaleorreflection': return 'noScaleOrReflection'
    default: return 'normal'
  }
}

function encodeAttachment(at, name) {
  const type = at.type || 'region'
  const o = {}
  if (type !== 'region') o.type = type === 'linkedmesh' ? 'linkedmesh' : type
  if (at.parent && type === 'linkedmesh') {
    o.parent = at.parent
    if (at.skin) o.skin = at.skin
    if (at.deform === false) o.deform = false
    if (at.path) o.path = at.path
    return o
  }
  if (at.path && at.path !== name) o.path = at.path
  if (type === 'region') {
    if (at.x) o.x = round(at.x, 4)
    if (at.y) o.y = round(at.y, 4)
    if (at.rotation) o.rotation = round(at.rotation, 4)
    if (at.scaleX != null && at.scaleX !== 1) o.scaleX = round(at.scaleX, 4)
    if (at.scaleY != null && at.scaleY !== 1) o.scaleY = round(at.scaleY, 4)
    o.width = round(at.width || 0, 4)
    o.height = round(at.height || 0, 4)
    if (at.color && at.color.toLowerCase() !== 'ffffffff') o.color = at.color
  } else if (type === 'mesh') {
    o.uvs = (at.uvs || []).map((v) => round(v, 5))
    o.triangles = at.triangles || []
    o.vertices = encVertices(at, '4.2.0')
    if (at.hull) o.hull = at.hull
    if (at.dstRegion) o.dstRegion = at.dstRegion
    if (at.dstFrame != null) o.dstFrame = at.dstFrame
    if (at.dstFrameBox) o.dstFrameBox = { x: at.dstFrameBox.x, y: at.dstFrameBox.y, w: at.dstFrameBox.w, h: at.dstFrameBox.h }
    if (at.dstExportRect) o.dstExportRect = { x: at.dstExportRect.x, y: at.dstExportRect.y, w: at.dstExportRect.w, h: at.dstExportRect.h }
    o.edges = at.edges && at.edges.length ? at.edges : undefined
    // width/height 是「非必要数据」，原文件没有就不写
    if (at.width > 0) o.width = round(at.width, 4)
    if (at.height > 0) o.height = round(at.height, 4)
    if (at.color && at.color.toLowerCase() !== 'ffffffff') o.color = at.color
  } else if (type === 'boundingbox') {
    o.vertexCount = at.vertexCount || (at.vertices || []).length / 2
    o.vertices = (at.vertices || []).map((v) => round(v, 4))
    if (at.color) o.color = at.color
  } else if (type === 'path') {
    if (at.closed != null) o.closed = !!at.closed
    if (at.constantSpeed != null) o.constantSpeed = at.constantSpeed !== false
    o.vertexCount = at.vertexCount || (at.vertices || []).length / 2
    o.vertices = (at.vertices || []).map((v) => round(v, 4))
    o.lengths = (at.lengths || []).map((v) => round(v, 4))
    if (at.color) o.color = at.color
  } else if (type === 'point') {
    if (at.x) o.x = round(at.x, 4)
    if (at.y) o.y = round(at.y, 4)
    if (at.rotation) o.rotation = round(at.rotation, 4)
    if (at.color) o.color = at.color
  } else if (type === 'clipping') {
    if (at.end) o.end = at.end
    o.vertexCount = at.vertexCount || (at.vertices || []).length / 2
    o.vertices = (at.vertices || []).map((v) => round(v, 4))
    if (at.color) o.color = at.color
  }
  return o
}

function encodeAnimation(anim, version) {
  const o = {}
  if (anim.bones && Object.keys(anim.bones).length) {
    o.bones = {}
    for (const [boneName, tracks] of Object.entries(anim.bones)) {
      const t = {}
      for (const [trackName, keys] of Object.entries(tracks)) {
        if (!keys || !keys.length) continue
        if (trackName === 'rotate') t.rotate = keys.map((k) => encodeKey(k, ['angle'], 1, version, {}))
        else if (trackName === 'translate') t.translate = keys.map((k) => encodeKey(k, ['x', 'y'], 2, version, {}))
        else if (trackName === 'scale') t.scale = keys.map((k) => encodeKey(k, ['x', 'y'], 2, version, {}))
        else if (trackName === 'shear') t.shear = keys.map((k) => encodeKey(k, ['x', 'y'], 2, version, {}))
      }
      if (Object.keys(t).length) o.bones[boneName] = t
    }
    if (!Object.keys(o.bones).length) delete o.bones
  }
  if (anim.slots && Object.keys(anim.slots).length) {
    o.slots = {}
    for (const [slotName, tracks] of Object.entries(anim.slots)) {
      const t = {}
      if (tracks.attachment && tracks.attachment.length) {
        t.attachment = tracks.attachment.map((k) => {
          const e = { time: round(k.time || 0, 4) }
          if (k.name != null) e.name = k.name
          if (k.curve != null) e.curve = k.curve
          return e
        })
      }
      if (tracks.color && tracks.color.length) t.color = tracks.color.map((k) => encodeKey(k, ['color'], 1, version, {}))
      if (tracks.twoColor && tracks.twoColor.length) {
        t.twoColor = tracks.twoColor.map((k) => encodeKey(k, ['light', 'dark'], 1, version, {}))
      }
      if (Object.keys(t).length) o.slots[slotName] = t
    }
    if (!Object.keys(o.slots).length) delete o.slots
  }
  if (anim.ik && Object.keys(anim.ik).length) {
    o.ik = {}
    for (const [name, keys] of Object.entries(anim.ik)) {
      if (!keys || !keys.length) continue
      o.ik[name] = keys.map((k) => encodeKey(k, ['mix', 'softness', 'bendPositive', 'compress', 'stretch'], 1, version, {}))
    }
  }
  if (anim.transform && Object.keys(anim.transform).length) {
    o.transform = {}
    for (const [name, keys] of Object.entries(anim.transform)) {
      if (!keys || !keys.length) continue
      o.transform[name] = keys.map((k) => encodeKey(k, ['rotateMix', 'translateMix', 'scaleMix', 'shearMix'], 4, version, {}))
    }
  }
  const pathTracks = anim.paths || anim.path
  if (pathTracks && Object.keys(pathTracks).length) {
    o.paths = {}
    for (const [name, tracks] of Object.entries(pathTracks)) {
      const t = {}
      if (Array.isArray(tracks)) t.position = tracks.map((k) => encodeKey(k, ['position'], 1, version, {}))
      else {
        if (tracks.position) t.position = tracks.position.map((k) => encodeKey(k, ['position'], 1, version, {}))
        if (tracks.spacing) t.spacing = tracks.spacing.map((k) => encodeKey(k, ['spacing'], 1, version, {}))
        if (tracks.mix) t.mix = tracks.mix.map((k) => encodeKey(k, ['rotateMix', 'translateMix'], 2, version, {}))
      }
      if (Object.keys(t).length) o.paths[name] = t
    }
    if (!Object.keys(o.paths).length) delete o.paths
  }
  if (anim.deform && Object.keys(anim.deform).length) {
    o.deform = {}
    for (const [skinName, slots] of Object.entries(anim.deform)) {
      const so = {}
      for (const [slotName, atts] of Object.entries(slots)) {
        const ao = {}
        for (const [attName, keys] of Object.entries(atts)) {
          ao[attName] = keys.map((k) => {
            const e = { time: round(k.time || 0, 4) }
            if (k.vertices) e.vertices = k.vertices.map((v) => round(v, 4))
            if (k.offset) e.offset = k.offset
            if (k.curve != null) e.curve = encCurve(k, 1, version)
            return e
          })
        }
        if (Object.keys(ao).length) so[slotName] = ao
      }
      if (Object.keys(so).length) o.deform[skinName] = so
    }
  }
  if (anim.drawOrder && anim.drawOrder.length) {
    o.drawOrder = anim.drawOrder.map((k) => {
      const e = { time: round(k.time || 0, 4) }
      if (k.offsets) e.offsets = k.offsets.map((x) => ({ slot: x.slot, offset: x.offset }))
      return e
    })
  }
  if (anim.events && anim.events.length) {
    o.events = anim.events.map((k) => {
      const e = { time: round(k.time || 0, 4), name: k.name }
      if (k.int) e.int = k.int
      if (k.float) e.float = k.float
      if (k.string) e.string = k.string
      if (k.volume != null && k.volume !== 1) e.volume = k.volume
      if (k.balance) e.balance = k.balance
      return e
    })
  }
  return o
}

/** 统计文档信息 */
export function docStats(doc) {
  let attachments = 0
  for (const s of doc.skins || []) for (const a of Object.values(s.attachments || {})) attachments += Object.keys(a).length
  return {
    bones: (doc.bones || []).length,
    slots: (doc.slots || []).length,
    skins: (doc.skins || []).length,
    attachments,
    animations: Object.keys(doc.animations || {}).length,
  }
}

export function cloneDoc(doc) { return deepClone(doc) }
