import assert from 'node:assert/strict'
import fs from 'node:fs'
import { basename } from 'node:path'
import { AbrError, parseAbr } from '../src/core/abr.js'

function bits(width, value) {
  const data = Buffer.alloc(width)
  if (width === 2) data.writeUInt16BE(value)
  else if (width === 4) data.writeUInt32BE(value)
  else data.writeDoubleBE(value)
  return data
}
const u16 = (value) => bits(2, value)
const u32 = (value) => bits(4, value >>> 0)
const byte = (...values) => Buffer.from(values)
const f64 = (value) => bits(8, value)
const ascii = (value) => Buffer.from(value, 'ascii')
const join = (...values) => Buffer.concat(values)
const padding = (length) => Buffer.alloc((4 - length % 4) % 4)
const unicode = (text) => join(u32(text.length), Buffer.from(text, 'utf16le').swap16())
const id = (key) => join(u32(key.length === 4 ? 0 : key.length), ascii(key))
const field = (key, type, value) => join(id(key), ascii(type), value)
const obj = (classId, ...fields) => join(unicode(''), id(classId), u32(fields.length), ...fields)
const desc = (...presets) => join(u32(16), obj('null',
  field('Brsh', 'VlLs', join(u32(presets.length), ...presets.map((preset) => join(ascii('Objc'), preset)))),
))
const preset = (uid, name, spacing, enabled = true) => obj('brushPreset',
  field('Nm  ', 'TEXT', unicode(name)),
  field('Brsh', 'Objc', obj('sampledBrush',
    field('sampledData', 'TEXT', unicode(uid)),
    field('Spcn', 'UntF', join(ascii('#Prc'), f64(spacing))),
    field('Intr', 'bool', byte(enabled ? 1 : 0)),
  )),
)
const block = (tag, payload) => join(ascii('8BIM'), ascii(tag), u32(payload.length), payload, padding(payload.length))
const modernAbr = (version, minor, ...blocks) => join(u16(version), u16(minor), ...blocks)

function bitmap(width, height, depth, compression, payload, shortFlag = false) {
  // Negative origin verifies dimensions are calculated from signed bounds.
  return join(
    u32(-6), u32(-4), u32(height - 6), u32(width - 4), u16(depth),
    shortFlag ? u16(compression) : byte(compression), payload,
  )
}

function sample(uid, minor, pixels) {
  const key = ascii(uid)
  const payload = join(byte(key.length), key, Buffer.alloc(minor === 1 ? 10 : 264), pixels)
  return join(u32(payload.length), payload, padding(payload.length))
}

function legacy(type, payload) {
  return join(u16(type), u32(payload.length), payload)
}

function legacyTip(version, name, spacing, pixelData) {
  return legacy(2, join(
    u32(0), u16(spacing), ...(version === 2 ? [unicode(name + '\0')] : []),
    Buffer.alloc(9), pixelData,
  ))
}

const pixelData = bitmap(2, 2, 8, 0, byte(0, 24, 157, 255))
for (const version of [6, 7, 9, 10]) {
  for (const subversion of [1, 2]) {
    const first = sample('first-id', subversion, pixelData)
    const second = sample('second-id', subversion, bitmap(1, 1, 8, 0, byte(236)))
    const file = modernAbr(version, subversion,
      block('misc', byte(1)), // Odd block payload must not move the next section header.
      block('desc', desc(preset('second-id', '墨・Снег', 75, false), preset('first-id', 'Nib', 18))),
      block('samp', join(first, second)),
    )
    const wrapped = join(byte(1, 2, 3), file, byte(4, 5, 6))
    const result = parseAbr(wrapped.subarray(3, 3 + file.length))
    assert.equal(result.version, version)
    assert.equal(result.subversion, subversion)
    assert.equal(result.skipped, 0)
    assert.deepEqual(result.warnings, [])
    assert.deepEqual(result.brushes.map(({ name, width, height, spacing, mask }) => [name, width, height, spacing, [...mask]]), [
      ['Nib', 2, 2, 0.18, [0, 24, 157, 255]], ['墨・Снег', 1, 1, undefined, [236]],
    ])
  }
}

const rleRows = join(u16(5), u16(2), byte(128, 2, 0, 127, 255), byte(254, 111))
const rleFile = modernAbr(6, 2, block('samp', sample('rle', 2, bitmap(3, 2, 8, 1, rleRows))))
assert.deepEqual([...parseAbr(new Uint8Array(rleFile).buffer).brushes[0].mask], [0, 127, 255, 111, 111, 111])
const full16 = join(u16(0), u16(32768), u16(65535))
const photoshop16 = join(u16(0), u16(16384), u16(32768))
const maskFile = modernAbr(10, 1, block('samp', join(
  sample('full', 1, bitmap(3, 1, 16, 0, full16)),
  sample('photoshop', 1, bitmap(3, 1, 16, 1, join(u16(7), byte(5), photoshop16))),
)))
assert.deepEqual(parseAbr(maskFile).brushes.map((tip) => [...tip.mask]), [[0, 128, 255], [0, 128, 255]])

