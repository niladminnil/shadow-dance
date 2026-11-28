// ABR layout references: Adobe Photoshop 6 File Formats Specification, tables 3-3 to 3-7,
// and ag-psd's ABR reader for the later 8BIM container and ActionDescriptor metadata.
export const ABR_MAX_FILE_BYTES = 64 * 1024 * 1024
const MAX_SIDE = 4096
const MAX_TOTAL_PIXELS = 64 * 1024 * 1024
const MAX_RECORDS = 1024
const MAX_BLOCKS = 1024
const MAX_WARNINGS = 32
const MAX_DESCRIPTOR_BYTES = 16 * 1024 * 1024
const MAX_DESCRIPTOR_VALUES = 150000
const MAX_DESCRIPTOR_DEPTH = 32
const MAX_STRING = 4096
const MODERN = new Set([6, 7, 9, 10])
const utf16 = new TextDecoder('utf-16be')

export class AbrError extends Error {
  constructor(message, code = 'ABR_INVALID') {
    super(message)
    this.name = 'AbrError'
    this.code = code
  }
}

class Reader {
  constructor(bytes) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.offset = 0
  }

  get remaining() { return this.bytes.length - this.offset }

  skip(length) {
    if (length < 0 || length > this.remaining) throw new AbrError('Truncated ABR data.')
    const start = this.offset
    this.offset += length
    return start
  }

  take(length) {
    const start = this.skip(length)
    return this.bytes.subarray(start, start + length)
  }

  u8() { return this.view.getUint8(this.skip(1)) }
  u16() { return this.view.getUint16(this.skip(2)) }
  u32() { return this.view.getUint32(this.skip(4)) }
  i32() { return this.view.getInt32(this.skip(4)) }
  f64() { return this.view.getFloat64(this.skip(8)) }

  ascii(length) {
    let value = ''
    for (const byte of this.take(length)) value += String.fromCharCode(byte)
    return value
  }

  unicode() {
    const length = this.u32()
    if (length > MAX_STRING) throw new AbrError('ABR text exceeds the length limit.', 'ABR_LIMIT')
    return utf16.decode(this.take(length * 2)).replace(/\0+$/u, '')
  }

  id() {
    const length = this.u32() || 4
    if (length > MAX_STRING) throw new AbrError('ABR identifier exceeds the length limit.', 'ABR_LIMIT')
    return this.ascii(length).trimEnd()
  }
}

function warning(result, message, skipped = 0) {
  result.skipped += skipped
  if (result.warnings.length < MAX_WARNINGS) result.warnings.push(message)
  else if (result.warnings.length === MAX_WARNINGS) result.warnings.push('Additional ABR warnings were omitted.')
}

function packBitsRow(encoded, output) {
  let input = 0, pos = 0
  while (input < encoded.length) {
    const command = encoded[input++]
    if (command === 128) continue
    const literal = command < 128
    const count = literal ? command + 1 : 257 - command
    const consumed = literal ? count : 1
    if (input + consumed > encoded.length || pos + count > output.length) {
      throw new AbrError('ABR PackBits run exceeds its row.')
    }
    if (literal) output.set(encoded.subarray(input, input + count), pos)
    else output.fill(encoded[input], pos, pos + count)
    pos += count
    input += consumed
  }
  if (pos !== output.length) throw new AbrError('ABR PackBits row is incomplete.')
}

function decodeRawPixels(reader, rowBytes, height, compression) {
  if (compression === 0) return reader.take(rowBytes * height)
  if (compression !== 1) throw new AbrError('Unsupported ABR sample compression (' + compression + ').')
  const counts = new Uint16Array(height)
  let length = 0
  for (let y = 0; y < height; y++) {
    const count = reader.u16()
    if (count < Math.ceil(rowBytes / 128) * 2) throw new AbrError('ABR PackBits row is incomplete.')
    counts[y] = count
    length += count
  }
  if (length > reader.remaining) throw new AbrError('ABR PackBits data is truncated.')
  const bytes = new Uint8Array(rowBytes * height)
  for (let y = 0; y < height; y++) {
    packBitsRow(reader.take(counts[y]), bytes.subarray(y * rowBytes, (y + 1) * rowBytes))
  }
  return bytes
}

