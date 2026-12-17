import assert from 'node:assert/strict'
import { createEmptyDoc, normalizeDoc } from '../src/core/spine.js'
import { exportSkel, skelExportReport } from '../src/core/skel-write.js'
import { parseSkel } from '../src/core/skel.js'
import { skelFixtures } from './skel-fixtures.mjs'

const doc=createEmptyDoc()
assert.equal(parseSkel(exportSkel(doc)).version,'4.2.0')
assert.throws(()=>exportSkel(doc,{version:'3.8.99'}),/4\.2/)
assert.throws(()=>exportSkel({...doc,bones:[]}),/root/)
assert.throws(()=>exportSkel({...doc,bones:[{name:'root'},{name:'root'}]}),/重复/)
assert.throws(()=>exportSkel({...doc,slots:[{name:'bad',bone:'missing'}]}),/missing/)
doc.studio={pose:1}
assert.equal(skelExportReport(doc).lossless,false)
assert.equal(skelExportReport(doc,{omitStudio:true}).lossless,true)
assert.throws(()=>exportSkel({...createEmptyDoc(),bones:[{name:'a🦊'}]}),/BMP/)
assert.throws(()=>exportSkel({...createEmptyDoc(),bones:[{name:'b',x:NaN}]}),/无效/)
assert.throws(()=>exportSkel({...createEmptyDoc(),animations:{a:{extra:[1]}}}),/extra/)
assert.throws(()=>exportSkel({...createEmptyDoc(),animations:{a:{bones:{root:{rotate:[{time:1},{time:1+1e-9}]}}}}}),/重叠/)
assert.throws(()=>exportSkel({...createEmptyDoc(),animations:{a:{dst:{}}}},{omitStudio:true}),/dst/)
assert.throws(()=>exportSkel({...createEmptyDoc(),animations:{a:{duration:4}}}),/时长/)
const mesh={type:'mesh',uvs:[0,0,1,0,0,1],triangles:[0,1,2],hull:3,vertices:[1,0,0,0,1,1,0,5,0,1,1,1,4,4,1]}
const rig=normalizeDoc({
  bones:[{name:'root'},{name:'轴',parent:'root'}],slots:[{name:'s',bone:'轴',dark:'ffffff'}],
  skins:[{name:'alt',attachments:{s:{link:{type:'linkedmesh',skin:'default',parent:'main'}}}},
    {name:'default',attachments:{s:{main:mesh}}}],
  events:{'铃':{int:-2147483648,audio:'铃.ogg',volume:0,balance:-1}}
})
const b=exportSkel(rig)
assert.deepEqual(b,exportSkel(rig))
const copy=parseSkel(b).doc
assert.equal(copy.slots[0].dark,'ffffff')
assert.equal(copy.events['铃'].int,-2147483648)
assert.deepEqual(copy.skins[1].attachments.s.link.bones,mesh.bones)
assert.deepEqual(copy.skins[1].attachments.s.link.vertices,mesh.vertices)
mesh.vertices[2]=.3
assert.throws(()=>exportSkel(rig),/权重总和/)
mesh.vertices[2]=1
mesh.triangles[1]=3
assert.throws(()=>exportSkel(rig),/越界/)
mesh.triangles.pop()
assert.throws(()=>exportSkel(rig),/三角形数量/)
console.log('PASS SKEL setup, UTF-8, negative event, weighted and linked mesh, invalid data')
for (const [id,doc] of skelFixtures()) {
  const snapshot=structuredClone(doc)
  const bytes=exportSkel(doc)
  assert.deepEqual(doc,snapshot)
  assert.equal(skelExportReport(doc).bytes,bytes.length)
  assert.deepEqual(exportSkel(doc),bytes)
  const {doc:read}=parseSkel(bytes)
  for (const key of ['bones','slots','skins','ik','transform','path','physics']) {
    assert.deepEqual(read[key].map(v=>v.name),(doc[key]||[]).map(v=>v.name))
  }
  assert.deepEqual(Object.keys(read.animations),Object.keys(doc.animations))
  if (id==='exercise') {
    const a=read.animations['挥手']
    assert.deepEqual(a.events.map(e=>e.string),['声',''])
    assert.equal(a.events[0].volume,.5)
    assert.equal(a.events[0].balance,Math.fround(.2))
    assert.equal(a.drawOrder[0].offsets[0].offset,-1)
    assert.deepEqual(a.deform.default.layer['三角'][1].vertices,[-1,3,2,-1])
    assert.equal(a.attachments.default.token.coin.sequence[0].index,1)
    assert.equal(a.ik.reach[0].curveAbsolute.length,2)
    assert.equal(a.slots.layer.twoColor[0].curveAbsolute.length,7)
    assert.deepEqual(a.bones.root.translate[0].curveAbsolute[0],[.3,2,.8,3].map(Math.fround))
    assert.equal(a.physics.wind.reset[0].time,Math.fround(.4))
    assert.equal(a.paths.follow.position[0].value,.25)
    assert.equal(read.physics[0].mass,2)
  }
  console.log('PASS SKEL',id,bytes.length,'bytes',Object.keys(read.animations).length,'animations')
}

for (const [id,doc] of skelFixtures(true)) {
  const version='4.3.13'
  const bytes=exportSkel(doc,{version})
  const parsed=parseSkel(bytes), read=parsed.doc
  assert.equal(parsed.version,version)
  assert.deepEqual(Object.keys(read.animations),Object.keys(doc.animations))
  if (id==='unified' || id==='driven') {
    assert.equal(read.animations.play.drawOrderFolder[0].keys[0].offsets[0].slot,'last')
    assert.equal(read.slider[0].animation,'source')
    assert.equal(read.transform[0].properties.x.to.rotate.scale,2)
    assert.equal(read.skins[0].attachments.copy.leaf.slot,'base')
    assert.equal(read.skins[0].attachments.last.hole.inverse,true)
    if (id==='driven') assert.equal(read.slider[0].scale,Math.fround(.04))
    assert.throws(()=>exportSkel(doc),/跨槽链接/)
    const inPlace=structuredClone(doc)
    delete inPlace.skins[0].attachments.copy
    assert.throws(()=>exportSkel(inPlace),/slider/)
  }
  if (id==='scaled') {
    assert.equal(read.physics[0].scaleY,'volume')
    assert.equal(read.ik[0].scaleY,'volume')
    assert.equal(read.bones[1].iconRotation,18)
  }
  console.log('PASS SKEL',version,id,bytes.length,'bytes')
}
