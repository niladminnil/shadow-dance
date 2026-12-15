// Spine 4.0–4.3 animation sections mapped directly into Shadow Dance's document model.
const BONE_TRACKS = [
  ['rotate', ['angle']],
  ['translate', ['x', 'y']],
  ['translatex', ['value']],
  ['translatey', ['value']],
  ['scale', ['x', 'y']],
  ['scalex', ['value']],
  ['scaley', ['value']],
  ['shear', ['x', 'y']],
  ['shearx', ['value']],
  ['sheary', ['value']],
]
const SLOT_TRACKS = [null, ['color', 4], ['rgb', 3], ['twoColor', 7], ['rgb2', 6], ['alpha', 1]]
const POSITION = ['value']
const TRANSFORM_FIELDS = ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY']
const PATH_MIX_FIELDS = ['mixRotate', 'mixX', 'mixY']
const INHERIT = ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection']
const PHYSICS_TRACKS = ['inertia', 'strength', 'damping', null, 'mass', 'wind', 'gravity', 'mix', 'reset']
const SEQUENCE_MODES = ['hold', 'once', 'loop', 'pingpong', 'onceReverse', 'loopReverse', 'pingpongReverse']

function lookup(list, index, label, offset) {
  const item = list[index]
  if (item == null) throw new Error(`Invalid ${label} ${index} at byte ${offset}`)
  return item
}

function nested(record, key) {
  if (!Object.hasOwn(record, key)) record[key] = Object.create(null)
  return record[key]
}

function repeated(size, read) {
  const items = []
  for (let index = 0; index < size; index++) items.push(read())
  return items
}

function values(r, time, names, scales) {
  const key = { time }
  for (let channel = 0; channel < names.length; channel++) key[names[channel]] = r.float() * scales[channel]
  return key
}

function receiveBezier(r, scale) {
  return [r.float(), r.float() * scale, r.float(), r.float() * scale]
}

function markCurve(r, frame, type, scales) {
  if (type === 1) frame.curve = 'stepped'
  else if (type === 2) frame.curveAbsolute = scales.map((scale) => receiveBezier(r, scale))
  else if (type !== 0) throw new Error(`Unknown keyframe curve ${type} at byte ${r.i - 1}`)
}

function readCurvedFrames(r, frameCount, readKey, scales, packedIK = false) {
  r.count('Bezier count')
  if (frameCount === 0) return []
  const result = [readKey(packedIK ? r.ubyte() : 0)]
  for (let index = 1; index < frameCount; index++) {
    // In 4.2 the *following* IK key carries the preceding segment's curve flags.
    const flags = packedIK ? r.ubyte() : 0
    const next = readKey(flags)
    const type = packedIK ? ((flags & 64) ? 1 : (flags & 128) ? 2 : 0) : r.ubyte()
    markCurve(r, result[index - 1], type, scales)
    result.push(next)
  }
  return result
}

function toHex(channels) {
  return channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')
}

function readSlotFrame(r, time, channels) {
  const samples = repeated(channels, () => r.ubyte())
  if (channels === 1) return { time, value: samples[0] / 255 }
  if (channels <= 4) return { time, color: toHex(samples) }
  const lightChannels = channels - 3
  return { time, light: toHex(samples.slice(0, lightChannels)), dark: toHex(samples.slice(lightChannels)) }
}

function readModernIK(r, time, scale, flags) {
  const mix = (flags & 1) ? ((flags & 2) ? r.float() : 1) : 0
  return {
    time, mix, softness: (flags & 4) ? r.float() * scale : 0,
    bendPositive: !!(flags & 8), compress: !!(flags & 16), stretch: !!(flags & 32),
  }
}

function readLegacyIKFrames(r, frameCount, time, scale) {
  r.count('IK Bezier count')
  if (frameCount === 0) return []
  const keys = []
  const sample = () => ({ time: time(), mix: r.float(), softness: r.float() * scale })
  let current = sample()
  for (let index = 0; index < frameCount; index++) {
    current.bendPositive = r.byte() > 0
    current.compress = r.bool()
    current.stretch = r.bool()
    keys.push(current)
    if (index === frameCount - 1) break
    // 4.0/4.1 interleave the next key's numeric payload and its discrete flags.
    const next = sample()
    markCurve(r, current, r.ubyte(), [1, scale])
    current = next
  }
  return keys
}

