// Spine 4.x wire data is big-endian. Decode it into the editor's document model
// without a texture loader, so the same path works for drag/drop and headless IO.
import { readModernAnimation } from './skel4-animation.js'

const versions = /^4\.(\d+)(?:\.\d+(?:[-.][a-z0-9]+)*)?$/i
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const inherits = ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection']
const blends = ['normal', 'additive', 'multiply', 'screen']
const positionModes = ['fixed', 'percent']
const spacingModes = ['length', 'fixed', 'percent', 'proportional']
const rotationModes = ['tangent', 'chain', 'chainScale']
const attachmentTypes = ['region', 'boundingbox', 'mesh', 'linkedmesh', 'path', 'point', 'clipping']

class BinaryReader {
  constructor(bytes) {
    this.b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    this.view = new DataView(this.b.buffer, this.b.byteOffset, this.b.byteLength)
    this.i = 0
    this.strings = []
  }

  fail(detail) {
    const error = new Error('Spine binary at byte ' + this.i + ': ' + detail)
    error.code = 'INVALID_SPINE_BINARY'
    throw error
  }

  take(n) {
    const offset = this.i
    if (!Number.isSafeInteger(n) || n < 0 || offset + n > this.b.length) this.fail('unexpected end of data')
    this.i += n
    return offset
  }

  byte() { return this.view.getInt8(this.take(1)) }
  ubyte() { return this.b[this.take(1)] }
  short() { return this.view.getUint16(this.take(2)) }
  int32() { return this.view.getInt32(this.take(4)) }
  float() {
    const value = this.view.getFloat32(this.take(4))
    if (!Number.isFinite(value)) this.fail('invalid floating-point value')
    return value
  }

  bool() { return this.ubyte() !== 0 }

  int() {
    let value = 0
    for (let shift = 0; shift <= 28; shift += 7) {
      const byte = this.ubyte()
      if (shift === 28 && byte > 15) this.fail('invalid variable-length integer')
      value += (byte & 127) * 2 ** shift
      if (byte < 128) return value
    }
    return value
  }

  signedInt() {
    const value = this.int()
    return (value >>> 1) ^ -(value & 1)
  }

  count(label, max = 1_000_000) {
    const count = this.int()
    if (count > max || count > this.b.length - this.i) this.fail('invalid ' + label + ' count (' + count + ')')
    return count
  }

  string(limit = 1_000_000) {
    const count = this.int()
    if (!count) return null
    const length = count - 1
    if (length > limit) this.fail('string too long')
    const start = this.take(length)
    const bytes = this.b.subarray(start, start + length)
    try { return utf8.decode(bytes) } catch {
      // Older exporters can encode a supplementary character as its two
      // UTF-16 code units rather than a single four-byte UTF-8 character.
      let result = ''
      let previous = 0
      try {
        for (let i = 0; i + 2 < bytes.length; i++) {
          if (bytes[i] !== 0xed || bytes[i + 1] < 0xa0 || bytes[i + 1] >= 0xc0 || (bytes[i + 2] & 0xc0) !== 0x80) continue
          result += utf8.decode(bytes.subarray(previous, i))
          result += String.fromCharCode(0xd000 | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f))
          i += 2
          previous = i + 1
        }
        return result + utf8.decode(bytes.subarray(previous))
      } catch { this.fail('invalid UTF-8 string') }
    }
  }

  stringRef() {
    const index = this.int()
    if (index > this.strings.length) this.fail('invalid string reference ' + index)
    return index === 0 ? null : this.strings[index - 1]
  }

  floats(n, scale = 1) {
    if (!Number.isSafeInteger(n) || n < 0 || n * 4 > this.b.length - this.i) this.fail('invalid float array length')
    return Array.from({ length: n }, () => this.float() * scale)
  }
}

const color = (value, bytes = 4) => (value >>> 0).toString(16).padStart(bytes * 2, '0').slice(-bytes * 2)

