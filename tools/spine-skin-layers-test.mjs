import assert from 'node:assert/strict'
import { recommendSkinLayers } from '../src/core/appearance.js'
import { Skeleton } from '../src/core/skeleton.js'
import { createEmptyDoc } from '../src/core/spine.js'
import { State } from '../src/editor/state.js'
import { openProjectFile, saveProject } from '../src/editor/io.js'

const doc = createEmptyDoc()
doc.bones.push(
  { name: 'bodyBone', parent: 'root', skin: true },
  { name: 'hairBone', parent: 'root', skin: true },
)
doc.slots.push(
  { name: 'body', bone: 'bodyBone', attachment: 'shirt' },
  { name: 'hair', bone: 'hairBone', attachment: 'style' },
  { name: 'prop', bone: 'root', attachment: 'item' },
)
doc.skins.push(
  { name: 'full_skins/0_original', bones: ['bodyBone', 'hairBone'], attachments: {
    body: { shirt: { type: 'mesh', path: 'shirt-original', vertices: [1, 2, 3, 4, 5, 6] } },
    hair: { style: { path: 'hair-original' } },
  } },
  { name: 'clothes/Jacket', bones: ['bodyBone'], attachments: {
    body: { shirt: { type: 'linkedmesh', skin: 'full_skins/0_original', parent: 'shirt', path: 'jacket' } },
  } },
  { name: 'hair/Short', bones: ['hairBone'], attachments: { hair: { style: { path: 'hair-short' } } } },
  { name: 'decoration/Lamp', attachments: { prop: { item: { path: 'lamp' } } } },
  { name: 'decoration/Null', attachments: {} },
)
doc.animations.idle = { bones: {} }

const recommend = recommendSkinLayers(doc)
assert.deepEqual(recommend, ['full_skins/0_original'])
const skeleton = new Skeleton(doc)
const paths = (rig) => rig.slots.map((slot) => rig.currentAttachment(slot)?.path ?? null)
assert.deepEqual(paths(skeleton), [null, null, null], 'inactive variants must not fill missing slots')
skeleton.setSkinLayers(recommend)
skeleton.resetPose()
assert.deepEqual(paths(skeleton), ['shirt-original', 'hair-original', null])

const combination = ['clothes/Jacket', 'hair/Short', 'decoration/Null']
skeleton.setSkinLayers(combination)
skeleton.resetPose()
assert.deepEqual(paths(skeleton), ['jacket', 'hair-short', null])
assert.deepEqual(skeleton.currentAttachment(skeleton.slots[0]).vertices, [1, 2, 3, 4, 5, 6])
assert.equal(skeleton.getAttachment(skeleton.slots[2].index, 'item'), null)

const state = new State()
state.loadDoc(doc, undefined, { skinLayers: recommend })
state.setSkinLayers([...recommend, ...combination])
assert.deepEqual(paths(state.skel), ['jacket', 'hair-short', null], 'later layers override matching placeholders')
state.undo()
assert.deepEqual(paths(state.skel), ['shirt-original', 'hair-original', null])
state.redo()
assert.deepEqual(paths(state.skel), ['jacket', 'hair-short', null])
state.rebuild()
assert.deepEqual(state.skel.skinLayers, [...recommend, ...combination])

const saved = await saveProject(state, { download: false })
const reopened = new State()
await openProjectFile(reopened, new File([saved.text], 'wardrobe.ossa.json'))
assert.deepEqual(reopened.skel.skinLayers, [...recommend, ...combination])
assert.deepEqual(paths(reopened.skel), ['jacket', 'hair-short', null])

console.log('Spine skin layers: strict fallback, linked mesh inheritance, precedence, undo and project round trip')
