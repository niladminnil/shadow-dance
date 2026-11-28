#!/usr/bin/env node
// 审查回归：核心数据/约束/删骨骼/撤销（可在 Node 里直接跑，不需要浏览器）
import assert from 'node:assert/strict'
import { normalizeDoc, serializeDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
import { State } from '../src/editor/state.js'
import { decodeMesh } from '../src/core/mesh.js'

let pass = 0
let fail = 0
function test(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name) } catch (e) { fail++; console.log('  ✗ ' + name + ' — ' + (e.message || e)) }
}

function doc(spec) {
  return normalizeDoc({
    skeleton: { spine: '4.2.0', width: 400, height: 400, fps: 30 },
    bones: [], slots: [], skins: [{ name: 'default', attachments: {} }],
    animations: {}, ik: [], transform: [], path: [], events: {}, ...spec,
  })
}

// ---------------------------------------------------------------- 1. 加权顶点解码
test('加权顶点：合法数据往返不改变权重', () => {
  const d = doc({
    bones: [{ name: 'root' }, { name: 'b1', parent: 'root', x: 20, length: 40 }],
    slots: [{ name: 's', bone: 'root', attachment: 'm' }],
    skins: [{ name: 'default', attachments: { s: { m: { type: 'mesh', uvs: [0, 0, 1, 1], triangles: [0, 1, 0], vertices: [1, 1, 5, 0, 1, 1, 1, 6, 0, 0.5] } } } }],
  })
  const att = d.skins[0].attachments.s.m
  assert.deepEqual(att.bones, [1, 1, 1, 1], 'bones 结构应为 [count, boneIdx, count, boneIdx]')
  assert.equal(att.vertices.length, 6)
  for (const v of att.vertices) assert.ok(Number.isFinite(v), 'weights 不应出现 NaN')
})

test('加权顶点：数据被截断时不产生 NaN / undefined', () => {
  const d = doc({
    bones: [{ name: 'root' }, { name: 'b1', parent: 'root' }],
    slots: [{ name: 's', bone: 'root', attachment: 'm' }],
    // uvs 声明 2 个顶点；顶点 0 只有 2 个影响被写完，第二个影响缺 x/y/w
    skins: [{ name: 'default', attachments: { s: { m: { type: 'mesh', uvs: [0, 0, 1, 1], triangles: [0, 1, 0], vertices: [1, 1, 5, 0, 1, 1, 1] } } } }],
  })
  const att = d.skins[0].attachments.s.m
  for (const v of att.vertices) assert.ok(Number.isFinite(v), 'weights 不应出现 NaN')
  for (const b of att.bones) assert.ok(Number.isFinite(b), 'bones 不应出现 undefined')
  const mesh = decodeMesh(att)
  assert.equal(mesh.verts[0].infl.length, 1)
  assert.deepEqual(mesh.verts[0].infl[0], { boneIndex: 1, x: 5, y: 0, w: 1 })
})

// ---------------------------------------------------------------- 2. 约束状态
test('约束状态：切到不含 IK 时间轴的动画时回到 setup 值', () => {
  const d = doc({
    bones: [
      { name: 'root' },
      { name: 'b1', parent: 'root', x: 10, length: 40 },
      { name: 'b2', parent: 'b1', x: 40, length: 40 },
      { name: 'tgt', parent: 'root', x: 80, y: 30 },
    ],
    slots: [],
    ik: [{ name: 'ik', bones: ['b1', 'b2'], target: 'tgt', mix: 0 }],
    animations: {
      withIk: { ik: { ik: [{ time: 0, mix: 0.9, bendPositive: false, stretch: true }] } },
      withoutIk: { bones: { b1: { rotate: [{ time: 0, angle: 10 }] } } },
    },
  })
  const sk = new Skeleton(d)
  sk.applyAnimationAtTime('withIk', 0)
  const c = sk.iks[0]
  assert.ok(Math.abs(c.mix - 0.9) < 1e-9, 'IK 时间轴应生效')
  sk.applyAnimationAtTime('withoutIk', 0)
  assert.equal(c.mix, 0, '切换到无 IK 轨道的动画后 mix 应回到 0')
  assert.equal(c.bendPositive, true, 'bendPositive 应回到 setup')
  assert.equal(c.stretch, false, 'stretch 应回到 setup')
})

