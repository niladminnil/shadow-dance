import assert from 'node:assert/strict'
import { createEmptyDoc, normalizeDoc, animationDuration, spineExportReport } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
import { MotionController, retargetStudio, setValueKey } from '../src/core/controller.js'
import { sceneAt, sceneLength, renderOrder } from '../src/core/composition.js'
import { State } from '../src/editor/state.js'
import { saveProject, openProjectFile } from '../src/editor/io.js'

const doc=createEmptyDoc()
doc.bones.push({name:'tail',parent:'root',length:100},{name:'tip',parent:'tail',x:100})
doc.slots.push({name:'face',bone:'tail',attachment:'eye'})
doc.skins[0].attachments.face={eye:{type:'mesh',vertices:[0,0,1,0,0,1],triangles:[0,1,2],uvs:[0,0,1,0,0,1]}}
doc.animations={
  idle:{duration:1,bones:{tail:{rotate:[{angle:20}]}},studioInputs:{}},
  walk:{duration:1,bones:{root:{translate:[{x:40}]}}},
  smile:{duration:1,bones:{tail:{translate:[{y:8}]}},deform:{default:{face:{eye:[{time:1,vertices:[4,2]}]}}}},
}
const track=doc.animations.idle.studioInputs
setValueKey(track,'happy',1,3)
setValueKey(track,'happy',0,0)
setValueKey(track,'happy',1,1)
assert.equal(track.happy.length,2)
doc.studio={
  inputs:[{name:'happy',min:0,max:1,value:0}],
  drivers:[
    {source:'tail',target:'tip',field:'rotation',from:0,to:40,low:0,high:70},
    {input:'happy',from:0,to:1,low:0,high:1,clip:'smile'},
  ],
  transitions:[{from:'idle',to:'walk',input:'happy',op:'>=',threshold:.9,fade:.2,exit:.1}],
}
normalizeDoc(doc)
const rig=new Skeleton(doc)
rig.applyAnimationAtTime('idle',.5)
assert.equal(rig.bones[2].pose.rotation,35)
assert.equal(rig.bones[1].pose.y,4)
assert.deepEqual([...rig.slots[0].deform.data],[2,1,0,0,0,0])
assert.equal(animationDuration({studioInputs:track}),1)
assert.ok(spineExportReport(doc).dropped.some(x=>x.includes('studio')))
const ctrl=new MotionController(rig,'idle')
ctrl.bind({happy:2,missing:0})
assert.equal(ctrl.inputs.happy,1)
assert.equal(ctrl.update(.05),'idle')
assert.equal(ctrl.update(.05),'walk')
assert.equal(rig.bones[0].pose.x,0)
ctrl.update(.1)
assert.equal(rig.bones[0].pose.x,20)
ctrl.update(.1)
assert.equal(rig.bones[0].pose.x,40)
assert.throws(()=>ctrl.update(-1))

doc.physics=[{name:'spring',bone:'tail',x:.5,rotate:1,fps:60,wind:2,gravity:3,damping:.93}]
const sim=new Skeleton(doc)
sim.applyAnimationAtTime('walk',.75)
const m={...sim.bones[1].world}
assert.ok(m.x>40 && m.c<0)
assert.ok(Math.abs(sim.bones[2].world.y-100*m.c)<1e-5)
sim.applyAnimationAtTime('walk',0)
assert.equal(sim.bones[1].world.x,40)
for (let i=1;i<=45;i++) sim.applyAnimationAtTime('walk',i/60)
assert.deepEqual(sim.bones[1].world,m)
sim.applyAnimationLayers([{name:'walk',time:.75}])
assert.deepEqual(sim.bones[1].world,m)
doc.animations.walk.physics={spring:{mix:[{time:.5,value:0}]}}
sim.applyAnimationAtTime('walk',.75)
assert.equal(sim.bones[1].world.x,40)
doc.animations.walk.physics={spring:{reset:[{time:.5}]}}
const reset=new Skeleton(doc)
reset.applyAnimationAtTime('walk',.5)
assert.equal(reset.bones[1].world.x,40)
doc.physics[0].skin=true
doc.skins.push({name:'activated',physics:['spring'],attachments:{}})
const skin=new Skeleton(doc)
skin.applyAnimationAtTime('walk',.75)
assert.equal(skin.bones[1].world.x,40)
skin.setSkinLayers(['activated'])
skin.applyAnimationAtTime('walk',.75)
assert.ok(skin.bones[1].world.x>40)

const shots=[{name:'pan',duration:2,start:{x:10},end:{x:100},nodes:[{name:'A',kind:'actor',clip:'walk'}]},{name:'end',duration:1,nodes:[]}]
doc.studio.shots=shots
assert.equal(sceneLength(shots),3)
assert.equal(sceneAt(shots,1).camera.x,55)
assert.equal(sceneAt(shots,2).index,1)
const nodes=[{name:'bg',kind:'actor'},{name:'contrast',kind:'contrast',a:'bg'},{name:'mix',kind:'blend',a:'contrast',b:'bg'}]
assert.deepEqual(renderOrder(nodes),nodes)
assert.throws(()=>renderOrder([{name:'A',kind:'blur',a:'A'}]),/循环/)
assert.throws(()=>renderOrder([{name:'A',kind:'blur',a:'Z'}]),/输入/)
const s=new State()
s.loadDoc(doc,null,{name:'check'})
const saved=await saveProject(s,{download:false})
const copy=new State()
await openProjectFile(copy,new Blob([saved.text]))
assert.deepEqual(copy.doc.studio,doc.studio)
assert.deepEqual(copy.doc.physics,doc.physics)
retargetStudio(copy.doc,'anim','walk','step')
assert.equal(copy.doc.studio.transitions[0].to,'step')
assert.equal(copy.doc.studio.shots[0].nodes[0].clip,'step')
retargetStudio(copy.doc,'input','happy','mood')
assert.equal(copy.doc.animations.idle.studioInputs.mood[1].value,1)
retargetStudio(copy.doc,'bone','tail',null)
assert.deepEqual(copy.doc.physics,[])
console.log('Motion, physics, transitions, camera, DAG, native roundtrip and retargeting passed')
