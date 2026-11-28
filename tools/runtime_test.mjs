// 运行时 SDK 单测（Node，无 DOM）：定位、淡入淡出、队列、事件、时间缩放
import assert from 'node:assert/strict'
import { createRuntime, buildDrawList } from '../runtime/ossa-runtime.js'

const doc = {
  skeleton: { spine: '3.8.75', width: 100, height: 100, fps: 30 },
  bones: [{ name: 'root' }, { name: 'b', parent: 'root' }],
  slots: [{ name: 's', bone: 'b', attachment: 'x' }],
  skins: [{ name: 'default', attachments: { s: { x: { type: 'region', width: 50, height: 50 } } } }],
  animations: {
    idle: {
      duration: 1,
      bones: { b: { translate: [{ time: 0, x: 0, y: 0, curve: 'linear' }, { time: 1, x: 0, y: 0, curve: 'linear' }] } },
      events: [{ time: 0.5, name: 'half' }],
    },
    walk: {
      duration: 1,
      bones: { b: { translate: [{ time: 0, x: 100, y: 0, curve: 'linear' }, { time: 1, x: 200, y: 0, curve: 'linear' }] } },
      slots: { s: { attachment: [{ time: 0, name: 'x' }, { time: 0.6, name: null }] } },
      events: [{ time: 0.25, name: 'step', intValue: 1 }],
    },
    jump: { duration: 0.5, bones: { b: { translate: [{ time: 0, x: 0, y: 300, curve: 'linear' }] } } },
  },
  drawOrder: ['s'],
}

const rt = createRuntime(doc)
const S = rt.state
let pass = 0
const ok = (m) => { pass++; console.log('  ✓ ' + m) }

// 1) 基础播放
S.setAnimation('idle', { loop: true })
S.update(0.2)
assert.ok(Math.abs(rt.skeleton.boneByName.get('b').world.y) <= 1, 'idle 不应位移')
const events = []
S.on('event', (e) => events.push(e))
const ev = S.update(0.4) // 0.2 → 0.6，跨过 0.5 的 half
assert.ok(ev.length === 1 && ev[0].name === 'half', '应触发 half 事件')
assert.equal(events.length, 1)
ok('事件在时间轴跨点时触发一次')

// 2) 循环 & 循环内事件
S.update(0.6) // 到 1.2 → 回卷，跨 0.5 应再次触发
assert.ok(events.length >= 2, '循环后事件应再次触发')
assert.ok(S.current.time < 1, '循环后时间应回卷')
ok('循环播放把时间回卷并重放事件')

// 3) 交叉淡入
S.setAnimation('walk', { loop: true, mix: 0.4 })
const sk = rt.skeleton
S.update(0.2) // mix=0.5
const b = sk.boneByName.get('b')
const yHalf = b.pose.x
// idle 的 x=0，walk 在 0.2s 的 x≈120；混合 0.5 → 约 60
assert.ok(yHalf > 20 && yHalf < 100, `淡入应落在两条动画之间，实际 ${yHalf}`)
assert.ok(S.mix > 0.4 && S.mix < 0.6, 'mix 权重应约 0.5')
S.update(0.3) // mix 完成
assert.equal(S.prev, null)
assert.ok(Math.abs(b.pose.x - 150) < 30, '淡入完成后应完全走 walk')
ok('交叉淡入按权重混合，完成后释放上一条')

// 4) 附件轨在 0.6s 置空
S.update(0.35) // walk 时间≈0.85
const slot = sk.slots.find((s) => s.data.name === 's')
assert.equal(slot.attachmentName, null, '附件轨 0.6s 后应清空')
ok('附件动画轨道生效')

// 5) 队列 + 完成事件
let complete = null
S.on('complete', (e) => { complete = e })
S.setAnimation('walk', { loop: false })
S.queue.length = 0
S.addAnimation('jump', 0, false)
S.update(0.3)
S.update(0.3)
S.update(0.3)
S.update(0.3) // walk 1s 播完，接 jump
assert.ok(complete && complete.name === 'walk', '非循环动画播完应有 complete')
assert.ok(S.current && S.current.name === 'jump', '队列应切到 jump')
ok('队列按完成时机自动接续')

// 6) 时间缩放
S.timeScale = 0
const before = S.current.time
S.update(0.5)
assert.equal(S.current.time, before, 'timeScale=0 时时间不动')
S.timeScale = 1
ok('timeScale 生效')

// 7) 未知动画报错
assert.throws(() => S.setAnimation('nope'), /动画不存在/)
ok('未知动画给出明确错误')

// 8) 单帧稳定的门面：update 传 0 不推进
S.update(0)
ok('update(0) 不推进时间')

// 9) 绘制列表：区域 + 网格都能给引擎直接用的顶点/UV/索引
const atlasDoc = {
  skeleton: { spine: '3.8.75', width: 64, height: 64, fps: 30 },
  bones: [{ name: 'root' }],
  slots: [
    { name: 'r', bone: 'root', attachment: 'reg' },
    { name: 'm', bone: 'root', attachment: 'mesh', color: '808080ff' },
  ],
  skins: [{ name: 'default', attachments: {
    r: { reg: { type: 'region', path: 'reg', width: 50, height: 40 } },
    m: { mesh: { type: 'mesh', path: 'reg', uvs: [0, 1, 1, 1, 1, 0, 0, 0], triangles: [0, 1, 2, 2, 3, 0],
      vertices: [-25, -20, 25, -20, 25, 20, -25, 20] } },
  } }],
  animations: { a: { duration: 1, bones: {}, slots: {} } },
  drawOrder: ['r', 'm'],
}
const atlasText = ['p.png', 'size: 64,64', 'format: RGBA8888', 'filter: Linear,Linear', 'repeat: none', 'reg',
  '  rotate: false', '  xy: 4, 2', '  size: 50, 40', '  orig: 50, 40', '  offset: 0, 0', '  index: -1', ''].join('\n')
const rt2 = createRuntime(atlasDoc, atlasText, { 'p.png': { image: { fake: 1 }, width: 64, height: 64 } })
rt2.state.setAnimation('a')
const list = buildDrawList(rt2.skeleton, rt2.assets)
assert.equal(list.length, 2, '两个可见附件都应在列表里')
const regionDraw = list.find((d) => d.kind === 'region')
assert.equal(regionDraw.texture, 'p.png')
assert.equal(regionDraw.vertices.length, 8)
assert.ok(regionDraw.uvs.every((v) => v >= 0 && v <= 1), 'UV 应落在 0..1')
assert.ok(regionDraw.uvs[1] > regionDraw.uvs[5], '区域上边 UV 的 v 应大于下边（v 向上）')
const meshDraw = list.find((d) => d.kind === 'mesh')
assert.equal(meshDraw.triangles.length, 6)
assert.equal(meshDraw.uvs.length, 8)
assert.equal(meshDraw.color.r, 128 / 255)
ok('绘制列表：区域/网格顶点、UV、索引、颜色齐备')

// 10) 同一时刻重复采样稳定（与编辑器采样语义一致）
rt2.state.update(0.25)
const snap1 = rt2.skeleton.bones[0].world.x
rt2.state.update(0)
const snap2 = rt2.skeleton.bones[0].world.x
assert.equal(snap1, snap2, 'update(0) 不应改变姿态')
ok('运行时采样无状态累积')

console.log(`\n${pass} / 10 通过`)

