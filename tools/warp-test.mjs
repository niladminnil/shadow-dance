import assert from 'node:assert/strict'
import { createEmptyDoc, normalizeDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
import { serializeDoc } from '../src/core/spine-write.js'
import { retargetStudio } from '../src/core/controller.js'
import { compileWarp, warpOffsets, interpolateForm, blankForm } from '../src/core/warp.js'
import { newWarp, prepareWarp, swayForms, tessellateRegion } from '../src/editor/warp.js'

const target={slot:'face',skin:'default',attachment:'eye'}
const doc=createEmptyDoc(), region={type:'region',width:100,height:200,path:'part',color:'80ffffff'}
doc.slots.push({name:'face',bone:'root',attachment:'eye'})
doc.skins[0].attachments.face={eye:region}
const mesh=tessellateRegion(region,'eye')
assert.equal(mesh.color,region.color)
assert.deepEqual(mesh.vertices.slice(0,2),[-50,100])
assert.deepEqual(mesh.vertices.slice(-2),[50,-100])
const trimmed=tessellateRegion(region,'eye',{width:50,height:100,originalWidth:100,originalHeight:200,offsetX:25,offsetY:50})
assert.deepEqual(trimmed.vertices.slice(0,2),[-25,50])
assert.deepEqual(trimmed.uvs.slice(-2),[0.75,0.75])
const model=newWarp(target,[])
model.forms=swayForms()
const sk=new Skeleton(doc)
const compiled=compileWarp(sk,sk.slots[0],mesh)
assert.equal(compiled.length,200)
const mid=interpolateForm(model.forms,0.5,0.5)
for(let i=0;i<32;i++) {
  const expected=[4,5,7,8].reduce((v,j)=>v+model.forms[j][i]/4,0)
  assert.ok(Math.abs(mid[i]-expected)<1e-9)
}
model.path=[[0,0],[1,1],[-1,-1],[0,0]]
model.duration=1
const before=JSON.stringify(doc)
assert.throws(()=>prepareWarp(doc,model,mesh,{length:1e6},'bake'),RangeError)
assert.equal(JSON.stringify(doc),before)
const plan=prepareWarp(doc,model,mesh,compiled,'live')
assert.equal(JSON.stringify(doc),before)
plan.apply()
const baked=prepareWarp(doc,model,mesh,compiled,'bake')
baked.apply()
assert.notEqual(prepareWarp(doc,model,mesh,compiled,'bake').name,baked.name)
const runtime=new Skeleton(normalizeDoc(JSON.parse(JSON.stringify(doc))))
const clip=(sk,name,t)=>{
  sk.applyAnimationAtTime(name,t)
  const slot=sk.slots[0]
  return sk.computeMeshVertices(slot,sk.getAttachment(0,'eye'),slot.deform?.data)
}
const close=(a,b,eps=0.001)=>{
  assert.equal(a.length,b.length)
  for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i]-b[i])<eps,`offset ${i} ${a[i]} vs ${b[i]}`)
}
for(const version of ['3.8.99','4.2.0','4.3.0']){
  const exported=serializeDoc(doc,{version})
  const imported=new Skeleton(normalizeDoc(exported))
  for(let i=0;i<=60;i++){
    const v=clip(runtime,plan.name,i/60)
    close(v,clip(runtime,baked.name,i/60))
    close(v,clip(imported,baked.name,i/60))
  }
}
runtime.inputOverrides={[model.xInput]:-1,[model.yInput]:1}
close(clip(runtime,plan.name,0).slice(0,2),[-64,122])
assert.equal(clip(runtime,baked.name,0)[0],-50)
retargetStudio(doc,'input',model.xInput,'left')
assert.equal(doc.studio.warps[0].xInput,'left')
retargetStudio(doc,'slot','face','new')
assert.equal(doc.studio.warps[0].slot,'new')
assert.equal(doc.animations[baked.name].__editor.warpBaked.slot,'new')
retargetStudio(doc,'input','left',null)
assert.equal(doc.studio.warps.length,0)

// Two influences with a quarter-turn and nonuniform scale must receive different
// local offsets but result in the same setup-world translation.
const rig=createEmptyDoc()
rig.bones.push({name:'child',parent:'root',rotation:90,scaleX:2})
rig.slots.push({name:'face',bone:'root',attachment:'eye'})
const weighted={type:'mesh',uvs:[0,0,1,0,1,1],triangles:[0,1,2],bones:[],vertices:[]}
for(const [x,y] of [[0,0],[100,0],[100,100]]) {
  weighted.bones.push(2,0,1)
  weighted.vertices.push(x,y,0.4,y/2,-x,0.6)
}
rig.skins[0].attachments.face={eye:weighted}
const wrig=new Skeleton(rig)
wrig.updateWorldTransform()
const w=compileWarp(wrig,wrig.slots[0],weighted)
const form=blankForm().map((v,i)=>i%2?-0.2:0.1)
const vec=warpOffsets(w,form)
close(wrig.computeMeshVertices(wrig.slots[0],weighted,vec),[10,-20,110,-20,110,80])
weighted.bones[0]=-1
assert.equal(compileWarp(wrig,wrig.slots[0],weighted),null)
console.log('PASS XY / FFD round trip (3.8, 4.2, 4.3), weighted inverse, trim, cancel, budget, retarget')
