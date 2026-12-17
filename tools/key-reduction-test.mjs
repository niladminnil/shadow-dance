import assert from 'node:assert/strict'
import { Skeleton } from '../src/core/skeleton.js'

const animation={events:[{time:.4,name:'pulse'}],bones:{
  arm:{
    rotate:Array.from({length:3001},(_,i)=>({time:i/60,angle:30*Math.sin(i/40)})),
    translate:Array.from({length:3001},(_,i)=>({time:i/60,x:i*.2,y:4*Math.cos(i/20)})),
    shear:[{time:0,x:1,curve:'stepped'},{time:.5,x:2},{time:1,x:3}],
    scale:[{time:0,x:1,y:1,curveAbsolute:[[.2,3,.3,2],null]},{time:.5,x:2},{time:1,x:3}],
  },prop:{
    translate:[{time:0,x:0,y:0},{time:1,x:0,y:0,tag:'anchor'},{time:2,x:0,y:0}],
    rotate:[{time:0,angle:1,curve:[.3,.1,.2,.9]},{time:.5,angle:2},{time:1,angle:3}],
  }
}}
const playback=anim=>{
  const rig=new Skeleton({bones:[{name:'arm'},{name:'prop'}],animations:{take:anim}})
  const values=[]
  const t0=performance.now()
  for(let i=0;i<=6000;i++){
    rig.applyAnimationAtTime('take',i/120)
    const {rotation,x,y}=rig.bones[0].pose
    values.push([rotation,x,y])
  }
  return {values,ms:performance.now()-t0}
}
const dense=playback(animation)
assert.equal(dense.values.length,6001)
console.log('Dense 6001-frame playback: '+dense.ms.toFixed(2)+' ms')
const {simplifyMotion}=await import('../src/core/key-reduction.js')
const state=structuredClone(animation)
const {animation:output,report}=simplifyMotion(animation,{tolerance:.05})
assert.deepEqual(animation,state)
assert.equal(report.skipped,4)
assert.equal(report.tracks,2)
assert.deepEqual(output.events,animation.events)
assert.deepEqual(output.bones.prop,animation.bones.prop)
assert.deepEqual(output.bones.arm.shear,animation.bones.arm.shear)
assert.deepEqual(output.bones.arm.scale,animation.bones.arm.scale)
assert(report.keys<report.rawKeys)
const sparse=playback(output)
let peak=0
for(const [i,pose] of dense.values.entries())for(const [j,value] of pose.entries())
  peak=Math.max(peak,Math.abs(value-sparse.values[i][j]))
assert(peak<=.05)
assert.deepEqual(simplifyMotion(animation,{tolerance:0}).animation,animation)
assert.throws(()=>simplifyMotion(animation,{tolerance:-1}))
assert.throws(()=>simplifyMotion(animation,{start:2,end:1}))
const range=simplifyMotion(animation,{bone:'arm',start:5.012,end:10.012})
const selected=playback(range.animation)
for(const [i,value] of selected.values.entries())if(i/120<5.012||i/120>10.012)assert.deepEqual(value,dense.values[i])
assert(range.report.keys<range.report.rawKeys)
assert.deepEqual(simplifyMotion(animation,{bone:'prop'}).animation,animation)
console.log(JSON.stringify({report,peak,sparseMs:sparse.ms}))