function legacyCompression(reader, expected, height) {
  // Most legacy files use one byte. Adobe also documented a 16-bit flag.
  // Accept the latter only when its bytes and declared sample size agree exactly.
  const code = reader.u8()
  if (code !== 0 || reader.remaining === expected || !reader.remaining) return code
  const next = reader.bytes[reader.offset]
  if (next === 0 && reader.remaining === expected + 1) {
    reader.skip(1)
  } else if (next === 1 && reader.remaining >= 1 + height * 2) {
    let packed = 0
    for (let i = 0; i < height; i++) packed += reader.view.getUint16(reader.offset + 1 + i * 2)
    if (packed > 0 && packed + 1 + height * 2 === reader.remaining) return reader.u8()
  }
  return code
}

function readTip(reader, budget, legacy = false) {
  const top = reader.i32(), left = reader.i32(), bottom = reader.i32(), right = reader.i32()
  const depth = reader.u16()
  const width = right - left, height = bottom - top
  if (width < 1 || height < 1) throw new AbrError('ABR sample has empty or inverted bounds.')
  if (width > MAX_SIDE || height > MAX_SIDE) {
    throw new AbrError('ABR sample exceeds the ' + MAX_SIDE + '-pixel side limit.', 'ABR_LIMIT')
  }
  if (depth !== 8 && depth !== 16) throw new AbrError('Unsupported ABR sample depth (' + depth + ').')
  const pixels = width * height
  if (pixels > budget.remaining) throw new AbrError('ABR decoded pixel limit reached.', 'ABR_LIMIT')
  const rowBytes = width * (depth / 8)
  const compression = legacy ? legacyCompression(reader, rowBytes * height, height) : reader.u8()
  // Charge attempted decodes too, so repeated invalid/empty large tips cannot monopolize resources.
  budget.remaining -= pixels
  const decoded = decodeRawPixels(reader, rowBytes, height, compression)
  let mask
  if (depth === 8) {
    mask = new Uint8Array(decoded)
  } else {
    const words = new DataView(decoded.buffer, decoded.byteOffset, decoded.byteLength)
    let range = 32768
    for (let offset = 0; offset < decoded.length; offset += 2) {
      if (words.getUint16(offset) > range) { range = 65535; break }
    }
    mask = new Uint8Array(pixels)
    for (let i = 0; i < pixels; i++) mask[i] = Math.round(words.getUint16(i * 2) * 255 / range)
  }
  if (!mask.some((alpha) => alpha > 0)) throw new AbrError('ABR sample is transparent.')
  return { width, height, mask }
}

function validSpacing(percent) {
  return Number.isFinite(percent) && percent >= 1 && percent <= 1000 ? percent / 100 : undefined
}

function brushName(raw) {
  return typeof raw === 'string' ? raw.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 160) : ''
}

function readLegacy(reader, result, budget) {
  const count = reader.u16()
  const available = Math.min(count, MAX_RECORDS)
  for (let index = 1; index <= available; index++) {
    if (reader.remaining < 6) {
      warning(result, 'The ABR brush list is truncated.', available - index + 1)
      break
    }
    const type = reader.u16()
    const length = reader.u32()
    if (length > reader.remaining) {
      warning(result, 'The ABR brush list is truncated.', available - index + 1)
      break
    }
    const bytes = reader.take(length)
    if (type !== 2) {
      warning(result, 'ABR brush ' + index + ' has no sampled tip.', 1)
      continue
    }
    try {
      const tip = new Reader(bytes)
      tip.skip(4)
      const spacing = validSpacing(tip.u16())
      const name = result.version === 2 ? brushName(tip.unicode()) : ''
      tip.skip(9) // Antialias flag and the duplicate 16-bit rectangle.
      result.brushes.push({
        ...readTip(tip, budget, true),
        name: name || 'ABR ' + index,
        ...(spacing === undefined ? {} : { spacing }),
      })
    } catch (error) {
      if (!(error instanceof AbrError)) throw error
      warning(result, 'ABR brush ' + index + ': ' + error.message, 1)
    }
  }
  if (count > available) warning(result, 'The ABR brush count exceeds the import limit.', count - available)
}