function readDeformFrames(r, frameCount, att, time, scale) {
  r.count('Deform Bezier count')
  if (frameCount === 0) return []
  const keys = []
  let currentTime = time()
  const vertexCount = att.vertices?.length || 0
  const deformLength = att.bones ? vertexCount / 3 * 2 : vertexCount
  for (let index = 0; index < frameCount; index++) {
    const key = { time: currentTime }
    const size = r.count('Deform value count')
    if (size > 0) {
      key.offset = r.int()
      if (key.offset < 0 || size + key.offset > deformLength) {
        throw new Error(`Deform span ${key.offset}+${size} exceeds ${deformLength} vertices at byte ${r.i}`)
      }
      key.vertices = r.floats(size, scale)
    }
    keys.push(key)
    if (index === frameCount - 1) break
    const nextTime = time()
    const type = r.ubyte()
    markCurve(r, key, type, [1])
    if (type === 2) {
      // Deform curves apply one normalized progress value to every vertex offset.
      const [x1, y1, x2, y2] = key.curveAbsolute[0]
      const span = nextTime - currentTime
      if (span > 0) key.curve = [(x1 - currentTime) / span, y1, (x2 - currentTime) / span, y2]
      delete key.curveAbsolute
    }
    currentTime = nextTime
  }
  return keys
}

function readDrawOrder(r, time, slots) {
  const frame = { time, offsets: [] }
  const count = r.count('Draw order offset count', slots.length)
  const destinations = new Set()
  let previous = -1
  for (let index = 0; index < count; index++) {
    const slotIndex = r.int()
    const slot = lookup(slots, slotIndex, 'draw-order slot', r.i)
    // Signed offsets use the positive varint encoding of the original 32-bit value.
    const offset = r.int() | 0
    const destination = slotIndex + offset
    if (slotIndex <= previous || destination < 0 || destination >= slots.length || destinations.has(destination)) {
      throw new Error(`Invalid draw-order offset at byte ${r.i}`)
    }
    previous = slotIndex
    destinations.add(destination)
    frame.offsets.push({ slot: slot.name, offset })
  }
  return frame
}

