import assert from 'node:assert/strict'
import { createEmptyDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
import { particlePreset,sampleParticles,LIMITS } from '../src/core/particles.js'
import { State } from '../src/editor/state.js'
import { capturePose,writePose,parsePose,blendPose } from '../src/editor/poses.js'
import { validateDoc } from '../src/core/validate.js'
import { retargetStudio } from '../src/core/controller.js'
import { boneDisplay, boneRadius } from '../src/editor/bone-display.js'
import { saveProject,openProjectFile } from '../src/editor/io.js'
const doc=createEmptyDoc()
doc.bones.push({name:'arm.L',parent:'root',x:4,length:25},{name:'arm.R',parent:'root',x:-4,length:25})
doc.animations={move:{duration:2,bones:{'arm.L':{rotate:[{angle:60},{time:2,angle:0}],translatex:[{value:3},{time:2,value:100}]}},events:[{time:.5,name:'step'}]},base:{duration:2,bones:{}}}
doc.events={step:{}}
const spark=particlePreset('sparks',{bone:'arm.L',event:'step',clip:'move',burst:8,width:0,height:0,life:1,variance:0})
const lights=particlePreset('lights',{bone:'arm.L',space:'trail',width:200,height:150})
doc.studio={particles:[spark,lights]}
const rig=new Skeleton(doc)
const at=(time,items)=>{rig.applyAnimationAtTime('move',time);return sampleParticles(rig,items)}
assert.equal(at(.49,[spark]).length,0)
const birth=at(.5,[spark])[0].particles
assert.equal(birth.length,8)
assert.ok(Math.abs(birth[0].x-rig.boneByName.get('arm.L').world.x)<1e-5)
const reference=at(.82)
at(1.71);at(.04)
assert.deepEqual(at(.82),reference)
assert.equal(rig.time,.82)
assert.deepEqual(at(.5,[{...spark,enabled:false}]),[])
assert.deepEqual(at(.5,[{...spark,bone:'gone'}]),[])
const follow=at(.82,[{...spark,space:'follow'}])
assert.notEqual(follow[0].particles[0].x,reference[0].particles[0].x)
assert.deepEqual(at(.5,[{...lights,rate:0}]),[])
const large=at(1.4,Array.from({length:100},()=>({...lights,life:1e6,rate:1e6,space:'follow'})))
assert.ok(large.reduce((n,g)=>n+g.particles.length,0)<=LIMITS.particles)
const b=rig.computeBounds()
for(const g of sampleParticles(rig))for(const p of g.particles){
  assert.ok(p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h)
}
rig.applyAnimationAtTime('base',.7)
assert.equal(sampleParticles(rig).length,1)
const start=at(0,[{...lights,bone:''}])[0].particles
const end=at(2,[{...lights,bone:''}])[0].particles
assert.equal(start.length,end.length)
assert.ok(start.every((p,i)=>Math.abs(p.x-end[i].x)<1e-5))
assert.equal(boneDisplay({scale:400,style:'bogus'}).scale,1.8)
assert.equal(boneDisplay({style:'rod'}).tone,'sky')
assert.equal(boneDisplay({tone:'constructor'}).tone,'sky')
for(const length of [2,4,12,32,200,2000])for(const scale of [.6,1,1.8]){
  const r=boneRadius(length,scale,true)
  assert.ok(r>0 && r<length/2)
}
const s=new State()
s.loadDoc(doc,s.assets)
s.setAnim('move')
s.selectBone('arm.L')
const pose=capturePose(s,'arm','branch',0)
assert.equal(pose.bones.length,1)
assert.equal(pose.bones[0].rotation,60)
assert.throws(()=>parsePose({...pose,bones:[{name:'a'}]}))
s.doc.studio.poses=[pose]
s.setAnim('base')
s.commit('pose',()=>writePose(s,pose,{mirror:true,amount:.5},.2))
s.applyPose()
assert.equal(s.skel.boneByName.get('arm.R').pose.rotation,-30)
assert.equal(s.skel.boneByName.get('arm.R').pose.x,-5.5)
assert.equal(s.doc.animations.base.bones['arm.L'],undefined)
s.undo()
assert.deepEqual(s.doc.animations.base.bones,{})
s.redo()
assert.equal(s.doc.animations.base.bones['arm.R'].rotate.length,1)
s.setAnim('move');s.setTime(.82)
const text=(await saveProject(s,{download:false})).text
const next=new State()
await openProjectFile(next,new Blob([text]))
next.setAnim('move');next.setTime(.82)
assert.deepEqual(sampleParticles(next.skel),reference)
assert.deepEqual(next.doc.studio.poses,[pose])
retargetStudio(next.doc,'bone','arm.L','Arm')
assert.equal(next.doc.studio.poses[0].bones[0].name,'Arm')
assert.equal(next.doc.studio.particles[0].bone,'Arm')
assert.ok(validateDoc(next.doc).errors.some(e=>e.code==='PARTICLE_BONE_MISSING'))
retargetStudio(next.doc,'bone','Arm',null)
assert.deepEqual(next.doc.studio.particles,[])
assert.deepEqual(next.doc.studio.poses,[])
console.log('PASS seeded seek, looping, events, layer budgets, bounds, mirror, pose history, retargeting and project reload')
