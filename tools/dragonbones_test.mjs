// DragonBones 导入回归：坐标翻转、父子关系、附件、动画关键帧、图集区域
import assert from 'node:assert'
import { importDragonBones, atlasToRegions } from '../src/core/dragonbones.js'
import { Skeleton } from '../src/core/skeleton.js'
import { normalizeDoc } from '../src/core/spine.js'

let pass = 0
const ok = (m) => { pass++; console.log('  ✓ ' + m) }
const near = (a, b, eps = 1e-3) => Math.abs(a - b) < eps

function fixture() {
  const skel = {
    frameRate: 24,
    name: 'db_test',
    armature: [{
      name: 'Hero',
      bone: [
        { name: 'root' },
        { name: 'arm', parent: 'root', length: 100, transform: { x: 10, y: 20, skX: 30, scX: 1, scY: 1 } },
      ],
      slot: [
        { name: 'armSlot', parent: 'arm', displayIndex: 0 },
        { name: 'bodySlot', parent: 'root' },
      ],
      skin: [{
        name: 'default',
        slot: [
          { name: 'armSlot', display: [{ name: 'armImg', path: 'arm_png', type: 'image' }] },
          { name: 'bodySlot', display: [{ name: 'bodyImg', path: 'body_png', type: 'image' }, { name: 'bodyAlt', path: 'body2_png' }] },
        ],
      }],
      animation: [{
        name: 'swing',
        duration: 24,
        bone: [{
          name: 'arm',
          rotateFrame: [{ duration: 12, rotate: 0 }, { duration: 12, rotate: 90, tweenEasing: 0 }],
          translateFrame: [{ duration: 24, x: 0, y: 0 }],
        }],
        slot: [{ name: 'bodySlot', displayFrame: [{ duration: 12, value: 0 }, { duration: 12, value: 1, tweenEasing: null }] }],
      }],
    }],
  }
  const atlas = {
    frames: {
      'arm_png.png': { frame: { x: 0, y: 0, w: 40, h: 60 }, rotated: false, trimmed: false, sourceSize: { w: 40, h: 60 }, spriteSourceSize: { x: 0, y: 0, w: 40, h: 60 } },
      'body_png.png': { frame: { x: 40, y: 0, w: 64, h: 64 }, rotated: false, trimmed: true, sourceSize: { w: 70, h: 70 }, spriteSourceSize: { x: 3, y: 3, w: 64, h: 64 } },
      'body2_png.png': { frame: { x: 104, y: 0, w: 30, h: 30 }, rotated: true, sourceSize: { w: 30, h: 30 } },
    },
    meta: { image: 'hero.png', size: { w: 256, h: 128 } },
  }
  return { skel, atlas }
}

// 1) 骨骼：拓扑顺序 + 坐标翻转 + 旋转取反
{
  const { skel, atlas } = fixture()
  const r = importDragonBones(skel, atlas)
  assert.deepEqual(r.doc.bones.map((b) => b.name), ['root', 'arm'])
  const arm = r.doc.bones[1]
  assert.equal(arm.x, 10)
  assert.equal(arm.y, -20, 'DB 的 y 向下要翻成 y 向上')
  assert.equal(arm.rotation, -30, 'DB 顺时针 30° 应变成 -30°')
  assert.equal(arm.length, 100)
  assert.equal(r.doc.bones[0].parent, undefined)
  ok('骨骼：拓扑序、y 翻转、rotation 取反')
}

// 2) 插槽与附件：displayIndex 选中、区域尺寸回填
{
  const { skel, atlas } = fixture()
  const r = importDragonBones(skel, atlas)
  assert.equal(r.doc.slots.length, 2)
  assert.equal(r.doc.slots[0].bone, 'arm')
  assert.equal(r.doc.slots[0].attachment, 'armImg')
  const skin = r.doc.skins[0]
  const armAtt = skin.attachments.armSlot.armImg
  assert.equal(armAtt.type, 'region')
  assert.equal(armAtt.path, 'arm_png')
  assert.equal(armAtt.width, 40)
  assert.equal(armAtt.height, 60)
  assert.deepEqual(Object.keys(skin.attachments.bodySlot), ['bodyImg', 'bodyAlt'])
  ok('插槽与附件：选中显示项、尺寸来自图集')
}

// 3) 图集区域：UV 与偏移
{
  const regions = atlasToRegions(fixture().atlas)
  assert.equal(regions.length, 3)
  const armR = regions.find((r) => r.name === 'arm_png')
  assert.ok(near(armR.u, 0) && near(armR.v, 0))
  assert.ok(near(armR.u2, 40 / 256) && near(armR.v2, 60 / 128))
  const bodyR = regions.find((r) => r.name === 'body_png')
  assert.equal(bodyR.originalWidth, 70)
  assert.equal(bodyR.offsetX, 3 - (70 - 64) / 2, 'trim 偏移按 spriteSourceSize 计算')
  const body2 = regions.find((r) => r.name === 'body2_png')
  assert.equal(body2.degrees, 90)
  ok('图集区域：UV / trim 偏移 / 旋转标记')
}

// 4) 动画：关键帧时间与插值后的骨骼角度
{
  const { skel, atlas } = fixture()
  const r = importDragonBones(skel, atlas)
  const anim = r.doc.animations.swing
  assert.ok(anim, 'swing 动画应存在')
  const rot = anim.bones.arm.rotate
  assert.equal(rot.length, 2)
  assert.equal(rot[0].time, 0)
  assert.equal(rot[1].time, 0.5, '第 12 帧 @24fps = 0.5s')
  assert.ok(near(anim.duration, 1))

  const s = new Skeleton(normalizeDoc(r.doc))
  s.applyAnimationAtTime('swing', 0.25)
  const armBone = s.bones.find((b) => b.name === 'arm')
  // setup -30，动画第一帧 rotate=0 -> -30；0.5s 时 rotate=90 -> -120；0.25s 插值到 -75
  assert.ok(near(armBone.pose.rotation, -75, 0.6), '实际 ' + armBone.pose.rotation)
  ok('动画：关键帧时间正确、采样插值正确')
}

// 5) 插槽显示切换
{
  const { skel, atlas } = fixture()
  const r = importDragonBones(skel, atlas)
  const s = new Skeleton(normalizeDoc(r.doc))
  s.applyAnimationAtTime('swing', 0.2)
  let slot = s.slots.find((x) => x.name === 'bodySlot')
  assert.equal(slot.attachmentName, 'bodyImg')
  s.applyAnimationAtTime('swing', 0.8)
  slot = s.slots.find((x) => x.name === 'bodySlot')
  assert.equal(slot.attachmentName, 'bodyAlt', '0.5s 后切到第二张')
  ok('动画：插槽显示帧切换')
}

// 6) 非法输入要报错，而不是产出空工程
{
  assert.throws(() => importDragonBones({ foo: 1 }), /armature/)
  assert.throws(() => importDragonBones({ armature: [{ name: 'A' }] }, null, { armature: 'Missing' }), /找不到 armature/)
  ok('非法输入：明确报错')
}

console.log(`\n${pass} / 6 通过`)
