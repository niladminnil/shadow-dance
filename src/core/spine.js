// 骨匠 OSSA — Spine JSON 读写（3.8 / 4.x）
// 内部文档 = Spine JSON 的超集：加权网格的顶点被解码为 {bones:[...], vertices:[x,y,w,...]}
import { deepClone } from './math.js'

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

  if (/^4\.3(?:\.|$)/.test(version) && !doc.__editor?.version) readSpine43(doc)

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
    if (b.inherit || b.transform) b.transform = String(b.inherit || b.transform).toLowerCase()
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
        atts[name] = normalizeAttachment(atts[name], name)
      }
    }
  }

  // The 4.x wire format stores value handles in timeline units. Native projects
  // and binary imports may already contain the editor's normalized curves.
  const modern = /^4\.[0123](?:\.|$)/.test(version) && !doc.__editor?.version
  for (const anim of Object.values(doc.animations)) normalizeAnimation(anim, modern, version)
  doc.__editor ||= { version: 1 }
  doc.skeleton.spine = doc.skeleton.spine || version
  return doc
}

// 4.3 的约束列表按执行顺序组织。编辑器仍分类型保存，保留原始全局顺序。
function readSpine43(doc) {
  const unsupported = detail => {
    const error = new Error('Spine 4.3 JSON 暂不支持 ' + detail + '，请用 Spine 导出为兼容版本或先烘焙相关轨道')
    error.code = 'UNSUPPORTED_SPINE_FEATURE'
    throw error
  }
  const groups = { ik: [], path: [], physics: [], transform: [], slider: [] }
  for (const [order, constraint] of (doc.constraints || []).entries()) {
    const { type, ...item } = constraint
    if (!Object.hasOwn(groups, type)) unsupported('约束 ' + type + ' / ' + item.name)
    item.order = order
    if (type === 'path') {
      item.target = item.slot
      delete item.slot
    } else if (type === 'slider') {
      if (!item.animation || !Object.hasOwn(doc.animations,item.animation)) unsupported('slider '+item.name+' 缺少引用动作 '+item.animation)
    } else if (type === 'transform') {
      if (!item.source || !item.properties) unsupported('transform '+item.name+' 缺少源骨骼或属性映射')
      item.target = item.source
      delete item.source
      const mapped=new Set(Object.values(item.properties).flatMap(p=>Object.keys(p?.to || {})))
      if (!mapped.has('x')) item.mixY ??= 0
      if (!mapped.has('scaleX')) item.mixScaleY ??= 0
    } else if (type === 'ik') {
      const mode = (item.scaleY || 'none').toLowerCase()
      if (!['none','uniform','volume'].includes(mode)) unsupported(item.name + ' 的 IK scaleY=' + mode)
      item.uniform = mode === 'uniform'
      if (mode === 'volume') item.scaleY = mode
      else delete item.scaleY
    } else {
      if (item.scaleY) {
        item.scaleY = item.scaleY.toLowerCase()
        if (!['none','uniform','volume'].includes(item.scaleY)) unsupported(item.name + ' 的物理 scaleY')
      }
      item.inertia ??= .5
      item.damping ??= .85
    }
    groups[type].push(item)
  }
  if (doc.constraints) {
    Object.assign(doc, groups)
    delete doc.constraints
  }
  for (const skin of doc.skins || []) {
    for (const [slot, attachments] of Object.entries(skin.attachments || {})) for (const item of Object.values(attachments)) {
      if (!item.source || !['mesh','linkedmesh'].includes(item.type)) continue
      item.parent = item.source
      delete item.source
      if (item.slot === slot) delete item.slot
    }
  }
}

function defineEntry(record, name, value) {
  Object.defineProperty(record, name, { value, writable: true, enumerable: true, configurable: true })
  return value
}

