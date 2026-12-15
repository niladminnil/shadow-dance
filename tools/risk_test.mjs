// 遗留风险项回归：framePsd 图层落点、transform 约束的缩放/剪切
import assert from 'node:assert/strict'
import { Skeleton } from '../src/core/skeleton.js'
import { normalizeDoc } from '../src/core/spine.js'
import { frameLayerRect } from '../src/core/framePsd.js'

let pass = 0
const ok = (m) => { pass++; console.log('  ✓ ' + m) }

// 1) framePsd：内容偏心时必须按真实 bbox 落点，而不是「当成居中 + bb.w/2」
const bb = { x: 30, y: 20, w: 40, h: 50 }
const r = frameLayerRect(100, 60, 10, 10, bb, 100)
assert.equal(r.offX, -20) // 30 - 100/2
assert.equal(r.offY, -30)
assert.equal(r.x, 70)     // 100-10-20
assert.equal(r.y, 20)     // 60-10-30
assert.equal(r.w, 40)
// 居中内容应退化为旧公式：bb 居中时 offX=-w/2
const centered = frameLayerRect(100, 60, 10, 10, { x: 35, y: 25, w: 30, h: 50 }, 100)
assert.equal(centered.x, 100 - 10 - 15)
ok('framePsd 图层落点按 bbox 偏移计算（含居中退化）')

// 2) transform 约束：父骨骼有缩放时，缩放混合要除父世界缩放，不能直接写世界值
const mk = (extra) => normalizeDoc({
  skeleton: { spine: '3.8.75', width: 100, height: 100, fps: 30 },
  bones: [
    { name: 'root', scaleX: 0.5, scaleY: 0.5 },
    { name: 'a', parent: 'root', scaleX: 4, scaleY: 4 },
    { name: 'c', parent: 'root' },
  ],
  slots: [], skins: [{ name: 'default', attachments: {} }],
  animations: {}, drawOrder: [], ...extra,
})
const skel = new Skeleton(mk({ transform: [{ bones: ['c'], target: 'a', scaleMix: 1 }] }))
skel.updateWorldTransform()
const c = skel.boneByName.get('c')
const cw = Math.hypot(c.world.a, c.world.c)
assert.ok(Math.abs(cw - 2) < 1e-6, `c 的世界缩放应与目标一致（2），实际 ${cw}`)
// 重复调用不该累加：pose 保持采样值，世界矩阵每帧重算
skel.updateWorldTransform()
assert.ok(Math.abs(Math.hypot(c.world.a, c.world.c) - 2) < 1e-6, '重复 updateWorldTransform 不应漂移')
assert.ok(Math.abs(c.pose.scaleX - 1) < 1e-6, 'pose 应保持未约束的采样值')
ok('transform 约束：父骨骼有缩放时缩放混合正确且不累积')

// 3) 剪切：目标带 30° 剪切时，被约束骨骼应跟上
const skel2 = new Skeleton(mk({
  bones: [
    { name: 'root' },
    { name: 'a', parent: 'root', shearY: 30 },
    { name: 'c', parent: 'root' },
  ],
  transform: [{ bones: ['c'], target: 'a', shearMix: 1 }],
}))
skel2.updateWorldTransform()
const c2 = skel2.boneByName.get('c')
const c2shear = Math.atan2(c2.world.d, c2.world.b) * 180 / Math.PI - 90
assert.ok(Math.abs(c2shear - 30) < 1e-5, `c 的世界剪切应跟上 30°，实际 ${c2shear}`)
ok('transform 约束：剪切混合解出目标剪切角')

// 4) offsetShearY 叠加
const skel3 = new Skeleton(mk({
  bones: [{ name: 'root' }, { name: 'a', parent: 'root' }, { name: 'c', parent: 'root' }],
  transform: [{ bones: ['c'], target: 'a', shearMix: 1, shearY: 10 }],
}))
skel3.updateWorldTransform()
const c3 = skel3.boneByName.get('c')
const c3shear = Math.atan2(c3.world.d, c3.world.b) * 180 / Math.PI - 90
assert.ok(Math.abs(c3shear - 10) < 1e-5)
ok('transform 约束：offsetShearY 可叠加')

// 5) 缩放混合半量：mix=0.5 应取中间值
const skel4 = new Skeleton(mk({ transform: [{ bones: ['c'], target: 'a', scaleMix: 0.5 }] }))
skel4.updateWorldTransform()
const c4 = skel4.boneByName.get('c')
const c4s = Math.hypot(c4.world.a, c4.world.c)
assert.ok(Math.abs(c4s - 1.25) < 1e-6, `mix=0.5 世界缩放应落在 1 与 2 之间，实际 ${c4s}（局部插值后父缩放 0.5 再放大）`)
ok('transform 约束：mix 权重按线性插值')

// 6) Spine 4.1 的负平移权重让骨骼在世界坐标中沿相反方向移动。
const skel5 = new Skeleton(mk({
  skeleton: { spine: '4.1.24' },
  bones: [
    { name: 'root', x: 1, y: 2, rotation: 90 },
    { name: 'a', parent: 'root', x: 15, y: -5 },
    { name: 'c', parent: 'root', x: 4, y: 1 },
  ],
  transform: [{ bones: ['c'], target: 'a', x: 2, y: 1,
    mixX: -0.5, mixY: -0.25, mixRotate: 0, mixScaleX: 0, mixScaleY: 0, mixShearY: 0 }],
}))
const c5 = skel5.boneByName.get('c')
for (let frame = 0; frame < 2; frame++) {
  assert.ok(Math.abs(c5.world.x - (-2.5)) < 1e-6)
  assert.ok(Math.abs(c5.world.y - 2.75) < 1e-6)
  skel5.updateWorldTransform()
}
ok('transform 约束：世界坐标的负平移权重按轴生效')

console.log(`\n${pass} / 6 通过`)