function indexIn(reader, collection, label) {
  const index = reader.int()
  if (index >= collection.length) reader.fail('invalid ' + label + ' index ' + index)
  return index
}

const getName = (reader, collection, label) => collection[indexIn(reader, collection, label)].name

function requiredName(reader, value, label) {
  if (!value) reader.fail('empty ' + label + ' name')
  return value
}

function enumAt(reader, table, index, label) {
  const value = table[index]
  if (value === undefined) reader.fail('unknown ' + label + ' ' + index)
  return value
}

function readList(reader, count, readEntry) {
  const items = []
  for (let index = 0; index < count; index++) items.push(readEntry(index, items))
  return items
}

function readFields(reader, keys, scale = 1, scaled = []) {
  const result = {}
  for (const key of keys) result[key] = reader.float() * (scaled.includes(key) ? scale : 1)
  return result
}

function readOptionalFields(reader, keys, flags, scale = 1, scaled = []) {
  const result = {}
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    if (key) result[key] = (flags & (1 << i)) ? reader.float() * (scaled.includes(key) ? scale : 1) : 0
  }
  return result
}

function putNamed(reader, dictionary, name, value) {
  if (Object.hasOwn(dictionary, name)) reader.fail('duplicate name ' + name)
  Object.defineProperty(dictionary, name, { value, enumerable: true, configurable: true, writable: true })
}

export function readSkel4Version(bytes) {
  try {
    const reader = new BinaryReader(bytes)
    reader.take(8)
    const version = reader.string(64)
    return version && versions.test(version) ? version : null
  } catch { return null }
}

function decodeHeader(reader, scale) {
  const low = reader.int32()
  const high = reader.int32()
  const version = reader.string(64)
  const match = version && versions.exec(version)
  const minor = match ? Number(match[1]) : -1
  if (minor < 0 || minor > 3) {
    const error = new Error('Unsupported Spine binary version ' + (version || '(missing)') + '. Supported: 4.0, 4.1, 4.2, 4.3.')
    error.code = 'UNSUPPORTED_SPINE_VERSION'
    throw error
  }
  const skeleton = { spine: version, hash: low || high ? color(high) + color(low) : '' }
  Object.assign(skeleton, readFields(reader, ['x', 'y', 'width', 'height'], scale, ['x', 'y', 'width', 'height']))
  if (minor >= 2) skeleton.referenceScale = reader.float() * scale
  const nonessential = reader.bool()
  if (nonessential) {
    skeleton.fps = reader.float()
    skeleton.images = reader.string()
    skeleton.audio = reader.string()
  }
  reader.strings = readList(reader, reader.count('string table'), () => reader.string())
  return { skeleton, minor, nonessential }
}

function decodeBones(reader, { scale, minor, nonessential }) {
  const channels = ['rotation', 'x', 'y', 'scaleX', 'scaleY', 'shearX', 'shearY', 'length']
  const count = reader.count('bone', 50_000)
  if (count === 0) reader.fail('missing root bone')
  return readList(reader, count, (index, bones) => {
    const name = requiredName(reader, reader.string(), 'bone')
    const parent = index === 0 ? null : getName(reader, bones, 'parent bone')
    const bone = { name, ...readFields(reader, minor === 3 ? channels.slice(0,-1) : channels, scale, ['x', 'y', 'length']) }
    if (parent !== null) bone.parent = parent
    const inherit = enumAt(reader, inherits, minor >= 2 ? reader.ubyte() : reader.int(), 'bone inheritance mode')
    if (minor === 3) bone.length = reader.float() * scale
    if (inherit !== 'normal') bone[minor >= 2 ? 'inherit' : 'transform'] = inherit
    if (reader.bool()) bone.skin = true
    if (nonessential) {
      bone.color = color(reader.int32())
      if (minor >= 2) {
        const icon = reader.string()
        if (icon != null) bone.icon = icon
        if (minor === 3) Object.assign(bone, readFields(reader, ['iconSize','iconRotation']))
        bone.visible = reader.bool()
      }
    }
    return bone
  })
}