function normalizeSkins(doc) {
  const out = []
  const push = (name, data) => {
    if (!data) return
    const skin = { name: name || 'default', attachments: {} }
    if (data.color && data.attachments) skin.color = data.color
    const membership = ['bones', 'ik', 'transform', 'path', 'physics','slider']
    const atts = data.attachments || data
    for (const key of membership) {
      if (Array.isArray(data[key])) skin[key] = data[key]
    }
    for (const slotName of Object.keys(atts)) {
      if (atts === data && (membership.includes(slotName) || slotName === 'name')) continue
      const slotAtts = atts[slotName]
      if (!slotAtts || typeof slotAtts !== 'object') continue
      defineEntry(skin.attachments, slotName, slotAtts)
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

function decodeWeightedVertices(att, count) {
  const vertices = att.vertices || []
  if (att.bones || !count || vertices.length === count * 2) return
  const bones = [], weights = []
  for (let index = 0, v = 0; v < count; v++) {
    const declared = vertices[index++]
    const available = Math.max(0, Math.floor((vertices.length - index) / 4))
    const influences = Number.isInteger(declared) && declared > 0 ? Math.min(declared, available) : 0
    const countIndex = bones.length
    bones.push(0)
    for (let i = 0; i < influences; i++) {
      const bone = vertices[index++], x = vertices[index++], y = vertices[index++], weight = vertices[index++]
      if (!Number.isInteger(bone) || ![x, y, weight].every(Number.isFinite)) continue
      bones[countIndex]++
      bones.push(bone)
      weights.push(x, y, weight)
    }
  }
  att.bones = bones
  att.vertices = weights
}

function normalizeAttachment(att, name) {
  att ||= {}
  att.type ||= 'region'
  if (att.name && att.name !== name) {
    // Spine uses a different display name as the default atlas path.
    att.path ||= att.name
    delete att.name
  }
  if (att.type === 'mesh' || att.type === 'linkedmesh') {
    if (att.parent) { att.type = 'linkedmesh'; return att }
    att.uvs ||= []
    decodeWeightedVertices(att, att.uvs.length / 2)
    att.hull ??= 0
    att.triangles ||= []
  } else if (['boundingbox', 'path', 'clipping'].includes(att.type)) {
    att.vertexCount ||= (att.vertices || []).length / 2
    decodeWeightedVertices(att, att.vertexCount)
  } else if (att.type === 'region') {
    att.width ||= 0
    att.height ||= 0
  }
  return att
}

const boneChannels = {
  rotate: ['angle'],
  translate: ['x', 'y'], translatex: ['value'], translatey: ['value'],
  scale: ['x', 'y'], scalex: ['value'], scaley: ['value'],
  shear: ['x', 'y'], shearx: ['value'], sheary: ['value'],
}
const slotChannels = { rgba: 4, rgb: 3, rgba2: 7, rgb2: 6, alpha: 1 }
const mixFields = ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY']

function orderKeys(keys) {
  if (!Array.isArray(keys)) return
  for (const key of keys) {
    if (typeof key.curve === 'number') {
      key.curve = [key.curve, key.c2 ?? 0, key.c3 ?? 1, key.c4 ?? 1]
      delete key.c2
      delete key.c3
      delete key.c4
    }
    key.time ??= 0
  }
  keys.sort((a, b) => a.time - b.time)
}

function readAbsoluteCurves(keys, channels) {
  if (!Array.isArray(keys)) return
  for (const key of keys) {
    const curve = key.curve
    if (!key.curveAbsolute && Array.isArray(curve) && typeof curve[0] === 'number' &&
        curve.length >= 4 * channels) {
      key.curveAbsolute = Array.from({ length: channels }, (_, channel) => curve.slice(channel * 4, channel * 4 + 4))
      delete key.curve
    }
  }
}

function normalizeAnimation(anim, modern, version) {
  if (anim.path && !anim.paths) { anim.paths = anim.path; delete anim.path }
  if (anim.draworder && !anim.drawOrder) { anim.drawOrder = anim.draworder; delete anim.draworder }

  for (const tracks of Object.values(anim.bones || {})) {
    for (const [original, keys] of Object.entries(tracks)) {
      if (!Array.isArray(keys)) continue
      const kind = original.toLowerCase()
      if (kind !== original && boneChannels[kind] && !tracks[kind]) {
        tracks[kind] = keys
        delete tracks[original]
      }
      if (modern && boneChannels[kind]) {
        // Shadow Dance previously generated 4.2.0 JSON using 3.8's rotate field
        // and normalized curve format; keep those already-exported files usable.
        const legacy = kind === 'rotate' && keys.some((key) => key.angle != null)
        if (!legacy) readAbsoluteCurves(keys, boneChannels[kind].length)
      }
      if (kind === 'rotate') for (const key of keys) key.angle ??= key.value ?? 0
      orderKeys(keys)
    }
  }
  for (const tracks of Object.values(anim.slots || {})) {
    for (const [kind, keys] of Object.entries(tracks)) {
      if (modern && slotChannels[kind]) readAbsoluteCurves(keys, slotChannels[kind])
      orderKeys(keys)
    }
    if (tracks.rgba && !tracks.color) { tracks.color = tracks.rgba; delete tracks.rgba }
    if (tracks.rgba2 && !tracks.twoColor) { tracks.twoColor = tracks.rgba2; delete tracks.rgba2 }
  }
  for (const keys of Object.values(anim.ik || {})) {
    if (modern) readAbsoluteCurves(keys, 2)
    orderKeys(keys)
  }
  for (const keys of Object.values(anim.transform || {})) {
    if (modern) readAbsoluteCurves(keys, mixFields.length)
    orderKeys(keys)
  }
  for (const tracks of Object.values(anim.paths || {})) {
    if (Array.isArray(tracks)) orderKeys(tracks)
    else for (const [kind, keys] of Object.entries(tracks)) {
      if (modern) readAbsoluteCurves(keys, kind === 'mix' ? 3 : 1)
      orderKeys(keys)
    }
  }
  for (const tracks of Object.values(anim.physics || {})) {
    for (const [kind, keys] of Object.entries(tracks)) {
      if (modern && kind !== 'reset') readAbsoluteCurves(keys, 1)
      orderKeys(keys)
    }
  }

  // 对外 4.x 的 FFD 横轴是动画时间，纵轴是变形进度。内部只维护一份归一化轨道。
  const wireDeforms = new Set()
  for (const [skinName, slots] of Object.entries(anim.attachments || {})) {
    for (const [slotName, attachments] of Object.entries(slots)) {
      for (const [name, tracks] of Object.entries(attachments)) {
        if (Array.isArray(tracks.deform)) {
          wireDeforms.add(tracks.deform)
          const skins = anim.deform ||= {}
          const slotMap = Object.hasOwn(skins, skinName) ? skins[skinName] : defineEntry(skins, skinName, {})
          const attachmentMap = Object.hasOwn(slotMap, slotName) ? slotMap[slotName] : defineEntry(slotMap, slotName, {})
          if (!Object.hasOwn(attachmentMap, name)) defineEntry(attachmentMap, name, tracks.deform)
          delete tracks.deform
        }
        if (Array.isArray(tracks.sequence)) {
          orderKeys(tracks.sequence)
          let delay = 0
          for (const key of tracks.sequence) {
            key.delay ??= delay
            delay = key.delay
          }
        }
      }
    }
  }
  if (anim.deform) {
    for (const skin of Object.values(anim.deform)) {
      for (const slot of Object.values(skin)) {
        for (const keys of Object.values(slot)) {
          orderKeys(keys)
          if (!modern || !(wireDeforms.has(keys) || /^4\.0(?:\.|$)/.test(version))) continue
          for (let i = 0; i + 1 < keys.length; i++) {
            const k = keys[i], span = keys[i + 1].time - k.time
            if (!(span > 0 && Array.isArray(k.curve) && typeof k.curve[0] === 'number')) continue
            const [x1, y1, x2, y2] = k.curve
            k.curve = [(x1 - k.time) / span, y1, (x2 - k.time) / span, y2]
          }
        }
      }
    }
  }
  for (const tracks of Object.values(anim.slider || {})) for (const keys of Object.values(tracks)) {
    if (modern) readAbsoluteCurves(keys,1)
    if (Array.isArray(keys)) for (const key of keys) key.value ??= 1
    orderKeys(keys)
  }
  for (const folder of anim.drawOrderFolder || []) orderKeys(folder.keys)
  orderKeys(anim.drawOrder)
  orderKeys(anim.events)
}

// ------------------------------------------------------------------ 导出
export function animationDuration(anim, exact = false) {
  const native = anim.dst
  let d = native?.fps > 0 && Array.isArray(native.frames) ? native.frames.length / native.fps : 0
  const bump = (keys) => { if (Array.isArray(keys)) for (const k of keys) d = Math.max(d, k.time || 0) }
  for (const tracks of Object.values(anim.bones || {})) for (const keys of Object.values(tracks)) bump(keys)
  for (const tracks of Object.values(anim.slots || {})) for (const keys of Object.values(tracks)) bump(keys)
  for (const tracks of Object.values(anim.ik || {})) bump(tracks)
  for (const tracks of Object.values(anim.transform || {})) bump(tracks)
  for (const tracks of Object.values(anim.paths || anim.path || {})) {
    if (Array.isArray(tracks)) bump(tracks)
    else for (const keys of Object.values(tracks)) bump(keys)
  }
  if (anim.deform) for (const skin of Object.values(anim.deform)) for (const slot of Object.values(skin)) for (const keys of Object.values(slot)) bump(keys)
  for (const tracks of Object.values(anim.physics || {})) for (const keys of Object.values(tracks)) bump(keys)
  for (const tracks of Object.values(anim.slider || {})) for (const keys of Object.values(tracks)) bump(keys)
  for (const folder of anim.drawOrderFolder || []) bump(folder.keys)
  if (anim.attachments) {
    for (const skin of Object.values(anim.attachments)) for (const slot of Object.values(skin)) {
      for (const tracks of Object.values(slot)) bump(tracks.sequence)
    }
  }
  for (const keys of Object.values(anim.studioInputs || {})) bump(keys)
  if (Number.isFinite(anim.duration)) d = Math.max(d, anim.duration)
  bump(anim.drawOrder)
  bump(anim.events)
  // Display time is rounded. Native players must still visit the final sub-frame key.
  return exact === true ? d : Math.round(d * 10000) / 10000
}

export { serializeDoc, spineExportReport } from './spine-write.js'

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