for (const version of [1, 2]) {
  const file = join(u16(version), u16(3), legacy(1, Buffer.alloc(14)),
    legacyTip(version, 'Legacy Tip', 41, pixelData),
    legacyTip(version, 'Mono', 0, bitmap(3, 2, 8, 1, rleRows, true)),
  )
  const result = parseAbr(file)
  assert.equal(result.version, version)
  assert.equal(result.subversion, null)
  assert.equal(result.skipped, 1)
  assert.equal(result.brushes[0].name, version === 1 ? 'ABR 2' : 'Legacy Tip')
  assert.equal(result.brushes[0].spacing, 0.41)
  assert.equal(result.brushes[1].spacing, undefined)
  assert.deepEqual([...result.brushes[1].mask], [0, 127, 255, 111, 111, 111])
}

const shared = modernAbr(6, 2, block('samp', sample('shared', 2, pixelData)), block('desc', desc(
  preset('shared', 'First preset', 25), preset('shared', 'Second preset', 40),
)))
assert.deepEqual(parseAbr(shared).brushes.map(({ name, spacing }) => [name, spacing]), [
  ['First preset', 0.25], ['Second preset', 0.4],
])

const malformed = modernAbr(6, 2, block('samp', join(
  sample('oversized', 2, bitmap(4097, 1, 8, 0, byte(1))),
  sample('short-row', 2, bitmap(3, 1, 8, 1, join(u16(2), byte(255, 8)))),
  sample('long-row', 2, bitmap(3, 1, 8, 1, join(u16(2), byte(253, 8)))),
  sample('short-bytes', 2, bitmap(3, 1, 8, 1, join(u16(4), byte(253, 8)))),
  sample('empty', 2, bitmap(2, 1, 8, 0, byte(0, 0))),
  sample('unknown-compression', 2, bitmap(1, 1, 8, 2, byte(5))),
  sample('valid', 2, pixelData),
)), block('desc', desc(preset('empty', 'Broken', 8), preset('valid', 'Survives', 15))))
const partial = parseAbr(malformed)
assert.equal(partial.skipped, 6)
assert.equal(partial.warnings.length, 6)
assert.equal(partial.brushes.length, 1)
assert.equal(partial.brushes[0].name, 'Survives')

const invalidMetadata = modernAbr(6, 2, block('desc', join(u32(16), obj('null', field('Brsh', 'xxxx', byte())))),
  block('samp', sample('orphan', 2, bitmap(2, 2, 8, 0, byte(9, 0, 0, 255)))))
const fallback = parseAbr(invalidMetadata)
assert.equal(fallback.brushes[0].name, 'ABR 1')
assert.equal(fallback.warnings.length, 1)
assert.deepEqual([...fallback.brushes[0].mask], [9, 0, 0, 255])

assert.throws(() => parseAbr(byte(0, 6, 0)), { name: 'AbrError', code: 'ABR_INVALID' })
assert.throws(() => parseAbr(join(u16(99), u16(2))), { name: 'AbrError', code: 'ABR_UNSUPPORTED_VERSION' })
assert.throws(() => parseAbr(modernAbr(6, 3)), AbrError)
assert.throws(() => parseAbr(modernAbr(6, 2, join(ascii('8BIMsamp'), u32(8), byte(2)))), /truncated/i)
const truncatedAfterGood = parseAbr(join(rleFile, ascii('8BIMdesc'), u32(20), byte(0)))
assert.equal(truncatedAfterGood.brushes.length, 1)
assert.equal(truncatedAfterGood.warnings.length, 1)

for (const file of process.argv.slice(2)) {
  const result = parseAbr(fs.readFileSync(file))
  assert.ok(result.brushes.length > 0)
  assert.ok(result.brushes.every(({ width, height, mask }) => mask.length === width * height && mask.some((alpha) => alpha > 0)))
  if (basename(file) === 'myer-settlement-brushes.abr') {
    // CC0 third-party test fixture is optional and never checked into this repository.
    assert.deepEqual([result.version, result.subversion, result.brushes.length, result.skipped], [6, 2, 148, 0])
    const boat = result.brushes.find(({ name }) => name === 'Tiny Boat 001')
    assert.deepEqual([boat.width, boat.height, boat.spacing], [36, 36, 0.1])
  }
  console.log(basename(file), 'v' + result.version + '.' + result.subversion, result.brushes.length + ' tips', result.skipped + ' skipped')
}
console.log('ABR sampled-tip tests passed')