function decodeSlots(reader, bones, { minor, nonessential }) {
  return readList(reader, reader.count('slot', 100_000), () => {
    const name = requiredName(reader, reader.string(), 'slot')
    const bone = getName(reader, bones, 'slot bone')
    const slot = { name, bone, color: color(reader.int32()) }
    const dark = reader.int32()
    if (dark !== -1) slot.dark = color(dark, 3)
    const attachment = reader.stringRef()
    if (attachment) slot.attachment = attachment
    const blend = enumAt(reader, blends, reader.int(), 'slot blend mode')
    if (blend !== 'normal') slot.blend = blend
    if (minor >= 2 && nonessential) slot.visible = reader.bool()
    return slot
  })
}

function decodeConstraint(reader, doc, { minor, scale, nonessential }, kind, joint) {
  const currentLayout = minor >= 2
  const separateSkin = !currentLayout || (kind === 'path' && !joint)
  const constraint = joint || { name: requiredName(reader, reader.string(), kind + ' constraint'), order: reader.int() }
  if (kind === 'slider') {
    const flags = reader.ubyte()
    Object.assign(constraint, { skin:!!(flags&1), loop:!!(flags&2), additive:!!(flags&4) })
    if (flags & 8) constraint[(flags&64) && nonessential ? 'max' : 'time'] = reader.float()
    constraint.mix = flags&16 ? (flags&32 ? reader.float() : 1) : 0
    if (flags & 64) {
      constraint.bone = getName(reader,doc.bones,'slider bone')
      constraint.local = !!(flags & 128)
      const from = reader.float()
      const [property,unit] = propertyUnit(reader,scale)
      Object.assign(constraint, {property, from:from*unit, to:reader.float(), scale:reader.float()/unit})
    }
    return constraint
  }
  if (separateSkin) constraint.skin = reader.bool()
  constraint.bones = readList(reader, reader.count(kind + ' constraint bones'), () => getName(reader, doc.bones, 'constrained bone'))
  constraint.target = kind === 'path' ? getName(reader, doc.slots, 'path slot') : getName(reader, doc.bones, 'constraint target')

  if (kind === 'ik') {
    if (currentLayout) {
      const flags = reader.ubyte()
      constraint.skin = Boolean(flags & 1)
      constraint.bendPositive = joint ? !(flags & 4) : !!(flags & 2)
      constraint.compress = !!(flags & (joint ? 8 : 4))
      constraint.stretch = !!(flags & (joint ? 16 : 8))
      const mode = joint && (flags&2) ? enumAt(reader,['none','uniform','volume'],reader.ubyte(),'scaleY') : 'none'
      if (mode === 'volume') constraint.scaleY = mode
      constraint.uniform = joint ? mode === 'uniform' : !!(flags & 16)
      constraint.mix = flags & 32 ? (flags & 64 ? reader.float() : 1) : 0
      constraint.softness = flags & 128 ? reader.float() * scale : 0
    } else {
      constraint.mix = reader.float()
      constraint.softness = reader.float() * scale
      constraint.bendPositive = reader.byte() > 0
      constraint.compress = reader.bool()
      constraint.stretch = reader.bool()
      constraint.uniform = reader.bool()
    }
    return constraint
  }

  if (kind === 'transform') {
    const offsets = ['rotation', 'x', 'y', 'scaleX', 'scaleY']
    const mixes = ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY']
    if (joint) {
      const flags = reader.ubyte()
      const properties = {}
      Object.assign(constraint,{properties,skin:!!(flags&1),localSource:!!(flags&2),localTarget:!!(flags&4),additive:!!(flags&8),clamp:!!(flags&16)})
      for (let i=0; i<flags>>>5; i++) {
        const [key,unit] = propertyUnit(reader,scale)
        const mapping = { offset:reader.float()*unit, to:{} }
        putNamed(reader,properties,key,mapping)
        const n = reader.ubyte()
        for (let j=0;j<n;j++) {
          const [dest,size] = propertyUnit(reader,scale)
          putNamed(reader,mapping.to,dest,{offset:reader.float()*size,max:reader.float()*size,scale:reader.float()*size/unit})
        }
      }
      Object.assign(constraint, readOptionalFields(reader, [...offsets,'shearY'], reader.ubyte(), scale, ['x','y']))
      Object.assign(constraint, readOptionalFields(reader, mixes, reader.ubyte()))
    } else if (currentLayout) {
      const flags = reader.ubyte()
      constraint.skin = Boolean(flags & 1)
      constraint.local = Boolean(flags & 2)
      constraint.relative = Boolean(flags & 4)
      Object.assign(constraint, readOptionalFields(reader, [null, null, null, ...offsets], flags, scale, ['x', 'y']))
      Object.assign(constraint, readOptionalFields(reader, ['shearY', ...mixes], reader.ubyte()))
    } else {
      constraint.local = reader.bool()
      constraint.relative = reader.bool()
      Object.assign(constraint, readFields(reader, [...offsets, 'shearY', ...mixes], scale, ['x', 'y']))
    }
    return constraint
  }

  const bits = currentLayout ? reader.ubyte() : 0
  if (joint) constraint.skin = !!(bits&1)
  const modes = joint ? bits >> 1 : bits
  constraint.positionMode = enumAt(reader, positionModes, currentLayout ? modes & 1 : reader.int(), 'path position mode')
  constraint.spacingMode = enumAt(reader, spacingModes, currentLayout ? (modes >> 1) & 3 : reader.int(), 'path spacing mode')
  constraint.rotateMode = enumAt(reader, rotationModes, currentLayout ? (modes >> 3) & 3 : reader.int(), 'path rotation mode')
  constraint.rotation = !currentLayout || (bits & 128) ? reader.float() : 0
  constraint.position = reader.float() * (constraint.positionMode === 'fixed' ? scale : 1)
  constraint.spacing = reader.float() * (['length', 'fixed'].includes(constraint.spacingMode) ? scale : 1)
  return Object.assign(constraint, readFields(reader, ['mixRotate', 'mixX', 'mixY']))
}

