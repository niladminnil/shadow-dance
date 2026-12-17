// Reproduce a trace with node tools/edit-sequences-test.mjs [firstSeed] [count] [steps].
import assert from 'node:assert/strict'
import { State } from '../src/editor/state.js'
import { saveProject, openProjectFile } from '../src/editor/io.js'
import { createEmptyDoc, normalizeDoc } from '../src/core/spine.js'
import { createWorkspace, forkWorkspace } from '../src/headless/workspace.js'

const [first = 8192, count = 12, steps = 96] = process.argv.slice(2).map(Number)
for (const n of [first,count,steps]) assert.ok(Number.isSafeInteger(n) && n > 0)
const started = performance.now()
let reopens = 0, forks = 0
function initial() {
  const s = new State(), doc = createEmptyDoc()
  doc.bones.push({name:'arm',parent:'root',length:24})
  doc.slots.push({name:'sleeve',bone:'arm'})
  doc.skins.push({name:'night',attachments:{}})
  doc.animations.walk = {bones:{arm:{rotate:[{time:0,angle:0},{time:2,angle:30}]}}}
  s.loadDoc(doc, undefined, {name:'影舞-🦾', hiddenSlots:['sleeve']})
  return s
}
function snapshot(s) {
  return {doc: structuredClone(s.doc), layers:[...s.skel.skinLayers], hidden:[...s.hiddenSlots].sort()}
}
function check(s) {
  assert.ok(!s.editDepth && !s.pendingEdit, 'open edit after operation')
  const names = new Set(s.doc.bones.map(b => b.name))
  assert.equal(names.size,s.doc.bones.length)
  for (const b of s.doc.bones) assert.ok(!b.parent || names.has(b.parent))
  for (const slot of s.doc.slots) assert.ok(names.has(slot.bone))
  for (const name of s.hiddenSlots) assert.ok(s.skel.slotByName.has(name),'dangling hidden slot '+name)
  for (const b of s.skel.bones) for (const k of ['a','b','c','d','x','y']) assert.ok(Number.isFinite(b.world[k]))
}
async function reopen(s) {
  const data = await saveProject(s,{download:false})
  const copy = new State()
  await openProjectFile(copy,new File([data.text],data.name))
  const expected = snapshot(s)
  expected.doc = normalizeDoc(JSON.parse(JSON.stringify(expected.doc)))
  assert.deepEqual(snapshot(copy),expected)
  assert.equal(copy.dirty,false)
  assert.equal(copy.projectName,s.projectName)
  const canonical = JSON.parse((await saveProject(copy,{download:false})).text)
  delete canonical.savedAt
  const again = new State()
  await openProjectFile(again,new File([JSON.stringify(canonical)],data.name))
  const repeated = JSON.parse((await saveProject(again,{download:false})).text)
  delete repeated.savedAt
  assert.deepEqual(repeated,canonical,'second save drifted')
  check(copy)
  reopens++
}
for (let seed = first; seed < first + count; seed++) {
  let x = seed
  function pick(list) {
    x = (Math.imul(1664525,x)+1013904223) >>> 0
    return list[Math.floor(x/4294967296*list.length)]
  }
  const s = initial(), past = [], future = [], log = []
  try {
    for (let i=0; i<steps; i++) {
      const bones = s.doc.bones, slots = s.doc.slots
      const bone = pick(bones).name, slot = pick(slots)?.name
      const leaf = pick(bones.filter(b => b.parent && !bones.some(c => c.parent===b.name)))
      const ops = {
        add: () => s.addBone(bone,{x:i,y:-i,length:i+1}),
        addSlot: () => s.addSlot(bone,null),
        key: () => s.commit('key', () => s.setBonePose(bone,pick(['x','rotation','scaleY']),i+1,{key:true,time:i/60})),
        group: () => s.commit('nested',()=>s.commit('sub',()=>s.setBonePose(bone,'length',i+2))),
        skin: () => s.setSkin(s.skel.activeSkin==='night'?'default':'night'),
      }
      if (leaf) {
        ops.rename = () => s.renameBone(leaf.name,'腕'+i)
        ops.remove = () => s.deleteBone(leaf.name)
      }
      if (slot) {
        ops.removeSlot = () => s.deleteSlot(slot)
        ops.renameSlot = () => {
          const hidden = s.isSlotHidden(slot)
          s.renameSlot(slot,'袖'+i)
          assert.equal(s.isSlotHidden('袖'+i),hidden)
        }
        ops.hide = () => s.toggleSlotHidden(slot)
      }
      if (slots.length>1) ops.move = () => s.moveSlot(slots[0].name,1)
      const kind = pick([...Object.keys(ops), ...(past.length?['undo','undo']:[]), ...(future.length?['redo','redo']:[])])
      log.push(kind)
      const before = snapshot(s)
      if (kind==='undo' || kind==='redo') {
        const [from,to] = kind==='undo' ? [past,future] : [future,past]
        s[kind]()
        to.push(before)
        assert.deepEqual(snapshot(s),from.pop())
      } else {
        ops[kind]()
        past.push(before)
        if (past.length>60) past.shift()
        future.length = 0
      }
      check(s)
      assert.equal(s.undoStack.length,past.length)
      assert.equal(s.redoStack.length,future.length)
      if (i%11===0) await reopen(s)
      if (i%17===0 && past.length) {
        const fork = forkWorkspace(createWorkspace(s)).state
        const expected = snapshot(s)
        fork.undo()
        assert.deepEqual(snapshot(fork),past.at(-1))
        fork.redo()
        assert.deepEqual(snapshot(fork),expected)
        assert.deepEqual(snapshot(s),expected)
        forks++
      }
    }
    const tip = snapshot(s)
    const depth = past.length
    while (past.length) { future.push(snapshot(s)); s.undo(); assert.deepEqual(snapshot(s),past.pop()) }
    for (let j=0;j<depth;j++) { s.redo(); assert.deepEqual(snapshot(s),future.pop()) }
    assert.deepEqual(snapshot(s),tip)
    check(s)
    await reopen(s)
  } catch(e) {
    console.error({seed,step:log.length,last:log.slice(-12)})
    throw e
  }
}
const s=initial()
s.addBone('root')
s.undo()
const original=snapshot(s), rev=s.revision, dirty=s.dirty
assert.throws(()=>s.commit('outer',()=>s.commit('inner',()=>{
  s.addSlot('root','transient')
  throw Error('cancel')
})),/cancel/)
assert.deepEqual(snapshot(s),original)
assert.equal(s.revision,rev)
assert.equal(s.dirty,dirty)
assert.equal(s.undoStack.length,0)
assert.equal(s.redoStack.length,1)
check(s)
s.redo()
assert.equal(s.doc.bones.length,3)
console.log(JSON.stringify({first,count,steps,reopens,forks,ms:Math.round(performance.now()-started)}))
