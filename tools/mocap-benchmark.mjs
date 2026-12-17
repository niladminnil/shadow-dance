// Optional cross-project probe, Node >=24. Point OPENBONE_SOURCE only at an audited local checkout.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { normalizeDoc } from '../src/core/spine.js'
import { Skeleton } from '../src/core/skeleton.js'

const doc=normalizeDoc(JSON.parse(readFileSync(new URL('../samples/paper-robot/paper-robot.json',import.meta.url))))
const rig=new Skeleton(doc)
const fps=30, width=1280, height=720, n=301
// Original two-segment arm signal. Both engines use identical times, confidence, aspect ratio and rig.
const poses=Array.from({length:n},(_,i)=>{
  const time=i/fps, landmarks=Array(33).fill(null)
  const a=Math.sin(3*time), b=a+.5*Math.sin(5*time)
  const set=(j,x,y)=>landmarks[j]={x:x/width,y:y/height,visibility:1}
  set(11,600,220)
  const x=600+100*Math.sin(a), y=220+100*Math.cos(a)
  set(13,x,y)
  set(15,x+85*Math.sin(b),y+85*Math.cos(b))
  return {time,landmarks}
})
const mapping={'near-upper-arm':'leftUpperArm','near-forearm':'leftForearm'}
const run=(name,fn)=>{
  for(let i=0;i<4;i++)fn()
  const times=[], cpu=process.cpuUsage()
  let result
  for(let i=0;i<25;i++){
    const t=performance.now()
    result=fn()
    times.push(performance.now()-t)
  }
  const {user,system}=process.cpuUsage(cpu)
  times.sort((a,b)=>a-b)
  console.log(JSON.stringify({name,node:process.version,n,p50ms:times[12],p95ms:times[23],cpuMsPerRun:(user+system)/25000,rss:process.memoryUsage().rss,result}))
}
run('Shadow Dance / FK reference (no capture)',()=>{
  for(let i=0;i<n;i++)rig.applyAnimationAtTime(rig.animNames[0],i/fps)
  return rig.animNames[0]
})
if(process.env.OPENBONE_SOURCE){
  const url=pathToFileURL(resolve(process.env.OPENBONE_SOURCE,'packages/core/src/mocap.ts'))
  const {poseToKeys}=await import(url)
  const bones=rig.bones.map(b=>({id:b.name,name:b.name,parent:b.parent?.name,...b.setup,inherit:'normal',length:b.length}))
  const source={fps,animations:[],skeleton:{bones,ik:[]}}
  const frames=poses.map(({time,landmarks})=>({time,points:landmarks.map(p=>p&&[p.x,p.y,p.visibility])}))
  run('OpenBone / poseToKeys',()=>{
    const r=poseToKeys(source,{width,height,fps,frames},{animation:'probe',mapping,mode:'relative',fps,smoothing:0,tolerance:0})
    assert.equal(r.keys,2*n)
    assert.deepEqual(r.warnings,[])
    return r.keys
  })
}
const {retargetMotion}=await import('../src/core/mocap.js')
run('Shadow Dance / retargetMotion',()=>{
  const {report}=retargetMotion(doc,{width,height,frames:poses},{mapping,smoothing:0,tolerance:0})
  assert.equal(report.keys,2*n)
  assert.deepEqual(report.warnings,[])
  return report.keys
})
