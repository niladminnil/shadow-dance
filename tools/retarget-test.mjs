import assert from 'node:assert/strict'
import { retargetAnimation } from '../src/core/retarget.js'
import { normalizeDoc, animationDuration } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'
import { skelFixtures } from './skel-fixtures.mjs'
import { exportSkel } from '../src/core/skel-write.js'
import { parseSkel } from '../src/core/skel.js'

const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-6,actual+' != '+expected)
const source=normalizeDoc({
  skeleton:{spine:'4.2.0',height:200},
  bones:[{name:'root'},{name:'left',parent:'root',rotation:15,x:2,y:4,length:8}],
  slots:[{name:'eye',bone:'left'}],
  skins:[{name:'default',attachments:{eye:{open:{width:1,height:1}}}}],
  events:{step:{int:5}},
  animations:{wave:{bones:{
    root:{translatex:[{value:0},{time:1,value:12}]},
    left:{rotate:[{value:2},{time:1,value:65}],scale:[{x:1,y:1},{time:1,x:1.2,y:.7}],
      shear:[{x:3,y:0},{time:1,x:4,y:12}],
      translate:[{x:-3,y:2,curve:[.2,8,.72,5,.2,3,.72,4]},{time:1,x:-3,y:1}]}
  },slots:{eye:{attachment:[{name:'open'},{time:1,name:null}]}},events:[{time:.5,name:'step',int:7}]}}})
const target=normalizeDoc({
  skeleton:{spine:'4.2.0',height:100},
  bones:[{name:'root'},{name:'arm',parent:'root',rotation:45,x:11,y:16,length:16}],
  slots:[{name:'eye',bone:'arm'}],
  skins:[{name:'default',attachments:{eye:{open:{width:2,height:2}}}}],
  events:{step:{int:0}},
})
const opts={animation:'wave',mapping:{left:'arm'}}
const before=structuredClone([source,target])
const {animation,report}=retargetAnimation(source,target,opts)
assert.deepEqual(report.warnings,[])
assert.deepEqual(report.mappings,[{from:'root',to:'root',scale:.5,axisDegrees:0},{from:'left',to:'arm',scale:2,axisDegrees:30}])
assert.equal(report.keys,13)
assert.equal(report.tracks,7)
assert.equal(animation.bones.root.translatex.at(-1).value,6)
assert.equal(animation.events[0].int,7)
assert.equal(animation.slots.eye.attachment[1].name,null)
assert.notEqual(animation.bones.arm.rotate,source.animations.wave.bones.left.rotate)
assert.notEqual(animation.bones.arm.translate[0].curveAbsolute[0],source.animations.wave.bones.left.translate[0].curveAbsolute[0])
function verify(doc,to,transfer,angle,factor) {
  const src=new Skeleton(doc),dst=new Skeleton({...to,animations:{wave:transfer}})
  const c=Math.cos(angle*Math.PI/180)*factor,s=Math.sin(angle*Math.PI/180)*factor
  for(let n=0;n<=120;n++) {
    for(const rig of [src,dst]) rig.applyAnimationAtTime('wave',n/120,false)
    const a=src.bones[1].pose,b=dst.bones[1].pose
    close(b.x-11,c*(a.x-2)-s*(a.y-4))
    close(b.y-16,s*(a.x-2)+c*(a.y-4))
    close(b.rotation-to.bones[1].rotation,a.rotation-15)
    for(const p of ['scaleX','scaleY','shearX','shearY']) close(b[p],a[p])
  }
}
verify(source,target,animation,30,2)
const persisted=parseSkel(exportSkel({...target,animations:{wave:animation}})).doc
verify(source,target,persisted.animations.wave,30,2)
assert.deepEqual([source,target],before)

const split=structuredClone(source), pair=split.animations.wave.bones.left
delete pair.translate
pair.translatex=[{time:0,value:1},{time:.5,value:4},{time:1,value:0}]
pair.translatey=[{time:.25,value:0},{time:1,value:3}]
verify(split,target,retargetAnimation(split,target,opts).animation,30,2)
pair.translatex[0].curve='stepped'
assert.throws(()=>retargetAnimation(split,target,opts),/非正交/)
const ninety=structuredClone(target)
ninety.bones[1].rotation=105
verify(split,ninety,retargetAnimation(split,ninety,{...opts,scale:1.5}).animation,90,1.5)
const conflict=structuredClone(source)
conflict.animations.wave.bones.left.translate[0].curveAbsolute[1][0]=.3
assert.throws(()=>retargetAnimation(conflict,target,opts),/控制点/)
assert.throws(()=>retargetAnimation(source,target,{...opts,mapping:{left:'root'}}),/同一目标/)
assert.throws(()=>retargetAnimation(source,target,{animation:'wave'}),/找不到目标骨骼/)
assert.throws(()=>retargetAnimation(source,target,{...opts,scale:0}),/正数/)
assert.throws(()=>retargetAnimation(source,target,{...opts,mapping:{missing:'arm'}}),/源骨骼不存在/)
assert.throws(()=>retargetAnimation(source,target,{...opts,animation:'unknown'}),/源动作不存在/)
const special=structuredClone(source)
special.animations.wave.physics={wind:{reset:[{time:3}]}}
assert.throws(()=>retargetAnimation(special,target,opts),/physics/)
const partial=retargetAnimation(special,target,{...opts,allowPartial:true})
assert.equal(partial.report.warnings.length,1)
assert.equal(animationDuration(partial.animation),3)
console.log('PASS retarget rest axes, relative length, 484 poses, curve handles, split channels, SKEL and strict loss checks')