export function readModernAnimation(r, { doc, minor, skins, joints, scale = 1, eventNames = Object.keys(doc.events) }) {
  const anim = { slots: Object.create(null), bones: Object.create(null) }
  let duration = 0
  const time = () => {
    const value = r.float()
    if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid keyframe time at byte ${r.i - 4}`)
    duration = Math.max(duration, value)
    return value
  }

  function* groups(list, label) {
    const count = r.count(label + ' group count')
    for (let index = 0; index < count; index++) yield lookup(list, r.int(), label, r.i)
  }

  function* tracks(label) {
    const count = r.count(label + ' track count')
    for (let index = 0; index < count; index++) yield [r.ubyte(), r.count(label + ' frame count')]
  }

  function* constraints(kind) {
    for (const constraint of groups(joints || doc[kind],kind)) {
      if (joints && constraint.kind !== kind) r.fail('constraint track type mismatch: '+kind)
      yield constraint
    }
  }

  const numeric = (count, names, scale = 1) => {
    const scales = names.map(() => scale)
    return readCurvedFrames(r, count, () => values(r, time(), names, scales), scales)
  }

  r.count('Animation timeline count')
  for (const slot of groups(doc.slots, 'slot')) {
    const output = nested(anim.slots, slot.name)
    for (const [kind, count] of tracks('slot')) {
      if (kind === 0) {
        output.attachment = repeated(count, () => ({ time: time(), name: r.stringRef() }))
      } else {
        const [name, channels] = lookup(SLOT_TRACKS, kind, 'slot animation type', r.i)
        output[name] = readCurvedFrames(r, count, () => readSlotFrame(r, time(), channels), repeated(channels, () => 1))
      }
    }
  }

  for (const bone of groups(doc.bones, 'bone')) {
    const output = nested(anim.bones, bone.name)
    for (const [kind, count] of tracks('bone')) {
      if (minor >= 2 && kind === 10) {
        output.inherit = repeated(count, () => ({ time: time(), inherit: lookup(INHERIT, r.ubyte(), 'bone inherit mode', r.i) }))
      } else {
        const [name, fields] = lookup(BONE_TRACKS, kind, 'bone animation type', r.i)
        output[name] = numeric(count, fields, name.startsWith('translate') ? scale : 1)
      }
    }
  }

  for (const constraint of constraints('ik')) {
    const count = r.count('IK frame count')
    nested(anim, 'ik')[constraint.name] = minor >= 2
      ? readCurvedFrames(r, count, (flags) => readModernIK(r, time(), scale, flags), [1, scale], true)
      : readLegacyIKFrames(r, count, time, scale)
  }

  for (const constraint of constraints('transform')) {
    nested(anim, 'transform')[constraint.name] = numeric(r.count('Transform frame count'), TRANSFORM_FIELDS)
  }

  for (const constraint of constraints('path')) {
    const output = nested(nested(anim, 'paths'), constraint.name)
    for (const [kind, count] of tracks('path')) {
      switch (kind) {
        case 0:
          output.position = numeric(count, POSITION, constraint.positionMode === 'fixed' ? scale : 1)
          break
        case 1:
          output.spacing = numeric(count, POSITION, ['length', 'fixed'].includes(constraint.spacingMode) ? scale : 1)
          break
        case 2:
          output.mix = numeric(count, PATH_MIX_FIELDS)
          break
        default: throw new Error(`Unknown path animation type ${kind} at byte ${r.i}`)
      }
    }
  }

  if (minor >= 2) {
    const physicsCount = r.count('Physics animation group count')
    for (let group = 0; group < physicsCount; group++) {
      const index = r.int()
      const name = index === 0 ? '' : lookup(joints || doc.physics || [], index - 1, 'physics constraint', r.i).name
      if (joints && index && joints[index-1].kind !== 'physics') r.fail('physics track type mismatch')
      const output = nested(nested(anim, 'physics'), name)
      for (const [kind, count] of tracks('physics')) {
        const name = lookup(PHYSICS_TRACKS, kind, 'physics animation type', r.i)
        output[name] = kind === 8 ? repeated(count, () => ({ time: time() })) : numeric(count, POSITION)
      }
    }
  }

  if (joints) for (const c of constraints('slider')) {
    const target = nested(nested(anim,'slider'),c.name)
    for (const [kind,count] of tracks('slider')) {
      target[lookup(['time','mix'],kind,'slider field',r.i)] = numeric(count,POSITION)
    }
  }

  for (const skin of groups(skins, 'attachment skin')) {
    for (const slot of groups(doc.slots, 'attachment slot')) {
      const count = r.count('Attachment animation track count')
      for (let index = 0; index < count; index++) {
        const name = r.stringRef()
        const attachments = skin.attachments[slot.name]
        if (!name || !attachments || !Object.hasOwn(attachments, name)) {
          throw new Error(`Missing animation attachment ${skin.name}/${slot.name}/${name} at byte ${r.i}`)
        }
        const kind = minor >= 1 ? r.ubyte() : 0
        const frames = r.count('Attachment animation frame count')
        if (kind === 0) {
          const output = nested(nested(nested(anim, 'deform'), skin.name), slot.name)
          output[name] = readDeformFrames(r, frames, attachments[name], time, scale)
        } else if (kind === 1) {
          const output = nested(nested(nested(nested(anim, 'attachments'), skin.name), slot.name), name)
          output.sequence = repeated(frames, () => {
            const at = time()
            const packed = r.int32()
            const mode = lookup(SEQUENCE_MODES, packed & 15, 'sequence mode', r.i)
            return { time: at, mode, index: packed >> 4, delay: r.float() }
          })
        } else throw new Error(`Unknown attachment animation type ${kind} at byte ${r.i}`)
      }
    }
  }

  const orderCount = r.count('Draw order frame count')
  if (orderCount) anim.drawOrder = repeated(orderCount, () => readDrawOrder(r, time(), doc.slots))
  if (minor === 3) {
    const folders = r.count('draw order folders')
    if (folders) anim.drawOrderFolder = repeated(folders,()=>{
      const members = repeated(r.count('draw order members',doc.slots.length),()=>lookup(doc.slots,r.int(),'folder slot',r.i))
      return {slots:members.map(s=>s.name),keys:repeated(r.count('folder keys'),()=>readDrawOrder(r,time(),members))}
    })
  }
  const eventCount = r.count('Event frame count')
  if (eventCount) {
    anim.events = repeated(eventCount, () => {
      const at = time()
      const name = lookup(eventNames, r.int(), 'event index', r.i)
      const event = doc.events[name]
      const key = { time: at, name, int: r.signedInt(), float: r.float() }
      key.string = (minor >= 2 || r.bool() ? r.string() : null) ?? event.string
      if (event.audio) { key.volume = r.float(); key.balance = r.float() }
      return key
    })
  }
  anim.duration = duration
  return anim
}
