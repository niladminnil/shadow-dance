import assert from 'node:assert/strict'
import { Assets } from '../src/core/assets.js'
import { importDragonBones, exportDragonBones, atlasToRegions } from '../src/core/dragonbones.js'
import { exportScml, exportBakedScml, exportScmlVariants, scmlCharacterMap } from '../src/core/scml.js'
import { normalizeDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'

const atlas = { name: 'native', imagePath: 'sheet.png', width: 100, height: 80,
  SubTexture: [{ name: 'body', x: 10, y: 5, width: 12, height: 14, frameX: -2, frameY: -1, frameWidth: 18, frameHeight: 20 },
    { name: 'other', x: 40, y: 2, width: 16, height: 24, rotated: true }] }
const regions = atlasToRegions(atlas)
assert.deepEqual([regions[0].offsetX,regions[0].offsetY,regions[0].originalWidth], [2,5,18])
assert.deepEqual([regions[1].width,regions[1].height,regions[1].u2], [24,16,.56])
const data = { name: 'variant', frameRate: 10, armature: [{name:'unused'}, {
  name:'actor', bone:[{name:'root',transform:{x:7,y:4,skX:40,skY:30,scX:2}}],
  slot:[{name:'body',parent:'root',displayIndex:1}],
  skin:[{name:'default',slot:[{name:'body',display:[{name:'body'},{name:'other'}]}]}],
  animation:[{name:'move',duration:10,bone:[{name:'root',
    translateFrame:[{x:0,y:0,duration:5},{x:50,y:32,duration:5}],scaleFrame:[{x:1.5,y:1,duration:10}]}],
    slot:[{name:'body',displayFrame:[{value:1,duration:4},{value:-1,duration:2},{value:0,duration:4}],
      colorFrame:[{color:{aM:25},duration:10}]}]}],
}] }
const { doc:raw, armature } = importDragonBones(data, [atlas], { armature:1 })
const doc = normalizeDoc(raw)
assert.equal(armature,'actor')
assert.equal(doc.slots[0].attachment,'other')
assert.equal(doc.skins[0].attachments.body.other.width,24)
const assets = new Assets()
assets.addRegions(regions,[{name:'sheet.png',image:{width:100,height:80},width:100,height:80}])
const result = exportDragonBones(doc,assets,{name:'test'})
assert.equal(result.images.length,1)
assert.equal(result.atlas[0].SubTexture[0].frameX,-2)
const back = normalizeDoc(importDragonBones(result.skeleton,result.atlas,{armature:'test'}).doc)
for (const d of [doc,back]) {
  const sk = new Skeleton(d)
  sk.applyAnimationAtTime('move',.5)
  assert.equal(sk.bones[0].pose.x,57)
  assert.equal(sk.bones[0].pose.scaleX,3)
  assert.equal(sk.slots[0].attachmentName,null)
  sk.applyAnimationAtTime('move',.8)
  assert.equal(sk.slots[0].attachmentName,'body')
  assert.equal(sk.slots[0].color.a,64/255)
}
const sheet = new Assets()
for (const key of ['body','other','variant']) sheet.addImage(key,{image:{width:20,height:15},width:20,height:15})
doc.skins.push({ name:'costume', attachments:{ body:{ body:{type:'region',path:'variant',width:20,height:15} } } })
const scml = exportScml(doc,sheet,{skinLayers:['default','costume'],entityName:'a & b'})
assert.match(scml.text,/a &amp; b/)
assert.deepEqual(scml.textures.map(t=>t.name).sort(),['other.png','variant.png'])
assert.equal((scml.text.match(/<object_ref /g) || []).length,2)
assert.match(scml.text,/<object folder="0" file="0"/)
assert.match(scml.text,/<object folder="0" file="1"/)
const characterMaps = [
  { id: 0, name: 'winter', entries: [{ folder: 0, file: 0, target_folder: 1, target_file: 0 },
    { folder: 0, file: 1 }] },
  { id: 2, name: 'mask', entries: [{ folder: 0, file: 0, target_folder: -1, target_file: -1 }] },
]
assert.equal(scmlCharacterMap(characterMaps).size, 0)
assert.equal(scmlCharacterMap(characterMaps, 0).get('0:0'), '1:0')
assert.equal(scmlCharacterMap(characterMaps, 'winter').get('0:1'), null)
assert.equal(scmlCharacterMap(characterMaps, ['winter', 2]).get('0:0'), null)
assert.throws(() => scmlCharacterMap(characterMaps, 'summer'), /character_map/)
const swap = scmlCharacterMap([{ id: 1, entries: [
  { folder: 0, file: 0, target_folder: 0, target_file: 1 },
  { folder: 0, file: 1, target_folder: 0, target_file: 0 },
] }], 1)
assert.deepEqual([...swap.values()], ['0:1','0:0'])
const multi = exportScmlVariants(doc, sheet)
assert.equal((multi.text.match(/<entity id=/g) || []).length,2)
assert.equal((multi.text.match(/<folder id=/g) || []).length,2)
assert.equal(new Set(multi.textures.map(t => t.name)).size,4)
for (const [id, name] of ['default','costume'].entries()) {
  const entity = multi.text.split('<entity id="' + id + '" name="' + name + '">')[1].split('</entity>')[0]
  assert.equal((entity.match(/<object folder=/g) || []).length,2)
  assert.ok([...entity.matchAll(/<object folder="(\d+)"/g)].every(match => match[1] === String(id)))
  for (const texture of multi.textures) assert.ok(multi.text.includes('name="' + texture.name + '"'))
}
const custom = exportScmlVariants(doc, sheet, { variants: [{ name: 'A & B', skinLayers: ['default','costume'] }] })
assert.match(custom.text,/name="A &amp; B"/)
assert.ok(custom.textures.some(texture => texture.name.endsWith('variant.png')))
assert.throws(() => exportScmlVariants(doc, sheet, { variants: ['absent'] }), /皮肤不存在/)
assert.throws(() => exportScmlVariants(doc, sheet, { variants: ['costume','costume'] }), /重复/)
const skel = new Skeleton(doc)
const baked = await exportBakedScml({ doc, assets:sheet, skel, fps:()=>10, projectName:'sample', hiddenSlots:[] },
  { begin(){}, drawSkeleton(){}, flush(){}, resize(){}, canvas:{toBlob(resolve){resolve(new Blob(['png']))}} })
assert.equal(baked.files.length,11)
assert.equal((baked.text.match(/<object_ref /g)||[]).length,11)
assert.match(baked.text,/frame_10.png/)
console.log('PASS DragonBones 5.5 native atlas, armatures, sample roundtrip, SCML character maps, multi-entity skins, swaps and baked frame references')
