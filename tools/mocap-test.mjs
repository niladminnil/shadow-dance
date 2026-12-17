import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {normalizeDoc} from '../src/core/spine.js'
import {Skeleton} from '../src/core/skeleton.js'
import {guessMotionMapping,reduceMotionKeys,retargetMotion} from '../src/core/mocap.js'

const robot=normalizeDoc(JSON.parse(readFileSync(new URL('../samples/paper-robot/paper-robot.json',import.meta.url))))
const before=JSON.stringify(robot)
const rig={bones:[{name:'root',rotation:30,scaleX:-2},{name:'pelvis',parent:'root'},
  {name:'left-upper-arm',parent:'pelvis',rotation:-15,scaleX:-1.2,shearX:4},
  {name:'left-forearm',parent:'left-upper-arm',rotation:70},
  {name:'left-foot',parent:'pelvis',x:10,y:-35}]}
assert.equal(Object.keys(guessMotionMapping(robot)).length,15)
const capture={width:800,height:400,frames:Array.from({length:61},(_,i)=>{
  const landmarks=Array(33).fill(null)
  const set=(j,x,y)=>landmarks[j]={x:x/800,y:y/400,visibility:.9}
  const angle=(170+2*i)*Math.PI/180
  const x=300+90*Math.cos(angle),y=100-90*Math.sin(angle)
  set(11,300,100);set(12,350,100);set(13,x,y);set(15,x,y+65)
  set(23,310+i,220);set(24,340+i,220);set(27,295,340);set(29,280,350);set(31,310,350)
  return {time:10+i/30,landmarks}
})}
const motion=(doc,opts)=>retargetMotion(doc,capture,{smoothing:0,scale:1,...opts})
const {animation,report}=motion(rig)
assert.equal(report.duration,2)
assert(report.keys<report.rawKeys && report.keys>8) // Non-uniform parent scale makes local rotations nonlinear.
const uniform=structuredClone(rig)
uniform.bones[0].scaleX=-1; uniform.bones[2].scaleX=-1;uniform.bones[2].shearX=0
assert.equal(motion(uniform).report.keys,8)
assert.equal(report.rawKeys,244)
const dense=motion(rig,{tolerance:0})
assert.equal(dense.report.keys,244)
const evalPose=(anim,time)=>{
  const s=new Skeleton({...rig,animations:{take:anim}})
  s.applyAnimationAtTime('take',time)
  return name=>s.boneByName.get(name).world
}
const start=evalPose(dense.animation,0)
const near=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' != '+b)
for(const t of [0,.5,1,1.5,2]){
  const at=evalPose(dense.animation,t)
  near(at('pelvis').x-start('pelvis').x,t*30)
  near(at('pelvis').y,start('pelvis').y)
  const heading=(pose,n)=>Math.atan2(pose(n).c,pose(n).a)
  for(const [n,d] of [['left-upper-arm',60*t],['left-forearm',0]]){
    const delta=heading(at,n)-heading(start,n)
    near(Math.cos(delta),Math.cos(d*Math.PI/180))
    near(Math.sin(delta),Math.sin(d*Math.PI/180))
  }
}
const locked=motion(rig,{lockFeet:true})
assert.equal(locked.report.lockedFrames,61)
for(let i=0;i<=60;i++){
  const footprint=evalPose(locked.animation,i/30)('left-foot')
  near(footprint.x,start('left-foot').x);near(footprint.y,start('left-foot').y)
}
const mirror=motion(robot,{mirror:true,rootMotion:false})
assert(mirror.animation.bones['far-upper-arm'])
assert(!mirror.animation.bones['near-upper-arm'] && !mirror.animation.bones.pelvis)
const hidden=structuredClone(capture)
hidden.frames[2].landmarks[13].visibility=0
const settings={mapping:{'left-upper-arm':'leftUpperArm'},tolerance:0,smoothing:0}
const held=retargetMotion(rig,hidden,settings)
const angles=held.animation.bones['left-upper-arm'].rotate
assert.equal(held.report.warnings.length,1)
near(angles[1].angle,angles[2].angle)
const smooth=retargetMotion(rig,hidden,{...settings,smoothing:1})
assert(smooth.animation.bones['left-upper-arm'].rotate[2].angle!==angles[2].angle)
const keys=Array.from({length:750},(_,i)=>({time:i*i/500,x:Math.sin(i/7),y:Math.cos(i/4)}))
const sparse=reduceMotionKeys(keys,['x','y'],.04)
assert(sparse.length<keys.length/2)
let j=0
for(const k of keys){
  while(sparse[j+1].time<k.time)j++
  const a=sparse[j],b=sparse[j+1],t=(k.time-a.time)/(b.time-a.time)
  for(const f of ['x','y'])assert(Math.abs(k[f]-(a[f]+t*(b[f]-a[f])))<=.04)
}
for(const opts of [{mapping:{}},{mapping:{x:'leftFoot'}},{smoothing:NaN},{scale:0},{mirror:'no'},
                    {mapping:{root:'head',pelvis:'head'}},{lockFeet:true,rootMotion:false}]){
  assert.throws(()=>motion(robot,opts))
}
for(const data of [{...capture,width:0},{...capture,frames:capture.frames.toReversed()},
  {...capture,frames:[capture.frames[0],{time:20,landmarks:[]}]}]){
  assert.throws(()=>retargetMotion(robot,data))
}
assert.equal(JSON.stringify(robot),before)
if(process.argv[2]){
  const sample=JSON.parse(readFileSync(process.argv[2]))
  const result=retargetMotion(robot,sample,{lockFeet:true})
  assert(result.report.frames===sample.frames.length && result.report.keys>0)
  const target=new Skeleton({...robot,animations:{take:result.animation}})
  for(const frame of sample.frames){
    target.applyAnimationAtTime('take',frame.time)
    for(const bone of target.bones)assert(Object.values(bone.world).every(Number.isFinite))
  }
  console.log(result.report)
}
console.log('Motion capture: mapping, confidence, mirrored rig, affine transfer, contact lock, simplification and rejection passed')