function propertyUnit(reader, scale) {
  const property = enumAt(reader,['rotate','x','y','scaleX','scaleY','shearY'],reader.ubyte(),'constraint property')
  return [property,property === 'x' || property === 'y' ? scale : 1]
}

function decodePhysics(reader, bones, scale, joint) {
  const {name,order} = joint || { name:requiredName(reader, reader.string(), 'physics constraint'),order:reader.int() }
  const bone = getName(reader, bones, 'physics bone')
  const flags = reader.ubyte()
  const body = readOptionalFields(reader, [null, 'x', 'y', 'rotate', 'scaleX', 'shearX'], flags)
  if (joint && body.scaleX < 0) {
    body.scaleY = body.scaleX < -2 ? 'volume' : 'uniform'
    body.scaleX = -body.scaleX - (body.scaleY === 'volume' ? 2 : 1)
  }
  body.skin = Boolean(flags & 1)
  body.limit = (flags & 64 ? reader.float() : 5000) * scale
  body.fps = reader.ubyte()
  Object.assign(body, readFields(reader, ['inertia', 'strength', 'damping']))
  const inverseMass = flags & 128 ? reader.float() : 1
  if (inverseMass !== 0) body.mass = 1 / inverseMass
  else body.massInverse = inverseMass
  Object.assign(body, readFields(reader, ['wind', 'gravity']))
  const global = reader.ubyte()
  const values = ['inertia', 'strength', 'damping', 'mass', 'wind', 'gravity', 'mix']
  values.forEach((field, i) => { if (global & (1 << i)) body[field + 'Global'] = true })
  body.mix = global & 128 ? reader.float() : 1
  return { name, order, bone, ...body }
}

function decodeSequence(reader) {
  const count = reader.int()
  const start = reader.int()
  const digits = reader.int()
  const setup = reader.int()
  if (count < 1 || count > 100_000 || digits > 20 || setup >= count) reader.fail('invalid texture sequence')
  return { count, start, digits, setup }
}

