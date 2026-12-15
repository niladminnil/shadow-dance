import assert from 'node:assert/strict'
import { parseSkel } from '../src/core/skel.js'
import { sniffBytes } from '../src/core/sniff.js'

function fixture(little) {
  const chunks = []
  const byte = (...values) => chunks.push(Buffer.from(values))
  const string = (value) => {
    const utf8 = Buffer.from(value)
    assert(utf8.length < 127)
    byte(utf8.length + 1)
    chunks.push(utf8)
  }
  const floats = (...values) => {
    const buf = Buffer.alloc(values.length * 4)
    values.forEach((value, index) => little ? buf.writeFloatLE(value, index * 4) : buf.writeFloatBE(value, index * 4))
    chunks.push(buf)
  }
  const color = (value) => {
    const buf = Buffer.alloc(4)
    if (little) buf.writeUInt32LE(value)
    else buf.writeUInt32BE(value)
    chunks.push(buf)
  }

  string('original')
  string('3.8.99')
  floats(0, 0, 453, 500)
  byte(0, 3)
  string('placeholder')
  string('display')
  string('texture')
  byte(1)
  string('root 🦴')
  floats(0, 0, 0, 1, 1, 0, 0, 0)
  byte(0, 0, 1)
  string('slot')
  byte(0)
  color(0xffffffff)
  color(0x00112233)
  byte(1, 0)
  byte(0, 0, 0)
  byte(1, 0, 1, 1, 2, 0, 3)
  floats(0, 0, 0, 1, 1, 32, 64)
  color(0xffffffff)
  byte(0, 0, 1)
  string('clip')
  byte(0, 0, 0, 0, 0, 0, 1)
  floats(8.333333)
  byte(1, 0, 0, 0)
  return Buffer.concat(chunks)
}

for (const little of [false, true]) {
  const bytes = fixture(little)
  assert.equal(sniffBytes(bytes, 'animation.bytes').format, 'spine-binary')
  const { doc, version } = parseSkel(bytes)
  assert.equal(version, '3.8.99')
  assert.equal(doc.bones[0].name, 'root 🦴')
  assert.equal(doc.skeleton.width, 453)
  assert.equal(doc.skeleton.height, 500)
  assert.equal(doc.slots[0].dark, '112233')
  assert.equal(doc.slots[0].attachment, 'placeholder')
  assert.equal(doc.skins[0].attachments.slot.placeholder.path, 'texture')
  assert.deepEqual(doc.animations.clip.drawOrder[0].offsets, [{ slot: 'slot', offset: 0 }])
  assert(Math.abs(doc.animations.clip.__duration - 8.333333) < 0.00001)
  assert.throws(() => parseSkel(bytes.subarray(0, -1)))
}
console.log('PASS Spine 3.8 endian detection, Unicode, attachment alias, draw order, and truncated input')