const [[,courier],[,lantern]]=skelFixtures()
const mapping={'near-upper-arm':'outer-right-upper','near-forearm':'outer-right-lower','near-hand':'outer-right-tip',
  torso:'bell',pelvis:'drift',head:'heart',antenna:'beacon',ribbon:'foil-left','far-upper-arm':'outer-left-upper'}
const result=retargetAnimation(courier,lantern,{animation:'wave',mapping,allowPartial:true})
assert.equal(result.report.mappings.length,9)
assert.equal(result.report.warnings.length,2)
const receiver=new Skeleton({...lantern,animations:{wave:result.animation}})
for(let n=0;n<=120;n++) {
  receiver.applyAnimationAtTime('wave',animationDuration(result.animation)*n/120)
  assert.ok(receiver.bones.every(b=>[b.world.a,b.world.b,b.world.c,b.world.d,b.world.x,b.world.y].every(Number.isFinite)))
}
console.log('PASS CC0 paper-robot → tide-lantern',JSON.stringify(result.report))

// The source ankle is stationary. A longer target foot doubles its negative
// translation, producing 10 units of unwanted endpoint motion.
const walker=normalizeDoc({bones:[{name:'root'},{name:'leftFoot',parent:'root',length:10,y:-50}],
  skeleton:{height:100},animations:{walk:{bones:{
    root:{translate:[{x:0},{time:1,x:10}]},leftFoot:{translate:[{x:0},{time:1,x:-10}]}}}}})
const other=normalizeDoc({bones:[{name:'root'},{name:'L_ankle',parent:'root',length:20,y:-80}],
  skeleton:{height:100}})
const snapshot=structuredClone([walker,other])
const transfer={animation:'walk',mapping:{leftFoot:'L_ankle'},feet:{leftFoot:'L_ankle'},sampleFps:60}
const locked=retargetAnimation(walker,other,transfer)
assert.deepEqual([walker,other],snapshot)
assert.equal(locked.report.contact.contactSamples,61)
close(locked.report.contact.before.max,10)
close(locked.report.contact.after.max,0)
assert.equal(locked.report.contact.applied,true)
assert.equal(locked.report.keys,63)
const player=new Skeleton({...other,animations:{locked:locked.animation}})
for(let i=0;i<=120;i++){
  player.applyAnimationAtTime('locked',i/120)
  close(player.bones[1].world.x,0)
  close(player.bones[1].world.y,-80)
}
const lift=structuredClone(walker)
lift.animations.walk.bones.leftFoot.translate=[{x:0},{time:.5,x:-5},{time:1,x:-5,y:40}]
const lifted=retargetAnimation(lift,other,transfer)
const rootKeys=lifted.animation.bones.root.translate
assert.equal(lifted.report.contact.contactSamples,31)
close(rootKeys[30].x,10)
assert.ok(rootKeys[31].x>9 && rootKeys[31].x<10.2,'no single-frame snap on lift-off')
close(rootKeys[36].x,6)
const both=structuredClone(walker),pairRig=structuredClone(other)
both.bones.push({...both.bones[1],name:'rightFoot'})
pairRig.bones.push({...pairRig.bones[1],name:'R_ankle',length:15})
both.animations.walk.bones.rightFoot=structuredClone(both.animations.walk.bones.leftFoot)
const stance=retargetAnimation(both,pairRig,{...transfer,mapping:{...transfer.mapping,rightFoot:'R_ankle'},feet:{...transfer.feet,rightFoot:'R_ankle'}})
assert.equal(stance.report.contact.windows.length,2)
close(stance.report.contact.after.max,2.5)
const moving=structuredClone(walker)
moving.animations.walk.bones.leftFoot.translate.at(-1).x=0
const untouched=retargetAnimation(moving,other,transfer)
assert.equal(untouched.report.contact.contactSamples,0)
assert.equal(untouched.animation.bones.root.translate.length,2)
assert.throws(()=>retargetAnimation(walker,other,{...transfer,feet:{foo:'bar'}}),/支撑脚/)
assert.throws(()=>retargetAnimation(walker,other,{...transfer,sampleFps:0}),/采样率/)
const curved=structuredClone(walker)
curved.animations.walk.bones.root.translate[0].curve='stepped'
assert.throws(()=>retargetAnimation(curved,other,transfer),/线性根位移/)
const linked=normalizeDoc({bones:[{name:'root'},{name:'arm',parent:'root',rotation:20}],
  animations:{pose:{bones:{root:{rotate:[{angle:0},{time:1,angle:60}]},arm:{rotate:[{angle:0},{time:1,angle:70}]}}}}})
const mirrored=normalizeDoc({bones:[{name:'root'},{name:'extra',parent:'root',scaleX:-2,scaleY:.5,rotation:30},
  {name:'arm',parent:'extra',rotation:60}]})
const matched=retargetAnimation(linked,mirrored,{animation:'pose',worldRotation:true,sampleFps:60})
assert.ok(matched.report.worldRotation.before.rms>10)
assert.ok(matched.report.worldRotation.after.max<1e-6)
assert.equal(matched.report.keys,122)
console.log('PASS sampled parent transforms and grounded foot',matched.report.worldRotation,locked.report.contact)
