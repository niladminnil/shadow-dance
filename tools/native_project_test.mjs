import assert from 'node:assert/strict'
import { State } from '../src/editor/state.js'
import { Assets } from '../src/core/assets.js'
import { createEmptyDoc } from '../src/core/spine.js'
import { importFiles, loadLocalBundle, markProjectSaved, openProjectFile, saveProject } from '../src/editor/io.js'

const state = new State()
const doc = createEmptyDoc()
doc.bones.push({ name: 'arm', parent: 'root' })
doc.slots.push({ name: 'armSlot', bone: 'arm' })
doc.animations.idle = { bones: {}, slots: {} }
doc.skins.push({ name: 'alternate', attachments: {} })
state.loadDoc(doc, new Assets(), { name: 'native-project' })
state.setSkin('alternate')
state.toggleSlotHidden('armSlot')
state.cam.x = 37

const pendingSave = saveProject(state, { download: false })
const lateBone = state.addBone('root')
assert(state.doc.bones.some((bone) => bone.name === lateBone))
const saved = await pendingSave
assert.equal(state.dirty, true, 'serialization must preserve the dirty flag')
assert.equal(markProjectSaved(state, saved.revision), false, 'an older save must leave new edits dirty')
assert.deepEqual(saved.payload.doc.bones.map(({ name }) => name), ['root', 'arm'])
assert.deepEqual(saved.payload.editor.hiddenSlots, ['armSlot'])

const file = new File([saved.text], 'native-project.ossa.json', { type: 'application/json' })
function checkRestored(restored) {
  assert.equal(restored.projectName, 'native-project')
  assert.deepEqual(restored.doc.bones.map(({ name }) => name), ['root', 'arm'])
  assert(restored.hiddenSlots.has('armSlot'))
  assert.equal(restored.skel.activeSkin, 'alternate')
  assert.equal(restored.cam.x, 37)
  assert.equal(restored.dirty, false)
}
const manual = new State()
await openProjectFile(manual, file)
checkRestored(manual)
const dropped = new State()
assert.equal(await importFiles(dropped, [{ name: file.name, file }]), true)
checkRestored(dropped)

const originalFetch = globalThis.fetch
try {
  globalThis.fetch = async () => new Response(saved.text)
  const fromPath = new State()
  const loaded = await loadLocalBundle(fromPath, 'C:\\projects\\native-project.ossa.json')
  assert.equal(loaded.native, true)
  checkRestored(fromPath)
  globalThis.fetch = async () => new Response(JSON.stringify({ app: 'ossa', version: 2, doc }))
  await assert.rejects(loadLocalBundle(fromPath, 'C:\\projects\\future.ossa.json'), /版本/)
  checkRestored(fromPath)
} finally {
  globalThis.fetch = originalFetch
}
const current = await saveProject(state, { download: false })
assert.equal(markProjectSaved(state, current.revision), true)
assert.equal(state.dirty, false)
console.log('原生工程测试通过，覆盖手动/拖入/本地打开、视图状态、保存快照和脏标记')
