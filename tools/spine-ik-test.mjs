import assert from 'node:assert/strict'
import { Skeleton } from '../src/core/skeleton.js'

function rig({ offset, mix = 1, scaleX = 1.5, parentScaleX = 2.4, ...options }) {
  return new Skeleton({
    bones: [
      { name: 'body', x: 11, y: -8, rotation: 27, scaleX: parentScaleX, scaleY: 0.6, shearY: 11 },
      { name: 'leg', parent: 'body', x: 4, y: -2, length: 8, rotation: -16, shearX: 16, scaleX },
      { name: 'foot', parent: 'body', x: 4 + offset.x, y: -2 + offset.y },
    ],
    ik: [{ name: 'foot', bones: ['leg'], target: 'foot', mix, ...options }],
  })
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`)
}

function tip(skeleton) {
  const { world, length } = skeleton.boneByName.get('leg')
  return { x: world.x + length * world.a, y: world.y + length * world.c }
}

for (const options of [
  { offset: { x: 7, y: 24 }, stretch: true },
  { offset: { x: 3, y: 4 }, compress: true },
  { offset: { x: -7, y: 24 }, stretch: true, scaleX: -1.5, parentScaleX: -2.4 },
]) {
  const skeleton = rig(options)
  const target = skeleton.boneByName.get('foot').world
  for (let frame = 0; frame < 2; frame++) {
    near(tip(skeleton).x, target.x)
    near(tip(skeleton).y, target.y)
    skeleton.updateWorldTransform()
  }
}

const half = rig({ offset: { x: 0, y: 24 }, mix: 0.5, stretch: true })
const localTip = half.parentWorldToLocal(half.boneByName.get('leg'), tip(half).x, tip(half).y)
// Local reach blends 12 → 24 and the bone's X axis turns from 0° to 90°.
near(localTip.x, 4 + 18 / Math.SQRT2)
near(localTip.y, -2 + 18 / Math.SQRT2)

const collapsed = rig({ offset: { x: 7, y: 24 }, stretch: true, scaleX: 0 })
assert.ok(Object.values(collapsed.boneByName.get('leg').world).every(Number.isFinite))

console.log('Spine one-bone IK works in scaled and reflected parent coordinates')
