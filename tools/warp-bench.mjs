// Identical workload with and without the XY warp. Run from the repository root.
import { createEmptyDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
import assert from 'node:assert/strict'
const doc=createEmptyDoc()
const vertices=[], uvs=[]
for(let y=0;y<=20;y++) for(let x=0;x<=20;x++) {
  vertices.push(x*5,y*5)
  uvs.push(x/20,1-y/20)
}
const mesh={type:'mesh',vertices,uvs,triangles:[]}
doc.slots.push({name:'part',bone:'root',attachment:'mesh'})
doc.skins[0].attachments.part={mesh}
doc.studio={inputs:['X','Y'].map(name=>({name,min:-1,max:1,value:0}))}
doc.animations.test={studioInputs:{X:[{time:0,value:0},{time:1,value:1}]},deform:{default:{part:{mesh:[{time:0,vertices:[1,2]}]}}}}
const model={slot:'part',skin:'default',attachment:'mesh',xInput:'X',yInput:'Y',forms:Array(9).fill(null)}
model.forms[5]=Array.from({length:32},(_,i)=>i%2?0:0.1)
for (const enabled of process.argv.includes('--xy')?[false,true]:[false]) {
  if(enabled)doc.studio.warps=[model]
  const skel=new Skeleton(doc), samples=[]
  const pose=t=>{
    skel.applyAnimationAtTime('test',t)
    const slot=skel.slots[0]
    return skel.computeMeshVertices(slot,mesh,slot.deform?.data)
  }
  for(let i=0;i<500;i++)pose(i%100/100)
  for(let i=0;i<2000;i++){
    const start=performance.now()
    const v=pose(i%100/100)
    samples.push(performance.now()-start)
    assert.ok(Math.abs(v[0]-(1+(enabled?10*(i%100)/100:0)))<1e-5)
  }
  samples.sort((a,b)=>a-b)
  console.log({enabled,vertices:441,samples:samples.length,p50ms:samples[1000],p95ms:samples[1900]})
}