function decodeVertices(reader, count, weighted, { scale, bones, minor }) {
  if (!weighted) return { vertices: reader.floats(count * 2, scale) }
  const total = minor === 3 ? reader.int() : null
  const references = []
  const weights = []
  for (let vertex = 0; vertex < count; vertex++) {
    const influences = reader.count('vertex influences', bones.length)
    references.push(influences)
    for (let i = 0; i < influences; i++) {
      references.push(indexIn(reader, bones, 'vertex bone'))
      weights.push(reader.float() * scale, reader.float() * scale, reader.float())
    }
  }
  if (total != null && total !== references.length) reader.fail('weighted vertex index count mismatch')
  return { vertices: weights, bones: references }
}

function decorGeometry(reader, attachment, context, mesh = false) {
  const { minor, nonessential, scale } = context
  if (!nonessential) return
  if (mesh) {
    const count = reader.count('mesh edge')
    attachment.edges = readList(reader, count, () => minor >= 2 ? reader.int() : reader.short())
  }
  Object.assign(attachment, readFields(reader, ['width', 'height'], scale, ['width', 'height']))
}

function decodeAttachment(reader, key, slotName, context) {
  const { minor, nonessential, scale } = context
  const compact = minor >= 2
  const flags = compact ? reader.ubyte() : 0
  const name = (compact ? ((flags & 8) ? reader.stringRef() : null) : reader.stringRef()) || key
  const type = enumAt(reader, attachmentTypes, compact ? flags & 7 : reader.ubyte(), 'attachment type')
  const attachment = { type }
  if (name !== key) attachment.name = name

  if (type === 'region' || type === 'mesh' || type === 'linkedmesh') {
    attachment.path = (compact && !(flags & 16) ? null : reader.stringRef()) || name
    if (compact) {
      if (flags & 32) attachment.color = color(reader.int32())
      if (flags & 64) attachment.sequence = decodeSequence(reader)
    }
  }

  if (type === 'region') {
    attachment.rotation = !compact || (flags & 128) ? reader.float() : 0
    Object.assign(attachment, readFields(reader, ['x', 'y', 'scaleX', 'scaleY', 'width', 'height'], scale, ['x', 'y', 'width', 'height']))
    if (!compact) {
      attachment.color = color(reader.int32())
      if (minor === 1 && reader.bool()) attachment.sequence = decodeSequence(reader)
    }
    return attachment
  }

  if (type === 'linkedmesh') {
    if (!compact) attachment.color = color(reader.int32())
    if (minor === 3) {
      const sourceSlot = getName(reader,context.slots,'linked mesh source slot')
      if (sourceSlot !== slotName) attachment.slot = sourceSlot
    }
    const skin = compact ? reader.int() : reader.stringRef()
    const parent = requiredName(reader, reader.stringRef(), 'linked mesh parent')
    const timelines = compact ? Boolean(flags & 128) : reader.bool()
    if (minor === 1 && reader.bool()) attachment.sequence = decodeSequence(reader)
    Object.assign(attachment, { parent, deform: timelines, timelines })
    decorGeometry(reader, attachment, context)
    context.links.set(attachment, { skin, slotName:attachment.slot || slotName })
    return attachment
  }

  if (type === 'mesh') {
    if (!compact) attachment.color = color(reader.int32())
    if (compact) attachment.hull = reader.int()
    const count = reader.count('mesh vertex')
    if (compact) {
      Object.assign(attachment, decodeVertices(reader, count, (flags & 128) !== 0, context))
      attachment.uvs = reader.floats(count * 2)
    } else attachment.uvs = reader.floats(count * 2)
    const triangleIndices = compact ? (count * 2 - attachment.hull - 2) * 3 : reader.count('triangle index')
    if (triangleIndices < 0 || triangleIndices % 3 !== 0 || triangleIndices > reader.b.length - reader.i) {
      reader.fail('invalid mesh triangle count')
    }
    attachment.triangles = readList(reader, triangleIndices, () => {
      const index = compact ? reader.int() : reader.short()
      if (index >= count) reader.fail('triangle vertex index out of bounds')
      return index
    })
    if (!compact) {
      Object.assign(attachment, decodeVertices(reader, count, reader.bool(), context))
      attachment.hull = reader.int()
    }
    if (attachment.hull > count) reader.fail('invalid mesh hull')
    if (minor === 1 && reader.bool()) attachment.sequence = decodeSequence(reader)
    if (minor === 3) {
      const shared = reader.count('mesh timeline slots',context.slots.length)
      for (let i=0; i<shared; i++) indexIn(reader,context.slots,'mesh timeline slot')
    }
    decorGeometry(reader, attachment, context, true)
    return attachment
  }

  if (type === 'point') {
    Object.assign(attachment, readFields(reader, ['rotation', 'x', 'y'], scale, ['x', 'y']))
  } else {
    if (type === 'path') {
      attachment.closed = compact ? Boolean(flags & 16) : reader.bool()
      attachment.constantSpeed = compact ? Boolean(flags & 32) : reader.bool()
    }
    if (type === 'clipping') {
      attachment.end = getName(reader, context.slots, 'clipping end slot')
      if (minor === 3 && flags & 32) attachment.convex = true
      if (minor === 3 && flags & 64) attachment.inverse = true
    }
    const count = reader.count(type + ' vertex')
    const weightedFlag = type === 'path' ? 64 : 16
    const weighted = compact ? Boolean(flags & weightedFlag) : reader.bool()
    attachment.vertexCount = count
    Object.assign(attachment, decodeVertices(reader, count, weighted, context))
    if (type === 'path') attachment.lengths = reader.floats(count / 3, scale)
  }
  if (nonessential) attachment.color = color(reader.int32())
  return attachment
}