function readDescriptor(reader, limits, depth) {
  reader.unicode() // Class display name.
  const classId = reader.id()
  const count = reader.u32()
  if (count > limits.values || count * 8 > reader.remaining) throw new AbrError('ABR descriptor object exceeds its bounds.')
  const values = new Map()
  for (let index = 0; index < count; index++) {
    const key = reader.id()
    const value = readDescriptorValue(reader, limits, depth + 1)
    values.set(key, value)
  }
  return { classId, values }
}

function readDescriptorValue(reader, limits, depth) {
  if (depth > MAX_DESCRIPTOR_DEPTH || --limits.values < 0) {
    throw new AbrError('ABR descriptor exceeds its complexity limit.', 'ABR_LIMIT')
  }
  switch (reader.ascii(4)) {
    case 'Objc': case 'GlbO': return readDescriptor(reader, limits, depth)
    case 'VlLs': {
      const length = reader.u32()
      if (length > limits.values || length * 4 > reader.remaining) throw new AbrError('ABR descriptor list exceeds its bounds.')
      const values = []
      for (let i = 0; i < length; i++) values.push(readDescriptorValue(reader, limits, depth + 1))
      return values
    }
    case 'TEXT': return reader.unicode()
    case 'UntF': return { unit: reader.ascii(4), number: reader.f64() }
    case 'bool': return reader.u8() !== 0
    case 'long': return reader.i32()
    case 'doub': return reader.f64()
    case 'comp': reader.skip(8); return null
    case 'enum': reader.id(); reader.id(); return null
    case 'type': case 'GlbC': case 'Clss': reader.unicode(); reader.id(); return null
    case 'alis': case 'tdta': case 'Pth ': reader.skip(reader.u32()); return null
    default: throw new AbrError('Unsupported value in ABR preset metadata.')
  }
}

function readPresets(bytes, limits) {
  if (bytes.length > MAX_DESCRIPTOR_BYTES) throw new AbrError('ABR preset metadata is too large.', 'ABR_LIMIT')
  const reader = new Reader(bytes)
  if (reader.u32() !== 16) throw new AbrError('Unsupported ABR preset metadata version.')
  const list = readDescriptor(reader, limits, 0).values.get('Brsh')
  if (!Array.isArray(list)) return []
  return list.map((preset) => {
    if (!(preset?.values instanceof Map)) return null
    const shape = preset.values.get('Brsh')
    if (shape?.classId !== 'sampledBrush' || !(shape.values instanceof Map)) return null
    const sample = shape.values.get('sampledData')
    if (typeof sample !== 'string' || !sample) return null
    const name = brushName(preset.values.get('Nm')) || brushName(shape.values.get('Nm'))
    const spacing = shape.values.get('Spcn')
    return {
      sample,
      name,
      spacing: shape.values.get('Intr') === true && spacing?.unit === '#Prc' ? validSpacing(spacing.number) : undefined,
    }
  })
}

function paddedLength(length) { return Math.ceil(length / 4) * 4 }

