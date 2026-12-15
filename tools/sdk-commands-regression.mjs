// SDK 事件、渲染、无头命令、事务和双引擎导出。无需 WebGL 或磁盘夹具。
import assert from 'node:assert/strict'
import { createRuntime, buildDrawList, MotionController } from '../runtime/ossa-runtime.js'
import { diffDoc, snapshotDoc } from '../src/headless/commands.js'
import { createWorkspace, forkWorkspace } from '../src/headless/workspace.js'
import { validateDoc } from '../src/core/validate.js'
import { exportGamePack, diffPixels } from '../src/core/game-export.js'
import { unzip } from '../src/core/zip.js'
import { createAssistantExecutor } from '../src/agent/undo-group.js'

const base = {
  bones: [{ name: 'root' }, { name: 'b', parent: 'root' }],
  slots: ['s', 't'].map(name => ({ name, bone: 'root', attachment: name })),
  skins: [{ name: 'default', attachments: {
    s: { s: { width: 10, height: 10, color: '80ffffff' } },
    t: { t: { width: 20, height: 10 } },
  } }],
  events: { half: { int: 5 } },
  animations: {
    'idle.1': {
      bones: { root: { translate: [{ time: 0, x: 20 }, { time: 1, x: 20 }], rotate: [{ time: 0, angle: 0 }] } },
      drawOrder: [{ time: 0.25, offsets: [{ slot: 's', offset: 1 }] }],
      events: [{ name: 'start' }, { name: 'half', time: 0.5 }, { name: 'end', time: 1 }],
    },
    jump: { duration: 1, bones: { root: { translate: [{ x: 80 }] } }, events: [{ name: 'up', time: 0.1 }] },
    empty: {},
  },
}
const runtime = () => createRuntime(structuredClone(base), null, { 's.png': { width: 10, height: 10 } })
const names = keys => keys.map(k => k.name)
const { state: player, skeleton, assets } = runtime()
assert.equal(typeof MotionController, 'function')
player.setAnimation('idle.1')
assert.deepEqual(player.update(0), [])
const first = player.update(0.5)
assert.deepEqual(names(first), ['start', 'half'])
assert.equal(first[1].intValue, 5)
const calls = buildDrawList(skeleton, assets)
assert.deepEqual(calls.map(c => c.slot), ['t', 's'])
assert.equal(calls[1].texture, 's.png')
assert.equal(calls[1].color.r, 128 / 255)
assert.deepEqual(names(player.update(0.5)), ['end', 'start'])
assert.deepEqual(player.update(0.1), [])
assert.deepEqual(names(player.update(2.4)), ['half', 'end', 'start', 'half', 'end', 'start', 'half'])
function simulate(deltas) {
  const { state } = runtime()
  state.setAnimation('idle.1').addAnimation('empty').addAnimation('jump', 0.2, false)
  const completed = []
  state.on('complete', e => completed.push(e.name))
  const events = deltas.flatMap(d => state.update(d))
  return { completed, events, current: state.current }
}
const queue = simulate([3])
assert.deepEqual(queue, simulate(Array(300).fill(0.01)))
assert.deepEqual(queue.completed, ['idle.1', 'empty', 'jump'])
assert.deepEqual(names(queue.events), ['start', 'half', 'end', 'up'])
player.setAnimation('jump', { mix: 1 }).update(0.5)
assert.equal(skeleton.bones[0].pose.x, 50)
assert.throws(() => player.update(Infinity))
console.log('PASS SDK 层序、事件边界、跨多轮、零长度队列、延迟、淡入')

const mask = structuredClone(base)
mask.slots.unshift({ name: 'cut', attachment: 'clip', bone: 'root' })
mask.skins[0].attachments.cut = { clip: { type: 'clipping', end: 's', vertexCount: 4, vertices: [-2,-2,0,-2,0,2,-2,2] } }
const clipped = createRuntime(mask)
const [s, t] = buildDrawList(clipped.skeleton, clipped.assets)
assert.ok(s.vertices.length && s.vertices.every((x, i) => i % 2 ? Math.abs(x) <= 2 : x >= -2 && x <= 0))
assert.ok(s.uvs.every(v => v >= 0.29 && v <= 0.71))
assert.equal(t.vertices.length, 8)
mask.skins[0].attachments.cut.clip.inverse=true
const inverse=createRuntime(mask)
const [outside]=buildDrawList(inverse.skeleton,inverse.assets)
let area=0
for(let i=0;i<outside.triangles.length;i+=3){
  const [a,b,c]=Array.from(outside.triangles.slice(i,i+3),x=>2*x)
  const v=outside.vertices
  area+=Math.abs((v[b]-v[a])*(v[c+1]-v[a+1])-(v[c]-v[a])*(v[b+1]-v[a+1]))/2
}
assert.ok(Math.abs(area-92)<1e-4)
assert.ok(outside.uvs.every(x=>x>=0 && x<=1))
console.log('PASS SDK 遮罩裁剪、UV 插值、结束插槽')