function decodeSkin(reader, doc, context, isDefault) {
  const { minor, nonessential } = context
  const skin = { name: 'default', attachments: {} }
  if (!isDefault) {
    const name = minor >= 2 ? reader.string() : reader.stringRef()
    skin.name = requiredName(reader, name, 'skin')
    if (minor >= 2 && nonessential) skin.color = color(reader.int32())
    const groups = minor === 3 ? ['bones'] : minor === 2 ? ['bones', 'ik', 'transform', 'path', 'physics'] : ['bones', 'ik', 'transform', 'path']
    for (const field of groups) {
      const names = readList(reader, reader.count('skin ' + field), () => getName(reader, doc[field], 'skin ' + field))
      if (names.length) skin[field] = names
    }
    if (minor === 3) {
      const n = reader.count('skin constraint')
      for (let i=0; i<n; i++) {
        const joint = context.joints[indexIn(reader,context.joints,'skin constraint')]
        ;(skin[joint.kind] ||= []).push(joint.name)
      }
    }
  }
  const slotCount = reader.count('skin slot')
  if (isDefault && slotCount === 0) return null
  for (let i = 0; i < slotCount; i++) {
    const slotName = getName(reader, doc.slots, 'skin slot')
    const attachments = {}
    putNamed(reader, skin.attachments, slotName, attachments)
    const count = reader.count('skin attachment')
    for (let j = 0; j < count; j++) {
      const name = requiredName(reader, reader.stringRef(), 'skin attachment')
      putNamed(reader, attachments, name, decodeAttachment(reader, name, slotName, context))
    }
  }
  return skin
}

