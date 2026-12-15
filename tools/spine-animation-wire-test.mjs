import assert from 'node:assert/strict'
import { readModernAnimation } from '../src/core/skel4-animation.js'

// An original fixture writer. Exercise the wire layout without any game data
// or an installed Spine runtime.
class Fixture {
  items = []
  u(value) { this.items.push(value & 255); return this }
  i(n) {
    n >>>= 0
    while (n >= 128) { this.u(n | 128); n >>>= 7 }
    return this.u(n)
  }
  f(...values) {
    for (const value of values) {
      const cell = Buffer.alloc(4)
      cell.writeFloatBE(value)
      this.items.push(...cell)
    }
    return this
  }
  long(n) {
    const cell = Buffer.alloc(4)
    cell.writeInt32BE(n)
    this.items.push(...cell)
    return this
  }
  s(text) {
    const bytes = Buffer.from(text)
    this.i(bytes.length + 1)
    this.items.push(...bytes)
    return this
  }
  makeReader() {
    const buf = Buffer.from(this.items)
    const stringRefs = [null, 'mesh', 'sprites']
    return {
      i: 0, b: buf,
      byte() { return buf.readInt8(this.i++) },
      ubyte() { return buf.readUInt8(this.i++) },
      bool() { return this.ubyte() !== 0 },
      float() { const value = buf.readFloatBE(this.i); this.i += 4; return value },
      floats(n, scale = 1) { return Array.from({ length: n }, () => this.float() * scale) },
      int() {
        let result = 0, byte, shift = 0
        do { byte = this.ubyte(); result |= (byte & 127) << shift; shift += 7 } while (byte & 128)
        return result >>> 0
      },
      count(_label, max = this.b.length) { const n = this.int(); assert(n <= max); return n },
      signedInt() { const n = this.int(); return (n >>> 1) ^ - (n & 1) },
      int32() { const value = buf.readInt32BE(this.i); this.i += 4; return value },
      stringRef() { return stringRefs[this.int()] },
      string() { const n = this.int(); if (!n) return null; const result = buf.toString('utf8', this.i, this.i + n - 1); this.i += n - 1; return result },
    }
  }
}

const doc = {
  slots: ['first', 'second', 'third'].map(name => ({name})),
  bones: [{name: 'root'}],
  ik: [{name: 'aim'}],
  transform: [{name: 'follow'}],
  path: [{name: 'rail', positionMode: 'fixed', spacingMode: 'percent'}],
  physics: [{name: 'spring'}],
  events: { chime: {string:'default', audio:'chime.ogg'} },
}
const skins = [{name:'default', attachments: {first: {mesh:{vertices:[0,0,2,0,0,2]}, sprites:{}}}}]
const curve = [0.25, 4, 0.75, 8]
for (const minor of [0, 1, 2]) {
  const withPhysics = minor === 2
  const f = new Fixture()
  f.i(12)                           // track declaration
  f.i(1).i(0).i(2)                  // one animated slot, two tracks
  // Two keyed colors, followed by per-value curves for the preceding segment.
  f.u(1).i(2).i(4).f(0).u(0).u(1).u(2).u(3).f(1).u(240).u(241).u(242).u(243).u(2)
  for (let i = 0; i < 4; i++) f.f(.25, .125 * i, .75, .25 * i)
  f.u(5).i(2).i(0).f(0).u(128).f(1).u(255).u(1)
  // Translate X with equal endpoints and an overshooting absolute curve.
  f.i(1).i(0).i(withPhysics ? 2 : 1)
  f.u(2).i(2).i(1).f(0, 3, 1, 3).u(2).f(...curve)
  if (withPhysics) f.u(10).i(2).f(0).u(0).f(1).u(4)
  // IK. The older layouts put the next flags after the previous curve.
  f.i(1).i(0).i(2).i(2)
  if (withPhysics) {
    f.u(1 | 8).f(0)
    f.u(1 | 2 | 4 | 16 | 128).f(1, .25, .5).f(.25, .75, .75, .25).f(.25, .125, .75, .25)
  } else {
    f.f(0, 1, 0).u(1).u(0).u(0)
    f.f(1, .25, .5).u(2).f(.25, .75, .75, .25).f(.25, .125, .75, .25).u(255).u(1).u(0)
  }
  // Transform mixes, then all three named path tracks.
  f.i(1).i(0).i(1).i(0).f(0, 1, .5, .25, .125, 0, 1)
  f.i(1).i(0).i(3)
  f.u(0).i(1).i(0).f(0, 2)
  f.u(1).i(1).i(0).f(0, .25)
  f.u(2).i(1).i(0).f(0, 1, .5, 0)
  if (withPhysics) {
    f.i(2)
    f.i(0).i(1).u(8).i(1).f(2)
    f.i(1).i(1).u(4).i(1).i(0).f(1, .5)
  }
  // Sparse deformation offsets and a modern sprite sequence.
  f.i(1).i(0).i(1).i(0).i(minor === 0 ? 1 : 2)
  f.i(1)
  if (minor) f.u(0)
  f.i(2).i(1).f(0).i(0).f(1).u(2).f(.25, 0, .75, 1).i(2).i(1).f(2, -3)
  if (minor) f.i(2).u(1).i(1).f(1).long((3 << 4) | 5).f(.125)
  // Negative draw offset and event with a default text and audio overrides.
  f.i(1).f(1).i(1).i(1).i(-1)
  f.i(1).f(1).i(0).i(33).f(2)
  if (withPhysics) f.i(0)
  else f.u(0)
  f.f(.5, -.25)
  const reader = f.makeReader()
  const anim = readModernAnimation(reader,{doc, minor, skins, scale:2, eventNames:['chime']})
  assert.equal(reader.i, reader.b.length, 'Consume the entire fixture')
  assert.deepEqual(anim.slots.first.color.map(k => k.color), ['00010203','f0f1f2f3'])
  assert.deepEqual(anim.slots.first.color[0].curveAbsolute[3], [.25,.375,.75,.75])
  assert.equal(anim.slots.first.alpha[0].curve,'stepped')
  assert.deepEqual(anim.bones.root.translatex[0], {time: 0,value:6,curveAbsolute:[[.25,8,.75,16]]})
  assert.equal(anim.ik.aim[0].bendPositive,true)
  assert.equal(anim.ik.aim[1].compress,true)
  assert.equal(anim.ik.aim[1].softness,1)
  assert.equal(anim.ik.aim[0].curveAbsolute[1][1],.25)
  assert.equal(anim.transform.follow[0].mixScaleX,.125)
  assert.equal(anim.paths.rail.position[0].value,4)
  assert.equal(anim.paths.rail.spacing[0].value,.25)
  assert.deepEqual(anim.deform.default.first.mesh[0].curve,[.25,0,.75,1])
  assert.deepEqual(anim.deform.default.first.mesh[1],{time:1,offset:1,vertices:[4,-6]})
  assert.equal(anim.drawOrder[0].offsets[0].offset,-1)
  assert.deepEqual(anim.events[0], {time:1,name:'chime',int:-17,float:2,string:'default',volume:.5,balance:-.25})
  if (minor) assert.equal(anim.attachments.default.first.sprites.sequence[0].mode,'loopReverse')
  if (withPhysics) {
    assert.equal(anim.bones.root.inherit[1].inherit,'noScaleOrReflection')
    assert.equal(anim.physics.spring.mass[0].value,.5)
    assert.equal(anim.physics[''].reset[0].time,2)
  }
  assert.equal(anim.duration, withPhysics ? 2 : 1)
  console.log('PASS 4.'+minor+': wire tracks, curves, flags, draw order, events')
}