function readModern(reader, result, budget) {
  const subversion = reader.u16()
  if (subversion !== 1 && subversion !== 2) {
    throw new AbrError('Unsupported ABR subversion (' + subversion + ').', 'ABR_UNSUPPORTED_VERSION')
  }
  result.subversion = subversion
  let index = 0, sections = 0
  const samples = []
  const presets = []
  const unreadable = new Set()
  const descriptorLimits = { values: MAX_DESCRIPTOR_VALUES }
  while (reader.remaining) {
    if (++sections > MAX_BLOCKS) {
      warning(result, 'The ABR block count exceeds the import limit.')
      break
    }
    if (reader.remaining < 12 || reader.ascii(4) !== '8BIM') {
      if (!samples.length) throw new AbrError('Invalid ABR tagged block.')
      warning(result, 'Ignored incomplete trailing ABR blocks.')
      break
    }
    const key = reader.ascii(4)
    const length = reader.u32()
    if (length > reader.remaining) {
      if (!samples.length) throw new AbrError('ABR tagged block is truncated.')
      warning(result, 'Ignored a truncated trailing ABR block.')
      break
    }
    const payload = reader.take(length)
    reader.skip(Math.min(paddedLength(length) - length, reader.remaining))
    if (key === 'desc') {
      try {
        for (const preset of readPresets(payload, descriptorLimits)) {
          if (presets.length >= MAX_RECORDS) throw new AbrError('Too many ABR preset records.', 'ABR_LIMIT')
          presets.push(preset)
        }
      } catch (error) {
        if (!(error instanceof AbrError)) throw error
        warning(result, 'Some ABR preset names or spacing were unavailable: ' + error.message)
      }
    } else if (key === 'patt' && payload.length) {
      warning(result, 'Embedded ABR patterns were not imported.')
    } else if (key === 'samp') {
      const block = new Reader(payload)
      while (block.remaining) {
        if (++index > MAX_RECORDS) {
          warning(result, 'The ABR brush count exceeds the import limit.', 1)
          break
        }
        if (block.remaining < 4) {
          warning(result, 'An ABR sample record is truncated.', 1)
          break
        }
        const size = block.u32()
        if (size === 0 || size > block.remaining) {
          warning(result, 'An ABR sample record has an invalid length.', 1)
          break
        }
        const tip = new Reader(block.take(size))
        block.skip(Math.min(paddedLength(size) - size, block.remaining))
        let id
        try {
          id = tip.ascii(tip.u8())
          tip.skip(subversion === 1 ? 10 : 264)
          samples.push({ id, index, tip: readTip(tip, budget) })
        } catch (error) {
          if (!(error instanceof AbrError)) throw error
          if (id) unreadable.add(id)
          warning(result, 'ABR sample ' + index + ': ' + error.message, 1)
        }
      }
    }
  }
  const bySample = new Map()
  for (const preset of presets) {
    if (!preset) { warning(result, 'An ABR preset has no supported sampled tip.', 1); continue }
    if (!bySample.has(preset.sample)) bySample.set(preset.sample, [])
    bySample.get(preset.sample).push(preset)
  }
  const present = new Set()
  for (const { id, index, tip } of samples) {
    present.add(id)
    for (const { name, spacing } of bySample.get(id) || [{}]) {
      if (result.brushes.length >= MAX_RECORDS) {
        warning(result, 'The ABR brush count exceeds the import limit.', 1)
        continue
      }
      result.brushes.push({ ...tip, name: name || 'ABR ' + index, ...(spacing === undefined ? {} : { spacing }) })
    }
  }
  for (const [id, entries] of bySample) {
    if (!present.has(id) && !unreadable.has(id)) warning(result, 'An ABR preset references an unavailable sample.', entries.length)
  }
}

/** Read Photoshop sampled tips as top-to-bottom alpha; spacing is a fraction of tip diameter. */
export function parseAbr(input) {
  const bytes = input instanceof Uint8Array ? input
    : input instanceof ArrayBuffer ? new Uint8Array(input) : null
  if (!bytes || bytes.length < 4) throw new AbrError('Invalid or truncated ABR header.')
  if (bytes.length > ABR_MAX_FILE_BYTES) throw new AbrError('ABR file exceeds the 64 MiB limit.', 'ABR_LIMIT')
  const reader = new Reader(bytes)
  const version = reader.u16()
  const result = { version, subversion: null, brushes: [], skipped: 0, warnings: [] }
  const budget = { remaining: MAX_TOTAL_PIXELS }
  if (version === 1 || version === 2) readLegacy(reader, result, budget)
  else if (MODERN.has(version)) readModern(reader, result, budget)
  else throw new AbrError('Unsupported ABR version (' + version + ').', 'ABR_UNSUPPORTED_VERSION')
  return result
}