function linkMeshGeometry(reader, skins, context) {
  const byName = new Map(skins.map((skin) => [skin.name, skin]))
  const pending = context.links
  const shapes = ['vertices', 'bones', 'uvs', 'triangles', 'hull', 'edges', 'width', 'height']
  // Walk chains iteratively. Links can point to a later skin and forward references are valid.
  for (const attachment of pending.keys()) {
    const visited = new Set()
    let next = attachment
    while (pending.has(next)) {
      if (visited.has(next)) reader.fail('cyclic linked mesh: ' + next.parent)
      visited.add(next)
      const { skin, slotName } = pending.get(next)
      const target = typeof skin === 'number' ? skins[skin] : byName.get(skin || 'default')
      const names = target?.attachments[slotName]
      const parent = names && Object.hasOwn(names, next.parent) ? names[next.parent] : null
      if (!parent || (parent.type !== 'mesh' && parent.type !== 'linkedmesh')) {
        reader.fail('linked mesh parent not found: ' + next.parent)
      }
      next.skin = target.name
      next = parent
    }
    for (const linked of visited) {
      for (const field of shapes) {
        if (!Object.hasOwn(linked, field) && Object.hasOwn(next, field)) linked[field] = next[field]
      }
      pending.delete(linked)
    }
  }
}

export function parseSkel4(bytes, opts = {}) {
  const scale = opts.scale ?? 1
  if (!Number.isFinite(scale)) throw new TypeError('Invalid Spine import scale')
  const reader = new BinaryReader(bytes)
  const header = decodeHeader(reader, scale)
  const context = { ...header, scale, links: new Map() }
  const { minor, skeleton } = header
  const bones = decodeBones(reader, context)
  const slots = decodeSlots(reader, bones, context)
  Object.assign(context, { bones, slots })
  const doc = { __editor: { version: 1 }, skeleton, bones, slots, skins: [], animations: {}, events: {} }
  if (minor === 3) {
    const kinds = ['ik','path','transform','physics','slider']
    for (const kind of kinds) doc[kind] = []
    context.joints = readList(reader,reader.count('constraint'),order=>{
      const joint = {name:requiredName(reader,reader.string(),'constraint'),order}
      const kind = enumAt(reader,kinds,reader.ubyte(),'constraint kind')
      const body = kind === 'physics' ? decodePhysics(reader,bones,scale,joint) : decodeConstraint(reader,doc,context,kind,joint)
      doc[kind].push(body)
      return {kind,...body}
    })
  } else for (const group of ['ik', 'transform', 'path']) {
    doc[group] = readList(reader, reader.count(group + ' constraint'), () => decodeConstraint(reader, doc, context, group))
  }
  if (minor === 2) doc.physics = readList(reader, reader.count('physics constraint'), () => decodePhysics(reader, bones, scale))

  const defaultSkin = decodeSkin(reader, doc, context, true)
  if (defaultSkin) doc.skins.push(defaultSkin)
  const otherSkins = reader.count('skin')
  for (let i = 0; i < otherSkins; i++) doc.skins.push(decodeSkin(reader, doc, context, false))
  linkMeshGeometry(reader, doc.skins, context)

  const eventNames = []
  const events = reader.count('event')
  for (let i = 0; i < events; i++) {
    const name = requiredName(reader, minor >= 2 ? reader.string() : reader.stringRef(), 'event')
    const event = { int: reader.signedInt(), float: reader.float(), string: reader.string() }
    const audio = reader.string()
    if (audio) Object.assign(event, { audio, volume: reader.float(), balance: reader.float() })
    eventNames.push(name)
    putNamed(reader, doc.events, name, event)
  }

  const warnings = []
  const animations = reader.count('animation')
  const animationNames = []
  for (let i = 0; i < animations; i++) {
    const name = requiredName(reader, reader.string(), 'animation')
    const animation = readModernAnimation(reader, { doc, minor, skins: doc.skins, eventNames, scale, warnings, joints:context.joints })
    if (minor === 3 && header.nonessential) animation.color = color(reader.int32())
    animationNames.push(name)
    putNamed(reader, doc.animations, name, animation)
  }
  for (const slider of doc.slider || []) slider.animation = animationNames[indexIn(reader,animationNames,'slider animation')]
  if (reader.i !== reader.b.length) reader.fail('unexpected trailing data (' + (reader.b.length - reader.i) + ' bytes)')
  return { doc, warnings, version: skeleton.spine }
}