const work = createWorkspace()
const { state, commands } = work
const doc = structuredClone(base)
const mesh = {
  type: 'mesh', uvs: [0,0,1,0,1,1,0,1], triangles: [0,1,2,2,3,0], hull: 4,
  bones: Array(4).fill([2,0,1]).flat(),
  vertices: Array(4).fill([0,0,0.2, 0,0,0.8]).flat(),
}
doc.skins.push({ name: 'blue', attachments: { s: { s: mesh } } })
doc.animations['idle.1'].deform = { blue: { s: { s: [{ time: 0, vertices: Array.from({ length: 16 }, (_, i) => i + 1) }] } } }
state.loadDoc(doc, null, { skin: 'blue' })
state.autoKey = false
const before = snapshotDoc(state)
commands['keyframe.insert'].run({ bone: 'root', track: 'rotate', time: 0, value: 19 })
const diff = diffDoc(before, snapshotDoc(state))
assert.equal(diff.counts.changed, 1)
assert.equal(diff.changed[0].after, 19)
assert.equal(diff.changed[0].track, 'rotate')
assert.equal(diff.changed[0].animation, 'idle.1')
assert.equal(diff.changed[0].keyTime, 0)
const overflow = diffDoc([], Array(100).fill(0))
assert.equal(overflow.added.length, 50)
assert.equal(overflow.counts.added, 100)
assert.equal(overflow.truncated, true)
const fork = forkWorkspace(work)
const run = (cmd, args = {}) => fork.commands['mesh.' + cmd].run({ slot: 's', ...args })
assert.equal(run('lock', { indexes: [0] }).skin, 'blue')
assert.throws(() => run('lock', { indexes: [-1] }), { code: 'INVALID_ARGUMENT' })
assert.throws(() => run('limitInfluences', { max: 0 }), { code: 'INVALID_ARGUMENT' })
assert.equal(run('limitInfluences', { max: 1 }).changed, 4)
const deform = () => fork.state.doc.animations['idle.1'].deform.blue.s.s[0].vertices
assert.deepEqual(deform(), [3,4,7,8,11,12,15,16])
assert.equal(run('splitVertices').split, 2)
assert.deepEqual(deform(), [3,4,7,8,11,12,15,16,11,12,3,4])
assert.deepEqual(fork.state.meshAttachment('s').locks, [0,5])
assert.equal(fork.state.doc.skins[0].attachments.s.s.type, 'region')
fork.state.undo()
assert.equal(deform().length, 8)
assert.equal(state.meshAttachment('s').locks, undefined)
assert.equal(state.meshAttachment('s').uvs.length, 8)
const validation = commands['doc.validate'].run()
assert.deepEqual(validation.errors, [])
assert.ok(validation.warnings.some(w => w.code === 'TEXTURE_MISSING'))
const broken = snapshotDoc(state)
broken.bones[0].parent = 'b'
broken.skins[1].attachments.s.s.triangles[0] = 44
broken.skins[1].attachments.s.s.vertices[2] = 100
broken.animations['idle.1'].bones.root.rotate[0].angle = Infinity
const codes = validateDoc(broken).errors.map(e => e.code)
for (const code of ['BONE_CYCLE', 'MESH_TOPOLOGY', 'MESH_WEIGHT_SUM', 'NON_FINITE']) assert.ok(codes.includes(code), code)
const exported = commands['export.spine'].run({ version: '4.2.0' })
assert.ok(exported.report)
assert.equal(JSON.parse(exported.text).skeleton.spine, '4.2.0')
console.log('PASS 深层关键帧差异、手动打帧、校验、按皮肤编辑、变形重排、隔离与撤销')

let draws = 0, restored = false
const renderer = {
  begin(camera, size, bg) { assert.deepEqual(bg, [0, 0, 0, 0]); assert.ok(size.w > 0 && size.h > 0) },
  drawSkeleton(sk) { assert.notEqual(sk, state.skel); draws++ },
  flush() {}, resize() { restored = true },
  canvas: { toBlob(done) { done(new Blob(['frame'])) } },
}
const hash = snapshotDoc(state)
const { blob, manifest } = await exportGamePack(state, renderer, { fps: 2 })
const files = await unzip(await blob.arrayBuffer())
assert.deepEqual(JSON.parse(new TextDecoder().decode(files['Resources/ShadowDance/manifest.json'])), manifest)
assert.equal(manifest.clips.length, 3)
assert.equal(draws, 7)
assert.equal(manifest.clips[0].events[1].intValue, 5)
assert.ok(manifest.pivotX > 0 && manifest.pivotY > 0)
assert.ok(restored && files['Unity/ShadowDancePlayer.cs'] && files['Godot/shadow_dance_player.gd'])
for (const clip of manifest.clips) for (let i = 0; i < clip.count; i++) assert.ok(files['Resources/ShadowDance/' + clip.prefix + i + '.png'])
assert.deepEqual(snapshotDoc(state), hash)
console.log('PASS Unity / Godot 多动作帧、事件、轴心、清单、还原')