// ---------------------------------------------------------------- 3. 删除骨骼后的权重下标
test('删除骨骼：加权网格的骨骼下标同步前移', () => {
  const d = doc({
    bones: [{ name: 'b0' }, { name: 'b1', parent: 'b0', x: 30 }, { name: 'b2', parent: 'b0', x: 60, length: 20 }],
    slots: [{ name: 's', bone: 'b2', attachment: 'm' }],
    skins: [{ name: 'default', attachments: { s: { m: { type: 'mesh', uvs: [0, 0, 1, 1, 2, 2], triangles: [0, 1, 2], vertices: [1, 2, 10, 0, 1, 1, 2, 20, 0, 0.5, 1, 0, 0, 0, 0.5] } } } }],
  })
  const st = new State()
  st.loadDoc(d)
  const att = st.doc.skins[0].attachments.s.m
  assert.deepEqual(att.bones, [1, 2, 1, 2, 1, 0])
  st.deleteBone('b1')
  assert.deepEqual(st.doc.bones.map((b) => b.name), ['b0', 'b2'])
  assert.deepEqual(att.bones, [1, 1, 1, 1, 1, 0], '原下标 2 应变成 1')
  assert.equal(st.skel.bones[1].name, 'b2')
  for (const v of att.vertices) assert.ok(Number.isFinite(v))
})

test('删除骨骼：整块绑在删除骨骼上的顶点改绑插槽骨骼，不出现 0 权重', () => {
  const d = doc({
    bones: [{ name: 'b0' }, { name: 'b1', parent: 'b0', x: 30 }],
    slots: [{ name: 's', bone: 'b0', attachment: 'm' }],
    skins: [{ name: 'default', attachments: { s: { m: { type: 'mesh', uvs: [0, 0, 1, 1], triangles: [0, 1, 0], vertices: [1, 1, 10, 0, 1, 1, 1, 40, 0, 1] } } } }],
  })
    const st = new State()
  st.loadDoc(d)
  const att = st.doc.skins[0].attachments.s.m
  st.deleteBone('b1')
  const mesh = decodeMesh(att)
  for (const v of mesh.verts) {
    assert.ok(v.infl.length >= 1, '每个顶点至少一个影响')
    const sum = v.infl.reduce((a, f) => a + f.w, 0)
    assert.ok(Math.abs(sum - 1) < 1e-6, '权重和应为 1')
  }
  // b1 在 x=30，顶点世界 x = 40；改绑 b0 后局部坐标应为 40，仍保持世界位置
  const rebound = mesh.verts.find((v) => v.infl[0].boneIndex === 0 && Math.abs(v.infl[0].x - 40) < 1e-3)
  assert.ok(rebound, '原先绑在 b1 的顶点应以世界位置改绑 b0')
})

// ---------------------------------------------------------------- 4. 撤销嵌套
test('撤销：嵌套 beginEdit/endEdit 只产生一个快照', () => {
  const st = new State()
  const before = st.undoStack.length
  st.beginEdit('外层')
  st.beginEdit('内层')
  st.doc.skeleton.width = 999
  st.endEdit()
  st.doc.skeleton.height = 999
  st.endEdit()
  assert.equal(st.undoStack.length, before + 1, '嵌套只应压入一个快照')
  st.undo()
  assert.equal(st.doc.skeleton.width, 400, '一次撤销应回到外层编辑之前')
  assert.equal(st.doc.skeleton.height, 400)
})

// ---------------------------------------------------------------- 5. 采样一致性
test('采样：同一时间点重复采样结果稳定（无状态累积）', () => {
  const d = doc({
    bones: [{ name: 'root' }, { name: 'b1', parent: 'root', length: 30 }],
    slots: [],
    ik: [{ name: 'ik', bones: ['b1'], target: 'root', mix: 1 }],
    animations: { a: { bones: { b1: { rotate: [{ time: 0, angle: 0 }, { time: 1, angle: 40 }] } } } },
  })
  const sk = new Skeleton(d)
  sk.applyAnimationAtTime('a', 0.25)
  const r1 = { rot: sk.boneByName.get('b1').pose.rotation, wx: sk.boneByName.get('b1').world.x }
  sk.applyAnimationAtTime('a', 0.75)
  sk.applyAnimationAtTime('a', 0.25)
  const r2 = { rot: sk.boneByName.get('b1').pose.rotation, wx: sk.boneByName.get('b1').world.x }
  assert.ok(Math.abs(r1.rot - r2.rot) < 1e-6, '同时间点旋转应一致')
  assert.ok(Math.abs(r1.wx - r2.wx) < 1e-6, '同时间点世界坐标应一致')
})

// ---------------------------------------------------------------- 6. 导出结构
test('导出：加权网格编码回 Spine 后结构合法', () => {
  const d = doc({
    bones: [{ name: 'root' }, { name: 'b1', parent: 'root' }],
    slots: [{ name: 's', bone: 'root', attachment: 'm' }],
    skins: [{ name: 'default', attachments: { s: { m: { type: 'mesh', uvs: [0, 0, 1, 1], triangles: [0, 1, 0], vertices: [1, 1, 5, 0, 1, 1, 1, 6, 0, 0.5] } } } }],
  })
  const out = serializeDoc(d, { version: '3.8.75' })
  const enc = out.skins[0].attachments.s.m.vertices
  assert.equal(enc[0], 1, '第一个数是影响数')
  assert.equal(enc[1], 1, '第二个数是骨骼下标')
  assert.equal(enc.length, 10)
})

console.log(`\n${pass} / ${pass + fail} 通过`)
if (fail) process.exit(1)
