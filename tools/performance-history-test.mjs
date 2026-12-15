// Run with node --expose-gc and OSSA_STRESS=1 for the large history benchmark.
// Set OSSA_PERF_BASE to a previous release to replay the same workload there.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const root = process.env.OSSA_PERF_BASE || resolve(import.meta.dirname, '..')
const moduleAt = file => import(pathToFileURL(resolve(root, file)))
const { State } = await moduleAt('src/editor/state.js')
const { createWorkspace, forkWorkspace } = await moduleAt('src/headless/workspace.js')

const stress = process.env.OSSA_STRESS === '1'
const bones = stress ? 1000 : 24
const edits = stress ? 30 : 12
const doc = { bones: [{ name: 'root' }], slots: [], animations: { idle: { bones: {} } } }
for (let i = 0; i < bones; i++) {
  const name = 'joint' + i
  doc.bones.push({ name, parent: 'root', x: i, y: i })
  doc.animations.idle.bones[name] = { rotate: Array.from({ length: 60 }, (_, k) => ({ time: k / 30, angle: (i + k) % 360 })) }
}
const s = new State()
s.loadDoc(doc)
const first = state => state.doc.animations.idle.bones.joint0.rotate[1]
const stats = { bones: bones + 1, keys: bones * 60, edits }
const heap = () => { global.gc?.(); return process.memoryUsage().heapUsed / 1048576 }
const start = heap()
let t = performance.now()
for (let i = 1; i <= edits; i++) s.commit('change ' + i, () => { first(s).angle++ })
stats.editsMs = Math.round(performance.now() - t)
if (global.gc) stats.retainedMiB = +(heap() - start).toFixed(2)
t = performance.now()
const fork = forkWorkspace(createWorkspace(s))
stats.forkMs = Math.round(performance.now() - t)
if (global.gc) stats.forkAdditionalMiB = +(heap() - start - stats.retainedMiB).toFixed(2)
fork.state.undo()
assert.equal(first(fork.state).angle, edits)
assert.equal(first(s).angle, edits + 1)
first(fork.state).angle = -100
s.undo()
assert.equal(first(s).angle, edits)
s.redo()
assert.equal(first(s).angle, edits + 1)
s.setPlaying(true)
t = performance.now()
for (let i = 0; i < 240; i++) s.advancePlayback(1 / 60)
stats.play240ms = Math.round(performance.now() - t)
assert.equal(s.duration(), 1.9667)
s.doc.animations.idle.events = [{ time: 22 }]
s.emit('keys')
assert.equal(s.duration(), 22)
s.commit('shorten', () => { delete s.doc.animations.idle.events; assert.equal(s.duration(), 1.9667) })
s.undo()
assert.equal(s.duration(), 22)
s.redo()
assert.equal(s.duration(), 1.9667)
console.log(JSON.stringify(stats))

const small = new State()
for (let i = 0; i < 67; i++) small.commit('move', () => { small.doc.index = i })
assert.equal(small.undoStack.length, 60)
for (let i = 0; i < 60; i++) { small.undo(); assert.equal(small.doc.index, 65 - i) }
for (let i = 0; i < 60; i++) { small.redo(); assert.equal(small.doc.index, 7 + i) }
small.doc.special = { ['__proto__']: { x: 1 }, constructor: -0, sparse: [, , 5], nan: NaN }
small.commit('nested', () => small.commit('inner', () => { small.doc.special.__proto__.x = 7 }))
small.undo()
assert.deepEqual(small.doc.special, { ['__proto__']: { x: 1 }, constructor: -0, sparse: [, , 5], nan: NaN })
small.redo()
assert.equal(small.doc.special.__proto__.x, 7)
const alias = small.doc.special
small.doc.alias = alias
small.commit('alias', () => { small.doc.alias = null })
small.undo()
assert.equal(small.doc.alias, small.doc.special)
if (!process.env.OSSA_PERF_BASE) {
  small.doc.bones.push({ name: 'child', parent: 'root' })
  small.snapshotDir = 'A'
  small.loadDoc({ bones: [{ name: 'other' }], slots: [] })
  small.snapshotDir = 'B'
  small.undo()
  assert.equal(small.snapshotDir, 'A')
  small.redo()
  assert.equal(small.snapshotDir, 'B')
}
console.log('PASS history limits, independent forks, playback duration, nested edits, unusual keys, sparse arrays and aliases')