const batch = await exportGamePack(state, renderer, { fps: 1, allSkins: true, diff: false })
const variants = await unzip(await batch.blob.arrayBuffer())
const read = name => JSON.parse(new TextDecoder().decode(variants[name]))
const skins = read('skins.json').variants
assert.deepEqual(skins.map(v => v.skin), ['default', 'blue'])
for (const { skin, folder } of skins) {
  const child = read(folder + 'Resources/ShadowDance/manifest.json')
  assert.deepEqual(child.skinLayers, [skin])
  assert.equal(child.pivotX, batch.manifest.pivotX)
  assert.ok(variants[folder + 'Unity/ShadowDancePlayer.cs'])
}
assert.deepEqual(state.skel.skinLayers, ['blue'])
const delta = diffPixels({ width: 2, height: 1, data: [1,1,2,0, 255,0,0,255] }, { width: 2, height: 1, data: [2,2,2,0, 0,0,0,255] })
assert.equal(delta.changed, 1)
assert.equal(delta.ratio, 0.5)
assert.equal(delta.data[3], 0)
assert.equal(delta.data[7], 255)
console.log('PASS 多皮肤共用坐标、分包、像素差异和透明像素过滤')

const oldUndo = state.undoStack.length
const assistant = createAssistantExecutor(state, commands)
assistant('bone.create', { name: 'newBone', parent: 'root' })
assistant('doc.validate')
assistant('bone.update', { name: 'newBone', x: 12 })
assert.equal(state.undoStack.length, oldUndo + 1)
assert.equal(state.editDepth, 0)
state.undo()
assert.deepEqual(snapshotDoc(state), hash)
state.redo()
assert.equal(state.skel.boneByName.get('newBone').data.x, 12)
commands['bone.update'].run({ name: 'newBone', x: 15 })
assistant('bone.update', { name: 'newBone', x: 33 })
state.undo()
assert.equal(state.skel.boneByName.get('newBone').data.x, 15, '不得撤销助手轮次之外的用户修改')
console.log('PASS 助手整轮撤销、重做与手工修改边界')

const studioDoc = snapshotDoc(state)
const actor = JSON.stringify({ app: 'ossa', doc: studioDoc })
studioDoc.studio = {
  inputs: [{ name: 'speed', min: 0, max: 1, value: 0.2, listener: 'pointerX' }],
  drivers: [{ input: 'speed', target: 'b', field: 'rotation', from: 1, to: 0 }],
  transitions: [
    { from: 'idle.1', to: 'jump', input: 'speed', op: '>', threshold: 0.5 },
    { from: 'jump', to: 'idle.1', exit: 1 },
  ],
  cast: [{ name: 'copy', json: actor }],
  shots: [{ duration: 1, output: 'mix', nodes: [
    { kind: 'actor', name: 'A', clip: 'idle.1' },
    { kind: 'actor', name: 'B', source: 'copy', skin: 'blue' },
    { kind: 'blur', name: 'C', a: 'B', value: 5 },
    { kind: 'blend', name: 'mix', a: 'A', b: 'C', blend: 'multiply' },
  ] }],
}
studioDoc.animations.jump.studioInputs = { speed: [{ time: 0, value: 0.2 }] }
assert.deepEqual(validateDoc(studioDoc), { ok: true, errors: [], warnings: [] })
const data = studioDoc.studio
data.inputs.push({ name: 'speed' })
data.drivers.push({ input: 'unknown', clip: 'removed', from: 1, to: 1 }, { source: 'b', input: 'speed', target: 'b' })
data.transitions.push({ from: 'idle.1', to: 'jump' }, { from: 'jump', to: 'idle.1' }, { from: 'jump', to: 'empty' })
data.shots[0].nodes.push({ kind: 'blur', name: 'F', a: 'G' }, { kind: 'blend', name: 'G', a: 'F', b: 'missing' })
data.shots[0].nodes[1].skin = 'missing'
data.shots[0].nodes[2].value = NaN
data.cast.push({ name: 'broken', json: '{' })
studioDoc.animations.jump.studioInputs.missing = [{ time: 0, value: Infinity }]
const studioIssues = validateDoc(studioDoc)
const reported = [...studioIssues.errors, ...studioIssues.warnings].map(issue => issue.code)
for (const code of ['DUPLICATE_NAME', 'DRIVER_INPUT_MISSING', 'DRIVER_CLIP_MISSING', 'DRIVER_CONFLICT',
  'TRANSITION_IMMEDIATE_CYCLE', 'TRANSITION_SHADOWED', 'SHOT_NODE_CYCLE', 'SHOT_INPUT_MISSING',
  'SHOT_SKIN_MISSING', 'INPUT_TRACK_MISSING', 'CAST_PROJECT_INVALID', 'NON_FINITE']) assert.ok(reported.includes(code), code)
console.log('PASS 工作室参数、驱动、状态转换、角色与合成节点校验')
